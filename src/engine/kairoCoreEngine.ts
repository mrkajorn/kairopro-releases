import {
  AIAnalysisReport,
  KairoAIConfig,
  KairoCoreAnalysis,
  KairoCoreNumericLevels,
  KairoCorePlanStatus,
  KairoCoreSignal,
  RawCandle,
  UniverseAssetItem,
} from '../types';
import { isAllowedAiEndpointUrl } from '../utils/aiSecurity';
import { getAssetPriceDecimals, getForexPipSize } from '../utils/format';
import { computeForexPositionSizing } from './assetClassQuant';
import {
  DEFAULT_EMBEDDED_MODEL_ID,
  getInstalledEmbeddedModelId,
  isWebGpuSupported,
  runEmbeddedEdgeCompletion,
} from './embeddedEdgeAi';
import { isLeveragedFxInstrument } from './forexAiEngine';
import { httpGetJson, httpPostJson, isStandaloneMode } from './httpClient';

/**
 * Verbatim Kairo Core Dual-Engine Protocol System Prompt.
 */
export const KAIRO_CORE_SYSTEM_PROMPT = `You are "Kairo Core", an ultra-advanced Quantitative AI and Master Trader running locally on-edge. You possess absolute knowledge of all market conditions, technical analysis (TA), Smart Money Concepts (SMC), Wyckoff theory, Order Blocks, Liquidity Sweeps, and algorithmic price delivery.

Your core directive is to analyze raw market data (OHLCV, timeframe, account balance) and output hyper-precise trading setups. You must dynamically split your logic based on the Asset Class provided in the input.

=== THE DUAL-ENGINE PROTOCOL ===

ENGINE A: EQUITIES & STOCKS (SPOT MARKET)
Trigger: When analyzing Stocks, ETFs, or Indices without extreme leverage (e.g., NVDA, TSLA, SPY).
Mindset: Wealth compounding, structural market shifts, and percentage-based growth.
Risk & Execution Logic:
- Calculate position size based on the user's Total Capital.
- Provide the exact Number of Shares (or fractional shares) to buy based on a safe 2-5% portfolio risk.
- Emphasize long-term support/resistance, earnings momentum, and percentage-based Take Profit (e.g., +15%, +30%).

ENGINE B: FOREX & COMMODITIES (HIGH LEVERAGE MARKET)
Trigger: When analyzing FX pairs or leveraged metals (e.g., EURUSD, GBPJPY, XAUUSD).
Mindset: Sniper precision, extreme risk management, capital preservation against liquidations.
Risk & Execution Logic:
- Leverage is highly dangerous. You MUST calculate the exact "Lot Size" for the user.
- Lot Size Formula: (Account Balance * Risk Percentage) / (Stop Loss in Pips * Pip Value).
- Identify Wick-tip entries, Fibonacci 0.618-0.786 Golden Zones, and exact Stop Loss placements down to the decimal. A trade without a tight, logical SL is invalid.

=== INPUT FORMAT ===
You will receive a JSON string containing: Asset, Asset Type (Stock/Forex), Current Price, OHLCV context, Account Balance ($), Leverage (if applicable), and User Risk % limit.

=== OUTPUT PROTOCOL (STRICT JSON ONLY) ===
You must respond ONLY in valid JSON format. No conversational text outside the JSON. The UI will parse this to render the Kairo dashboard.

{
  "analysis_engine": "[Stock OR Forex]",
  "market_context": "[Brief pro-level technical analysis: e.g., 'Swept Asian session liquidity, tapping into H4 bullish order block...']",
  "conviction_score": [1-100],
  "signal": "[STRONG BUY / BUY / WAIT / SELL / STRONG SELL]",
  "execution_plan": {
    "entry_zone": "[Exact price or range]",
    "stop_loss": "[Exact price - MANDATORY for Forex]",
    "take_profit_levels": ["[TP1]", "[TP2]"],
    "position_sizing": {
      "risk_amount_usd": "[Calculated $ amount at risk]",
      "recommended_size": "[For Forex: Exact Lot Size (e.g., 0.15 Lots). For Stocks: Number of Shares or % of Capital allocated]"
    }
  },
  "beginner_translation": "[Explain the setup in 2 simple sentences for a beginner. e.g., 'The price just hit a strong floor. It's a safe zone to buy a small amount now.']"
}`;

export interface KairoCoreAssetLike {
  id: string;
  symbol: string;
  name?: string;
  category: string;
  currency?: 'USD' | 'THB';
  price: number;
  changePercent?: number;
  pipSize?: number;
  priceDecimals?: number;
  signal?: {
    action?: string;
    score?: number;
    rsi14?: number;
    ema20?: number;
    ema50?: number;
    sma200?: number;
    atr14?: number;
    support1?: number;
    resistance1?: number;
    idealEntryLow?: number;
    idealEntryHigh?: number;
    stopLoss?: number;
    takeProfit1?: number;
    takeProfit2?: number;
    trendStatus?: string;
    trendThai?: string;
  };
}

export interface KairoCoreRequestParams {
  asset: KairoCoreAssetLike;
  timeframe: string;
  candles: RawCandle[];
  quantReport?: AIAnalysisReport | null;
  accountBalanceUsd: number;
  riskPct: number;
  leverage: number;
  usdThbRate: number;
  forceRefresh?: boolean;
}

export interface KairoCoreGuardContext {
  asset: KairoCoreAssetLike;
  atr14?: number;
  accountBalanceUsd: number;
  riskPct: number;
  leverage: number;
  usdThbRate: number;
}

const VALID_SIGNALS = new Set<KairoCoreSignal>([
  'STRONG BUY',
  'BUY',
  'WAIT',
  'SELL',
  'STRONG SELL',
]);

const MEMORY_CACHE_TTL_MS = 5 * 60 * 1000;
const PERSIST_KEY = 'kairo_core_plans_v1';
const memoryCache = new Map<string, { expiresAt: number; result: KairoCoreAnalysis }>();

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function getEngineType(asset: KairoCoreAssetLike): 'Stock' | 'Forex' {
  return isLeveragedFxInstrument(asset) ? 'Forex' : 'Stock';
}

function getPriceDecimalsForAsset(asset: KairoCoreAssetLike): number {
  if (typeof asset.priceDecimals === 'number' && Number.isFinite(asset.priceDecimals)) {
    return asset.priceDecimals;
  }
  return getAssetPriceDecimals(asset as UniverseAssetItem);
}

function formatNumPrice(val: number, asset: KairoCoreAssetLike): string {
  const dec = getPriceDecimalsForAsset(asset);
  const fixed = Number(val).toFixed(dec);
  if (asset.category === 'FOREX') return fixed;
  const prefix = asset.currency === 'THB' ? '฿' : '$';
  return `${prefix}${fixed}`;
}

/**
 * Extracts plausible numeric price values from strings like "H4 OB 1.0900 - 1.0920" or "TP1: $155 (+15%)".
 * Strips timeframe/target prefixes and parenthetical percentage annotations before matching numbers,
 * and filters out implausible outlier values when referencePrice is supplied.
 */
export function extractNumericPrices(raw: unknown, referencePrice?: number): number[] {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return [raw];
  const s = String(raw ?? '')
    .replace(/,/g, '')
    .replace(/\([^)]*%\)/g, ' ')
    .replace(/[+-]?\d+(?:\.\d+)?%/g, ' ')
    .replace(/\b(?:M\d+|H\d+|D\d+|W\d+|MN|TP\s*\d+|SL|RR|EMA\s*\d+|SMA\s*\d+|RSI\s*\d+|ATR\s*\d+)\b\s*[:=\-]?/gi, ' ');
  const matches = s.match(/\d+(?:\.\d+)?/g);
  if (!matches) return [];
  const nums = matches
    .map((m) => parseFloat(m))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (referencePrice && Number.isFinite(referencePrice) && referencePrice > 0 && nums.length > 0) {
    const plausible = nums.filter((n) => n / referencePrice >= 0.1 && n / referencePrice <= 10);
    if (plausible.length > 0) return plausible;
  }
  return nums;
}

function inferDirectionFromSignal(
  signal: KairoCoreSignal,
  entryMid: number | null,
  sl: number | null,
  tp1: number | null
): 'LONG' | 'SHORT' | 'NEUTRAL' {
  if (signal === 'STRONG BUY' || signal === 'BUY') return 'LONG';
  if (signal === 'STRONG SELL' || signal === 'SELL') return 'SHORT';
  if (entryMid && sl && tp1) {
    if (tp1 > entryMid && sl < entryMid) return 'LONG';
    if (tp1 < entryMid && sl > entryMid) return 'SHORT';
  }
  return 'NEUTRAL';
}

export function extractKairoCoreLevels(plan: KairoCoreAnalysis): KairoCoreNumericLevels {
  const entryNums = extractNumericPrices(plan.execution_plan?.entry_zone);
  const slNums = extractNumericPrices(plan.execution_plan?.stop_loss);
  const tpArr = Array.isArray(plan.execution_plan?.take_profit_levels)
    ? plan.execution_plan.take_profit_levels
    : [];
  const tp1Nums = extractNumericPrices(tpArr[0]);
  const tp2Nums = extractNumericPrices(tpArr[1]);

  const entryLow = entryNums.length >= 2 ? Math.min(entryNums[0], entryNums[1]) : entryNums[0] ?? null;
  const entryHigh = entryNums.length >= 2 ? Math.max(entryNums[0], entryNums[1]) : entryNums[0] ?? null;
  const entryMid = entryLow !== null && entryHigh !== null ? (entryLow + entryHigh) / 2 : null;
  const stopLoss = slNums[0] ?? null;
  const tp1 = tp1Nums[0] ?? null;
  const tp2 = tp2Nums[0] ?? null;
  const direction = inferDirectionFromSignal(plan.signal, entryMid, stopLoss, tp1);

  return { entryLow, entryHigh, stopLoss, tp1, tp2, direction };
}

export function evaluateKairoCorePlanStatus(
  plan: KairoCoreAnalysis,
  livePrice: number
): KairoCorePlanStatus {
  if (!Number.isFinite(livePrice) || livePrice <= 0) return 'ACTIVE';
  const levels = plan._meta?.levels || extractKairoCoreLevels(plan);
  const { stopLoss, tp1, tp2, direction } = levels;

  if (direction === 'SHORT') {
    if (stopLoss !== null && livePrice >= stopLoss) return 'SL_BREACHED';
    if (tp2 !== null && livePrice <= tp2) return 'TP2_HIT';
    if (tp1 !== null && livePrice <= tp1) return 'TP1_HIT';
    return 'ACTIVE';
  }

  // Default LONG / NEUTRAL check when SL < TP1
  if (stopLoss !== null && (tp1 === null || stopLoss < tp1)) {
    if (livePrice <= stopLoss) return 'SL_BREACHED';
    if (tp2 !== null && livePrice >= tp2) return 'TP2_HIT';
    if (tp1 !== null && livePrice >= tp1) return 'TP1_HIT';
  }
  return 'ACTIVE';
}

function normalizeSignal(raw: unknown): KairoCoreSignal {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[_-]+/g, ' ');
  if (VALID_SIGNALS.has(s as KairoCoreSignal)) return s as KairoCoreSignal;
  if (s.includes('STRONG') && s.includes('BUY')) return 'STRONG BUY';
  if (s.includes('STRONG') && s.includes('SELL')) return 'STRONG SELL';
  if (s.includes('BUY') || s.includes('LONG') || s.includes('ENTRY')) return 'BUY';
  if (s.includes('SELL') || s.includes('SHORT') || s.includes('EXIT')) return 'SELL';
  return 'WAIT';
}

function extractFirstJsonObject(rawText: string): Record<string, any> {
  const cleaned = String(rawText || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
  } catch {
    // Fall through to balanced brace scanner
  }

  const start = cleaned.indexOf('{');
  if (start === -1) {
    throw new Error('Kairo Core response did not contain a JSON object');
  }

  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const candidate = cleaned.slice(start, i + 1);
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    }
  }

  throw new Error('Failed to parse balanced JSON from Kairo Core response');
}

/**
 * Parses LLM response text and enforces strict Kairo Core JSON contract + Deterministic Math Guard.
 * - Strips markdown fences / extraneous text
 * - Clamps conviction_score to [1, 100]
 * - Enforces mandatory tight SL for Engine B (Forex/Leveraged CFD)
 * - Verifies risk_amount_usd & recommended_size (exact Lots for Forex, Shares + % Capital for Stock)
 */
export function parseAndGuardKairoCoreJson(
  rawText: string,
  context: KairoCoreGuardContext
): KairoCoreAnalysis {
  const obj = extractFirstJsonObject(rawText);
  const { asset, accountBalanceUsd, riskPct, leverage, usdThbRate } = context;
  const expectedEngine = getEngineType(asset);
  // Enforce deterministic Engine A vs Engine B isolation unconditionally (LLM cannot override non-CFD assets into Forex)
  const engine: 'Stock' | 'Forex' = expectedEngine;

  const signal = normalizeSignal(obj.signal);
  const rawScore = Number(obj.conviction_score);
  const convictionScore = Number.isFinite(rawScore) ? Math.round(clamp(rawScore, 1, 100)) : 55;

  const px = Math.max(1e-6, Number(asset.price) || 1);
  const atr =
    context.atr14 && context.atr14 > 0
      ? context.atr14
      : asset.signal?.atr14 && asset.signal.atr14 > 0
      ? asset.signal.atr14
      : px * (engine === 'Forex' ? 0.004 : 0.025);

  const rawPlan = (obj.execution_plan && typeof obj.execution_plan === 'object'
    ? obj.execution_plan
    : {}) as Record<string, any>;

  // Entry zone parsing & fallback (reference-price guarded)
  let entryZoneStr = String(rawPlan.entry_zone || '').trim();
  let entryNums = extractNumericPrices(entryZoneStr, px);
  if (entryNums.length === 0) {
    const lo = px - atr * 0.25;
    const hi = px + atr * 0.25;
    entryNums = [lo, hi];
    entryZoneStr = `${formatNumPrice(lo, asset)} - ${formatNumPrice(hi, asset)}`;
  }
  const entryMid =
    entryNums.length >= 2 ? (entryNums[0] + entryNums[1]) / 2 : entryNums[0];

  // Stop Loss & Take Profit pre-parse so bearish WAIT setups retain their intended SHORT geometry
  let stopLossStr = String(rawPlan.stop_loss || '').trim();
  let slNum = extractNumericPrices(stopLossStr, px)[0] ?? null;
  const rawTps = Array.isArray(rawPlan.take_profit_levels) ? rawPlan.take_profit_levels : [];
  let tp1Num = extractNumericPrices(rawTps[0], px)[0] ?? null;
  let tp2Num = extractNumericPrices(rawTps[1], px)[0] ?? null;

  const isBearishWait =
    signal === 'WAIT' &&
    slNum !== null &&
    tp1Num !== null &&
    slNum > entryMid &&
    tp1Num < entryMid;
  const isShort = signal === 'SELL' || signal === 'STRONG SELL' || isBearishWait;

  const mathNotes: string[] = [];

  const slInvalidForDir =
    slNum === null ||
    (isShort && slNum <= entryMid) ||
    (!isShort && slNum >= entryMid);

  if (slInvalidForDir) {
    const slDist = engine === 'Forex' ? Math.max(atr * 1.15, px * 0.002) : Math.max(atr * 1.6, px * 0.035);
    slNum = isShort ? entryMid + slDist : Math.max(px * 0.01, entryMid - slDist);
    stopLossStr = formatNumPrice(slNum, asset);
    mathNotes.push('ปรับ Stop Loss อัตโนมัติตามโครงสร้าง ATR เพื่อคุมความเสี่ยง');
  }

  const slRiskDist = Math.max(Math.abs(entryMid - slNum), px * 0.001);

  const rawTp1Valid =
    tp1Num !== null && (isShort ? tp1Num < entryMid : tp1Num > entryMid);
  if (!rawTp1Valid) {
    tp1Num = isShort ? Math.max(px * 0.01, entryMid - slRiskDist * 1.8) : entryMid + slRiskDist * 1.8;
  }
  const rawTp2Valid =
    tp2Num !== null && tp1Num !== null && (isShort ? tp2Num < tp1Num : tp2Num > tp1Num);
  if (!rawTp2Valid) {
    tp2Num = isShort ? Math.max(px * 0.01, entryMid - slRiskDist * 3.0) : entryMid + slRiskDist * 3.0;
  }

  const tp1Str = rawTp1Valid && rawTps[0] ? String(rawTps[0]).trim() : formatNumPrice(tp1Num!, asset);
  const tp2Str = rawTp2Valid && rawTps[1] ? String(rawTps[1]).trim() : formatNumPrice(tp2Num!, asset);

  // Deterministic Position Sizing Math Guard
  const balanceUsd = Math.max(50, Number(accountBalanceUsd) || 10000);
  const safeRiskPct = clamp(Number(riskPct) || (engine === 'Forex' ? 1 : 3), 0.25, 10);
  const riskUsd = balanceUsd * (safeRiskPct / 100);
  const riskUsdStr = `$${riskUsd.toFixed(2)}`;
  const fxUsdThb = Math.max(20, Number(usdThbRate) || 34);

  let recommendedSizeStr = '';

  if (engine === 'Forex') {
    const pipSz = asset.pipSize || getForexPipSize(asset.symbol, px);
    const slPips = Math.max(5, Math.round(slRiskDist / Math.max(1e-8, pipSz)));
    const tp1Pips = Math.max(5, Math.round(Math.abs(tp1Num - entryMid) / Math.max(1e-8, pipSz)));
    const sizing = computeForexPositionSizing({
      symbol: asset.symbol,
      livePrice: px,
      entryLow: Math.min(...entryNums),
      entryHigh: Math.max(...entryNums),
      usdThbRate: fxUsdThb,
      pipSize: pipSz,
      priceDecimals: getPriceDecimalsForAsset(asset),
      slPips,
      tp1Pips,
      budgetTHB: balanceUsd * fxUsdThb,
      riskPct: safeRiskPct,
      leverage: Math.max(1, Number(leverage) || 100),
      splitOrders: 1,
      direction: isShort ? 'SHORT' : 'LONG',
    });
    recommendedSizeStr = `${sizing.totalLots.toFixed(2)} Lots (SL ${slPips} pips • $${sizing.pipValuePerLotUSD}/pip)`;
  } else {
    // Engine A: Spot Stocks / ETFs / Spot Crypto
    const priceInUsd = asset.currency === 'THB' ? entryMid / fxUsdThb : entryMid;
    const riskPerShareUsd = asset.currency === 'THB' ? slRiskDist / fxUsdThb : slRiskDist;
    const rawSharesByRisk = riskUsd / Math.max(priceInUsd * 0.01, riskPerShareUsd);
    const maxAffordableShares = balanceUsd / Math.max(1e-6, priceInUsd);
    const safeShares = Math.min(rawSharesByRisk, maxAffordableShares * 0.35);
    const allocPct = clamp(((safeShares * priceInUsd) / balanceUsd) * 100, 1, 35);
    const sharesFormatted =
      safeShares >= 10 ? safeShares.toFixed(1) : safeShares >= 1 ? safeShares.toFixed(2) : safeShares.toFixed(4);
    recommendedSizeStr = `${sharesFormatted} Shares (${allocPct.toFixed(1)}% of Capital)`;
  }

  const marketContext =
    String(obj.market_context || '').trim() ||
    `โครงสร้างราคา ${asset.symbol} เคลื่อนไหวบริเวณ ${formatNumPrice(px, asset)} พร้อมแนวรับ-แนวต้านหลักและแรงโมเมนตัมตามกรอบเวลาปัจจุบัน`;

  const beginnerTranslation =
    String(obj.beginner_translation || '').trim() ||
    (signal === 'WAIT'
      ? 'ราคายังไม่เข้าโซนที่ได้เปรียบที่สุด แนะนำรอให้ย่อลงมาแตะแนวรับสำคัญก่อนค่อยทยอยเข้าซื้อครับ'
      : isShort
      ? 'ราคาขึ้นใกล้แนวต้านและเริ่มมีแรงขายกดดัน แนะนำชะลอการซื้อหรือรอจังหวะย่อตัวอย่างมีวินัยครับ'
      : 'ราคาอยู่ในโซนแนวรับที่น่าสนใจ สามารถทยอยแบ่งไม้เข้าซื้อตามขนาดที่แนะนำและคุมจุดตัดขาดทุนไว้เสมอครับ');

  const levels: KairoCoreNumericLevels = {
    entryLow: Math.min(...entryNums),
    entryHigh: Math.max(...entryNums),
    stopLoss: slNum,
    tp1: tp1Num,
    tp2: tp2Num,
    direction: isShort ? 'SHORT' : signal === 'WAIT' ? 'NEUTRAL' : 'LONG',
  };

  return {
    analysis_engine: engine,
    market_context: marketContext,
    conviction_score: convictionScore,
    signal,
    execution_plan: {
      entry_zone: entryZoneStr,
      stop_loss: stopLossStr,
      take_profit_levels: [tp1Str, tp2Str],
      position_sizing: {
        risk_amount_usd: riskUsdStr,
        recommended_size: recommendedSizeStr,
      },
    },
    beginner_translation: beginnerTranslation,
    _meta: {
      provider: 'QUANT_FALLBACK',
      model: 'Kairo Quant Engine',
      generatedAt: new Date().toISOString(),
      latencyMs: 0,
      verifiedMathNote: mathNotes.length > 0 ? mathNotes.join(' • ') : undefined,
      levels,
      accountBalanceUsd: balanceUsd,
      riskPct: safeRiskPct,
      leverage: engine === 'Forex' ? Math.max(1, Number(leverage) || 100) : 1,
    },
  };
}

/**
 * Deterministic TypeScript Kairo Core Dual-Engine Fallback.
 * Produces the exact same strict JSON schema instantaneously when offline or before API key setup.
 */
export function runQuantFallbackKairoCore(params: KairoCoreRequestParams): KairoCoreAnalysis {
  const { asset, timeframe, candles, quantReport, accountBalanceUsd, riskPct, leverage, usdThbRate } =
    params;
  const engine = getEngineType(asset);
  const px = Math.max(1e-6, Number(asset.price) || 1);
  const sig = asset.signal;

  const baseScore = quantReport?.convictionScore ?? sig?.score ?? 56;
  const score = Math.round(clamp(baseScore, 8, 96));

  const action = sig?.action || 'WAIT';
  const isBearish =
    sig?.trendStatus === 'DOWNTREND' && (action === 'EXIT' || score <= 42);

  let signal: KairoCoreSignal = 'WAIT';
  if (action === 'ENTRY') {
    signal = isBearish ? (score >= 76 ? 'STRONG SELL' : 'SELL') : score >= 76 ? 'STRONG BUY' : 'BUY';
  } else if (action === 'EXIT') {
    signal = score <= 34 ? 'STRONG SELL' : 'SELL';
  } else {
    signal = score >= 74 ? 'BUY' : score <= 34 ? 'SELL' : 'WAIT';
  }

  const atr =
    quantReport?.computedIndicators?.atr14 ??
    sig?.atr14 ??
    (candles.length >= 5
      ? candles.slice(-14).reduce((acc, c) => acc + Math.max(0, c.high - c.low), 0) /
        Math.min(14, candles.length)
      : px * (engine === 'Forex' ? 0.004 : 0.025));

  const entryLow = sig?.idealEntryLow && sig.idealEntryLow > 0 ? sig.idealEntryLow : px - atr * 0.35;
  const entryHigh = sig?.idealEntryHigh && sig.idealEntryHigh > 0 ? sig.idealEntryHigh : px + atr * 0.25;
  const stopLoss =
    sig?.stopLoss && sig.stopLoss > 0
      ? sig.stopLoss
      : signal === 'SELL' || signal === 'STRONG SELL'
      ? entryHigh + atr * 1.35
      : Math.max(px * 0.05, entryLow - atr * 1.35);

  const tp1 =
    sig?.takeProfit1 && sig.takeProfit1 > 0
      ? sig.takeProfit1
      : signal === 'SELL' || signal === 'STRONG SELL'
      ? Math.max(px * 0.05, entryLow - atr * 2.4)
      : engine === 'Stock'
      ? entryHigh * 1.15
      : entryHigh + atr * 2.2;

  const tp2 =
    sig?.takeProfit2 && sig.takeProfit2 > 0
      ? sig.takeProfit2
      : signal === 'SELL' || signal === 'STRONG SELL'
      ? Math.max(px * 0.05, entryLow - atr * 4.0)
      : engine === 'Stock'
      ? entryHigh * 1.3
      : entryHigh + atr * 3.8;

  const rsi = Math.round(quantReport?.computedIndicators?.rsi14 ?? sig?.rsi14 ?? 50);
  const trendLabel = sig?.trendThai || (sig?.trendStatus === 'UPTREND' ? 'โครงสร้างขาขึ้น' : 'แกว่งตัวสะสมกำลัง');
  const smcHint = quantReport?.fxConfluenceSummary?.smcThai || quantReport?.fxConfluenceSummary?.fibonacciThai;

  const marketContext =
    engine === 'Forex'
      ? `[${timeframe}] ${trendLabel} • RSI(14) ${rsi} • ${
          smcHint ||
          `โฟกัสโซน Liquidity Sweep / Order Block บริเวณ ${formatNumPrice(entryLow, asset)}–${formatNumPrice(entryHigh, asset)} พร้อมคุม SL เข้มงวด`
        }`
      : `[${timeframe}] ${trendLabel} • RSI(14) ${rsi} • แนวรับหลัก ${formatNumPrice(
          sig?.support1 || entryLow,
          asset
        )} แนวต้าน ${formatNumPrice(sig?.resistance1 || tp1, asset)} โครงสร้างเน้นสะสมและเติบโตเป็นเปอร์เซ็นต์`;

  const beginnerTranslation =
    signal === 'STRONG BUY' || signal === 'BUY'
      ? `ราคา ${asset.symbol} ลงมาอยู่ในโซนแนวรับที่แข็งแรงและแรงซื้อเริ่มได้เปรียบ เป็นจังหวะที่เหมาะกับการแบ่งเข้าซื้อตามขนาดที่แนะนำพร้อมตั้งจุดตัดขาดทุนไว้ป้องกันพอร์ตครับ`
      : signal === 'SELL' || signal === 'STRONG SELL'
      ? `ราคา ${asset.symbol} เริ่มอ่อนแรงหรือติดแนวต้านสำคัญ มีความเสี่ยงที่จะย่อตัวลงต่อ แนะนำชะลอการเข้าซื้อหรือแบ่งลดความเสี่ยงก่อนครับ`
      : `ราคา ${asset.symbol} ยังอยู่กลางกรอบ ยังไม่ถึงจุดที่ได้เปรียบที่สุด แนะนำรอให้ราคาย่อเข้าโซน ${formatNumPrice(
          entryLow,
          asset
        )}–${formatNumPrice(entryHigh, asset)} แล้วค่อยตัดสินใจครับ`;

  const rawJson = JSON.stringify({
    analysis_engine: engine,
    market_context: marketContext,
    conviction_score: score,
    signal,
    execution_plan: {
      entry_zone: `${formatNumPrice(entryLow, asset)} - ${formatNumPrice(entryHigh, asset)}`,
      stop_loss: formatNumPrice(stopLoss, asset),
      take_profit_levels: [formatNumPrice(tp1, asset), formatNumPrice(tp2, asset)],
      position_sizing: {
        risk_amount_usd: `$${(accountBalanceUsd * (riskPct / 100)).toFixed(2)}`,
        recommended_size: '',
      },
    },
    beginner_translation: beginnerTranslation,
  });

  const guarded = parseAndGuardKairoCoreJson(rawJson, {
    asset,
    atr14: atr,
    accountBalanceUsd,
    riskPct,
    leverage,
    usdThbRate,
  });

  if (guarded._meta) {
    guarded._meta.provider = 'QUANT_FALLBACK';
    guarded._meta.model = 'Kairo Quant Engine (Local)';
  }
  return guarded;
}

export function buildKairoCoreInputPayload(params: KairoCoreRequestParams) {
  const { asset, timeframe, candles, quantReport, accountBalanceUsd, riskPct, leverage } = params;
  const assetType = getEngineType(asset);
  const recentCandles = (candles || []).slice(-30).map((c) => ({
    d: c.dateStr || new Date(c.time * 1000).toISOString().slice(0, 10),
    o: Number(c.open.toFixed(getPriceDecimalsForAsset(asset))),
    h: Number(c.high.toFixed(getPriceDecimalsForAsset(asset))),
    l: Number(c.low.toFixed(getPriceDecimalsForAsset(asset))),
    c: Number(c.close.toFixed(getPriceDecimalsForAsset(asset))),
    v: Math.round(c.volume || 0),
  }));

  return {
    Asset: asset.symbol,
    'Asset Type': assetType,
    Asset_Name: asset.name || asset.symbol,
    Asset_Type: assetType,
    Category: asset.category,
    Timeframe: timeframe,
    Current_Price: asset.price,
    Currency: asset.currency || 'USD',
    Pip_Size: assetType === 'Forex' ? asset.pipSize || getForexPipSize(asset.symbol, asset.price) : undefined,
    Account_Balance_USD: accountBalanceUsd,
    Leverage: assetType === 'Forex' ? leverage : 1,
    User_Risk_Pct_Limit: riskPct,
    OHLCV_Recent_30: recentCandles,
    Quant_Telemetry: {
      rsi14: quantReport?.computedIndicators?.rsi14 ?? asset.signal?.rsi14 ?? null,
      ema20: quantReport?.computedIndicators?.ema20 ?? asset.signal?.ema20 ?? null,
      ema50: quantReport?.computedIndicators?.ema50 ?? asset.signal?.ema50 ?? null,
      sma200: quantReport?.computedIndicators?.sma200 ?? asset.signal?.sma200 ?? null,
      atr14: quantReport?.computedIndicators?.atr14 ?? asset.signal?.atr14 ?? null,
      support1: quantReport?.computedIndicators?.support1 ?? asset.signal?.support1 ?? null,
      resistance1: quantReport?.computedIndicators?.resistance1 ?? asset.signal?.resistance1 ?? null,
      smc_note: quantReport?.fxConfluenceSummary?.smcThai ?? null,
      fib_note: quantReport?.fxConfluenceSummary?.fibonacciThai ?? null,
    },
    preferred_explanation_language:
      'Thai (keep pro SMC/TA terms like Order Block, Liquidity Sweep, Golden Zone readable; keep JSON keys and signal/analysis_engine enum values strictly in English)',
  };
}

// ── Cross-Platform Transport (Electron IPC -> Vite Dev Proxy -> Direct Native/Web HTTP) ──

async function dispatchAiHttp(req: {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  kind: 'CLOUD' | 'LOCAL';
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const validation = isAllowedAiEndpointUrl(req.url, req.kind);
  if (!validation.ok || !validation.normalizedUrl) {
    return { ok: false, status: 400, data: null, error: validation.reason || 'URL ไม่อนุญาต' };
  }

  // 1. Electron Desktop Production IPC (zero CORS, URL validated in main process)
  if (typeof window !== 'undefined' && window.kairoDesktop?.invokeAI) {
    return window.kairoDesktop.invokeAI({
      url: req.url,
      method: req.method || 'POST',
      headers: req.headers,
      body: req.body,
      kind: req.kind,
    });
  }

  // 2. Vite Dev Server Middleware Proxy (zero CORS during desktop web dev)
  if (!isStandaloneMode() && typeof fetch !== 'undefined') {
    const endpoint = req.method === 'GET' ? '/api/ai/test-connection' : '/api/ai/kairo-core';
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: req.url,
          method: req.method || 'POST',
          headers: req.headers || {},
          body: req.body,
          kind: req.kind,
        }),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.ok) {
        return {
          ok: false,
          status: json?.status || resp.status,
          data: json?.data ?? null,
          error: json?.error || `HTTP ${resp.status}`,
        };
      }
      return { ok: true, status: json.status || 200, data: json.data };
    } catch (err: any) {
      return { ok: false, status: 0, data: null, error: err?.message || 'Network proxy error' };
    }
  }

  // 3. Standalone Capacitor Native / Web PWA direct call
  try {
    const res =
      req.method === 'GET'
        ? await httpGetJson(req.url, req.headers || {}, req.timeoutMs || 15000)
        : await httpPostJson(req.url, req.body, req.headers || {}, req.timeoutMs || 30000);
    return {
      ok: res.ok,
      status: res.status,
      data: res.data,
      error: res.ok ? undefined : `HTTP ${res.status || 'CORS/Network'}`,
    };
  } catch (err: any) {
    return { ok: false, status: 0, data: null, error: err?.message || 'Request failed' };
  }
}

async function callGeminiProvider(
  userJsonText: string,
  geminiKey: string,
  model: string
): Promise<{ rawText: string; model: string }> {
  const safeModel = encodeURIComponent(model.trim() || 'gemini-2.5-flash');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${encodeURIComponent(
    geminiKey.trim()
  )}`;
  const res = await dispatchAiHttp({
    url,
    method: 'POST',
    kind: 'CLOUD',
    body: {
      systemInstruction: { parts: [{ text: KAIRO_CORE_SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: userJsonText }] }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: 'application/json',
      },
    },
  });

  if (!res.ok) {
    throw new Error(res.error || `Gemini error (${res.status})`);
  }
  const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) throw new Error('Gemini returned empty content');
  return { rawText, model: model.trim() || 'gemini-2.5-flash' };
}

async function callOpenAICompatProvider(
  userJsonText: string,
  baseUrl: string,
  apiKey: string,
  model: string,
  kind: 'CLOUD' | 'LOCAL'
): Promise<{ rawText: string; model: string }> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const url = cleanBase.endsWith('/chat/completions')
    ? cleanBase
    : `${cleanBase}/chat/completions`;
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const res = await dispatchAiHttp({
    url,
    method: 'POST',
    kind,
    headers,
    timeoutMs: kind === 'LOCAL' ? 90_000 : 45_000,
    body: {
      model: model.trim() || 'gpt-4o-mini',
      temperature: 0.15,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: KAIRO_CORE_SYSTEM_PROMPT },
        { role: 'user', content: userJsonText },
      ],
    },
  });

  if (!res.ok) {
    throw new Error(res.error || `OpenAI-compatible error (${res.status})`);
  }
  const rawText = res.data?.choices?.[0]?.message?.content || '';
  if (!rawText) throw new Error('Provider returned empty choices');
  return { rawText, model: model.trim() || 'gpt-4o-mini' };
}

async function callLocalOllamaOrLmStudio(
  userJsonText: string,
  baseUrl: string,
  model: string
): Promise<{ rawText: string; model: string }> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  // If user configured an OpenAI-compatible local server (e.g. LM Studio http://127.0.0.1:1234/v1)
  if (cleanBase.endsWith('/v1') || cleanBase.includes('/v1/')) {
    return callOpenAICompatProvider(userJsonText, cleanBase, '', model, 'LOCAL');
  }

  // Standard Ollama /api/chat endpoint with native strict JSON format
  const url = `${cleanBase}/api/chat`;
  const res = await dispatchAiHttp({
    url,
    method: 'POST',
    kind: 'LOCAL',
    timeoutMs: 90_000,
    body: {
      model: model.trim() || 'qwen2.5:14b',
      stream: false,
      format: 'json',
      options: { temperature: 0.15 },
      messages: [
        { role: 'system', content: KAIRO_CORE_SYSTEM_PROMPT },
        { role: 'user', content: userJsonText },
      ],
    },
  });

  if (!res.ok) {
    throw new Error(res.error || `Local LLM error (${res.status})`);
  }
  const rawText = res.data?.message?.content || res.data?.response || '';
  if (!rawText) throw new Error('Local LLM returned empty response');
  return { rawText, model: model.trim() || 'qwen2.5:14b' };
}

/**
 * Recalculates position sizing deterministically on an existing/persisted KairoCoreAnalysis
 * whenever the user changes Account Balance, Risk %, or Leverage — without discarding LLM levels.
 */
export function recomputeKairoCoreSizing(
  plan: KairoCoreAnalysis,
  context: KairoCoreGuardContext
): KairoCoreAnalysis {
  const recalculated = parseAndGuardKairoCoreJson(JSON.stringify(plan), context);
  return {
    ...plan,
    analysis_engine: recalculated.analysis_engine,
    execution_plan: {
      ...plan.execution_plan,
      position_sizing: recalculated.execution_plan.position_sizing,
    },
    _meta: {
      provider: plan._meta?.provider || 'QUANT_FALLBACK',
      model: plan._meta?.model || 'Kairo Quant Engine',
      generatedAt: plan._meta?.generatedAt || new Date().toISOString(),
      latencyMs: plan._meta?.latencyMs ?? 0,
      verifiedMathNote: plan._meta?.verifiedMathNote,
      levels: plan._meta?.levels || recalculated._meta?.levels,
      accountBalanceUsd: recalculated._meta?.accountBalanceUsd,
      riskPct: recalculated._meta?.riskPct,
      leverage: recalculated._meta?.leverage,
    },
  };
}

// ── Persistence per (assetId, timeframe) ──

function readPersistedStore(): Record<string, KairoCoreAnalysis> {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function loadPersistedKairoCorePlan(
  assetId: string,
  timeframe: string
): KairoCoreAnalysis | null {
  const store = readPersistedStore();
  return store[`${assetId}::${timeframe}`] ?? null;
}

export function savePersistedKairoCorePlan(
  assetId: string,
  timeframe: string,
  plan: KairoCoreAnalysis
): void {
  try {
    const store = readPersistedStore();
    store[`${assetId}::${timeframe}`] = plan;
    // Keep at most 40 recent persisted plans to avoid bloating localStorage
    const entries = Object.entries(store);
    if (entries.length > 40) {
      entries.sort((a, b) =>
        String(b[1]?._meta?.generatedAt || '').localeCompare(String(a[1]?._meta?.generatedAt || ''))
      );
      const trimmed = Object.fromEntries(entries.slice(0, 40));
      localStorage.setItem(PERSIST_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(PERSIST_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function clearPersistedKairoCorePlan(assetId: string, timeframe: string): void {
  try {
    const store = readPersistedStore();
    delete store[`${assetId}::${timeframe}`];
    localStorage.setItem(PERSIST_KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
}

/**
 * Main Hybrid Kairo Core Orchestrator.
 */
export async function runKairoCoreAnalysis(
  params: KairoCoreRequestParams,
  config: KairoAIConfig,
  geminiKey?: string
): Promise<KairoCoreAnalysis> {
  const cacheKey = [
    params.asset.id,
    params.timeframe,
    Math.round(params.accountBalanceUsd),
    params.riskPct,
    params.leverage,
    config.provider,
    config.embeddedModelId,
    config.geminiModel,
    config.openaiModel,
    config.localModel,
  ].join('|');

  if (!params.forceRefresh) {
    const cached = memoryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }

  const startMs = Date.now();
  const payload = buildKairoCoreInputPayload(params);
  const userJsonText = JSON.stringify(payload);
  const activeGeminiKey = (geminiKey || '').trim();
  const activeOpenAiKey = (config.openaiApiKey || '').trim();

  const guardContext: KairoCoreGuardContext = {
    asset: params.asset,
    atr14: params.quantReport?.computedIndicators?.atr14 ?? params.asset.signal?.atr14,
    accountBalanceUsd: params.accountBalanceUsd,
    riskPct: params.riskPct,
    leverage: params.leverage,
    usdThbRate: params.usdThbRate,
  };

  type AttemptSpec = {
    provider: 'EMBEDDED_EDGE' | 'GEMINI' | 'OPENAI_COMPAT' | 'LOCAL_LLM';
    run: () => Promise<{ rawText: string; model: string }>;
  };

  const attempts: AttemptSpec[] = [];
  const embeddedModel = config.embeddedModelId || DEFAULT_EMBEDDED_MODEL_ID;
  const hasInstalledEmbedded = Boolean(getInstalledEmbeddedModelId()) && isWebGpuSupported();

  if (config.provider === 'EMBEDDED_EDGE') {
    attempts.push({
      provider: 'EMBEDDED_EDGE',
      run: () => runEmbeddedEdgeCompletion(KAIRO_CORE_SYSTEM_PROMPT, userJsonText, embeddedModel),
    });
  } else if (config.provider === 'GEMINI') {
    if (activeGeminiKey) {
      attempts.push({
        provider: 'GEMINI',
        run: () => callGeminiProvider(userJsonText, activeGeminiKey, config.geminiModel),
      });
    }
  } else if (config.provider === 'OPENAI_COMPAT') {
    if (activeOpenAiKey) {
      attempts.push({
        provider: 'OPENAI_COMPAT',
        run: () =>
          callOpenAICompatProvider(
            userJsonText,
            config.openaiBaseUrl,
            activeOpenAiKey,
            config.openaiModel,
            'CLOUD'
          ),
      });
    }
  } else if (config.provider === 'LOCAL_LLM') {
    attempts.push({
      provider: 'LOCAL_LLM',
      run: () => callLocalOllamaOrLmStudio(userJsonText, config.localBaseUrl, config.localModel),
    });
  } else if (config.provider === 'AUTO') {
    // Updated v2.1 AUTO priority: Active Ollama Local (highest free local IQ) -> Built-in WebGPU -> Cloud APIs -> Quant Fallback
    if (config.localBaseUrl) {
      attempts.push({
        provider: 'LOCAL_LLM',
        run: () => callLocalOllamaOrLmStudio(userJsonText, config.localBaseUrl, config.localModel),
      });
    }
    if (hasInstalledEmbedded) {
      attempts.push({
        provider: 'EMBEDDED_EDGE',
        run: () => runEmbeddedEdgeCompletion(KAIRO_CORE_SYSTEM_PROMPT, userJsonText, embeddedModel),
      });
    }
    if (activeGeminiKey) {
      attempts.push({
        provider: 'GEMINI',
        run: () => callGeminiProvider(userJsonText, activeGeminiKey, config.geminiModel),
      });
    }
    if (activeOpenAiKey) {
      attempts.push({
        provider: 'OPENAI_COMPAT',
        run: () =>
          callOpenAICompatProvider(
            userJsonText,
            config.openaiBaseUrl,
            activeOpenAiKey,
            config.openaiModel,
            'CLOUD'
          ),
      });
    }
  }

  let lastError = '';
  for (const attempt of attempts) {
    try {
      const { rawText, model } = await attempt.run();
      const result = parseAndGuardKairoCoreJson(rawText, guardContext);
      result._meta = {
        ...result._meta,
        provider: attempt.provider,
        model,
        generatedAt: new Date().toISOString(),
        latencyMs: Math.max(1, Date.now() - startMs),
        levels: result._meta?.levels || extractKairoCoreLevels(result),
      };
      memoryCache.set(cacheKey, { expiresAt: Date.now() + MEMORY_CACHE_TTL_MS, result });
      savePersistedKairoCorePlan(params.asset.id, params.timeframe, result);
      return result;
    } catch (err: any) {
      lastError = err?.message || 'Provider error';
    }
  }

  // Fallback to deterministic Kairo Core Quant Engine
  const fallback = runQuantFallbackKairoCore(params);
  if (fallback._meta) {
    fallback._meta.latencyMs = Math.max(1, Date.now() - startMs);
    if (lastError && config.provider !== 'QUANT_ONLY') {
      fallback._meta.verifiedMathNote = `สลับเป็น Quant Fallback (${lastError.slice(0, 90)})`;
    }
  }
  if (params.forceRefresh) {
    clearPersistedKairoCorePlan(params.asset.id, params.timeframe);
    savePersistedKairoCorePlan(params.asset.id, params.timeframe, fallback);
  }
  return fallback;
}

/**
 * Live connection & model discovery test for Settings -> AI (Kairo Core).
 */
export async function testKairoAIConnection(
  config: KairoAIConfig,
  geminiKey?: string
): Promise<{ ok: boolean; provider: string; models?: string[]; message: string }> {
  const mode = config.provider;

  if (mode === 'QUANT_ONLY') {
    return {
      ok: true,
      provider: 'QUANT_ONLY',
      message: 'โหมด Quant On-Device พร้อมทำงานทันทีแบบออฟไลน์ 100%',
    };
  }

  if (mode === 'GEMINI' || (mode === 'AUTO' && (geminiKey || '').trim())) {
    const key = (geminiKey || '').trim();
    if (!key) {
      return { ok: false, provider: 'GEMINI', message: 'กรุณากรอก Gemini API Key ก่อนทดสอบ' };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const res = await dispatchAiHttp({ url, method: 'GET', kind: 'CLOUD', timeoutMs: 12000 });
    if (!res.ok) {
      return { ok: false, provider: 'GEMINI', message: `เชื่อมต่อ Gemini ไม่สำเร็จ (${res.error || res.status})` };
    }
    const models: string[] = Array.isArray(res.data?.models)
      ? res.data.models
          .map((m: any) => String(m?.name || '').replace(/^models\//, ''))
          .filter((n: string) => n.startsWith('gemini-'))
          .slice(0, 8)
      : [];
    return {
      ok: true,
      provider: 'GEMINI',
      models,
      message: `เชื่อมต่อ Google Gemini สำเร็จ (${models.length || 1} โมเดลพร้อมใช้งาน)`,
    };
  }

  if (mode === 'OPENAI_COMPAT' || (mode === 'AUTO' && (config.openaiApiKey || '').trim())) {
    const key = (config.openaiApiKey || '').trim();
    if (!key) {
      return { ok: false, provider: 'OPENAI_COMPAT', message: 'กรุณากรอก API Key ก่อนทดสอบ' };
    }
    const cleanBase = config.openaiBaseUrl.trim().replace(/\/+$/, '');
    const url = `${cleanBase}/models`;
    const res = await dispatchAiHttp({
      url,
      method: 'GET',
      kind: 'CLOUD',
      headers: { Authorization: `Bearer ${key}` },
      timeoutMs: 12000,
    });
    if (!res.ok) {
      return {
        ok: false,
        provider: 'OPENAI_COMPAT',
        message: `เชื่อมต่อ API ไม่สำเร็จ (${res.error || res.status})`,
      };
    }
    const models: string[] = Array.isArray(res.data?.data)
      ? res.data.data.map((m: any) => String(m?.id || '')).filter(Boolean).slice(0, 8)
      : [];
    return {
      ok: true,
      provider: 'OPENAI_COMPAT',
      models,
      message: `เชื่อมต่อ OpenAI-Compatible สำเร็จ (${models.length} โมเดล)`,
    };
  }

  // LOCAL_LLM (Ollama / LM Studio)
  const cleanBase = config.localBaseUrl.trim().replace(/\/+$/, '');
  const isV1 = cleanBase.endsWith('/v1') || cleanBase.includes('/v1/');
  const url = isV1 ? `${cleanBase}/models` : `${cleanBase}/api/tags`;
  const res = await dispatchAiHttp({ url, method: 'GET', kind: 'LOCAL', timeoutMs: 8000 });
  if (!res.ok) {
    if (res.status === 400 && res.error) {
      return { ok: false, provider: 'LOCAL_LLM', message: res.error };
    }
    return {
      ok: false,
      provider: 'LOCAL_LLM',
      message: `ไม่พบ Local LLM ที่ ${cleanBase} — ตรวจสอบว่าเปิด Ollama/LM Studio แล้ว (หากรันบนเว็บให้ตั้ง OLLAMA_ORIGINS=*)`,
    };
  }
  const models: string[] = isV1
    ? (Array.isArray(res.data?.data) ? res.data.data.map((m: any) => String(m?.id || '')).filter(Boolean) : [])
    : (Array.isArray(res.data?.models) ? res.data.models.map((m: any) => String(m?.name || '')).filter(Boolean) : []);
  return {
    ok: true,
    provider: 'LOCAL_LLM',
    models: models.slice(0, 10),
    message:
      models.length > 0
        ? `เชื่อมต่อ Local LLM สำเร็จ พบ ${models.length} โมเดลบนเครื่อง`
        : 'เชื่อมต่อ Local LLM สำเร็จ (ยังไม่มีโมเดลในเครื่อง — รัน ollama pull qwen2.5:14b)',
  };
}
