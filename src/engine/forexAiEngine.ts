import {
  AIAnalysisReport,
  InstitutionalReport,
  MarketDetailSnapshot,
  MarketRegimeCode,
  NewsArticleItem,
  RawCandle,
  SignalAction,
  TechnicalSignal,
  TimeframeTradePlan,
  TradeHorizon,
  UniverseAssetItem,
} from '../types';
import { ForexMacroCarry, getForexMacroCarry } from './assetClassQuant';
import { getForexGlobalClockSummary } from '../utils/forexZones';
import { getAssetPriceDecimals, getForexPipSize } from '../utils/format';
import {
  clamp,
  computeAdx,
  computeAtrSeries,
  computeBollinger,
  computeChoppiness,
  computeEfficiencyRatio,
  computeMacd,
  computeRollingVwap,
  computeRollingZScore,
  computeRsi,
  computeStochRsi,
  detectPriceActionSignals,
  detectStructuralLevels,
  emaSeries,
  fmtPrice,
  linearRegressionSlopeR2,
  safeNum,
} from './quantPrimitives';

/**
 * Identifies instruments that trade on margin/leverage in 24h FX/CFD architecture (Kairo Core Engine B):
 * all FOREX pairs plus Spot Precious Metals CFDs (XAUUSD, XAGUSD, XPTUSD, XPDUSD)
 * and Crude Oil CFDs (WTI/USOIL, BRENT/UKOIL).
 */
export function isLeveragedFxInstrument(asset?: { category?: string; symbol?: string } | null): boolean {
  if (!asset) return false;
  if (asset.category === 'FOREX') return true;
  const sym = (asset.symbol || '').toUpperCase().replace(/[^A-Z]/g, '');
  return (
    sym === 'XAUUSD' ||
    sym === 'XAGUSD' ||
    sym === 'XPTUSD' ||
    sym === 'XPDUSD' ||
    sym === 'XAUUSDCFD' ||
    sym === 'XAGUSDCFD' ||
    sym === 'XPTUSDCFD' ||
    sym === 'XPDUSDCFD' ||
    sym === 'WTI' ||
    sym === 'USOIL' ||
    sym === 'USOILCFD' ||
    sym === 'BRENT' ||
    sym === 'UKOIL' ||
    sym === 'UKOILCFD'
  );
}

interface FxEmaAnalysis {
  ema8: number;
  ema21: number;
  ema50: number;
  ema200: number;
  ema200SlopePct: number;
  stack: 'GOLDEN_STACK' | 'DEATH_STACK' | 'BULL_TRANSITION' | 'BEAR_TRANSITION' | 'MIXED';
  freshCross: 'GOLDEN_CROSS_8_21' | 'DEATH_CROSS_8_21' | null;
  pullbackZone: 'EMA21_SUPPORT' | 'EMA50_SUPPORT' | 'EMA21_RESISTANCE' | 'EMA50_RESISTANCE' | null;
  biasScore: number;
  summaryThai: string;
}

/**
 * Multi-Period Institutional EMA System (EMA 8 / 21 / 50 / 200):
 * Evaluates trend stacking, 8/21 crossovers, and dynamic pullback bounce/rejection zones.
 */
function analyzeFxEmaSystem(
  closes: number[],
  atr: number,
  price: number,
  fp: (v: number) => string,
  fallbackE20?: number,
  fallbackE50?: number,
  fallbackS200?: number
): FxEmaAnalysis {
  if (closes.length < 12) {
    const ema21 = fallbackE20 || price;
    const ema50 = fallbackE50 || price;
    const ema200 = fallbackS200 || price;
    const stack =
      price > ema21 && ema21 >= ema50
        ? 'GOLDEN_STACK'
        : price < ema21 && ema21 <= ema50
        ? 'DEATH_STACK'
        : 'MIXED';
    return {
      ema8: price,
      ema21,
      ema50,
      ema200,
      ema200SlopePct: 0,
      stack,
      freshCross: null,
      pullbackZone: null,
      biasScore: stack === 'GOLDEN_STACK' ? 16 : stack === 'DEATH_STACK' ? -16 : 0,
      summaryThai: `EMA21 (${fp(ema21)}) • EMA50 (${fp(ema50)}) • EMA200 (${fp(ema200)})`,
    };
  }

  const e8Arr = emaSeries(closes, 8);
  const e21Arr = emaSeries(closes, 21);
  const e50Arr = emaSeries(closes, 50);
  const e200Arr = emaSeries(closes, Math.min(200, closes.length));
  const last = closes.length - 1;

  const ema8 = e8Arr[last];
  const ema21 = e21Arr[last];
  const ema50 = e50Arr[last];
  const ema200 = e200Arr[last];
  const prev20Idx = Math.max(0, last - 20);
  const ema200SlopePct =
    e200Arr[prev20Idx] > 0 ? ((ema200 - e200Arr[prev20Idx]) / e200Arr[prev20Idx]) * 100 : 0;

  let stack: FxEmaAnalysis['stack'] = 'MIXED';
  let biasScore = 0;
  if (ema8 > ema21 && ema21 > ema50 && ema50 > ema200) {
    stack = 'GOLDEN_STACK';
    biasScore += 22;
  } else if (ema8 < ema21 && ema21 < ema50 && ema50 < ema200) {
    stack = 'DEATH_STACK';
    biasScore -= 22;
  } else if (ema8 > ema21 && ema21 > ema50) {
    stack = 'BULL_TRANSITION';
    biasScore += 13;
  } else if (ema8 < ema21 && ema21 < ema50) {
    stack = 'BEAR_TRANSITION';
    biasScore -= 13;
  } else if (price > ema200) {
    biasScore += 6;
  } else if (price < ema200) {
    biasScore -= 6;
  }

  let freshCross: FxEmaAnalysis['freshCross'] = null;
  for (let k = Math.max(1, last - 4); k <= last; k++) {
    if (e8Arr[k - 1] <= e21Arr[k - 1] && e8Arr[k] > e21Arr[k]) {
      freshCross = 'GOLDEN_CROSS_8_21';
      biasScore += 8;
      break;
    }
    if (e8Arr[k - 1] >= e21Arr[k - 1] && e8Arr[k] < e21Arr[k]) {
      freshCross = 'DEATH_CROSS_8_21';
      biasScore -= 8;
      break;
    }
  }

  let pullbackZone: FxEmaAnalysis['pullbackZone'] = null;
  const tol = Math.max(atr * 0.65, price * 0.002);
  if (ema21 >= ema50 && Math.abs(price - ema21) <= tol) {
    pullbackZone = 'EMA21_SUPPORT';
    biasScore += 6;
  } else if (ema50 >= ema200 && Math.abs(price - ema50) <= tol) {
    pullbackZone = 'EMA50_SUPPORT';
    biasScore += 6;
  } else if (ema21 <= ema50 && Math.abs(price - ema21) <= tol) {
    pullbackZone = 'EMA21_RESISTANCE';
    biasScore -= 6;
  } else if (ema50 <= ema200 && Math.abs(price - ema50) <= tol) {
    pullbackZone = 'EMA50_RESISTANCE';
    biasScore -= 6;
  }

  const stackLabel =
    stack === 'GOLDEN_STACK'
      ? 'EMA เรียงตัวขาขึ้นสมบูรณ์ (8>21>50>200)'
      : stack === 'DEATH_STACK'
      ? 'EMA เรียงตัวขาลงสมบูรณ์ (8<21<50<200)'
      : stack === 'BULL_TRANSITION'
      ? 'EMA ระยะสั้น–กลางตัดขึ้นหนุน (8>21>50)'
      : stack === 'BEAR_TRANSITION'
      ? 'EMA ระยะสั้น–กลางกดดันลง (8<21<50)'
      : `EMA แกว่งสลับใกล้ ${fp(ema21)}`;

  const crossTxt =
    freshCross === 'GOLDEN_CROSS_8_21'
      ? ' • EMA8 ตัดขึ้น EMA21 สดใหม่'
      : freshCross === 'DEATH_CROSS_8_21'
      ? ' • EMA8 ตัดลง EMA21 สดใหม่'
      : '';
  const pbTxt =
    pullbackZone === 'EMA21_SUPPORT'
      ? ` • ราคาทดสอบแนวรับไดนามิก EMA21 (${fp(ema21)})`
      : pullbackZone === 'EMA50_SUPPORT'
      ? ` • ราคาทดสอบแนวรับสำคัญ EMA50 (${fp(ema50)})`
      : pullbackZone === 'EMA21_RESISTANCE'
      ? ` • รีบาวด์ชนแนวต้าน EMA21 (${fp(ema21)})`
      : pullbackZone === 'EMA50_RESISTANCE'
      ? ` • รีบาวด์ชนแนวต้านสำคัญ EMA50 (${fp(ema50)})`
      : '';

  return {
    ema8,
    ema21,
    ema50,
    ema200,
    ema200SlopePct,
    stack,
    freshCross,
    pullbackZone,
    biasScore,
    summaryThai: `${stackLabel}${crossTxt}${pbTxt}`,
  };
}

interface FxDivergenceResult {
  regularBull: boolean;
  regularBear: boolean;
  hiddenBull: boolean;
  hiddenBear: boolean;
  biasScore: number;
  summaryThai: string;
}

/**
 * Full Regular & Hidden RSI + MACD Histogram Divergence Engine.
 */
function detectFxDivergences(
  candles: RawCandle[],
  closes: number[],
  rsis: number[]
): FxDivergenceResult {
  if (candles.length < 32 || rsis.length < 32) {
    return {
      regularBull: false,
      regularBear: false,
      hiddenBull: false,
      hiddenBear: false,
      biasScore: 0,
      summaryThai: 'ยังไม่พบสัญญาณ Divergence ชัดเจน (โมเมนตัมสอดคล้องราคา)',
    };
  }

  // Compute full MACD histogram series
  const e12 = emaSeries(closes, 12);
  const e26 = emaSeries(closes, 26);
  const macdLine = e12.map((v, i) => v - e26[i]);
  const sigLine = emaSeries(macdLine, 9);
  const macdHist = macdLine.map((v, i) => v - sigLine[i]);

  const start = Math.max(2, candles.length - 55);
  const swingLows: Array<{ idx: number; px: number; rsi: number; macd: number }> = [];
  const swingHighs: Array<{ idx: number; px: number; rsi: number; macd: number }> = [];

  for (let i = start; i < candles.length - 2; i++) {
    const lo = candles[i].low;
    const hi = candles[i].high;
    if (
      lo <= candles[i - 1].low &&
      lo <= candles[i - 2].low &&
      lo <= candles[i + 1].low &&
      lo <= candles[i + 2].low
    ) {
      swingLows.push({ idx: i, px: lo, rsi: rsis[i], macd: macdHist[i] });
    }
    if (
      hi >= candles[i - 1].high &&
      hi >= candles[i - 2].high &&
      hi >= candles[i + 1].high &&
      hi >= candles[i + 2].high
    ) {
      swingHighs.push({ idx: i, px: hi, rsi: rsis[i], macd: macdHist[i] });
    }
  }

  let regularBull = false;
  let regularBear = false;
  let hiddenBull = false;
  let hiddenBear = false;

  if (swingLows.length >= 2) {
    const l1 = swingLows[swingLows.length - 2];
    const l2 = swingLows[swingLows.length - 1];
    if (l2.idx - l1.idx >= 5 && l2.idx >= candles.length - 18) {
      const rsiReg = l2.px < l1.px * 0.999 && l2.rsi > l1.rsi + 2.8 && l2.rsi < 52;
      const macdReg = l2.px < l1.px * 0.999 && l2.macd > l1.macd && l1.macd < 0;
      if (rsiReg || macdReg) regularBull = true;

      // Hidden Bullish: Price makes Higher Low, Oscillator makes Lower Low (trend continuation)
      if (l2.px > l1.px * 1.001 && l2.rsi < l1.rsi - 2.5 && l2.rsi <= 54) {
        hiddenBull = true;
      }
    }
  }

  if (swingHighs.length >= 2) {
    const h1 = swingHighs[swingHighs.length - 2];
    const h2 = swingHighs[swingHighs.length - 1];
    if (h2.idx - h1.idx >= 5 && h2.idx >= candles.length - 18) {
      const rsiReg = h2.px > h1.px * 1.001 && h2.rsi < h1.rsi - 2.8 && h2.rsi > 48;
      const macdReg = h2.px > h1.px * 1.001 && h2.macd < h1.macd && h1.macd > 0;
      if (rsiReg || macdReg) regularBear = true;

      // Hidden Bearish: Price makes Lower High, Oscillator makes Higher High (downtrend continuation)
      if (h2.px < h1.px * 0.999 && h2.rsi > h1.rsi + 2.5 && h2.rsi >= 46) {
        hiddenBear = true;
      }
    }
  }

  let biasScore = 0;
  const tags: string[] = [];
  if (regularBull) {
    biasScore += 15;
    tags.push('Regular Bullish Divergence (RSI/MACD ขัดแย้งขึ้น — สัญญาณกลับตัวซื้อ)');
  }
  if (hiddenBull) {
    biasScore += 11;
    tags.push('Hidden Bullish Divergence (พักตัวจบรอบ พร้อมดันขึ้นต่อ)');
  }
  if (regularBear) {
    biasScore -= 15;
    tags.push('Regular Bearish Divergence (RSI/MACD อ่อนแรงบนยอด — เสี่ยงกลับตัวลง)');
  }
  if (hiddenBear) {
    biasScore -= 11;
    tags.push('Hidden Bearish Divergence (รีบาวด์แผ่ว พร้อมกดลงต่อตามเทรนด์)');
  }

  return {
    regularBull,
    regularBear,
    hiddenBull,
    hiddenBear,
    biasScore,
    summaryThai:
      tags.length > 0
        ? tags.join(' • ')
        : 'ยังไม่พบ Divergence ขัดแย้ง (โมเมนตัมวิ่งสอดคล้องทิศทางราคา)',
  };
}

interface FxFibonacciResult {
  impulseDirection: 'UP' | 'DOWN';
  swingLow: number;
  swingHigh: number;
  fib382: number;
  fib500: number;
  fib618: number;
  fib786: number;
  ext1272: number;
  ext1618: number;
  inGoldenPocket: boolean;
  inRetracementZone: boolean;
  zoneLabelThai: string;
  summaryThai: string;
}

/**
 * Automatic Impulse Swing Fibonacci Retracement & Extension Engine.
 */
function computeFxFibonacci(
  candles: RawCandle[],
  lookback: number,
  price: number,
  atr: number,
  fp: (v: number) => string
): FxFibonacciResult | null {
  if (candles.length < 15) return null;
  const slice = candles.slice(-Math.min(candles.length, lookback));
  let loIdx = 0;
  let hiIdx = 0;
  let swingLow = Infinity;
  let swingHigh = -Infinity;

  for (let i = 0; i < slice.length; i++) {
    if (slice[i].low < swingLow) {
      swingLow = slice[i].low;
      loIdx = i;
    }
    if (slice[i].high > swingHigh) {
      swingHigh = slice[i].high;
      hiIdx = i;
    }
  }

  const span = swingHigh - swingLow;
  if (span <= atr * 0.6 || swingLow <= 0) return null;

  // Determine chronological impulse swing: Low->High = BULL_IMPULSE pullback from high; High->Low = BEAR_IMPULSE rally from low
  const impulseDirection: 'UP' | 'DOWN' = loIdx < hiIdx ? 'UP' : 'DOWN';

  const fib382 = impulseDirection === 'UP' ? swingHigh - span * 0.382 : swingLow + span * 0.382;
  const fib500 = impulseDirection === 'UP' ? swingHigh - span * 0.5 : swingLow + span * 0.5;
  const fib618 = impulseDirection === 'UP' ? swingHigh - span * 0.618 : swingLow + span * 0.618;
  const fib786 = impulseDirection === 'UP' ? swingHigh - span * 0.786 : swingLow + span * 0.786;

  const fibMinFloor = Math.max(atr * 0.15, price * 0.05);
  const ext1272 = Math.max(
    fibMinFloor,
    impulseDirection === 'UP' ? swingLow + span * 1.272 : swingHigh - span * 1.272
  );
  const ext1618 = Math.max(
    fibMinFloor,
    impulseDirection === 'UP' ? swingLow + span * 1.618 : swingHigh - span * 1.618
  );

  const pocketLo = Math.min(fib500, fib618);
  const pocketHi = Math.max(fib500, fib618);
  const fullLo = Math.min(fib382, fib786);
  const fullHi = Math.max(fib382, fib786);

  const tol = atr * 0.35;
  const inGoldenPocket = price >= pocketLo - tol && price <= pocketHi + tol;
  const inRetracementZone = price >= fullLo - tol && price <= fullHi + tol;

  const zoneLabelThai = inGoldenPocket
    ? `Golden Pocket Fib 50–61.8% (${fp(pocketLo)}–${fp(pocketHi)})`
    : inRetracementZone
    ? `โซนพัก Fibonacci 38.2–61.8% (${fp(fib382)} / ${fp(fib618)})`
    : `เป้าหมาย Fib Extension 127.2% = ${fp(ext1272)}`;

  const summaryThai =
    impulseDirection === 'UP'
      ? `Fibonacci ขาขึ้น (${fp(swingLow)} → ${fp(swingHigh)}): ฐานรับ Golden Ratio 50%–61.8% ที่ ${fp(fib618)}–${fp(fib500)} • เป้า Extension ${fp(ext1272)}`
      : `Fibonacci ขาลง (${fp(swingHigh)} → ${fp(swingLow)}): โซนเด้งต้าน 50%–61.8% ที่ ${fp(fib500)}–${fp(fib618)} • เป้า Extension ${fp(ext1272)}`;

  return {
    impulseDirection,
    swingLow,
    swingHigh,
    fib382,
    fib500,
    fib618,
    fib786,
    ext1272,
    ext1618,
    inGoldenPocket,
    inRetracementZone,
    zoneLabelThai,
    summaryThai,
  };
}

interface FxChartPatternResult {
  patterns: Array<{ nameThai: string; direction: 'LONG' | 'SHORT' | 'NEUTRAL'; weight: number; invalidation?: number }>;
  biasScore: number;
  summaryThai: string;
}

/**
 * Geometric & Institutional Price-Action Chart Pattern Recognizer:
 * Double Top/Bottom, H&S/Inverse H&S, Bull/Bear Flag, Triangle Compression, Liquidity Sweep Pin.
 */
function detectFxChartPatterns(
  candles: RawCandle[],
  atr: number,
  price: number,
  fp: (v: number) => string
): FxChartPatternResult {
  const patterns: FxChartPatternResult['patterns'] = [];
  if (candles.length < 28) {
    return { patterns, biasScore: 0, summaryThai: 'ยังไม่เกิด Pattern โครงสร้างชัดเจน' };
  }

  const recent = candles.slice(-70);
  const n = recent.length;
  const lows: Array<{ idx: number; val: number }> = [];
  const highs: Array<{ idx: number; val: number }> = [];

  for (let i = 2; i < n - 2; i++) {
    if (
      recent[i].low <= recent[i - 1].low &&
      recent[i].low <= recent[i - 2].low &&
      recent[i].low <= recent[i + 1].low &&
      recent[i].low <= recent[i + 2].low
    ) {
      lows.push({ idx: i, val: recent[i].low });
    }
    if (
      recent[i].high >= recent[i - 1].high &&
      recent[i].high >= recent[i - 2].high &&
      recent[i].high >= recent[i + 1].high &&
      recent[i].high >= recent[i + 2].high
    ) {
      highs.push({ idx: i, val: recent[i].high });
    }
  }

  const eqTol = Math.max(atr * 0.55, price * 0.0025);

  // 1) Double Bottom (W-Bottom)
  if (lows.length >= 2) {
    const b1 = lows[lows.length - 2];
    const b2 = lows[lows.length - 1];
    if (b2.idx - b1.idx >= 6 && Math.abs(b2.val - b1.val) <= eqTol && b2.idx >= n - 22) {
      const midHigh = Math.max(...recent.slice(b1.idx, b2.idx + 1).map((c) => c.high));
      const base = Math.min(b1.val, b2.val);
      if (midHigh > base + atr * 0.9 && price >= base) {
        const brokeNeck = price > midHigh;
        patterns.push({
          nameThai: brokeNeck
            ? `Double Bottom (W-Pattern) ทะลุ Neckline ${fp(midHigh)}`
            : `Double Bottom (W-Pattern) ทดสอบฐานคู่ ${fp(base)}`,
          direction: 'LONG',
          weight: brokeNeck ? 14 : 10,
          invalidation: base,
        });
      }
    }
  }

  // 2) Double Top (M-Top)
  if (highs.length >= 2) {
    const t1 = highs[highs.length - 2];
    const t2 = highs[highs.length - 1];
    if (t2.idx - t1.idx >= 6 && Math.abs(t2.val - t1.val) <= eqTol && t2.idx >= n - 22) {
      const midLow = Math.min(...recent.slice(t1.idx, t2.idx + 1).map((c) => c.low));
      const cap = Math.max(t1.val, t2.val);
      if (cap - midLow > atr * 0.9 && price <= cap) {
        const brokeNeck = price < midLow;
        patterns.push({
          nameThai: brokeNeck
            ? `Double Top (M-Pattern) หลุด Neckline ${fp(midLow)}`
            : `Double Top (M-Pattern) ชนยอดคู่ต้าน ${fp(cap)}`,
          direction: 'SHORT',
          weight: brokeNeck ? -14 : -10,
          invalidation: cap,
        });
      }
    }
  }

  // 3) Inverse Head & Shoulders / Head & Shoulders
  if (lows.length >= 3) {
    const [ls, hd, rs] = lows.slice(-3);
    if (hd.val < ls.val - atr * 0.35 && hd.val < rs.val - atr * 0.35 && rs.idx >= n - 20) {
      patterns.push({
        nameThai: `Inverse Head & Shoulders กลับตัวขึ้นจากฐาน ${fp(hd.val)}`,
        direction: 'LONG',
        weight: 12,
        invalidation: rs.val,
      });
    }
  }
  if (highs.length >= 3) {
    const [ls, hd, rs] = highs.slice(-3);
    if (hd.val > ls.val + atr * 0.35 && hd.val > rs.val + atr * 0.35 && rs.idx >= n - 20) {
      patterns.push({
        nameThai: `Head & Shoulders กดตัวลงจากยอด ${fp(hd.val)}`,
        direction: 'SHORT',
        weight: -12,
        invalidation: rs.val,
      });
    }
  }

  // 4) Bull Flag / Bear Flag Tight Channel
  if (n >= 20) {
    const poleStart = recent[n - 18];
    const poleMid = recent[n - 8];
    const flagSlice = recent.slice(-8);
    const flagHi = Math.max(...flagSlice.map((c) => c.high));
    const flagLo = Math.min(...flagSlice.map((c) => c.low));
    const poleMove = poleMid.close - poleStart.open;
    const flagHeight = flagHi - flagLo;
    if (poleMove > atr * 2.2 && flagHeight < Math.abs(poleMove) * 0.45 && flagLo > poleStart.open + poleMove * 0.5) {
      patterns.push({
        nameThai: `Bull Flag สะสมพลังรอทะลุกรอบบน (${fp(flagHi)})`,
        direction: 'LONG',
        weight: 9,
        invalidation: flagLo,
      });
    } else if (
      poleMove < -atr * 2.2 &&
      flagHeight < Math.abs(poleMove) * 0.45 &&
      flagHi < poleStart.open + poleMove * 0.5
    ) {
      patterns.push({
        nameThai: `Bear Flag พักฐานรอทุบหลุดกรอบล่าง (${fp(flagLo)})`,
        direction: 'SHORT',
        weight: -9,
        invalidation: flagHi,
      });
    }
  }

  // 5) Liquidity Sweep / Institutional Stop-Hunt Rejection on recent 2 bars
  const lastC = recent[n - 1];
  const prevSwingLo = Math.min(...recent.slice(-22, -2).map((c) => c.low));
  const prevSwingHi = Math.max(...recent.slice(-22, -2).map((c) => c.high));
  const rng = Math.max(lastC.high - lastC.low, 1e-9);
  const lowerWick = Math.min(lastC.open, lastC.close) - lastC.low;
  const upperWick = lastC.high - Math.max(lastC.open, lastC.close);

  if (lastC.low < prevSwingLo && lastC.close > prevSwingLo && lowerWick / rng >= 0.48) {
    patterns.push({
      nameThai: `Liquidity Sweep กวาด Stop ฝั่งล่างแล้วดีดกลับปิดเหนือ ${fp(prevSwingLo)}`,
      direction: 'LONG',
      weight: 10,
      invalidation: lastC.low,
    });
  } else if (lastC.high > prevSwingHi && lastC.close < prevSwingHi && upperWick / rng >= 0.48) {
    patterns.push({
      nameThai: `Liquidity Sweep กวาด Stop ด้านบนแล้วกดปิดใต้ ${fp(prevSwingHi)}`,
      direction: 'SHORT',
      weight: -10,
      invalidation: lastC.high,
    });
  }

  // 6) Triangle Squeeze if converging without clear trend pattern
  if (patterns.length === 0 && highs.length >= 2 && lows.length >= 2) {
    const h1 = highs[highs.length - 2].val;
    const h2 = highs[highs.length - 1].val;
    const l1 = lows[lows.length - 2].val;
    const l2 = lows[lows.length - 1].val;
    if (h2 < h1 && l2 > l1) {
      patterns.push({
        nameThai: 'Symmetrical Triangle กรอบราคาบีบตัวรอเลือกทาง Breakout',
        direction: 'NEUTRAL',
        weight: 0,
      });
    }
  }

  const biasScore = clamp(
    patterns.reduce((sum, p) => sum + p.weight, 0),
    -24,
    24
  );

  return {
    patterns: patterns.slice(0, 4),
    biasScore,
    summaryThai:
      patterns.length > 0
        ? patterns.map((p) => p.nameThai).slice(0, 2).join(' • ')
        : 'โครงสร้างกำลังสร้างฐาน/กรอบราคา (รอ Pattern ชัดเจน)',
  };
}

/**
 * Currency-Pair Polarity-Aware FX & Gold Macro News Intelligence.
 * Maps USD/Fed/ECB/BOJ/BOE/Safe-Haven headlines strictly onto Base vs Quote direction!
 */
function analyzeFxMacroNews(
  news: NewsArticleItem[],
  symbol: string,
  isGoldOrSilver: boolean,
  carry: ForexMacroCarry
): { biasScore: number; catalysts: string[]; summaryThai: string } {
  const clean = symbol.toUpperCase().replace(/[^A-Z]/g, '');
  const base = clean.slice(0, 3);
  const quote = clean.slice(3, 6);
  const usdIsBase = base === 'USD';
  const usdIsQuote = quote === 'USD';

  const hawkUsdWords = ['fed hawkish', 'rate hike', 'hot inflation', 'strong jobs', 'nfp beat', 'cpi hot', 'dollar surges', 'dollar rises', 'yields rise', 'powell hawkish', 'ดอลลาร์แข็ง', 'เฟดคงดอกเบี้ย'];
  const doveUsdWords = ['rate cut', 'fed cut', 'dovish', 'cpi cools', 'weak jobs', 'dollar falls', 'dollar drops', 'yields drop', 'ดอลลาร์อ่อน', 'ลดดอกเบี้ย'];
  const goldSafeHavenWords = ['safe haven', 'geopolitical', 'central bank buy', 'gold surges', 'gold rally', 'gold hits', 'bullion rises', 'ทองคำพุ่ง', 'สินทรัพย์ปลอดภัย'];
  const goldSellWords = ['gold drops', 'gold slides', 'gold falls', 'risk-on', 'ทองคำร่วง', 'แรงเทขายทอง'];
  const jpyStrongWords = ['boj hike', 'yen surges', 'yen strengthens', 'intervention', 'เยนแข็ง'];
  const eurStrongWords = ['ecb hawkish', 'euro rises', 'eurozone beat', 'ยูโรแข็ง'];
  const gbpStrongWords = ['boe hawkish', 'pound rises', 'uk cpi', 'ปอนด์แข็ง'];

  let score = 0;
  const catalysts: string[] = [];

  for (const item of news.slice(0, 8)) {
    const title = (item.title || '').trim();
    const low = title.toLowerCase();
    if (!title) continue;

    let delta = 0;
    if (hawkUsdWords.some((w) => low.includes(w))) {
      delta += usdIsBase ? 4 : usdIsQuote ? -4 : 0;
    }
    if (doveUsdWords.some((w) => low.includes(w))) {
      delta += usdIsBase ? -4 : usdIsQuote ? 4 : 0;
    }
    if (isGoldOrSilver) {
      if (goldSafeHavenWords.some((w) => low.includes(w))) delta += 5;
      if (goldSellWords.some((w) => low.includes(w))) delta -= 5;
    }
    if (base === 'JPY' || quote === 'JPY') {
      if (jpyStrongWords.some((w) => low.includes(w))) delta += base === 'JPY' ? 4 : -4;
    }
    if (base === 'EUR' || quote === 'EUR') {
      if (eurStrongWords.some((w) => low.includes(w))) delta += base === 'EUR' ? 4 : -4;
    }
    if (base === 'GBP' || quote === 'GBP') {
      if (gbpStrongWords.some((w) => low.includes(w))) delta += base === 'GBP' ? 4 : -4;
    }

    // General sentiment fallback if currency keywords weren't matched
    if (delta === 0 && !isGoldOrSilver) {
      if (/\b(rally|surge|gain|jump|rebound|แข็งค่า)\b/i.test(title) && low.includes(base.toLowerCase())) delta += 3;
      if (/\b(drop|fall|slump|weak|pressure|อ่อนค่า)\b/i.test(title) && low.includes(base.toLowerCase())) delta -= 3;
    }

    score = clamp(score + delta, -14, 14);
    if (catalysts.length < 3) catalysts.push(title);
  }

  if (catalysts.length === 0) {
    catalysts.push(
      isGoldOrSilver
        ? `ติดตามดอกเบี้ยสหรัฐ (${carry.quoteRate.toFixed(2)}%) ค่าเงินดอลลาร์ และกระแสสินทรัพย์ปลอดภัย`
        : carry.noteThai
    );
  }

  const summaryThai =
    score >= 4
      ? `ข่าวเศรษฐกิจ/นโยบายการเงินหนุนทิศทาง ${base} แข็งค่าเทียบ ${quote}`
      : score <= -4
      ? `ข่าวเศรษฐกิจ/นโยบายการเงินกดดันให้ ${base} อ่อนค่าเทียบ ${quote}`
      : `ข่าวตลาดเป็นกลาง — น้ำหนักหลักอยู่ที่เทคนิค, Carry Rate (${carry.rateDiff >= 0 ? '+' : ''}${carry.rateDiff.toFixed(2)}%) และสภาพคล่อง`;

  return { biasScore: score, catalysts, summaryThai };
}

/**
 * Two-Way Walk-Forward Backtest (LONG + SHORT) calibrated for Leveraged FX & Gold.
 * Enforces strict ATR stop buffer (preventing spread/wick sweeps) and >= 1.85R profit targets.
 */
export function runForexTwoWayBacktest(
  candles: RawCandle[],
  mode: TradeHorizon
): {
  trades: number;
  winRatePct: number;
  expectancyR: number;
  longTrades: number;
  shortTrades: number;
} | null {
  const n = candles.length;
  const minBars = mode === 'LONG' ? 105 : 60;
  if (n < minBars) return null;

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const e8 = emaSeries(closes, 8);
  const e21 = emaSeries(closes, 21);
  const e50 = emaSeries(closes, 50);
  const rsis = computeRsi(closes, 14);
  const atrs = computeAtrSeries(highs, lows, closes, 14);

  const slMult = mode === 'SHORT' ? 1.45 : mode === 'MEDIUM' ? 1.75 : 2.35;
  const tpMult = mode === 'SHORT' ? 2.75 : mode === 'MEDIUM' ? 3.5 : 4.7;
  const maxHold = mode === 'SHORT' ? 12 : mode === 'MEDIUM' ? 26 : 55;

  let wins = 0;
  let totalR = 0;
  let trades = 0;
  let longTrades = 0;
  let shortTrades = 0;
  let i = mode === 'LONG' ? 58 : 50;

  while (i < n - Math.min(12, Math.floor(maxHold / 2))) {
    const p = closes[i];
    const atr = Math.max(atrs[i], p * 0.0025);
    let side: 'LONG' | 'SHORT' | null = null;

    if (mode === 'SHORT') {
      const bullPullback =
        e8[i] > e21[i] && p >= e21[i] - atr * 0.45 && p <= e8[i] + atr * 0.55 && rsis[i] <= 62 && rsis[i] >= 36;
      const bearRally =
        e8[i] < e21[i] && p <= e21[i] + atr * 0.45 && p >= e8[i] - atr * 0.55 && rsis[i] >= 38 && rsis[i] <= 64;
      const bullFade = rsis[i] >= 74 && closes[i] < candles[i].open;
      const bearFade = rsis[i] <= 26 && closes[i] > candles[i].open;
      if (bullPullback || bearFade) side = 'LONG';
      else if (bearRally || bullFade) side = 'SHORT';
    } else if (mode === 'MEDIUM') {
      const bullTrend = p >= e50[i] * 0.992 && e21[i] > e50[i] && p <= e21[i] + atr * 0.85 && rsis[i] <= 60;
      const bearTrend = p <= e50[i] * 1.008 && e21[i] < e50[i] && p >= e21[i] - atr * 0.85 && rsis[i] >= 40;
      if (bullTrend) side = 'LONG';
      else if (bearTrend) side = 'SHORT';
    } else {
      const macroSlice = closes.slice(Math.max(0, i - 100), i + 1);
      const smaMacro = macroSlice.reduce((a, b) => a + b, 0) / macroSlice.length;
      if (p > smaMacro * 1.002 && e21[i] > e50[i] && rsis[i] >= 42 && rsis[i] <= 58) side = 'LONG';
      else if (p < smaMacro * 0.998 && e21[i] < e50[i] && rsis[i] <= 58 && rsis[i] >= 42) side = 'SHORT';
    }

    if (side) {
      const sl = side === 'LONG' ? p - atr * slMult : p + atr * slMult;
      const tp = side === 'LONG' ? p + atr * tpMult : p - atr * tpMult;
      const risk = Math.max(Math.abs(p - sl), 1e-6);
      let outcomeR: number | null = null;
      let exitBar = i + 1;

      for (let j = i + 1; j < Math.min(n, i + maxHold); j++) {
        exitBar = j;
        if (side === 'LONG') {
          if (lows[j] <= sl) {
            outcomeR = -1.0;
            break;
          }
          if (highs[j] >= tp) {
            outcomeR = (tp - p) / risk;
            break;
          }
        } else {
          if (highs[j] >= sl) {
            outcomeR = -1.0;
            break;
          }
          if (lows[j] <= tp) {
            outcomeR = (p - tp) / risk;
            break;
          }
        }
      }
      if (outcomeR === null) {
        outcomeR = side === 'LONG' ? (closes[exitBar] - p) / risk : (p - closes[exitBar]) / risk;
      }

      trades += 1;
      if (side === 'LONG') longTrades += 1;
      else shortTrades += 1;
      if (outcomeR > 0) wins += 1;
      totalR += outcomeR;
      i = exitBar + (mode === 'SHORT' ? 1 : 2);
    } else {
      i += 1;
    }
  }

  if (trades < 3) return null;
  return {
    trades,
    winRatePct: Math.round((wins / trades) * 100),
    expectancyR: Number((totalR / trades).toFixed(2)),
    longTrades,
    shortTrades,
  };
}

interface FxSmcAndShockAnalysis {
  structureTag: 'BOS_BULL' | 'BOS_BEAR' | 'CHOCH_BULL' | 'CHOCH_BEAR' | 'RANGE';
  demandZone: [number, number] | null;
  supplyZone: [number, number] | null;
  bullishOB: [number, number] | null;
  bearishOB: [number, number] | null;
  fvgZone: [number, number] | null;
  fvgDirection: 'BULLISH' | 'BEARISH' | null;
  biasScore: number;
  isSuddenShock: boolean;
  shockAlertThai: string | undefined;
  smcThai: string;
}

/**
 * Smart Money Concepts (Order Block, FVG, Demand/Supply, BOS/CHoCH) + Sudden Shock Flash Guard.
 */
function analyzeFxSmcAndShock(
  candles: RawCandle[],
  atr: number,
  price: number,
  fp: (v: number) => string,
  atrExpansionRatio: number,
  rPx: (v: number) => number
): FxSmcAndShockAnalysis {
  if (candles.length < 15 || atr <= 0) {
    return {
      structureTag: 'RANGE',
      demandZone: null,
      supplyZone: null,
      bullishOB: null,
      bearishOB: null,
      fvgZone: null,
      fvgDirection: null,
      biasScore: 0,
      isSuddenShock: atrExpansionRatio >= 2.15,
      shockAlertThai:
        atrExpansionRatio >= 2.15
          ? `Alert ตลาดผันผวนฉับพลัน (ATR ${atrExpansionRatio.toFixed(1)}x) — จำกัดขนาด Lot และห้ามไล่ราคา`
          : undefined,
      smcThai: 'โครงสร้าง SMC กำลังสะสมสภาพคล่องในกรอบ',
    };
  }

  const slice = candles.slice(-50);
  const n = slice.length;

  // 1) Order Blocks: last opposite candle right before a >= 1.15*ATR impulsive displacement move
  let bullishOB: [number, number] | null = null;
  let bearishOB: [number, number] | null = null;

  for (let i = n - 2; i >= 2; i--) {
    const prev = slice[i - 1];
    const imp = slice[i];
    const body = Math.abs(imp.close - imp.open);
    const prevBear = prev.close < prev.open;
    const prevBull = prev.close > prev.open;

    if (!bullishOB && prevBear && imp.close > imp.open && body >= atr * 1.15 && imp.close > prev.high) {
      const lo = rPx(prev.low);
      const hi = rPx(Math.max(prev.open, prev.high));
      // Valid unmitigated or currently reactive demand OB near/below price
      if (lo <= price + atr * 0.45 && hi >= price - atr * 4.5) {
        bullishOB = [lo, hi];
      }
    }

    if (!bearishOB && prevBull && imp.close < imp.open && body >= atr * 1.15 && imp.close < prev.low) {
      const lo = rPx(Math.min(prev.open, prev.low));
      const hi = rPx(prev.high);
      if (hi >= price - atr * 0.45 && lo <= price + atr * 4.5) {
        bearishOB = [lo, hi];
      }
    }

    if (bullishOB && bearishOB) break;
  }

  // 2) Fair Value Gap (FVG): 3-bar inefficiency
  let fvgZone: [number, number] | null = null;
  let fvgDirection: 'BULLISH' | 'BEARISH' | null = null;
  for (let i = n - 1; i >= 2; i--) {
    const c0 = slice[i - 2];
    const c2 = slice[i];
    if (c2.low > c0.high + atr * 0.12 && c0.high <= price + atr * 2.5) {
      fvgZone = [rPx(c0.high), rPx(c2.low)];
      fvgDirection = 'BULLISH';
      break;
    }
    if (c2.high < c0.low - atr * 0.12 && c0.low >= price - atr * 2.5) {
      fvgZone = [rPx(c2.high), rPx(c0.low)];
      fvgDirection = 'BEARISH';
      break;
    }
  }

  // 3) Demand & Supply Zones anchored to recent swing pivots + OBs
  const swingLows: number[] = [];
  const swingHighs: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    if (slice[i].low <= slice[i - 1].low && slice[i].low <= slice[i + 1].low) {
      swingLows.push(slice[i].low);
    }
    if (slice[i].high >= slice[i - 1].high && slice[i].high >= slice[i + 1].high) {
      swingHighs.push(slice[i].high);
    }
  }

  const nearSwingLow =
    swingLows.filter((v) => v <= price + atr * 0.25).sort((a, b) => b - a)[0] ??
    Math.min(...slice.slice(-20).map((c) => c.low));
  const nearSwingHigh =
    swingHighs.filter((v) => v >= price - atr * 0.25).sort((a, b) => a - b)[0] ??
    Math.max(...slice.slice(-20).map((c) => c.high));

  const demandZone: [number, number] = bullishOB
    ? bullishOB
    : [rPx(Math.max(1e-6, nearSwingLow - atr * 0.12)), rPx(nearSwingLow + atr * 0.35)];
  const supplyZone: [number, number] = bearishOB
    ? bearishOB
    : [rPx(Math.max(1e-6, nearSwingHigh - atr * 0.35)), rPx(nearSwingHigh + atr * 0.12)];

  // 4) BOS / CHoCH Detection
  const prevHigh = swingHighs.length >= 2 ? swingHighs[swingHighs.length - 2] : nearSwingHigh;
  const lastHigh = swingHighs.length >= 1 ? swingHighs[swingHighs.length - 1] : nearSwingHigh;
  const prevLow = swingLows.length >= 2 ? swingLows[swingLows.length - 2] : nearSwingLow;
  const lastLow = swingLows.length >= 1 ? swingLows[swingLows.length - 1] : nearSwingLow;

  let structureTag: FxSmcAndShockAnalysis['structureTag'] = 'RANGE';
  if (price > lastHigh && lastLow >= prevLow * 0.999) {
    structureTag = 'BOS_BULL';
  } else if (price < lastLow && lastHigh <= prevHigh * 1.001) {
    structureTag = 'BOS_BEAR';
  } else if (price > lastHigh && lastLow < prevLow) {
    structureTag = 'CHOCH_BULL';
  } else if (price < lastLow && lastHigh > prevHigh) {
    structureTag = 'CHOCH_BEAR';
  } else if (price > prevHigh && price > slice[0].close) {
    structureTag = 'BOS_BULL';
  } else if (price < prevLow && price < slice[0].close) {
    structureTag = 'BOS_BEAR';
  }

  // 5) Sudden Shock Circuit Breaker (Flash candle >= 2.45 ATR range or >= 1.95 ATR body, or ATR expansion >= 2.15x)
  const recent3 = slice.slice(-3);
  let maxRangeRatio = 0;
  let maxBodyRatio = 0;
  let shockDir: 'UP' | 'DOWN' | null = null;
  for (const c of recent3) {
    const rng = (c.high - c.low) / atr;
    const bdy = Math.abs(c.close - c.open) / atr;
    if (rng > maxRangeRatio) {
      maxRangeRatio = rng;
      shockDir = c.close >= c.open ? 'UP' : 'DOWN';
    }
    if (bdy > maxBodyRatio) maxBodyRatio = bdy;
  }

  const isSuddenShock = maxRangeRatio >= 2.45 || maxBodyRatio >= 1.95 || atrExpansionRatio >= 2.15;
  const shockAlertThai = isSuddenShock
    ? `⚠️ Sudden Shock Guard: พบแท่งราคากระชากฉับพลัน ${maxRangeRatio.toFixed(1)}x ATR (${
        shockDir === 'DOWN' ? 'แรงเทขายกระแทก' : 'แรงซื้อพุ่งแรง'
      }) — สั่งเปลี่ยนเป็นรอย่อ/เด้งและขยายระยะกันไส้ SL`
    : undefined;

  let biasScore = 0;
  if (structureTag === 'BOS_BULL') biasScore += 8;
  else if (structureTag === 'CHOCH_BULL') biasScore += 10;
  else if (structureTag === 'BOS_BEAR') biasScore -= 8;
  else if (structureTag === 'CHOCH_BEAR') biasScore -= 10;

  if (price >= demandZone[0] - atr * 0.25 && price <= demandZone[1] + atr * 0.35) biasScore += 6;
  if (price >= supplyZone[0] - atr * 0.35 && price <= supplyZone[1] + atr * 0.25) biasScore -= 6;
  if (fvgDirection === 'BULLISH') biasScore += 4;
  else if (fvgDirection === 'BEARISH') biasScore -= 4;

  const structWord =
    structureTag === 'BOS_BULL'
      ? 'BOS ขาขึ้น (ทำ High ใหม่)'
      : structureTag === 'CHOCH_BULL'
      ? 'CHoCH กลับตัวเป็นขาขึ้น'
      : structureTag === 'BOS_BEAR'
      ? 'BOS ขาลง (หลุด Low เดิม)'
      : structureTag === 'CHOCH_BEAR'
      ? 'CHoCH กลับตัวเป็นขาลง'
      : 'สะสมกรอบ SMC Range';

  const parts = [
    structWord,
    `Demand ${fp(demandZone[0])}–${fp(demandZone[1])}`,
    `Supply ${fp(supplyZone[0])}–${fp(supplyZone[1])}`,
  ];
  if (bullishOB) parts.push(`Bull OB ${fp(bullishOB[0])}–${fp(bullishOB[1])}`);
  if (bearishOB) parts.push(`Bear OB ${fp(bearishOB[0])}–${fp(bearishOB[1])}`);
  if (fvgZone) parts.push(`FVG (${fvgDirection === 'BULLISH' ? 'รับ' : 'ต้าน'}) ${fp(fvgZone[0])}–${fp(fvgZone[1])}`);

  return {
    structureTag,
    demandZone,
    supplyZone,
    bullishOB,
    bearishOB,
    fvgZone,
    fvgDirection,
    biasScore,
    isSuddenShock,
    shockAlertThai,
    smcThai: parts.join(' • '),
  };
}

/**
 * Independent 6-Point FX Plan Auditor ("ตัวรีเช็คแผน AI"):
 * Double-checks every directional plan for Geometry Order, Stop-Hunt Immunity,
 * >= 3 Independent Confluence Pillars, Positive Expectancy EV, Anti-Chase Distance, and Market Liquidity.
 */
function auditAndRefineForexPlan(params: {
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  candidateAction: SignalAction;
  price: number;
  eLo: number;
  eHi: number;
  limitZoneLo?: number;
  limitZoneHi?: number;
  structuralBarrier?: number;
  slV: number;
  tp1V: number;
  tp2V: number;
  safeAtr: number;
  minFloor: number;
  minTick: number;
  ema21: number;
  fib: FxFibonacciResult | null;
  patternInvalidation: number | null;
  confluenceCount: number;
  backtestWinRatePct: number | null;
  backtestEvR: number | null;
  backtestTrades: number;
  isMarketClosed: boolean;
  isVolShock: boolean;
  isSuddenShock: boolean;
  isPureChop: boolean;
  isOverextended: boolean;
  isIntoWall?: boolean;
  wallNoteThai?: string;
  rPx: (v: number) => number;
}): {
  action: SignalAction;
  eLo: number;
  eHi: number;
  slV: number;
  tp1V: number;
  tp2V: number;
  rr: number;
  planAudit: NonNullable<TimeframeTradePlan['planAudit']>;
} {
  let action: SignalAction = params.direction === 'NEUTRAL' ? 'EXIT' : params.candidateAction;
  let { eLo, eHi, slV, tp1V, tp2V } = params;
  const {
    direction,
    price,
    safeAtr,
    minFloor,
    minTick,
    fib,
    patternInvalidation,
    confluenceCount,
    structuralBarrier,
    rPx,
  } = params;
  const checks: Array<{ label: string; passed: boolean; noteThai: string }> = [];
  let refined = false;

  // 1) Geometry & Structural Order Guard
  eLo = rPx(Math.max(minFloor, Math.min(eLo, eHi)));
  eHi = rPx(Math.max(eLo + minTick, Math.max(eLo, eHi)));
  let entryRef = action === 'ENTRY' ? price : (eLo + eHi) / 2;

  const syncSlAndTpForEntry = () => {
    entryRef = action === 'ENTRY' ? price : (eLo + eHi) / 2;
    if (direction === 'SHORT') {
      const minSl = eHi + safeAtr * 1.25;
      const maxReasonableSl = eHi + safeAtr * 2.85;
      if (slV < minSl) {
        slV = rPx(eHi + safeAtr * 1.45);
        refined = true;
      }
      if (
        fib &&
        fib.impulseDirection === 'DOWN' &&
        fib.fib786 > eHi &&
        fib.fib786 <= maxReasonableSl &&
        slV < fib.fib786 + safeAtr * 0.2
      ) {
        slV = rPx(fib.fib786 + safeAtr * 0.25);
        refined = true;
      }
      if (
        patternInvalidation &&
        patternInvalidation > eHi &&
        patternInvalidation <= maxReasonableSl &&
        slV < patternInvalidation + safeAtr * 0.2
      ) {
        slV = rPx(patternInvalidation + safeAtr * 0.25);
        refined = true;
      }
      if (slV > maxReasonableSl) {
        slV = rPx(eHi + safeAtr * 2.15);
        refined = true;
      }
      const riskD = Math.max(minTick, slV - entryRef);
      const intactBarrier =
        structuralBarrier && structuralBarrier > minFloor && structuralBarrier < entryRef - riskD * 1.55
          ? structuralBarrier
          : 0;
      const idealTp1 = intactBarrier > 0 ? Math.max(intactBarrier, entryRef - riskD * 2.35) : entryRef - riskD * 1.9;
      if (tp1V >= entryRef - riskD * 1.45 || (intactBarrier > 0 && tp1V < intactBarrier - riskD * 1.4)) {
        tp1V = rPx(Math.max(minFloor, idealTp1));
        refined = true;
      }
      if (tp2V >= tp1V - safeAtr * 0.45) {
        tp2V = rPx(Math.max(minFloor, tp1V - riskD * 0.85));
      }
    } else if (direction === 'LONG') {
      const maxSl = eLo - safeAtr * 1.25;
      const minReasonableSl = Math.max(minFloor, eLo - safeAtr * 2.85);
      if (slV > maxSl) {
        slV = rPx(Math.max(minFloor, eLo - safeAtr * 1.45));
        refined = true;
      }
      if (
        fib &&
        fib.impulseDirection === 'UP' &&
        fib.fib786 < eLo &&
        fib.fib786 >= minReasonableSl &&
        slV > fib.fib786 - safeAtr * 0.2
      ) {
        slV = rPx(Math.max(minFloor, fib.fib786 - safeAtr * 0.25));
        refined = true;
      }
      if (
        patternInvalidation &&
        patternInvalidation < eLo &&
        patternInvalidation >= minReasonableSl &&
        slV > patternInvalidation - safeAtr * 0.2
      ) {
        slV = rPx(Math.max(minFloor, patternInvalidation - safeAtr * 0.25));
        refined = true;
      }
      if (slV < minReasonableSl) {
        slV = rPx(Math.max(minFloor, eLo - safeAtr * 2.15));
        refined = true;
      }
      const riskD = Math.max(minTick, entryRef - slV);
      const intactBarrier =
        structuralBarrier && structuralBarrier > entryRef + riskD * 1.55 ? structuralBarrier : 0;
      const idealTp1 = intactBarrier > 0 ? Math.min(intactBarrier, entryRef + riskD * 2.35) : entryRef + riskD * 1.9;
      if (tp1V <= entryRef + riskD * 1.45 || (intactBarrier > 0 && tp1V > intactBarrier + riskD * 1.4)) {
        tp1V = rPx(idealTp1);
        refined = true;
      }
      if (tp2V <= tp1V + safeAtr * 0.45) {
        tp2V = rPx(tp1V + riskD * 0.85);
      }
    }
  };

  syncSlAndTpForEntry();

  const orderOk =
    direction === 'SHORT'
      ? tp2V < tp1V && tp1V < entryRef && eHi < slV
      : direction === 'LONG'
      ? slV < eLo && entryRef < tp1V && tp1V < tp2V
      : true;
  checks.push({
    label: 'โครงสร้าง SL / Entry / TP',
    passed: orderOk,
    noteThai: orderOk ? 'ลำดับราคาถูกต้องตามทิศทาง' : 'ความเสี่ยงสูงกว่าเกณฑ์',
  });

  // 2) Stop-Hunt / ATR Cushion Check
  const slDist = Math.abs(entryRef - slV);
  const slImmunityOk = slDist >= safeAtr * 1.2;
  checks.push({
    label: 'กันไส้เทียน (Stop-Hunt Cushion)',
    passed: slImmunityOk,
    noteThai: slImmunityOk ? `SL กว้างพอ (${(slDist / safeAtr).toFixed(2)}x ATR)` : 'SL แคบเกินไป เสี่ยงโดนกวาด',
  });

  // 3) Multi-Factor Confluence >= 3 Check
  const confluenceOk = confluenceCount >= 3;
  if (action === 'ENTRY' && !confluenceOk) {
    action = 'WAIT';
    refined = true;
  }
  checks.push({
    label: 'สัญญาณยืนยันร่วม (Confluence)',
    passed: confluenceOk,
    noteThai: `ยืนยันร่วม ${confluenceCount} ปัจจัย (${confluenceOk ? 'ผ่าน ≥3 ปัจจัย' : 'ยังไม่ครบ 3 ปัจจัย'})`,
  });

  // 4) R:R >= 1.80x & Mathematical Expectancy Check
  entryRef = action === 'ENTRY' ? price : (eLo + eHi) / 2;
  const finalRisk = Math.max(minTick, Math.abs(entryRef - slV));
  const finalReward = Math.max(0, Math.abs(tp1V - entryRef));
  const rr = Number(clamp(finalReward / finalRisk, 0.2, 6.5).toFixed(2));
  const pWinEst = params.backtestWinRatePct
    ? clamp(params.backtestWinRatePct / 100, 0.28, 0.72)
    : clamp(0.38 + confluenceCount * 0.045, 0.38, 0.64);
  const estimatedEvR = Number(
    (
      params.backtestEvR !== null && params.backtestTrades >= 6
        ? params.backtestEvR * 0.55 + (pWinEst * rr - (1 - pWinEst)) * 0.45
        : pWinEst * rr - (1 - pWinEst)
    ).toFixed(2)
  );
  const evOk = rr >= 1.8 && estimatedEvR > 0.02;
  if (action === 'ENTRY' && !evOk) {
    action = 'WAIT';
    refined = true;
  }
  checks.push({
    label: 'ความคุ้มค่า R:R & EV',
    passed: evOk,
    noteThai: `R:R ${rr}x • Expectancy ${estimatedEvR >= 0 ? '+' : ''}${estimatedEvR}R`,
  });

  // 5) Anti-Chase & Support/Resistance Wall Check
  const emaDistAtr = safeAtr > 0 ? Math.abs(price - params.ema21) / safeAtr : 0;
  const noChaseOk = !params.isOverextended && !params.isIntoWall && emaDistAtr <= 1.95;
  if (action === 'ENTRY' && !noChaseOk) {
    action = 'WAIT';
    refined = true;
  }
  checks.push({
    label: 'จังหวะเข้าไม่ไล่ราคา (Anti-Chase)',
    passed: noChaseOk,
    noteThai: params.isIntoWall
      ? params.wallNoteThai || 'ราคาชนแนวรับ/แนวต้านสำคัญ — ห้ามไล่สวน รอ Limit โซนได้เปรียบ'
      : noChaseOk
      ? 'ใกล้จุดเข้าได้เปรียบ (EMA21 / Fib / Zone)'
      : 'ราคาวิ่งห่างเส้น EMA21 มากไป — รอ Limit',
  });

  // 6) Market Session, Sudden Shock & Regime Liquidity Check
  const marketOk = !params.isMarketClosed && !params.isVolShock && !params.isSuddenShock && !params.isPureChop;
  if (!marketOk && action === 'ENTRY') {
    action = params.isMarketClosed ? 'EXIT' : 'WAIT';
    refined = true;
  }
  checks.push({
    label: 'สภาพคล่อง & วอลุ่มตลาด',
    passed: marketOk,
    noteThai: params.isMarketClosed
      ? 'ตลาดปิดสุดสัปดาห์'
      : params.isSuddenShock
      ? 'พบแรงกระชากฉับพลัน (Sudden Shock Guard) — บังคับรอ Limit'
      : params.isVolShock
      ? 'ATR พุ่งแรงผิดปกติ'
      : params.isPureChop
      ? 'ตลาดแกว่ง Sideways ไร้ทิศทาง'
      : 'ตลาดเปิดพร้อมสภาพคล่องปกติ',
  });

  // Post-downgrade Geometry & Limit-Zone Synchronization (if Steps 3-6 shifted ENTRY -> WAIT)
  if (action === 'WAIT' && params.limitZoneLo && params.limitZoneHi) {
    const needsLimitShift =
      (direction === 'SHORT' && eLo <= price + minTick) ||
      (direction === 'LONG' && eHi >= price - minTick);
    if (needsLimitShift) {
      eLo = rPx(Math.max(minFloor, Math.min(params.limitZoneLo, params.limitZoneHi)));
      eHi = rPx(Math.max(eLo + minTick, Math.max(params.limitZoneLo, params.limitZoneHi)));
      slV = rPx(
        direction === 'SHORT'
          ? eHi + safeAtr * 1.55
          : Math.max(minFloor, eLo - safeAtr * 1.55)
      );
      refined = true;
    }
  }
  syncSlAndTpForEntry();
  const finalEntryRef = action === 'ENTRY' ? price : (eLo + eHi) / 2;
  const finalRr = Number(
    clamp(Math.max(0, Math.abs(tp1V - finalEntryRef)) / Math.max(minTick, Math.abs(finalEntryRef - slV)), 0.2, 6.5).toFixed(2)
  );

  const passedCount = checks.filter((c) => c.passed).length;
  const status: NonNullable<TimeframeTradePlan['planAudit']>['status'] =
    action === 'EXIT' ? 'BLOCKED' : refined ? 'REFINED' : 'APPROVED';

  const summaryThai =
    status === 'APPROVED'
      ? `Plan Auditor ✓ ผ่าน ${passedCount}/6 เกณฑ์ • คอนเฟิร์ม ${confluenceCount} สัญญาณร่วม (EV +${estimatedEvR}R)`
      : status === 'REFINED'
      ? `Plan Auditor ✎ ปรับแผนให้ปลอดภัย (${passedCount}/6 เกณฑ์ • ปรับระยะ SL/Limit ป้องกันไล่ราคา)`
      : `Plan Auditor ⛔ ระงับการเทรด (${passedCount}/6 เกณฑ์ • รักษาทุนเป็นเงินสด)`;

  return {
    action,
    eLo,
    eHi,
    slV,
    tp1V,
    tp2V,
    rr: finalRr,
    planAudit: {
      status,
      passedCount,
      totalCount: checks.length,
      confluenceCount,
      estimatedEvR,
      summaryThai,
      checks,
    },
  };
}

/**
 * 100% Isolated Leveraged Forex & Spot Metals Institutional AI Engine.
 * Integrates: Multi-Period EMA (8/21/50/200), Regular & Hidden Divergence (RSI/MACD),
 * Auto Impulse Fibonacci Retracement & Extensions, Geometric Chart Patterns,
 * Currency-Weighted FX News Intelligence, Central Bank Carry, and the 6-Point Plan Auditor.
 */
export function runDedicatedForexAIAnalyst(payload: {
  item: UniverseAssetItem;
  candles: RawCandle[];
  news: NewsArticleItem[];
  holders: InstitutionalReport;
  marketSnapshot?: MarketDetailSnapshot | null;
}): AIAnalysisReport {
  const { item, news = [] } = payload;
  const rawCandles = payload.candles || [];
  const symbol = (item.symbol || 'EURUSD').toUpperCase();
  const category = item.category || 'FOREX';
  const isGoldOrSilver = symbol.includes('XAU') || symbol.includes('XAG');
  const isJpy = symbol.endsWith('JPY');
  const isForexCat = category === 'FOREX';
  const displaySym =
    isForexCat && symbol.length === 6 ? `${symbol.slice(0, 3)}/${symbol.slice(3)}` : symbol;
  const name = item.name || displaySym;
  const currency = item.currency || 'USD';

  let price = safeNum(item.price, 0) || 0;
  const pxDec = getAssetPriceDecimals({
    category: isForexCat ? 'FOREX' : 'GOLD',
    symbol,
    price,
    priceDecimals: typeof item.priceDecimals === 'number' ? item.priceDecimals : undefined,
  });
  const isFineFX = pxDec >= 3;
  const minFloor = pxDec >= 5 ? 0.0001 : pxDec === 3 ? 0.005 : isGoldOrSilver ? 1 : 0.05;
  const minTick = pxDec >= 5 ? 0.0001 : pxDec === 3 ? 0.001 : 0.01;
  const fp = (v: number) => fmtPrice(v, currency, category, symbol, pxDec);
  const rPx = (v: number) => Number(v.toFixed(pxDec));

  const changePct = safeNum(item.changePercent, 0) || 0;
  const sig = item.signal;

  // Sanitize candles & drop duplicate trailing flat bars
  const candles: RawCandle[] = [];
  for (const c of rawCandles) {
    const cl = safeNum(c.close);
    if (cl === null || cl <= 0) continue;
    const op = safeNum(c.open, cl) || cl;
    const hi = safeNum(c.high, Math.max(op, cl)) || Math.max(op, cl);
    const lo = safeNum(c.low, Math.min(op, cl)) || Math.min(op, cl);
    const vol = safeNum(c.volume, 0) || 0;
    candles.push({
      time: c.time || 0,
      dateStr: c.dateStr || '',
      open: op,
      high: hi,
      low: lo,
      close: cl,
      volume: vol,
    });
  }

  while (candles.length >= 2) {
    const lastC = candles[candles.length - 1];
    const prevC = candles[candles.length - 2];
    const isFlat =
      Math.abs(lastC.high - lastC.low) < 1e-9 && Math.abs(lastC.open - lastC.close) < 1e-9;
    const sameAsPrev = Math.abs(lastC.close - prevC.close) < 1e-9;
    if (isFlat && sameAsPrev && lastC.volume === 0) candles.pop();
    else break;
  }

  if (price <= 0 && candles.length > 0) {
    price = candles[candles.length - 1].close;
  } else if (price > 0 && candles.length > 0) {
    const lastC = candles[candles.length - 1];
    if (Math.abs(lastC.close - price) > 1e-6) {
      lastC.close = price;
      if (price > lastC.high) lastC.high = price;
      if (price < lastC.low) lastC.low = price;
    }
  }

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const hasCandles = closes.length >= 20;

  let rsi14 = sig?.rsi14 || 50;
  let stochRsi = 50;
  let macdH = sig?.macdHistogram || 0;
  let macdPrevH = macdH;
  let atr14 = sig?.atr14 || price * (isFineFX ? 0.005 : 0.011);
  let atrExpansionRatio = 1.0;
  let adxData = { adx: 20, plusDi: 20, minusDi: 20 };
  let chop14 = 50;
  let effRatio14 = 0.35;
  let vwap20: number | null = null;
  let zShort = 0;
  let zMed = 0;
  let zLong = 0;
  let slope20 = 0;
  let high20 = price * 1.015;
  let low20 = price * 0.985;
  let annVol = 14;
  let bbUpper = price * 1.01;
  let bbLower = price * 0.99;
  let bbWidth = 2;
  let rsis: number[] = closes.map(() => rsi14);

  if (hasCandles) {
    rsis = computeRsi(closes, 14);
    rsi14 = rsis[rsis.length - 1];
    stochRsi = computeStochRsi(rsis, 14);
    [, , macdH, macdPrevH] = computeMacd(closes);
    [bbUpper, , bbLower, , bbWidth] = computeBollinger(closes, 20);
    const atrArr = computeAtrSeries(highs, lows, closes, 14);
    atr14 = atrArr[atrArr.length - 1] || atr14;
    if (atrArr.length >= 25) {
      const sortedAtrs = [...atrArr.slice(-45, -1)].sort((a, b) => a - b);
      const medAtr = sortedAtrs[Math.floor(sortedAtrs.length / 2)] || atr14;
      atrExpansionRatio = medAtr > 1e-9 ? atr14 / medAtr : 1.0;
    }

    adxData = computeAdx(highs, lows, closes, 14);
    chop14 = computeChoppiness(highs, lows, closes, 14);
    effRatio14 = computeEfficiencyRatio(closes, 14);
    vwap20 = computeRollingVwap(candles, 20);
    zShort = computeRollingZScore(closes, 10);
    zMed = computeRollingZScore(closes, 40);
    zLong = computeRollingZScore(closes, Math.min(200, closes.length));
    [slope20] = linearRegressionSlopeR2(closes.slice(-20));

    high20 = Math.max(...highs.slice(-20));
    low20 = Math.min(...lows.slice(-20));

    const rets: number[] = [];
    for (let i = Math.max(1, closes.length - 30); i < closes.length; i++) {
      if (closes[i - 1] > 0) rets.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
    if (rets.length >= 2) {
      const meanR = rets.reduce((a, b) => a + b, 0) / rets.length;
      const variance = rets.reduce((acc, r) => acc + (r - meanR) * (r - meanR), 0) / rets.length;
      annVol = Math.sqrt(variance) * Math.sqrt(252) * 100;
    }
  }

  const barStepSec =
    candles.length >= 10 && candles[candles.length - 1].time > candles[candles.length - 10].time
      ? (candles[candles.length - 1].time - candles[candles.length - 10].time) / 9
      : 86400;
  const fxAtrFloorRatio =
    barStepSec <= 1800
      ? isFineFX
        ? 0.00055
        : 0.00095
      : barStepSec <= 5400
      ? isFineFX
        ? 0.00105
        : 0.0018
      : barStepSec <= 21600
      ? isFineFX
        ? 0.0021
        : 0.0035
      : isFineFX
      ? 0.0045
      : 0.0068;
  const safeAtr = Math.max(atr14, price * fxAtrFloorRatio);

  // Core Pillars: EMA System + Divergences + Fibonacci + Chart Patterns + Structural Swings + FX Macro News
  const emaSys = analyzeFxEmaSystem(
    closes,
    safeAtr,
    price,
    fp,
    sig?.ema20,
    sig?.ema50,
    sig?.sma200
  );
  const divRes = detectFxDivergences(candles, closes, rsis);
  const fibShort = computeFxFibonacci(candles, 38, price, safeAtr, fp);
  const fibMed = computeFxFibonacci(candles, 85, price, safeAtr, fp);
  const fibLong = computeFxFibonacci(candles, 165, price, safeAtr, fp);
  const patRes = detectFxChartPatterns(candles, safeAtr, price, fp);
  const smcRes = analyzeFxSmcAndShock(candles, safeAtr, price, fp, atrExpansionRatio, rPx);
  const struct = hasCandles
    ? detectStructuralLevels(candles, price)
    : {
        swingSupports: sig?.support1 ? [sig.support1] : [],
        swingResistances: sig?.resistance1 ? [sig.resistance1] : [],
        poc: vwap20,
        val: null,
        vah: null,
        structureBias: 'NEUTRAL' as const,
      };

  const fxClock = getForexGlobalClockSummary();
  const carry = getForexMacroCarry(symbol);
  const macroNews = analyzeFxMacroNews(news, symbol, isGoldOrSilver, carry);
  const paSignals = detectPriceActionSignals(candles, vwap20);
  const paBias = paSignals.reduce((acc, s) => acc + s[2], 0);

  const isMarketClosed = !fxClock.isMarketOpen;
  const isOverlap = fxClock.isOverlap;
  const isAsianThin =
    fxClock.isMarketOpen &&
    !isOverlap &&
    !fxClock.activeZonesLabelThai.includes('ลอนดอน') &&
    !fxClock.activeZonesLabelThai.includes('นิวยอร์ก');

  const sessionQualityThai = isMarketClosed
    ? 'ตลาดปิด (สุดสัปดาห์ — งดเปิดออร์เดอร์)'
    : isOverlap
    ? 'Overlap ลอนดอน–นิวยอร์ก (สภาพคล่องสูงสุด • Spread แคบ)'
    : isAsianThin
    ? `${fxClock.activeZonesLabelThai} (สภาพคล่องบาง • ระวัง False Break)`
    : `${fxClock.activeZonesLabelThai} (สภาพคล่องมาตรฐาน)`;

  // Regime classification
  const isVolShock = atrExpansionRatio >= 1.78 || smcRes.isSuddenShock || annVol >= (isGoldOrSilver ? 38 : 22);
  const isTrendingBull =
    adxData.adx >= 22 &&
    adxData.plusDi > adxData.minusDi + 2 &&
    price > emaSys.ema21 &&
    emaSys.ema21 >= emaSys.ema50 * 0.996;
  const isTrendingBear =
    adxData.adx >= 22 &&
    adxData.minusDi > adxData.plusDi + 2 &&
    price < emaSys.ema21 &&
    emaSys.ema21 <= emaSys.ema50 * 1.004;
  const isPullbackDip =
    price >= emaSys.ema200 * 0.995 && emaSys.ema21 >= emaSys.ema50 * 0.995 && price < emaSys.ema21 && rsi14 <= 55;
  const isBearRally =
    price <= emaSys.ema200 * 1.005 && emaSys.ema21 <= emaSys.ema50 * 1.005 && price > emaSys.ema21 && rsi14 >= 45;

  let regimeCode: MarketRegimeCode = 'RANGING';
  let regimeLabelThai = 'ตลาดแกว่ง Sideways (รอยืนยัน Breakout/Pattern)';
  if (isVolShock) {
    regimeCode = 'HIGH_VOL_STRESS';
    regimeLabelThai = 'ความผันผวน FX พุ่งผิดปกติ (กว้างกว่า ATR ปกติ — ลด Lot!)';
  } else if (isTrendingBull) {
    regimeCode = 'TRENDING';
    regimeLabelThai = `ขาขึ้นมีโมเมนตัม (ADX ${Math.round(adxData.adx)} • +DI คุมทิศทาง)`;
  } else if (isTrendingBear) {
    regimeCode = 'TRENDING';
    regimeLabelThai = `ขาลงคุมทิศทาง (ADX ${Math.round(adxData.adx)} • -DI กดดัน — ได้เปรียบฝั่ง SELL)`;
  } else if (isPullbackDip) {
    regimeCode = 'TRANSITION';
    regimeLabelThai = 'ย่อพักฐานเข้าโซน Fib/EMA (ดัก Pullback BUY)';
  } else if (isBearRally) {
    regimeCode = 'TRANSITION';
    regimeLabelThai = 'รีบาวด์ทดสอบโซน Fib/EMA (ดัก Rally SELL)';
  } else if (chop14 >= 60 || effRatio14 <= 0.24) {
    regimeCode = 'RANGING';
    regimeLabelThai = `แกว่งออกข้างไร้ทิศทาง (CHOP ${chop14.toFixed(0)} — ห้ามไล่ Breakout)`;
  }

  // Structural supports & resistances + true Buy-at-Support / Sell-at-Resistance Location Awareness
  const nearestSup = struct.swingSupports[0] || Math.min(low20, bbLower, price - safeAtr * 1.5);
  const deeperSup = struct.swingSupports[1] || Math.max(minFloor, nearestSup - safeAtr * 1.65);
  const nearestRes = struct.swingResistances[0] || Math.max(high20, bbUpper, price + safeAtr * 1.5);
  const higherRes = struct.swingResistances[1] || nearestRes + safeAtr * 1.65;

  const atSupportOrDemand =
    price <= nearestSup + safeAtr * 0.65 ||
    (smcRes.demandZone !== null &&
      price >= smcRes.demandZone[0] - safeAtr * 0.35 &&
      price <= smcRes.demandZone[1] + safeAtr * 0.45);
  const atResistanceOrSupply =
    price >= nearestRes - safeAtr * 0.65 ||
    (smcRes.supplyZone !== null &&
      price >= smcRes.supplyZone[0] - safeAtr * 0.45 &&
      price <= smcRes.supplyZone[1] + safeAtr * 0.35);

  // Signed Bias per horizon combining ALL Pillars + Support/Resistance Location Logic:
  // Rule: At Support/Demand favor BUY (or block immediate SELL into floor); at Resistance/Supply favor SELL (or block immediate BUY into ceiling)
  const computeHorizonSignals = (horizon: TradeHorizon, fib: FxFibonacciResult | null) => {
    let b = 0;
    let bullEdges = 0;
    let bearEdges = 0;

    // Pillar 1: Institutional EMA System
    const emaW = horizon === 'SHORT' ? 0.85 : horizon === 'MEDIUM' ? 1.05 : 1.15;
    b += emaSys.biasScore * emaW;
    if (emaSys.biasScore >= 8) bullEdges++;
    else if (emaSys.biasScore <= -8) bearEdges++;

    // Pillar 2: Regular & Hidden Divergence
    b += divRes.biasScore * (horizon === 'SHORT' ? 1.05 : 0.85);
    if (divRes.regularBull || divRes.hiddenBull) bullEdges++;
    if (divRes.regularBear || divRes.hiddenBear) bearEdges++;

    // Pillar 3: Fibonacci Golden Zone Confluence
    if (fib) {
      if (fib.impulseDirection === 'UP') {
        if (fib.inGoldenPocket && emaSys.ema21 >= emaSys.ema50 * 0.996) {
          b += 14;
          bullEdges++;
        } else if (fib.inRetracementZone && price >= fib.fib786) {
          b += 7;
          bullEdges++;
        }
      } else {
        if (fib.inGoldenPocket && emaSys.ema21 <= emaSys.ema50 * 1.004) {
          b -= 14;
          bearEdges++;
        } else if (fib.inRetracementZone && price <= fib.fib786) {
          b -= 7;
          bearEdges++;
        }
      }
    }

    // Pillar 4: Chart Patterns, SMC Order Blocks, FVG & BOS/CHoCH
    b += patRes.biasScore * (horizon === 'SHORT' ? 1.0 : 0.9);
    b += smcRes.biasScore * (horizon === 'LONG' ? 0.65 : 0.95);
    if (struct.structureBias === 'BOS_BULL') b += 10;
    else if (struct.structureBias === 'BOS_BEAR') b -= 10;
    if (patRes.biasScore >= 8 || struct.structureBias === 'BOS_BULL' || smcRes.biasScore >= 8) bullEdges++;
    if (patRes.biasScore <= -8 || struct.structureBias === 'BOS_BEAR' || smcRes.biasScore <= -8) bearEdges++;

    // Pillar 5: ADX + MACD + RSI + Price Action Momentum
    let momDelta = 0;
    if (adxData.adx >= 20) {
      if (adxData.plusDi > adxData.minusDi + 3) momDelta += clamp((adxData.adx - 16) * 0.55, 4, 12);
      else if (adxData.minusDi > adxData.plusDi + 3) momDelta -= clamp((adxData.adx - 16) * 0.55, 4, 12);
    }
    if (macdH > 0 && macdH >= macdPrevH) momDelta += 7;
    else if (macdH < 0 && macdH <= macdPrevH) momDelta -= 7;
    momDelta += paBias * 0.7;

    if (rsi14 >= 72 && stochRsi >= 82) momDelta -= 12;
    else if (rsi14 <= 28 && stochRsi <= 18) momDelta += 12;

    b += momDelta;
    if (momDelta >= 7) bullEdges++;
    else if (momDelta <= -7) bearEdges++;

    // Pillar 6: Macro FX News + Policy Carry
    const carryMult = horizon === 'SHORT' ? 0.35 : horizon === 'MEDIUM' ? 0.8 : 1.15;
    let macroDelta = macroNews.biasScore * (horizon === 'LONG' ? 1.0 : 0.65);
    if (!isGoldOrSilver) {
      if (carry.rateDiff >= 0.4) macroDelta += Math.min(10, carry.rateDiff * 2.8) * carryMult;
      else if (carry.rateDiff <= -0.4) macroDelta -= Math.min(10, Math.abs(carry.rateDiff) * 2.8) * carryMult;
    }
    b += macroDelta;
    if (macroDelta >= 5) bullEdges++;
    else if (macroDelta <= -5) bearEdges++;

    // Pillar 7: Technically Grounded Support/Resistance + Reversal Confluence Rules:
    //  - Never force-flip a strong trend merely because RSI <= 46 or >= 54; require genuine reversal confluence
    //    (Regular Divergence, CHoCH, Price Action Rejection, or non-trending bounce/rejection at key S/R / OB).
    //  - If trend continuation reaches the opposing wall without reversal confirmation, preserve trend bias
    //    while Anti-Chase forces WAIT for a pullback/rally Limit entry instead of chasing or knife-catching.
    if (atSupportOrDemand && !atResistanceOrSupply) {
      const strongBearTrend =
        adxData.adx >= 25 &&
        adxData.minusDi > adxData.plusDi + 4 &&
        (emaSys.stack === 'DEATH_STACK' || struct.structureBias === 'BOS_BEAR');
      const genuineBullReversal =
        (divRes.regularBull || smcRes.structureTag === 'CHOCH_BULL') &&
        (paBias > 0 || rsi14 <= 36 || Boolean(smcRes.bullishOB && price <= smcRes.bullishOB[1] + safeAtr * 0.25));
      const extremeOsReversal = rsi14 <= 30 && paBias >= 6;
      const nonTrendBounce =
        !strongBearTrend &&
        (paBias > 0 ||
          rsi14 <= 38 ||
          divRes.hiddenBull ||
          Boolean(smcRes.bullishOB && price <= smcRes.bullishOB[1] + safeAtr * 0.25) ||
          Boolean(fib && fib.impulseDirection === 'UP' && fib.inRetracementZone));
      const holdingAboveFloor = price >= nearestSup - safeAtr * 0.25;

      if (holdingAboveFloor && (genuineBullReversal || extremeOsReversal || nonTrendBounce)) {
        const locBonus =
          12 +
          (divRes.regularBull ? 12 : 0) +
          (smcRes.structureTag === 'CHOCH_BULL' ? 8 : 0) +
          (paBias > 0 ? 7 : 0) +
          (rsi14 <= 36 ? 6 : 0);
        b = strongBearTrend ? b + locBonus * 1.35 : Math.max(b + locBonus, locBonus);
        bullEdges += 1 + (genuineBullReversal ? 1 : 0);
      } else if (b < 0) {
        // Bearish trend hitting floor without reversal trigger: dampen negative chase, WAIT up at Resistance
        b *= 0.72;
      }
    } else if (atResistanceOrSupply && !atSupportOrDemand) {
      const strongBullTrend =
        adxData.adx >= 25 &&
        adxData.plusDi > adxData.minusDi + 4 &&
        (emaSys.stack === 'GOLDEN_STACK' || struct.structureBias === 'BOS_BULL');
      const genuineBearReversal =
        (divRes.regularBear || smcRes.structureTag === 'CHOCH_BEAR') &&
        (paBias < 0 || rsi14 >= 64 || Boolean(smcRes.bearishOB && price >= smcRes.bearishOB[0] - safeAtr * 0.25));
      const extremeObReversal = rsi14 >= 70 && paBias <= -6;
      const nonTrendReject =
        !strongBullTrend &&
        (paBias < 0 ||
          rsi14 >= 62 ||
          divRes.hiddenBear ||
          Boolean(smcRes.bearishOB && price >= smcRes.bearishOB[0] - safeAtr * 0.25) ||
          Boolean(fib && fib.impulseDirection === 'DOWN' && fib.inRetracementZone));
      const holdingBelowCeiling = price <= nearestRes + safeAtr * 0.25;

      if (holdingBelowCeiling && (genuineBearReversal || extremeObReversal || nonTrendReject)) {
        const locPenalty =
          12 +
          (divRes.regularBear ? 12 : 0) +
          (smcRes.structureTag === 'CHOCH_BEAR' ? 8 : 0) +
          (paBias < 0 ? 7 : 0) +
          (rsi14 >= 64 ? 6 : 0);
        b = strongBullTrend ? b - locPenalty * 1.35 : Math.min(b - locPenalty, -locPenalty);
        bearEdges += 1 + (genuineBearReversal ? 1 : 0);
      } else if (b > 0) {
        b *= 0.72;
      }
    }

    // Anti-stretch dampener
    const emaAnchor = horizon === 'SHORT' ? emaSys.ema8 : horizon === 'MEDIUM' ? emaSys.ema21 : emaSys.ema50;
    const extAtr = safeAtr > 0 ? (price - emaAnchor) / safeAtr : 0;
    if (extAtr > 2.0 && b > 0) b *= 0.74;
    if (extAtr < -2.0 && b < 0) b *= 0.74;

    const bias = clamp(Math.round(b), -95, 95);
    const direction: 'LONG' | 'SHORT' | 'NEUTRAL' =
      Math.abs(bias) < 10 ? 'NEUTRAL' : bias > 0 ? 'LONG' : 'SHORT';
    const confluenceCount = direction === 'LONG' ? bullEdges : direction === 'SHORT' ? bearEdges : 0;

    return { bias, direction, confluenceCount, extAtr };
  };

  const btShort = runForexTwoWayBacktest(candles, 'SHORT');
  const btMed = runForexTwoWayBacktest(candles, 'MEDIUM');
  const btLong = runForexTwoWayBacktest(candles, 'LONG');

  const buildForexPlan = (
    horizon: TradeHorizon,
    fib: FxFibonacciResult | null,
    bt: ReturnType<typeof runForexTwoWayBacktest>
  ): TimeframeTradePlan => {
    const { bias, direction, confluenceCount, extAtr } = computeHorizonSignals(horizon, fib);
    const absBias = Math.abs(bias);

    const slMult = horizon === 'SHORT' ? 1.4 : horizon === 'MEDIUM' ? 1.75 : 2.35;
    const minRrTarget = horizon === 'SHORT' ? 1.88 : horizon === 'MEDIUM' ? 2.05 : 2.35;
    const emaAnchor = horizon === 'SHORT' ? emaSys.ema21 : horizon === 'MEDIUM' ? emaSys.ema21 : emaSys.ema50;

    const overextendedLong =
      direction === 'LONG' && (zShort >= 1.65 || rsi14 >= 68 || extAtr >= 1.65 || (atResistanceOrSupply && !atSupportOrDemand));
    const overextendedShort =
      direction === 'SHORT' && (zShort <= -1.65 || rsi14 <= 32 || extAtr <= -1.65 || (atSupportOrDemand && !atResistanceOrSupply));
    const isIntoWall =
      (direction === 'SHORT' && atSupportOrDemand && !atResistanceOrSupply) ||
      (direction === 'LONG' && atResistanceOrSupply && !atSupportOrDemand);
    const wallNoteThai =
      direction === 'SHORT' && atSupportOrDemand
        ? 'ราคาอยู่ชิดแนวรับ/Demand — ห้ามไล่ SELL ที่พื้น รอเด้งขึ้นต้านก่อน'
        : direction === 'LONG' && atResistanceOrSupply
        ? 'ราคาอยู่ชิดแนวต้าน/Supply — ห้ามไล่ BUY ชนเพดาน รอย่อลงแนวรับก่อน'
        : undefined;
    const isPureChop = chop14 >= 63 && adxData.adx < 17;

    // Pick pattern invalidation matching trade direction
    const matchingPatternInv =
      patRes.patterns.find((p) => p.direction === direction && p.invalidation)?.invalidation ?? null;

    // Preliminary conviction score & initial action computed BEFORE entry placement so WAIT never straddles market price
    let conv = 48 + Math.round(absBias * 0.42) + confluenceCount * 3;
    if (emaSys.stack === 'GOLDEN_STACK' && direction === 'LONG') conv += 5;
    if (emaSys.stack === 'DEATH_STACK' && direction === 'SHORT') conv += 5;
    if (fib?.inGoldenPocket) conv += 4;
    if (adxData.adx >= 24 && direction !== 'NEUTRAL') conv += 4;
    if (isOverlap) conv += 4;
    if (isAsianThin) conv -= 4;
    if (isVolShock) conv -= 14;
    if (isPureChop) conv -= 16;
    if (bt && bt.expectancyR >= 0.2) conv += 5;
    conv = clamp(conv, 18, 96);

    const initialAction: SignalAction =
      isMarketClosed || direction === 'NEUTRAL' || (isPureChop && absBias < 18)
        ? 'EXIT'
        : absBias >= 22 && conv >= 64 && confluenceCount >= 3
        ? 'ENTRY'
        : 'WAIT';

    // Build Fib + EMA + SMC Confluent Entry Zone & Targets
    let eLo: number;
    let eHi: number;
    let limitZoneLo: number;
    let limitZoneHi: number;
    let slV: number;
    let tp1V: number;
    let tp2V: number;
    let structuralBarrier: number | undefined;

    const canImmediateMarketEntry =
      initialAction === 'ENTRY' &&
      !isIntoWall &&
      !isVolShock &&
      !smcRes.isSuddenShock &&
      !isMarketClosed &&
      !isPureChop &&
      !(direction === 'LONG' ? overextendedLong : overextendedShort);

    if (direction === 'SHORT') {
      const hasBearFib = fib && fib.impulseDirection === 'DOWN';
      const nearestBearFib = hasBearFib
        ? [fib.fib382, (fib.fib500 + fib.fib618) / 2]
            .filter((lvl) => lvl >= price - safeAtr * 0.5 && lvl <= price + safeAtr * 2.2)
            .sort((a, b) => Math.abs(a - price) - Math.abs(b - price))[0] ?? emaAnchor
        : emaAnchor;
      const smcSupplyMid = smcRes.bearishOB
        ? (smcRes.bearishOB[0] + smcRes.bearishOB[1]) / 2
        : smcRes.supplyZone
        ? (smcRes.supplyZone[0] + smcRes.supplyZone[1]) / 2
        : emaAnchor;
      const confluenceSupplyMid = clamp(
        nearestBearFib * 0.35 + emaAnchor * 0.35 + smcSupplyMid * 0.30,
        Math.max(minFloor, price - safeAtr * 0.25),
        price + safeAtr * 1.65
      );

      // Compute clean Limit SELL zone strictly above current price
      const ceilingCap = Math.max(price + safeAtr * 0.75, nearestRes * 0.9985);
      const limitMid = clamp(
        Math.max(emaAnchor, confluenceSupplyMid, price + safeAtr * 0.55),
        price + minTick * 3,
        Math.min(price + safeAtr * 1.55, ceilingCap)
      );
      limitZoneLo = rPx(Math.max(price + minTick * 2, limitMid - safeAtr * 0.22));
      limitZoneHi = rPx(Math.max(limitZoneLo + minTick * 2, limitMid + safeAtr * 0.24));

      if (canImmediateMarketEntry) {
        eLo = rPx(Math.max(minFloor, price - safeAtr * 0.14));
        eHi = rPx(Math.max(eLo + minTick, Math.min(price + safeAtr * 0.42, confluenceSupplyMid + safeAtr * 0.2)));
      } else {
        eLo = limitZoneLo;
        eHi = limitZoneHi;
      }

      const refEntry = canImmediateMarketEntry ? price : (eLo + eHi) / 2;
      const maxHorizonSl = eHi + safeAtr * slMult * 1.3;
      const boundedNearestRes =
        nearestRes > eHi && nearestRes <= maxHorizonSl ? nearestRes + safeAtr * 0.35 : 0;
      const boundedFibStop =
        hasBearFib && fib.fib786 > eHi && fib.fib786 <= maxHorizonSl ? fib.fib786 + safeAtr * 0.25 : 0;
      slV = rPx(Math.min(maxHorizonSl, Math.max(eHi + safeAtr * slMult * 0.85, boundedNearestRes, boundedFibStop)));

      const riskDist = Math.max(minTick, slV - refEntry);
      const demandBarrier = smcRes.demandZone && smcRes.demandZone[1] < refEntry ? smcRes.demandZone[1] : 0;
      const supportFloor = nearestSup < refEntry ? Math.max(nearestSup, demandBarrier) : demandBarrier;
      structuralBarrier = supportFloor > minFloor ? supportFloor : undefined;

      const minTp1 = refEntry - riskDist * minRrTarget;
      const fibTp1 = hasBearFib && fib.ext1272 < refEntry - riskDist * 1.5 ? fib.ext1272 : minTp1;
      const structTp1 =
        supportFloor > minFloor && supportFloor < refEntry - riskDist * 1.5
          ? Math.max(supportFloor, refEntry - riskDist * 2.5)
          : minTp1;
      tp1V = rPx(Math.max(minFloor, Math.min(structTp1, Math.max(minTp1, fibTp1))));
      const fibTp2 = hasBearFib && fib.ext1618 < tp1V ? fib.ext1618 : tp1V - safeAtr * 1.5;
      tp2V = rPx(
        Math.max(
          minFloor,
          Math.min(tp1V - riskDist * 0.85, deeperSup < tp1V ? deeperSup : fibTp2)
        )
      );
    } else {
      const hasBullFib = fib && fib.impulseDirection === 'UP';
      const nearestBullFib = hasBullFib
        ? [fib.fib382, (fib.fib500 + fib.fib618) / 2]
            .filter((lvl) => lvl <= price + safeAtr * 0.5 && lvl >= price - safeAtr * 2.2)
            .sort((a, b) => Math.abs(a - price) - Math.abs(b - price))[0] ?? emaAnchor
        : emaAnchor;
      const smcDemandMid = smcRes.bullishOB
        ? (smcRes.bullishOB[0] + smcRes.bullishOB[1]) / 2
        : smcRes.demandZone
        ? (smcRes.demandZone[0] + smcRes.demandZone[1]) / 2
        : emaAnchor;
      const confluenceDemandMid = clamp(
        nearestBullFib * 0.35 + emaAnchor * 0.35 + smcDemandMid * 0.30,
        Math.max(minFloor, price - safeAtr * 1.65),
        price + safeAtr * 0.25
      );

      // Compute clean Limit BUY zone strictly below current price
      const floorCap = Math.max(minFloor, Math.min(price - safeAtr * 0.75, nearestSup * 1.0015));
      const limitMid = clamp(
        Math.min(emaAnchor, confluenceDemandMid, price - safeAtr * 0.55),
        Math.max(minFloor, price - safeAtr * 1.55, floorCap),
        Math.max(minFloor, price - minTick * 3)
      );
      limitZoneHi = rPx(Math.max(minFloor, Math.min(price - minTick * 2, limitMid + safeAtr * 0.22)));
      limitZoneLo = rPx(Math.max(minFloor, Math.min(limitZoneHi - minTick * 2, limitMid - safeAtr * 0.24)));

      if (direction === 'LONG' && canImmediateMarketEntry) {
        eLo = rPx(Math.max(minFloor, Math.max(price - safeAtr * 0.42, confluenceDemandMid - safeAtr * 0.2)));
        eHi = rPx(Math.max(eLo + minTick, price + safeAtr * 0.14));
      } else {
        eLo = limitZoneLo;
        eHi = limitZoneHi;
      }

      const refEntry = direction === 'LONG' && canImmediateMarketEntry ? price : (eLo + eHi) / 2;
      const minHorizonSl = Math.max(minFloor, eLo - safeAtr * slMult * 1.3);
      const boundedNearestSup =
        nearestSup < eLo && nearestSup >= minHorizonSl ? nearestSup - safeAtr * 0.35 : Infinity;
      const boundedFibStop =
        hasBullFib && fib.fib786 < eLo && fib.fib786 >= minHorizonSl ? fib.fib786 - safeAtr * 0.25 : Infinity;
      slV = rPx(
        Math.max(
          minHorizonSl,
          Math.min(eLo - safeAtr * slMult * 0.85, boundedNearestSup, boundedFibStop)
        )
      );

      const riskDist = Math.max(minTick, refEntry - slV);
      const supplyBarrier = smcRes.supplyZone && smcRes.supplyZone[0] > refEntry ? smcRes.supplyZone[0] : Infinity;
      const resCeiling = nearestRes > refEntry ? Math.min(nearestRes, supplyBarrier) : supplyBarrier;
      structuralBarrier = Number.isFinite(resCeiling) ? resCeiling : undefined;

      const minTp1 = refEntry + riskDist * minRrTarget;
      const fibTp1 = hasBullFib && fib.ext1272 > refEntry + riskDist * 1.5 ? fib.ext1272 : minTp1;
      const structTp1 =
        Number.isFinite(resCeiling) && resCeiling > refEntry + riskDist * 1.5
          ? Math.min(resCeiling, refEntry + riskDist * 2.5)
          : minTp1;
      tp1V = rPx(Math.max(minTp1, Math.min(structTp1, fibTp1) > minTp1 ? Math.min(structTp1, fibTp1) : minTp1));
      const fibTp2 = hasBullFib && fib.ext1618 > tp1V ? fib.ext1618 : tp1V + safeAtr * 1.5;
      tp2V = rPx(Math.max(tp1V + riskDist * 0.85, higherRes > tp1V ? higherRes : fibTp2));
    }

    // Run Mandatory 6-Point Plan Auditor ("ตัวรีเช็คแผน AI")
    const audited = auditAndRefineForexPlan({
      direction,
      candidateAction: initialAction,
      price,
      eLo,
      eHi,
      limitZoneLo,
      limitZoneHi,
      structuralBarrier,
      slV,
      tp1V,
      tp2V,
      safeAtr: smcRes.isSuddenShock ? safeAtr * 1.2 : safeAtr,
      minFloor,
      minTick,
      ema21: emaSys.ema21,
      fib,
      patternInvalidation: matchingPatternInv,
      confluenceCount,
      backtestWinRatePct: bt?.winRatePct ?? null,
      backtestEvR: bt?.expectancyR ?? null,
      backtestTrades: bt?.trades ?? 0,
      isMarketClosed,
      isVolShock,
      isSuddenShock: smcRes.isSuddenShock,
      isPureChop,
      isOverextended: overextendedLong || overextendedShort,
      isIntoWall,
      wallNoteThai,
      rPx,
    });

    const { action, rr: finalRr, planAudit } = audited;
    eLo = audited.eLo;
    eHi = audited.eHi;
    slV = audited.slV;
    tp1V = audited.tp1V;
    tp2V = audited.tp2V;

    // Calibrate final conviction if Auditor downgraded or blocked
    if (planAudit.status === 'BLOCKED') conv = Math.min(conv, 44);
    else if (action === 'WAIT' && conv >= 75) conv = 72;

    // Safe Leveraged Risk % per trade
    let recommendedRiskPct = 0;
    if (action === 'EXIT') {
      recommendedRiskPct = 0;
    } else if (action === 'ENTRY') {
      recommendedRiskPct =
        conv >= 78 && planAudit.confluenceCount >= 4 && isOverlap && !isVolShock && planAudit.estimatedEvR >= 0.25
          ? 1.25
          : isAsianThin
          ? 0.75
          : 1.0;
    } else {
      recommendedRiskPct = isVolShock || isPureChop ? 0.5 : 0.75;
    }

    const suggestedAllocPct =
      recommendedRiskPct === 0
        ? 0
        : recommendedRiskPct >= 1.2
        ? 5
        : recommendedRiskPct >= 1.0
        ? 3.5
        : 2;

    const sideThai =
      direction === 'SHORT' ? 'SELL (ขาลง)' : direction === 'LONG' ? 'BUY (ขาขึ้น)' : 'ชะลอ (ไม่มีทิศทาง)';
    let actionLabelThai = 'รอดัก Limit (รอยืนยัน Confluence)';
    if (action === 'ENTRY') {
      actionLabelThai =
        direction === 'SHORT'
          ? `เปิดสถานะ SELL ได้เปรียบ (คอนเฟิร์ม ${confluenceCount} สัญญาณ)`
          : `เปิดสถานะ BUY ได้เปรียบ (คอนเฟิร์ม ${confluenceCount} สัญญาณ)`;
    } else if (action === 'WAIT') {
      actionLabelThai =
        direction === 'SHORT'
          ? overextendedShort
            ? `ราคาลงลึกแล้ว — รอเด้งดัก Limit SELL โซน Fib/EMA`
            : `วางแผนรอ Limit SELL โซน Fib/EMA ต้าน`
          : overextendedLong
          ? `ราคาพุ่งตึงแล้ว — รอย่อดัก Limit BUY โซน Fib/EMA`
          : `วางแผนรอ Limit BUY โซน Fib/EMA รับ`;
    } else {
      actionLabelThai = isMarketClosed
        ? 'ตลาด FX ปิดทำการ — งดถือคำสั่งข้ามสัปดาห์'
        : isVolShock
        ? 'ความผันผวน FX พุ่งรุนแรง — งดเทรดรอตลาดนิ่ง'
        : 'ตลาดแกว่งไร้ทิศทาง — ตัวรีเช็คแผนสั่งงดเทรด';
    }

    const labelThai =
      horizon === 'SHORT'
        ? 'เทรดสั้น (M15–H1)'
        : horizon === 'MEDIUM'
        ? 'เทรดกลาง (H4–D1)'
        : 'เทรดยาว (D1–W1)';
    const timeframeHint =
      horizon === 'SHORT' ? 'จบในวัน (Intraday)' : horizon === 'MEDIUM' ? 'สวิง 2–7 วัน' : 'ถือเทรนด์ 2–6 สัปดาห์';
    const estimatedDurationThai =
      horizon === 'SHORT' ? '4–18 ชั่วโมง' : horizon === 'MEDIUM' ? '2–6 วันทำการ' : '2–6 สัปดาห์';

    const pipUnit = getForexPipSize(symbol, price);
    const refA = action === 'ENTRY' ? price : (eLo + eHi) / 2;
    const slPips = Math.max(1, Math.round(Math.abs(refA - slV) / pipUnit));
    const tpPips = Math.max(1, Math.round(Math.abs(tp1V - refA) / pipUnit));

    const strategyTagThai = `${sideThai} • ${labelThai} • คอนเฟิร์ม ${confluenceCount}/6 • R:R ${finalRr}x`;
    const durationBasisThai = `คำนวณจาก ATR ±${Math.round(safeAtr / pipUnit)} pips, Fibonacci & ${sessionQualityThai}`;
    const invalidationThai =
      direction === 'SHORT'
        ? `หากราคายืนเหนือ ${fp(slV)} (พ้น Fib 78.6%/Pattern) แผนขายถือว่าผิดทาง ต้อง Cut Loss ทันที`
        : `หากราคาปิดหลุดต่ำกว่า ${fp(slV)} (หลุด Fib 78.6%/Pattern) แผนซื้อถือว่าเสียทรง ต้อง Cut Loss ทันที`;
    const trendThai = `${emaSys.summaryThai}`;
    const riskMultiplierNoteThai =
      isVolShock
        ? 'ลดความเสี่ยงเหลือ 0.5% เพราะ ATR พุ่งแรงกว่าปกติ ป้องกันโดน Sweep SL'
        : isAsianThin
        ? 'ตลาดเอเชียสภาพคล่องบาง — จำกัดความเสี่ยง ≤ 0.75%'
        : `คุม Risk ${recommendedRiskPct}% ของพอร์ต/ไม้ (คำนวณ Lot จากระยะ SL ${slPips}p อัตโนมัติ)`;

    const fibNote = fib ? fib.zoneLabelThai : 'แนวรับ/ต้านโครงสร้าง';
    const reasoningThai =
      action === 'EXIT'
        ? `Plan Auditor ระงับการเข้าไม้ใน ${displaySym} (${planAudit.summaryThai}) เนื่องจาก ${regimeLabelThai} ยังไม่คุ้มค่าเชิงสถิติ แนะนำรักษาเงินสดและ Margin รอบทบาทชัดเจน`
        : direction === 'SHORT'
        ? `${displaySym} โน้มฝั่ง SELL (Bias ${bias} • ${confluenceCount} สัญญาณร่วม): ${emaSys.summaryThai} | ${divRes.summaryThai} | ${fibNote} • วาง SL เหนือต้านที่ ${fp(slV)} (-${slPips}p) เพื่อเป้า TP1 ด้านล่าง ${fp(tp1V)} (+${tpPips}p / R:R ${finalRr}x)`
        : `${displaySym} โน้มฝั่ง BUY (Bias +${bias} • ${confluenceCount} สัญญาณร่วม): ${emaSys.summaryThai} | ${divRes.summaryThai} | ${fibNote} • วาง SL ใต้ฐานรับที่ ${fp(slV)} (-${slPips}p) เพื่อเป้า TP1 ด้านบน ${fp(tp1V)} (+${tpPips}p / R:R ${finalRr}x)`;

    const planStepsThai =
      action === 'EXIT'
        ? [
            `ชะลอการเปิด Leverage ใน ${displaySym} ตามคำแนะนำของ Plan Auditor (${planAudit.passedCount}/6 เกณฑ์)`,
            `จับตากรอบแนวรับ ${fp(nearestSup)} – แนวต้าน ${fp(nearestRes)} และสัญญาณ Divergence / Pattern ใหม่`,
            `กลับมาพิจารณาเมื่อ EMA21 + Fibonacci เรียงตัวชัดเจนพร้อม R:R ≥ 1.80x`,
          ]
        : direction === 'SHORT'
        ? [
            action === 'ENTRY'
              ? `เปิดฝั่ง SELL ที่โซน ${fp(eLo)} – ${fp(eHi)} (อิง ${fibNote}) โดยคำนวณ Lot ให้เสีย ≤ ${recommendedRiskPct}% พอร์ต`
              : `ตั้ง Pending Sell Limit โซนเด้ง Fibonacci/EMA ที่ ${fp(eLo)} – ${fp(eHi)} (ห้ามไล่ Short กลางทาง)`,
            `ตั้ง Stop Loss เด็ดขาดด้านบนที่ ${fp(slV)} (พ้น Fib 78.6% / Pattern — ระยะปลอดภัย ${slPips} pips)`,
            `แบ่งปิดทำกำไร 60% ที่ TP1 ${fp(tp1V)} (+${tpPips}p) แล้วเลื่อน SL กันหน้าทุนเพื่อลุ้น TP2 ${fp(tp2V)}`,
          ]
        : [
            action === 'ENTRY'
              ? `เปิดฝั่ง BUY ที่โซน ${fp(eLo)} – ${fp(eHi)} (อิง ${fibNote}) โดยคำนวณ Lot ให้เสีย ≤ ${recommendedRiskPct}% พอร์ต`
              : `ตั้ง Pending Buy Limit โซนย่อ Fibonacci/EMA ที่ ${fp(eLo)} – ${fp(eHi)} (ห้ามไล่ราคาสูง)`,
            `ตั้ง Stop Loss เด็ดขาดด้านล่างที่ ${fp(slV)} (พ้น Fib 78.6% / Pattern — ระยะปลอดภัย ${slPips} pips)`,
            `แบ่งปิดทำกำไร 60% ที่ TP1 ${fp(tp1V)} (+${tpPips}p) แล้วเลื่อน SL กันหน้าทุนเพื่อลุ้น TP2 ${fp(tp2V)}`,
          ];

    return {
      horizon,
      labelThai,
      direction,
      action,
      actionLabelThai,
      convictionScore: conv,
      timeframeHint,
      estimatedDurationThai,
      durationBasisThai,
      invalidationThai,
      trendThai,
      entryLow: eLo,
      entryHigh: eHi,
      stopLoss: slV,
      takeProfit1: tp1V,
      takeProfit2: tp2V,
      riskReward: finalRr,
      strategyTagThai,
      reasoningThai,
      planStepsThai,
      winRatePct: bt?.winRatePct,
      expectancyR: bt?.expectancyR,
      backtestTrades: bt?.trades,
      suggestedAllocPct,
      recommendedRiskPct,
      sessionQualityThai,
      riskMultiplierNoteThai,
      planAudit,
      fxSignals: {
        emaStackThai: emaSys.summaryThai,
        divergenceThai: divRes.summaryThai,
        fibonacciThai: fib?.summaryThai,
        fibLevels: fib
          ? {
              fib382: rPx(fib.fib382),
              fib500: rPx(fib.fib500),
              fib618: rPx(fib.fib618),
              ext1272: rPx(fib.ext1272),
              ext1618: rPx(fib.ext1618),
            }
          : undefined,
        patternThai: patRes.summaryThai,
        newsBiasThai: macroNews.summaryThai,
        smcThai: smcRes.smcThai,
        shockAlertThai: smcRes.shockAlertThai,
        smcLevels: {
          structureTag: smcRes.structureTag,
          demandZone: smcRes.demandZone ? { low: smcRes.demandZone[0], high: smcRes.demandZone[1] } : undefined,
          supplyZone: smcRes.supplyZone ? { low: smcRes.supplyZone[0], high: smcRes.supplyZone[1] } : undefined,
          bullishOB: smcRes.bullishOB ? { low: smcRes.bullishOB[0], high: smcRes.bullishOB[1] } : undefined,
          bearishOB: smcRes.bearishOB ? { low: smcRes.bearishOB[0], high: smcRes.bearishOB[1] } : undefined,
          fvgZone: smcRes.fvgZone
            ? {
                low: smcRes.fvgZone[0],
                high: smcRes.fvgZone[1],
                side: smcRes.fvgDirection === 'BEARISH' ? 'BEAR' : 'BULL',
              }
            : undefined,
        },
      },
    };
  };

  const shortPlan = buildForexPlan('SHORT', fibShort, btShort);
  const medPlan = buildForexPlan('MEDIUM', fibMed, btMed);
  const longPlan = buildForexPlan('LONG', fibLong, btLong);

  const primary = medPlan;
  const score = primary.convictionScore;

  let verdictBadge = 'รอจังหวะย่อ';
  if (primary.action === 'ENTRY') {
    verdictBadge =
      primary.direction === 'SHORT'
        ? primary.convictionScore >= 78
          ? 'ขายทำกำไร (SELL)'
          : 'จังหวะเข้า SELL'
        : primary.convictionScore >= 78
        ? 'ซื้อสะสมเด่น'
        : 'จังหวะเข้า BUY';
  } else if (primary.action === 'EXIT') {
    verdictBadge = 'ชะลอถือเงินสด';
  } else {
    verdictBadge = primary.direction === 'SHORT' ? 'รอเด้งดัก SELL' : 'รอย่อดัก BUY';
  }

  const techScore = clamp(Math.round(50 + Math.abs(emaSys.biasScore) * 0.9 + Math.abs(patRes.biasScore) * 0.6), 25, 96);
  const momScore = clamp(
    Math.round(50 + Math.abs(divRes.biasScore) + (adxData.adx >= 22 ? 12 : -5) - (isVolShock ? 12 : 0)),
    20,
    95
  );
  const fundScore = clamp(
    Math.round(55 + Math.abs(carry.rateDiff) * 5 + Math.abs(macroNews.biasScore) * 1.1),
    35,
    94
  );
  const sentScore = clamp(Math.round(52 + (isOverlap ? 15 : isAsianThin ? -10 : 5) + macroNews.biasScore * 1.3), 20, 95);

  const chartPatterns: string[] = [];
  for (const p of patRes.patterns) chartPatterns.push(p.nameThai);
  chartPatterns.push(emaSys.summaryThai);
  if (divRes.regularBull || divRes.regularBear || divRes.hiddenBull || divRes.hiddenBear) {
    chartPatterns.push(divRes.summaryThai);
  }
  if (fibMed) chartPatterns.push(fibMed.summaryThai);
  chartPatterns.push(smcRes.smcThai);
  if (smcRes.shockAlertThai) chartPatterns.push(smcRes.shockAlertThai);
  if (bbWidth < (isFineFX ? 1.0 : 2.2)) {
    chartPatterns.push('Volatility Squeeze — กรอบราคาบีบตัวแคบ เตรียม Breakout');
  }

  const summaryThai = `ระบบ Forex AI (SMC + EMA + Fib + Divergence + Patterns + Macro News + Plan Auditor) วิเคราะห์ ${name} (${displaySym}): อยู่ในภาวะ ${regimeLabelThai} (${sessionQualityThai}) โดย Plan Auditor ตรวจผ่าน ${primary.planAudit?.passedCount ?? 6}/6 เกณฑ์ ชี้แผน "${primary.actionLabelThai}" ที่ R:R ${primary.riskReward}x และจำกัดความเสี่ยง ${primary.recommendedRiskPct ?? 1}% ต่อไม้`;

  const chartAnalysisThai = `ราคาปัจจุบัน ${fp(price)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%) • ${smcRes.smcThai} • ${emaSys.summaryThai} • ${fibMed ? fibMed.zoneLabelThai : `รับ ${fp(nearestSup)} / ต้าน ${fp(nearestRes)}`} • RSI(14) ${rsi14.toFixed(1)}, ADX(14) ${adxData.adx.toFixed(1)}, ATR = ${fp(safeAtr)}`;

  const guruInsightThai = `${macroNews.summaryThai} (${isGoldOrSilver ? `USD Policy Rate ${carry.quoteRate.toFixed(2)}%` : carry.noteThai})`;
  const actionPlanThai = primary.planStepsThai.join(' → ');

  const quantEdgeThai = [
    primary.planAudit?.summaryThai || 'Plan Auditor Verified',
    `Two-Way Backtest: Win ${btMed?.winRatePct ?? '--'}% (${btMed?.trades ?? 0} สัญญาณ • EV ${btMed?.expectancyR ?? 0}R)`,
    `Slope20 ${slope20 >= 0 ? '+' : ''}${slope20.toFixed(2)}% • CHOP ${chop14.toFixed(0)} | Eff ${effRatio14.toFixed(2)}`,
  ].join(' • ');

  const riskFactors: string[] = [
    `หากราคากระชากพ้น ${fp(primary.stopLoss)} ให้ Cut Loss ทันที (ห้ามถัวเฉลี่ยขาดทุนกับ Leverage)`,
  ];
  if (smcRes.shockAlertThai) {
    riskFactors.unshift(smcRes.shockAlertThai);
  }
  if (isVolShock) {
    riskFactors.push(`ความผันผวนสูงกว่าค่ากลาง ${atrExpansionRatio.toFixed(2)}x — ลดขนาด Lot ลงครึ่งหนึ่ง`);
  }
  if (isAsianThin) {
    riskFactors.push(`ช่วงตลาดเอเชียสภาพคล่องบาง — ระวัง Spread ถ่างและไส้เทียนหลอก`);
  } else {
    riskFactors.push(`คุมความเสี่ยง ≤ ${primary.recommendedRiskPct ?? 1}% ต่อไม้ เพื่อรักษา Free Margin พอร์ต`);
  }

  return {
    generatedAt: new Date().toISOString(),
    mode: 'QUANT_AI',
    engineDomain: 'FOREX_LEVERAGED',
    convictionScore: score,
    verdictBadge,
    summaryThai,
    chartAnalysisThai,
    chartPatterns: chartPatterns.slice(0, 6),
    factorScores: {
      technical: techScore,
      momentum: momScore,
      fundamental: fundScore,
      sentiment: sentScore,
    },
    catalystsFromNews: macroNews.catalysts.slice(0, 3),
    guruInsightThai,
    actionPlanThai,
    riskFactors: riskFactors.slice(0, 3),
    timeframePlans: {
      SHORT: shortPlan,
      MEDIUM: medPlan,
      LONG: longPlan,
    },
    regime: {
      code: regimeCode,
      labelThai: regimeLabelThai,
      adx: Number(adxData.adx.toFixed(1)),
      choppiness: chop14,
      efficiencyRatio: effRatio14,
      annVolPct: Math.round(annVol),
      vwap20: vwap20 ? rPx(vwap20) : null,
      zShort,
      zMed,
      zLong,
      earningsDaysAway: null,
      epsBeatStreak: 0,
    },
    quantEdgeThai,
    fxConfluenceSummary: {
      emaStackThai: emaSys.summaryThai,
      divergenceThai: divRes.summaryThai,
      fibonacciThai: fibMed?.summaryThai || `แนวรับ ${fp(nearestSup)} • แนวต้าน ${fp(nearestRes)}`,
      patternThai: patRes.summaryThai,
      newsBiasThai: macroNews.summaryThai,
      smcThai: smcRes.smcThai,
      shockAlertThai: smcRes.shockAlertThai,
    },
    computedIndicators: {
      rsi14: Number(rsi14.toFixed(1)),
      ema20: rPx(emaSys.ema21),
      ema50: rPx(emaSys.ema50),
      sma200: rPx(emaSys.ema200),
      macdHistogram: Number(macdH.toFixed(pxDec >= 4 ? 5 : 4)),
      atr14: rPx(safeAtr),
      support1: rPx(nearestSup),
      resistance1: rPx(nearestRes),
      trendStatus:
        price > emaSys.ema21 && emaSys.ema21 >= emaSys.ema50
          ? 'UPTREND'
          : price < emaSys.ema21 && emaSys.ema21 <= emaSys.ema50
          ? 'DOWNTREND'
          : 'SIDEWAYS',
    },
  };
}

/**
 * Fast Two-Way Leveraged FX & Spot Metals Scanner Scorer from TradingView Row Data.
 * Shared across Node backend (`server/marketApi.ts`) and Standalone mobile engine (`standaloneMarketEngine.ts`).
 */
export function computeFastForexSignalFromTVRow(d: any[], decimals = 2): TechnicalSignal {
  const round = (v: number) => Number(v.toFixed(decimals));
  const minFloor = decimals >= 4 ? 0.0001 : decimals === 3 ? 0.005 : 0.5;
  const minRisk = decimals >= 4 ? 0.0001 : decimals === 3 ? 0.001 : 0.05;
  const isFineFX = decimals >= 3;
  const price = Number(d[5] ?? 0);
  const rsi14 = Number((d[7] ?? 50).toFixed(1));
  const ema20 = round(Number(d[8] ?? price));
  const ema50 = round(Number(d[9] ?? price));
  const sma200 = round(Number(d[10] ?? price));
  const macdLine = Number(d[11] ?? 0);
  const macdSig = Number(d[12] ?? 0);
  const histogram = macdLine - macdSig;
  const bbUpper = Number(d[13] ?? price * (isFineFX ? 1.012 : 1.02));
  const bbLower = Number(d[14] ?? price * (isFineFX ? 0.988 : 0.98));
  const atr14 = Math.max(
    price * (isFineFX ? 0.0035 : 0.0065),
    Number(d[15] ?? price * (isFineFX ? 0.006 : 0.012))
  );
  const high1m = Number(d[18] ?? bbUpper);
  const low1m = Number(d[19] ?? bbLower);
  const high3m = Number(d[20] ?? high1m);
  const low3m = Number(d[21] ?? low1m);

  const bbSpan = Math.max(0.00001, bbUpper - bbLower);
  const bbPercentB = Math.max(0, Math.min(100, Math.round(((price - bbLower) / bbSpan) * 100)));

  const supportCandidates = [low1m, bbLower, ema50, sma200].filter(
    (v) => v > 0 && v < price * (isFineFX ? 0.9985 : 0.996)
  );
  const support1 = round(
    Math.max(minFloor, supportCandidates.length ? Math.max(...supportCandidates) : price - atr14 * 1.5)
  );
  const support2 = round(Math.max(minFloor, Math.min(low3m || support1 * 0.985, support1 - atr14 * 1.4)));

  const resistanceCandidates = [high1m, bbUpper, ema50, sma200].filter(
    (v) => v > price * (isFineFX ? 1.0015 : 1.004)
  );
  const resistance1 = round(
    Math.max(
      price * (isFineFX ? 1.002 : 1.006),
      resistanceCandidates.length ? Math.min(...resistanceCandidates) : price + atr14 * 1.8
    )
  );
  const resistance2 = round(Math.max(resistance1 + atr14 * 1.4, high3m || resistance1 + atr14 * 2));

  let trendStatus: TechnicalSignal['trendStatus'] = 'SIDEWAYS';
  let trendThai = 'FX แกว่งออกข้าง (Sideways Range)';
  if (price > ema20 && ema20 >= ema50 && price >= sma200) {
    trendStatus = 'UPTREND';
    trendThai = 'FX ขาขึ้นแข็งแกร่ง (Buy Bias)';
  } else if (price >= sma200 && price < ema20) {
    trendStatus = 'PULLBACK';
    trendThai = 'ย่อพักฐานในขาขึ้น (Pullback Buy)';
  } else if (price < ema20 && ema20 <= ema50 && price <= sma200) {
    trendStatus = 'DOWNTREND';
    trendThai = 'FX ขาลงกดดัน (Sell Bias)';
  }

  let bias = 0;
  const reasons: string[] = [];
  if (price > sma200 && ema20 >= ema50) {
    bias += 24;
    reasons.push(`โครงสร้างยืนเหนือ EMA50/SMA200 หนุนฝั่ง BUY`);
  } else if (price < sma200 && ema20 <= ema50) {
    bias -= 24;
    reasons.push(`ราคาต่ำกว่า EMA50/SMA200 แรงกดดันฝั่ง SELL เด่น`);
  } else {
    reasons.push(`แนวโน้มก้ำกึ่ง รอเลือกทางชัดเจน`);
  }

  if (histogram > 0) {
    bias += 10;
    reasons.push(`MACD อยู่แดนบวก โมเมนตัมระยะสั้นหนุนฝั่งซื้อ`);
  } else if (histogram < 0) {
    bias -= 10;
    reasons.push(`MACD อยู่แดนลบ โมเมนตัมระยะสั้นกดดันฝั่งขาย`);
  }

  if (rsi14 <= 32) {
    bias += bias < -15 ? 8 : 16;
    reasons.push(`RSI ${rsi14} ตึงตัวล่าง ระวังดีดเด้ง (ห้ามไล่ SELL)`);
  } else if (rsi14 >= 68) {
    bias -= bias > 15 ? 8 : 16;
    reasons.push(`RSI ${rsi14} ตึงตัวบน เสี่ยงย่อพักฐาน (ห้ามไล่ BUY)`);
  } else if (bias > 0 && rsi14 >= 50) {
    bias += 6;
  } else if (bias < 0 && rsi14 <= 50) {
    bias -= 6;
  }

  // Location Awareness on Fast Scanner: require genuine reversal pressure before flipping strong trend;
  // otherwise dampen extension & enforce WAIT away from the opposing wall.
  const nearSupport = price <= support1 + atr14 * 0.65 || bbPercentB <= 18;
  const nearResistance = price >= resistance1 - atr14 * 0.65 || bbPercentB >= 82;
  const isStrongDowntrend = price < sma200 && ema20 < ema50;
  const isStrongUptrend = price > sma200 && ema20 > ema50;

  if (nearSupport && !nearResistance) {
    const canFlipBuyAtSup = (!isStrongDowntrend && (rsi14 <= 42 || histogram > 0)) || rsi14 <= 32;
    if (canFlipBuyAtSup) {
      bias += rsi14 <= 32 ? 18 : 14;
    } else if (bias < 0) {
      bias = Math.round(bias * 0.72);
    }
  } else if (nearResistance && !nearSupport) {
    const canFlipSellAtRes = (!isStrongUptrend && (rsi14 >= 58 || histogram < 0)) || rsi14 >= 68;
    if (canFlipSellAtRes) {
      bias -= rsi14 >= 68 ? 18 : 14;
    } else if (bias > 0) {
      bias = Math.round(bias * 0.72);
    }
  }

  const isBearBias = bias <= -8;
  const absBias = Math.abs(bias);
  const convictionScore = Math.max(25, Math.min(94, Math.round(48 + absBias * 0.95)));

  // Synchronized location explanation that strictly matches the resolved final trade direction
  if (nearSupport && !nearResistance) {
    reasons.push(
      !isBearBias
        ? `ราคาลงทดสอบแนวรับ ${support1} — ได้เปรียบวางแผนฝั่ง BUY`
        : `ราคาอยู่ชิดแนวรับ ${support1} — ห้ามไล่ SELL ที่พื้น รอเด้งขึ้นโซนต้าน`
    );
  } else if (nearResistance && !nearSupport) {
    reasons.push(
      isBearBias
        ? `ราคาขึ้นทดสอบแนวต้าน ${resistance1} — ได้เปรียบวางแผนฝั่ง SELL`
        : `ราคาอยู่ชิดแนวต้าน ${resistance1} — ห้ามไล่ BUY ชนเพดาน รอย่อแนวรับ`
    );
  }

  let action: SignalAction = 'WAIT';
  let actionLabel = 'รอย่อ/เด้ง';
  let shortReason = 'รอเข้าโซนได้เปรียบ';
  let headline = 'รอราคาทดสอบแนวรับหรือแนวต้านสำคัญเพื่อวางแผน Leverage R:R >= 1.8x';

  let idealEntryLow: number;
  let idealEntryHigh: number;
  let stopLoss: number;
  let takeProfit1: number;
  let takeProfit2: number;

  const buildShortLevels = (isWaitMode: boolean) => {
    let eLo: number;
    let eHi: number;
    if (!isWaitMode) {
      eLo = round(Math.max(minFloor, price - atr14 * 0.12));
      eHi = round(Math.max(eLo + minRisk, Math.min(resistance1, price + atr14 * 0.35)));
    } else {
      const supplyMid = Math.min(resistance1, Math.max(price + atr14 * 0.45, ema20));
      eLo = round(Math.max(price + minRisk, supplyMid - atr14 * 0.2));
      eHi = round(Math.max(eLo + minRisk, Math.min(resistance1, supplyMid + atr14 * 0.25)));
    }
    const ref = (eLo + eHi) / 2;
    const sl = round(Math.min(eHi + atr14 * 2.4, Math.max(eHi + atr14 * 1.35, resistance1 + atr14 * 0.35)));
    const riskD = Math.max(minRisk, sl - ref);
    const tp1 = round(Math.max(minFloor, Math.min(support1, ref - riskD * 1.9)));
    const tp2 = round(Math.max(minFloor, Math.min(support2, tp1 - riskD * 0.9)));
    return { eLo, eHi, sl, tp1, tp2 };
  };

  const buildLongLevels = (isWaitMode: boolean) => {
    let eLo: number;
    let eHi: number;
    if (!isWaitMode) {
      eLo = round(Math.max(minFloor, Math.max(support1, price - atr14 * 0.35)));
      eHi = round(Math.max(eLo + minRisk, price + atr14 * 0.12));
    } else {
      const demandMid = Math.max(support1, Math.min(price - atr14 * 0.45, ema20));
      eHi = round(Math.max(minFloor, Math.min(price - minRisk, demandMid + atr14 * 0.2)));
      eLo = round(Math.max(minFloor, Math.min(eHi - minRisk, Math.max(support1, demandMid - atr14 * 0.25))));
    }
    const ref = (eLo + eHi) / 2;
    const sl = round(Math.max(minFloor, Math.max(eLo - atr14 * 2.4, Math.min(eLo - atr14 * 1.35, support1 - atr14 * 0.35))));
    const riskD = Math.max(minRisk, ref - sl);
    const tp1 = round(Math.max(resistance1, ref + riskD * 1.9));
    const tp2 = round(Math.max(resistance2, tp1 + riskD * 0.9));
    return { eLo, eHi, sl, tp1, tp2 };
  };

  if (absBias < 12) {
    const lvls = isBearBias ? buildShortLevels(true) : buildLongLevels(true);
    idealEntryLow = lvls.eLo;
    idealEntryHigh = lvls.eHi;
    stopLoss = lvls.sl;
    takeProfit1 = lvls.tp1;
    takeProfit2 = lvls.tp2;
    action = 'EXIT';
    actionLabel = 'งดเทรด';
    shortReason = 'กรอบแคบไร้ทิศทาง (Chop)';
    headline = 'คู่เงินแกว่งออกข้างไม่มีทิศทางชัดเจน ชะลอการเปิด Leverage เพื่อรักษาทุน';
  } else if (isBearBias) {
    const overextendedSell = rsi14 <= 34 || bbPercentB <= 12 || (nearSupport && !nearResistance);
    const wantEntry = !overextendedSell && absBias >= 24 && convictionScore >= 66;
    let lvls = buildShortLevels(!wantEntry);
    const liveRisk = Math.max(minRisk, lvls.sl - price);
    const liveReward = Math.max(0, price - lvls.tp1);
    const liveRr = liveReward / liveRisk;

    if (wantEntry && liveRr >= 1.8) {
      action = 'ENTRY';
      actionLabel = 'เข้า SELL';
      shortReason = nearResistance ? `ถึงแนวต้าน — เข้า SELL (R:R ${liveRr.toFixed(1)}x)` : `SELL ตามเทรนด์ (R:R ${liveRr.toFixed(1)}x)`;
      headline = `ราคาใกล้โซนต้านและโครงสร้างขาลงหนุน พิจารณา SELL คุม SL เหนือ ${lvls.sl}`;
    } else {
      if (wantEntry) lvls = buildShortLevels(true);
      action = 'WAIT';
      actionLabel = 'รอเด้ง SELL';
      shortReason = nearSupport ? `ชนแนวรับ — รอเด้งดัก SELL โซนต้าน` : overextendedSell ? `RSI ${rsi14} ลงลึก — รอเด้งดัก SELL` : `รอเด้งชนโซนต้าน ${lvls.eLo}`;
      headline = `ห้ามไล่ SELL ใกล้แนวรับ — รอเด้งขึ้นโซนต้าน ${lvls.eLo}–${lvls.eHi}`;
    }
    idealEntryLow = lvls.eLo;
    idealEntryHigh = lvls.eHi;
    stopLoss = lvls.sl;
    takeProfit1 = lvls.tp1;
    takeProfit2 = lvls.tp2;
  } else {
    const overextendedBuy = rsi14 >= 66 || bbPercentB >= 88 || (nearResistance && !nearSupport);
    const wantEntry = !overextendedBuy && absBias >= 24 && convictionScore >= 66;
    let lvls = buildLongLevels(!wantEntry);
    const liveRisk = Math.max(minRisk, price - lvls.sl);
    const liveReward = Math.max(0, lvls.tp1 - price);
    const liveRr = liveReward / liveRisk;

    if (wantEntry && liveRr >= 1.8) {
      action = 'ENTRY';
      actionLabel = 'เข้า BUY';
      shortReason = nearSupport ? `ถึงแนวรับ — เข้า BUY (R:R ${liveRr.toFixed(1)}x)` : `BUY ตามเทรนด์ (R:R ${liveRr.toFixed(1)}x)`;
      headline = `ราคาใกล้แนวรับและองค์ประกอบหนุน พิจารณาเปิด BUY คุม SL ใต้ ${lvls.sl}`;
    } else {
      if (wantEntry) lvls = buildLongLevels(true);
      action = 'WAIT';
      actionLabel = 'รอย่อ BUY';
      shortReason = nearResistance ? `ชนแนวต้าน — รอย่อดัก BUY แนวรับ` : overextendedBuy ? `RSI ${rsi14} สูง — รอย่อดัก BUY` : `รอย่อแนวรับ ${lvls.eHi}`;
      headline = `ห้ามไล่ BUY ชนแนวต้าน — ตั้ง Limit BUY เมื่อย่อลงโซนรับ ${lvls.eLo}–${lvls.eHi}`;
    }
    idealEntryLow = lvls.eLo;
    idealEntryHigh = lvls.eHi;
    stopLoss = lvls.sl;
    takeProfit1 = lvls.tp1;
    takeProfit2 = lvls.tp2;
  }

  const refAnchor = action === 'ENTRY' ? price : (idealEntryLow + idealEntryHigh) / 2;
  const finalRisk = Math.max(minRisk, Math.abs(refAnchor - stopLoss));
  const finalReward = Math.max(minRisk, Math.abs(takeProfit1 - refAnchor));
  const riskReward = Number((finalReward / finalRisk).toFixed(2));

  return {
    action,
    actionLabel,
    shortReason,
    headline,
    score: convictionScore,
    rsi14,
    ema20,
    ema50,
    sma200,
    macdHistogram: Number(histogram.toFixed(decimals >= 4 ? 5 : 3)),
    bbPercentB,
    atr14: round(atr14),
    trendStatus,
    trendThai,
    support1,
    support2,
    resistance1,
    resistance2,
    idealEntryLow: Math.min(idealEntryLow, idealEntryHigh),
    idealEntryHigh: Math.max(idealEntryLow, idealEntryHigh),
    stopLoss,
    takeProfit1,
    takeProfit2,
    riskReward,
    reasons,
  };
}
