import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  Flag,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  AIAnalysisReport,
  RawCandle,
  Timeframe,
  TimeframeTradePlan,
  UniverseAssetItem,
} from '../types';
import type { LockedAIPlanRecord, LockedPlanLiveStatus } from '../engine/aiPlanLockStore';
import { isLeveragedFxInstrument } from '../engine/forexAiEngine';
import { calcEMASeries } from '../utils/technicalAnalysis';
import { formatAssetPrice, formatPercent, getAssetPriceDecimals } from '../utils/format';

import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  type LineData,
  type SeriesAttachedParameter,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';

interface InteractiveChartProps {
  asset: UniverseAssetItem;
  candles: RawCandle[];
  loading?: boolean;
  loadingMoreHistory?: boolean;
  hasMoreHistory?: boolean;
  onLoadMoreHistory?: (oldestTimeSec: number) => void;
  timeframe: Timeframe;
  activePlan?: TimeframeTradePlan;
  aiReport?: AIAnalysisReport | null;
  lockedPlanRecord?: LockedAIPlanRecord | null;
  planLiveStatus?: LockedPlanLiveStatus;
  planStatusLabel?: string;
  onForceRefreshPlan?: () => void;
  onTimeframeChange: (tf: Timeframe) => void;
  onHoverPrice?: (price: number | null, label: string | null) => void;
}

const EQUITY_TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: '1D', label: '1D' },
  { id: '5D', label: '5D' },
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: 'YTD', label: 'YTD' },
  { id: '1Y', label: '1Y' },
  { id: '3Y', label: '3Y' },
  { id: '5Y', label: '5Y' },
  { id: '10Y', label: '10Y' },
  { id: 'MAX', label: 'MAX' },
];

const FOREX_TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: 'M15', label: 'M15' },
  { id: 'H1', label: 'H1' },
  { id: 'H4', label: 'H4' },
  { id: 'D1', label: 'D1' },
  { id: 'W1', label: 'W1' },
  { id: 'MN', label: 'MN' },
];

function calcBollingerSeries(closes: number[], period = 20, mult = 2) {
  const upper: (number | null)[] = [];
  const lower: (number | null)[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (i < period - 1) {
      upper.push(null);
      lower.push(null);
      continue;
    }
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / period);
    upper.push(mean + mult * std);
    lower.push(mean - mult * std);
  }
  return { upper, lower };
}

function formatThaiTimestamp(tSec: number, isIntraday: boolean): string {
  try {
    const d = new Date(tSec * 1000);
    if (isIntraday) {
      return d.toLocaleString('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    return d.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Clean translucent Yellow Entry Zone painted behind real-time area curve at 60fps.
 */
class EntryZoneBandPrimitive implements ISeriesPrimitive<Time> {
  private _series: ISeriesApi<'Area'> | null = null;
  private _lowPrice: number;
  private _highPrice: number;
  private _isDark: boolean;
  private _label: string;
  private _tone: 'YELLOW' | 'DEMAND' | 'SUPPLY' | 'OB' | 'FVG';

  constructor(
    lowPrice: number,
    highPrice: number,
    isDark: boolean,
    label = 'โซนเข้าซื้อ',
    tone: 'YELLOW' | 'DEMAND' | 'SUPPLY' | 'OB' | 'FVG' = 'YELLOW'
  ) {
    this._lowPrice = Math.min(lowPrice, highPrice);
    this._highPrice = Math.max(lowPrice, highPrice);
    this._isDark = isDark;
    this._label = label;
    this._tone = tone;
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this._series = param.series as ISeriesApi<'Area'>;
  }

  detached() {
    this._series = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    const self = this;
    const palette =
      self._tone === 'DEMAND'
        ? {
            fillDark: 'rgba(16, 185, 129, 0.10)',
            fillLight: 'rgba(16, 185, 129, 0.13)',
            strokeDark: 'rgba(16, 185, 129, 0.35)',
            strokeLight: 'rgba(5, 150, 105, 0.35)',
            textDark: 'rgba(52, 211, 153, 0.90)',
            textLight: '#047857',
          }
        : self._tone === 'SUPPLY'
        ? {
            fillDark: 'rgba(244, 63, 94, 0.10)',
            fillLight: 'rgba(244, 63, 94, 0.12)',
            strokeDark: 'rgba(244, 63, 94, 0.35)',
            strokeLight: 'rgba(225, 29, 72, 0.35)',
            textDark: 'rgba(251, 113, 133, 0.90)',
            textLight: '#BE123C',
          }
        : self._tone === 'OB'
        ? {
            fillDark: 'rgba(99, 102, 241, 0.11)',
            fillLight: 'rgba(99, 102, 241, 0.12)',
            strokeDark: 'rgba(129, 140, 248, 0.42)',
            strokeLight: 'rgba(79, 70, 229, 0.42)',
            textDark: 'rgba(165, 180, 252, 0.95)',
            textLight: '#4338CA',
          }
        : self._tone === 'FVG'
        ? {
            fillDark: 'rgba(168, 85, 247, 0.10)',
            fillLight: 'rgba(168, 85, 247, 0.10)',
            strokeDark: 'rgba(192, 132, 252, 0.38)',
            strokeLight: 'rgba(126, 34, 206, 0.35)',
            textDark: 'rgba(216, 180, 254, 0.92)',
            textLight: '#7E22CE',
          }
        : {
            fillDark: 'rgba(250, 204, 21, 0.14)',
            fillLight: 'rgba(250, 204, 21, 0.21)',
            strokeDark: 'rgba(250, 204, 21, 0.48)',
            strokeLight: 'rgba(202, 138, 4, 0.50)',
            textDark: 'rgba(253, 224, 71, 0.92)',
            textLight: '#A16207',
          };

    const renderer: IPrimitivePaneRenderer = {
      draw(target) {
        if (!self._series) return;
        const yHigh = self._series.priceToCoordinate(self._highPrice);
        const yLow = self._series.priceToCoordinate(self._lowPrice);
        if (yHigh === null || yLow === null) return;

        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const top = Math.min(yHigh, yLow);
          const height = Math.max(2, Math.abs(yLow - yHigh));
          if (top + height < 0 || top > mediaSize.height) return;

          context.save();
          context.fillStyle = self._isDark ? palette.fillDark : palette.fillLight;
          context.fillRect(0, top, mediaSize.width, height);

          context.strokeStyle = self._isDark ? palette.strokeDark : palette.strokeLight;
          context.lineWidth = 1;
          context.setLineDash([4, 4]);
          context.beginPath();
          context.moveTo(0, top);
          context.lineTo(mediaSize.width, top);
          context.moveTo(0, top + height);
          context.lineTo(mediaSize.width, top + height);
          context.stroke();

          if (height >= 14) {
            context.setLineDash([]);
            context.font = '700 10px "Noto Sans Thai", system-ui, sans-serif';
            context.fillStyle = self._isDark ? palette.textDark : palette.textLight;
            const xOffset = self._tone === 'YELLOW' ? 10 : Math.max(10, mediaSize.width - 150);
            context.fillText(self._label, xOffset, top + Math.min(height - 3, 13));
          }
          context.restore();
        });
      },
    };

    return [
      {
        zOrder: () => 'bottom',
        renderer: () => renderer,
      },
    ];
  }
}

interface MagicSmcZones {
  structureTag: string;
  demandZone: [number, number] | null;
  supplyZone: [number, number] | null;
  orderBlock: { dir: 'BULL' | 'BEAR'; band: [number, number] } | null;
  fvgZone: [number, number] | null;
}

interface MagicFibLevels {
  impulseDirection: 'UP' | 'DOWN';
  swingHigh: number;
  swingLow: number;
  fib382: number;
  fib500: number;
  fib618: number;
  ext1272: number;
}

interface MagicOverlayData {
  resistanceRay: LineData<Time>[];
  supportRay: LineData<Time>[];
  resistanceLevel: number | null;
  supportLevel: number | null;
  fibs: MagicFibLevels | null;
  smc: MagicSmcZones;
  markers: SeriesMarker<Time>[];
  detectedPatternThai: string;
  happeningNowThai: string;
  reversalCount: number;
}

function computeMagicOverlays(
  bars: RawCandle[],
  activePlan?: TimeframeTradePlan,
  aiReport?: AIAnalysisReport | null
): MagicOverlayData {
  const empty: MagicOverlayData = {
    resistanceRay: [],
    supportRay: [],
    resistanceLevel: null,
    supportLevel: null,
    fibs: null,
    smc: {
      structureTag: 'RANGE',
      demandZone: null,
      supplyZone: null,
      orderBlock: null,
      fvgZone: null,
    },
    markers: [],
    detectedPatternThai: 'กำลังรอสร้างโครงสร้างราคา',
    happeningNowThai: 'รอแท่งเทียนเพียงพอสำหรับอ่านแนวโน้มและสวิง',
    reversalCount: 0,
  };
  if (bars.length < 14) return empty;

  const n = bars.length;
  const k = Math.max(2, Math.min(5, Math.floor(n / 18)));
  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];

  for (let i = k; i < n - k; i++) {
    let isH = true;
    let isL = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) isH = false;
      if (bars[j].low <= bars[i].low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) pivotHighs.push(i);
    if (isL) pivotLows.push(i);
  }

  const lastIdx = n - 1;
  let periodHigh = -Infinity;
  let periodLow = Infinity;
  let hiBarIdx = 0;
  let loBarIdx = 0;
  for (let i = 0; i < n; i++) {
    if (bars[i].high > periodHigh) {
      periodHigh = bars[i].high;
      hiBarIdx = i;
    }
    if (bars[i].low < periodLow) {
      periodLow = bars[i].low;
      loBarIdx = i;
    }
  }
  const span = Math.max(1e-9, periodHigh - periodLow);

  const buildRay = (p1: number, p2: number, useHigh: boolean): LineData<Time>[] => {
    if (p2 <= p1) return [];
    const y1 = useHigh ? bars[p1].high : bars[p1].low;
    const y2 = useHigh ? bars[p2].high : bars[p2].low;
    const slope = (y2 - y1) / (p2 - p1);
    const yEnd = y1 + slope * (lastIdx - p1);
    if (yEnd > periodHigh + span * 0.45 || yEnd < periodLow - span * 0.45) {
      return [
        { time: bars[p1].time as UTCTimestamp, value: y1 },
        { time: bars[p2].time as UTCTimestamp, value: y2 },
      ];
    }
    return [
      { time: bars[p1].time as UTCTimestamp, value: y1 },
      { time: bars[lastIdx].time as UTCTimestamp, value: yEnd },
    ];
  };

  let resistanceRay: LineData<Time>[] = [];
  if (pivotHighs.length >= 2) {
    const p2 = pivotHighs[pivotHighs.length - 1];
    const earlier = pivotHighs.slice(0, -1).filter((idx) => p2 - idx >= Math.max(3, k));
    if (earlier.length > 0) {
      let p1 = earlier[earlier.length - 1];
      for (const idx of earlier) {
        if (bars[idx].high >= bars[p1].high) p1 = idx;
      }
      resistanceRay = buildRay(p1, p2, true);
    }
  }

  let supportRay: LineData<Time>[] = [];
  if (pivotLows.length >= 2) {
    const p2 = pivotLows[pivotLows.length - 1];
    const earlier = pivotLows.slice(0, -1).filter((idx) => p2 - idx >= Math.max(3, k));
    if (earlier.length > 0) {
      let p1 = earlier[earlier.length - 1];
      for (const idx of earlier) {
        if (bars[idx].low <= bars[p1].low) p1 = idx;
      }
      supportRay = buildRay(p1, p2, false);
    }
  }

  const lastPrice = bars[lastIdx].close;
  const aboveHighs = pivotHighs
    .map((i) => bars[i].high)
    .filter((v) => v >= lastPrice * 0.998)
    .sort((a, b) => a - b);
  const belowLows = pivotLows
    .map((i) => bars[i].low)
    .filter((v) => v <= lastPrice * 1.002)
    .sort((a, b) => b - a);

  const resistanceLevel = aboveHighs[0] ?? (periodHigh > lastPrice * 1.003 ? periodHigh : null);
  const supportLevel = belowLows[0] ?? (periodLow < lastPrice * 0.997 ? periodLow : null);

  // Full Fibonacci Retracement & Extension (use Forex AI plan Fibs if available, else exact visible Impulse Swing)
  const fxFib = activePlan?.fxSignals?.fibLevels;
  const impulseUp = loBarIdx < hiBarIdx;
  const fibs: MagicFibLevels = fxFib
    ? {
        impulseDirection: activePlan?.direction === 'SHORT' ? 'DOWN' : 'UP',
        swingHigh: periodHigh,
        swingLow: periodLow,
        fib382: fxFib.fib382,
        fib500: fxFib.fib500,
        fib618: fxFib.fib618,
        ext1272: fxFib.ext1272,
      }
    : {
        impulseDirection: impulseUp ? 'UP' : 'DOWN',
        swingHigh: periodHigh,
        swingLow: periodLow,
        fib382: impulseUp ? periodHigh - span * 0.382 : periodLow + span * 0.382,
        fib500: impulseUp ? periodHigh - span * 0.5 : periodLow + span * 0.5,
        fib618: impulseUp ? periodHigh - span * 0.618 : periodLow + span * 0.618,
        ext1272: impulseUp ? periodLow + span * 1.272 : periodHigh - span * 1.272,
      };

  // Build rich, non-overlapping annotated markers: High, Low, and Genuine Reversal Turns
  const markerByTime = new Map<number, SeriesMarker<Time>>();
  const putMarker = (timeSec: number, marker: SeriesMarker<Time>) => {
    if (!markerByTime.has(timeSec)) markerByTime.set(timeSec, marker);
  };

  putMarker(bars[hiBarIdx].time, {
    time: bars[hiBarIdx].time as UTCTimestamp,
    position: 'aboveBar',
    color: '#F43F5E',
    shape: 'arrowDown',
    text: 'ยอด High',
  });
  putMarker(bars[loBarIdx].time, {
    time: bars[loBarIdx].time as UTCTimestamp,
    position: 'belowBar',
    color: '#00C853',
    shape: 'arrowUp',
    text: 'ฐาน Low',
  });

  // Detect authentic Reversal Points on Pivot Highs/Lows & Rejection Wicks
  let reversalCount = 0;
  for (const idx of pivotHighs.slice(-2)) {
    if (idx === hiBarIdx) continue;
    putMarker(bars[idx].time, {
      time: bars[idx].time as UTCTimestamp,
      position: 'aboveBar',
      color: '#FB7185',
      shape: 'circle',
      text: 'กลับตัวลง ↻',
    });
    reversalCount++;
  }
  for (const idx of pivotLows.slice(-2)) {
    if (idx === loBarIdx) continue;
    putMarker(bars[idx].time, {
      time: bars[idx].time as UTCTimestamp,
      position: 'belowBar',
      color: '#10B981',
      shape: 'circle',
      text: 'กลับตัวขึ้น ↻',
    });
    reversalCount++;
  }

  // Recent sweep/rejection turn near live bars if not already marked
  for (let i = Math.max(3, n - 12); i < n - 1; i++) {
    const c = bars[i];
    const r = Math.max(c.high - c.low, 1e-9);
    const upWick = c.high - Math.max(c.open, c.close);
    const loWick = Math.min(c.open, c.close) - c.low;
    if (loWick / r >= 0.52 && c.close > c.open && reversalCount < 4) {
      putMarker(c.time, {
        time: c.time as UTCTimestamp,
        position: 'belowBar',
        color: '#0EA5E9',
        shape: 'arrowUp',
        text: 'ดีดกลับ ↻',
      });
      reversalCount++;
    } else if (upWick / r >= 0.52 && c.close < c.open && reversalCount < 4) {
      putMarker(c.time, {
        time: c.time as UTCTimestamp,
        position: 'aboveBar',
        color: '#F59E0B',
        shape: 'arrowDown',
        text: 'โดนกดลง ↻',
      });
      reversalCount++;
    }
  }

  const markers = Array.from(markerByTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);

  // Plain-Thai structural diagnosis ("ตอนนี้เกิดอะไรขึ้น & แพทเทิร์นอะไร")
  const aiPat =
    aiReport?.fxConfluenceSummary?.patternThai ||
    aiReport?.chartPatterns?.[0] ||
    (pivotHighs.length >= 2 &&
    bars[pivotHighs[pivotHighs.length - 1]].high < bars[pivotHighs[pivotHighs.length - 2]].high &&
    pivotLows.length >= 2 &&
    bars[pivotLows[pivotLows.length - 1]].low < bars[pivotLows[pivotLows.length - 2]].low
      ? 'Downtrend Channel (ยอดต่ำลง + ฐานต่ำลงต่อเนื่อง)'
      : pivotHighs.length >= 2 &&
        bars[pivotHighs[pivotHighs.length - 1]].high > bars[pivotHighs[pivotHighs.length - 2]].high &&
        pivotLows.length >= 2 &&
        bars[pivotLows[pivotLows.length - 1]].low > bars[pivotLows[pivotLows.length - 2]].low
      ? 'Uptrend Channel (ยกไฮ + ยกโลว์ต่อเนื่อง)'
      : 'Sideways Consolidation (แกว่งสะสมในกรอบแนวรับ–แนวต้าน)');

  const happeningNowThai =
    activePlan?.fxSignals?.shockAlertThai ||
    activePlan?.fxSignals?.smcThai ||
    activePlan?.reasoningThai ||
    aiReport?.chartAnalysisThai ||
    (fibs.impulseDirection === 'DOWN'
      ? `กราฟเพิ่งทิ้งตัวจากยอด High ลงสร้างฐาน Low และกำลังทดสอบโซนแนวต้านสำคัญเพื่อเลือกทางต่อ`
      : `กราฟฟื้นตัวจากฐาน Low ขึ้นทำยอด High และกำลังพักฐานเหนือแนวรับสำคัญ`);

  // Build SMC Zones (Order Block, Demand, Supply, FVG) — prefer backend Forex AI SMC if present, else compute from visible candles
  const fxSmc = activePlan?.fxSignals?.smcLevels;
  const approxAtr =
    bars.slice(-14).reduce((s, b) => s + Math.max(0, b.high - b.low), 0) / Math.min(14, bars.length);
  let fallbackOrderBlock: MagicSmcZones['orderBlock'] = null;
  let fallbackFvg: [number, number] | null = null;
  for (let i = bars.length - 2; i >= 2; i--) {
    const prev = bars[i - 1];
    const cur = bars[i];
    const body = Math.abs(cur.close - cur.open);
    if (!fallbackOrderBlock && prev.close < prev.open && cur.close > cur.open && body >= approxAtr * 1.15) {
      fallbackOrderBlock = { dir: 'BULL', band: [prev.low, Math.max(prev.open, prev.high)] };
    } else if (!fallbackOrderBlock && prev.close > prev.open && cur.close < cur.open && body >= approxAtr * 1.15) {
      fallbackOrderBlock = { dir: 'BEAR', band: [Math.min(prev.open, prev.low), prev.high] };
    }
    if (!fallbackFvg && i >= 2) {
      const c0 = bars[i - 2];
      if (cur.low > c0.high + approxAtr * 0.1) fallbackFvg = [c0.high, cur.low];
      else if (cur.high < c0.low - approxAtr * 0.1) fallbackFvg = [cur.high, c0.low];
    }
    if (fallbackOrderBlock && fallbackFvg) break;
  }

  const smc: MagicSmcZones = fxSmc
    ? {
        structureTag: fxSmc.structureTag || 'RANGE',
        demandZone: fxSmc.demandZone ? [fxSmc.demandZone.low, fxSmc.demandZone.high] : null,
        supplyZone: fxSmc.supplyZone ? [fxSmc.supplyZone.low, fxSmc.supplyZone.high] : null,
        orderBlock: fxSmc.bullishOB
          ? { dir: 'BULL', band: [fxSmc.bullishOB.low, fxSmc.bullishOB.high] }
          : fxSmc.bearishOB
          ? { dir: 'BEAR', band: [fxSmc.bearishOB.low, fxSmc.bearishOB.high] }
          : null,
        fvgZone: fxSmc.fvgZone ? [fxSmc.fvgZone.low, fxSmc.fvgZone.high] : null,
      }
    : {
        structureTag:
          pivotHighs.length >= 2 &&
          bars[pivotHighs[pivotHighs.length - 1]].high > bars[pivotHighs[pivotHighs.length - 2]].high
            ? 'BOS_BULL'
            : pivotLows.length >= 2 &&
              bars[pivotLows[pivotLows.length - 1]].low < bars[pivotLows[pivotLows.length - 2]].low
            ? 'BOS_BEAR'
            : 'RANGE',
        demandZone: supportLevel !== null ? [Math.max(0, supportLevel - approxAtr * 0.2), supportLevel + approxAtr * 0.35] : null,
        supplyZone: resistanceLevel !== null ? [Math.max(0, resistanceLevel - approxAtr * 0.35), resistanceLevel + approxAtr * 0.2] : null,
        orderBlock: fallbackOrderBlock,
        fvgZone: fallbackFvg,
      };

  return {
    resistanceRay,
    supportRay,
    resistanceLevel,
    supportLevel,
    fibs,
    smc,
    markers,
    detectedPatternThai: aiPat,
    happeningNowThai,
    reversalCount,
  };
}

export const InteractiveChart: React.FC<InteractiveChartProps> = ({
  asset,
  candles,
  loading = false,
  loadingMoreHistory = false,
  hasMoreHistory = true,
  onLoadMoreHistory,
  timeframe,
  activePlan,
  aiReport,
  lockedPlanRecord,
  planLiveStatus,
  planStatusLabel,
  onForceRefreshPlan,
  onTimeframeChange,
  onHoverPrice,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const toolsPopoverRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const magicResSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const magicSupSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const entryPrimitiveRef = useRef<EntryZoneBandPrimitive | null>(null);
  const extraPrimitivesRef = useRef<EntryZoneBandPrimitive[]>([]);
  const initialWindowKeyRef = useRef<{ key: string; startTime: number; barCount: number }>({
    key: '',
    startTime: 0,
    barCount: 0,
  });
  const [seriesEpoch, setSeriesEpoch] = useState<number>(0);
  const lastMetaRef = useRef<{
    assetId: string;
    timeframe: Timeframe;
    count: number;
    firstTime: number;
    lastTime: number;
  } | null>(null);
  const barByTimeRef = useRef<Map<number, RawCandle>>(new Map());
  const oldestTimeRef = useRef<number>(0);
  const suppressBackfillUntilRef = useRef<number>(0);
  const onHoverRef = useRef(onHoverPrice);
  onHoverRef.current = onHoverPrice;
  const backfillStateRef = useRef({
    loading: false,
    loadingMore: false,
    hasMore: true,
    onLoadMore: onLoadMoreHistory,
  });
  backfillStateRef.current = {
    loading,
    loadingMore: loadingMoreHistory,
    hasMore: hasMoreHistory,
    onLoadMore: onLoadMoreHistory,
  };

  // Clean, calm defaults: Real-Time Smooth Area Curve + subtle Volume + Yellow AI Plan (EMA/BB/Magic 1 tap away!)
  const [showEMA, setShowEMA] = useState<boolean>(false);
  const [showBB, setShowBB] = useState<boolean>(false);
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [showPlanOverlay, setShowPlanOverlay] = useState<boolean>(true);
  const showMagicOverlay = false;
  const [showToolsMenu, setShowToolsMenu] = useState<boolean>(false);
  const [hoveredCandle, setHoveredCandle] = useState<RawCandle | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  const isIntraday =
    timeframe === '1D' ||
    timeframe === '5D' ||
    timeframe === 'M15' ||
    timeframe === 'H1' ||
    timeframe === 'H4';
  const decimals = useMemo(() => getAssetPriceDecimals(asset), [asset]);
  const visibleTimeframes = useMemo(
    () => (isLeveragedFxInstrument(asset) ? FOREX_TIMEFRAMES : EQUITY_TIMEFRAMES),
    [asset]
  );

  // Close indicator popover when clicking outside
  useEffect(() => {
    if (!showToolsMenu) return;
    const onDown = (e: MouseEvent) => {
      if (toolsPopoverRef.current && !toolsPopoverRef.current.contains(e.target as Node)) {
        setShowToolsMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showToolsMenu]);

  // Sync light/dark theme dynamically
  useEffect(() => {
    const syncTheme = () => {
      setIsDark(document.documentElement.classList.contains('dark'));
    };
    syncTheme();
    const mo = new MutationObserver(syncTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  // Prepare 100% real, strictly sorted FULL candles + FULL-HISTORY indicators
  const prepared = useMemo(() => {
    if (!candles || candles.length === 0) {
      return {
        visibleBars: [] as RawCandle[],
        initialWindowCount: 0,
        ema20: [] as LineData<Time>[],
        ema50: [] as LineData<Time>[],
        ema200: [] as LineData<Time>[],
        bbUpper: [] as LineData<Time>[],
        bbLower: [] as LineData<Time>[],
        hasVolume: false,
        periodChangePct: 0,
        rangeLabel: '',
      };
    }

    const unique: RawCandle[] = [];
    let lastT = -1;
    for (const c of candles) {
      const t = Math.floor(Number(c.time) || 0);
      if (t <= 0 || !Number.isFinite(c.close) || c.close <= 0) continue;
      const safeT = t <= lastT ? lastT + 1 : t;
      lastT = safeT;
      unique.push({ ...c, time: safeT });
    }

    const fullCloses = unique.map((c) => c.close);
    const fullEma20 = fullCloses.length >= 20 ? calcEMASeries(fullCloses, 20) : [];
    const fullEma50 = fullCloses.length >= 50 ? calcEMASeries(fullCloses, 50) : [];
    const fullEma200 = fullCloses.length >= 200 ? calcEMASeries(fullCloses, 200) : [];
    const fullBB = calcBollingerSeries(fullCloses, 20, 2);

    const ema20: LineData<Time>[] = [];
    const ema50: LineData<Time>[] = [];
    const ema200: LineData<Time>[] = [];
    const bbUpper: LineData<Time>[] = [];
    const bbLower: LineData<Time>[] = [];

    for (let i = 0; i < unique.length; i++) {
      const t = unique[i].time as UTCTimestamp;
      if (i >= 19 && fullEma20[i] > 0) ema20.push({ time: t, value: fullEma20[i] });
      if (i >= 49 && fullEma50[i] > 0) ema50.push({ time: t, value: fullEma50[i] });
      if (i >= 199 && fullEma200[i] > 0) ema200.push({ time: t, value: fullEma200[i] });
      if (fullBB.upper[i] !== null) bbUpper.push({ time: t, value: fullBB.upper[i]! });
      if (fullBB.lower[i] !== null) bbLower.push({ time: t, value: fullBB.lower[i]! });
    }

    const isCrypto = asset.category === 'CRYPTO';
    let initialWindowCount = unique.length;
    if (timeframe === '1M') initialWindowCount = Math.min(unique.length, isCrypto ? 30 : 22);
    else if (timeframe === '3M') initialWindowCount = Math.min(unique.length, isCrypto ? 90 : 65);
    else if (timeframe === '6M') initialWindowCount = Math.min(unique.length, isCrypto ? 180 : 130);
    else if (timeframe === '1Y') initialWindowCount = Math.min(unique.length, isCrypto ? 365 : 260);
    else if (timeframe === 'YTD') {
      const yearPrefix = `${new Date().getFullYear()}-`;
      const firstYtd = unique.findIndex((c) => c.dateStr.startsWith(yearPrefix));
      initialWindowCount =
        firstYtd >= 0 && unique.length - firstYtd >= 2
          ? unique.length - firstYtd
          : Math.min(unique.length, 22);
    }

    const tfKey = `${asset.id}::${timeframe}`;
    let windowStart = Math.max(0, unique.length - initialWindowCount);
    if (
      initialWindowKeyRef.current.key === tfKey &&
      initialWindowKeyRef.current.startTime > 0 &&
      unique.length >= initialWindowKeyRef.current.barCount
    ) {
      const anchoredIdx = unique.findIndex((c) => c.time >= initialWindowKeyRef.current.startTime);
      if (anchoredIdx >= 0) windowStart = anchoredIdx;
    } else if (unique.length > 0) {
      initialWindowKeyRef.current = {
        key: tfKey,
        startTime: unique[windowStart]?.time || unique[0].time,
        barCount: unique.length,
      };
    }

    const effectiveInitialWindowCount = Math.max(2, unique.length - windowStart);
    const hasVolume = unique.some((b) => b.volume > 0);
    const firstWindowBar = unique[windowStart];
    const lastBar = unique[unique.length - 1];
    const firstPrice = firstWindowBar?.open || firstWindowBar?.close || 1;
    const lastPrice = lastBar?.close || firstPrice;
    const periodChangePct = firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0;

    const firstYear = unique[0] ? new Date(unique[0].time * 1000).getFullYear() : 0;
    const lastYear = lastBar ? new Date(lastBar.time * 1000).getFullYear() : 0;
    const rangeLabel =
      firstYear > 0 && lastYear > 0
        ? firstYear === lastYear
          ? `${lastYear}`
          : `${firstYear}–${lastYear}`
        : '';

    return {
      visibleBars: unique,
      initialWindowCount: effectiveInitialWindowCount,
      ema20,
      ema50,
      ema200,
      bbUpper,
      bbLower,
      hasVolume,
      periodChangePct,
      rangeLabel,
    };
  }, [candles, timeframe, asset.category, asset.id]);

  const magicData = useMemo(() => {
    if (!showMagicOverlay) return null;
    const windowSlice = prepared.visibleBars.slice(
      -Math.max(65, Math.min(260, prepared.initialWindowCount || 130))
    );
    return computeMagicOverlays(windowSlice, activePlan, aiReport);
  }, [showMagicOverlay, prepared.visibleBars, prepared.initialWindowCount, activePlan, aiReport]);

  useEffect(() => {
    const map = new Map<number, RawCandle>();
    for (const b of prepared.visibleBars) map.set(b.time, b);
    barByTimeRef.current = map;
    oldestTimeRef.current = prepared.visibleBars[0]?.time || 0;
  }, [prepared.visibleBars]);

  // 1) Mount TradingView lightweight-charts once on persistent container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: Math.max(280, el.clientWidth || 640),
      height: 350,
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#121B2B' : '#FBFDFF' },
        textColor: isDark ? '#90A6C4' : '#4C6280',
        fontFamily: '"Plus Jakarta Sans", "Noto Sans Thai", system-ui, sans-serif',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: isDark ? 'rgba(166,194,235,0.06)' : 'rgba(24,46,80,0.05)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(166,194,235,0.34)' : 'rgba(24,46,80,0.24)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1F2D45' : '#0E1A2B',
        },
        horzLine: {
          color: isDark ? 'rgba(166,194,235,0.34)' : 'rgba(24,46,80,0.24)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1F2D45' : '#0E1A2B',
        },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.18 },
      },
      timeScale: {
        borderVisible: false,
        rightOffset: 5,
        barSpacing: 8,
        minBarSpacing: 2.5,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    chartRef.current = chart;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 120) chart.applyOptions({ width: w });
      }
    });
    ro.observe(el);

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || typeof param.time !== 'number') {
        setHoveredCandle(null);
        onHoverRef.current?.(null, null);
        return;
      }
      const bar = barByTimeRef.current.get(param.time);
      if (bar) {
        setHoveredCandle(bar);
        onHoverRef.current?.(bar.close, bar.dateStr);
      }
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      const st = backfillStateRef.current;
      if (
        range.from < 18 &&
        oldestTimeRef.current > 0 &&
        !st.loading &&
        !st.loadingMore &&
        st.hasMore &&
        st.onLoadMore &&
        Date.now() > suppressBackfillUntilRef.current
      ) {
        st.onLoadMore(oldestTimeRef.current);
      }
    });

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      ema200SeriesRef.current = null;
      bbUpperSeriesRef.current = null;
      bbLowerSeriesRef.current = null;
      magicResSeriesRef.current = null;
      magicSupSeriesRef.current = null;
      markersPluginRef.current = null;
      priceLinesRef.current = [];
      entryPrimitiveRef.current = null;
      lastMetaRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 2) Theme & axis sync
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#121B2B' : '#FBFDFF' },
        textColor: isDark ? '#90A6C4' : '#4C6280',
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: isDark ? 'rgba(166,194,235,0.06)' : 'rgba(24,46,80,0.05)' },
      },
      crosshair: {
        vertLine: {
          color: isDark ? 'rgba(166,194,235,0.34)' : 'rgba(24,46,80,0.24)',
          labelBackgroundColor: isDark ? '#1F2D45' : '#0E1A2B',
        },
        horzLine: {
          color: isDark ? 'rgba(166,194,235,0.34)' : 'rgba(24,46,80,0.24)',
          labelBackgroundColor: isDark ? '#1F2D45' : '#0E1A2B',
        },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: showVolume && prepared.hasVolume ? 0.2 : 0.08 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: isIntraday,
        secondsVisible: false,
      },
      localization: {
        timeFormatter: (t: Time) =>
          typeof t === 'number' ? formatThaiTimestamp(t, isIntraday) : String(t),
      },
    });
  }, [isDark, isIntraday, showVolume, prepared.hasVolume]);

    // 3) Create smooth real-time Area curve & indicator series cleanly
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const removeIfPresent = (s: ISeriesApi<any> | null) => {
      if (s) {
        try {
          chart.removeSeries(s);
        } catch {
          // ignore
        }
      }
    };
    removeIfPresent(mainSeriesRef.current);
    removeIfPresent(volSeriesRef.current);
    removeIfPresent(ema20SeriesRef.current);
    removeIfPresent(ema50SeriesRef.current);
    removeIfPresent(ema200SeriesRef.current);
    removeIfPresent(bbUpperSeriesRef.current);
    removeIfPresent(bbLowerSeriesRef.current);
    removeIfPresent(magicResSeriesRef.current);
    removeIfPresent(magicSupSeriesRef.current);
    markersPluginRef.current = null;
    priceLinesRef.current = [];
    entryPrimitiveRef.current = null;
    lastMetaRef.current = null;

    const minMove = Number((1 / Math.pow(10, decimals)).toFixed(decimals));
    const priceFormat = { type: 'price' as const, precision: decimals, minMove };
    const up = prepared.periodChangePct >= 0;

    mainSeriesRef.current = chart.addSeries(AreaSeries, {
      lineColor: up ? '#00C853' : '#F43F5E',
      topColor: up ? 'rgba(0, 200, 83, 0.24)' : 'rgba(244, 63, 94, 0.24)',
      bottomColor: up ? 'rgba(0, 200, 83, 0.01)' : 'rgba(244, 63, 94, 0.01)',
      lineWidth: 2,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 5,
      crosshairMarkerBorderWidth: 2,
      crosshairMarkerBorderColor: isDark ? '#141416' : '#FFFFFF',
      crosshairMarkerBackgroundColor: up ? '#00C853' : '#F43F5E',
      priceFormat,
    });

    volSeriesRef.current = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.84, bottom: 0 },
    });

    ema20SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    ema50SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#0EA5E9',
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    ema200SeriesRef.current = chart.addSeries(LineSeries, {
      color: '#8B5CF6',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    bbUpperSeriesRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(148, 163, 184, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    bbLowerSeriesRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(148, 163, 184, 0.55)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    magicResSeriesRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(244, 63, 94, 0.85)',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    magicSupSeriesRef.current = chart.addSeries(LineSeries, {
      color: 'rgba(0, 200, 83, 0.85)',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });

    if (mainSeriesRef.current) {
      markersPluginRef.current = createSeriesMarkers(mainSeriesRef.current, []);
    }
    setSeriesEpoch((n) => n + 1);
  }, [decimals]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4) Sync OHLCV data (live tick `.update()`, zero-jump left prepend, or initial fit)
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main) return;

    const bars = prepared.visibleBars;
    if (bars.length === 0) {
      main.setData([]);
      volSeriesRef.current?.setData([]);
      ema20SeriesRef.current?.setData([]);
      ema50SeriesRef.current?.setData([]);
      ema200SeriesRef.current?.setData([]);
      bbUpperSeriesRef.current?.setData([]);
      bbLowerSeriesRef.current?.setData([]);
      magicResSeriesRef.current?.setData([]);
      magicSupSeriesRef.current?.setData([]);
      markersPluginRef.current?.setMarkers([]);
      lastMetaRef.current = null;
      return;
    }

    const firstT = bars[0].time;
    const lastBar = bars[bars.length - 1];
    const prev = lastMetaRef.current;
    const isSameView =
      prev !== null &&
      prev.assetId === asset.id &&
      prev.timeframe === timeframe;

    if (
      isSameView &&
      prev.count === bars.length &&
      prev.firstTime === firstT &&
      prev.lastTime === lastBar.time
    ) {
      const upLive = prepared.periodChangePct >= 0;
      main.applyOptions({
        lineColor: upLive ? '#00C853' : '#F43F5E',
        topColor: upLive ? 'rgba(0, 200, 83, 0.24)' : 'rgba(244, 63, 94, 0.24)',
        bottomColor: upLive ? 'rgba(0, 200, 83, 0.01)' : 'rgba(244, 63, 94, 0.01)',
        crosshairMarkerBackgroundColor: upLive ? '#00C853' : '#F43F5E',
      });
      main.update({
        time: lastBar.time as UTCTimestamp,
        value: lastBar.close,
      });
      const lastEma20 = prepared.ema20[prepared.ema20.length - 1];
      const lastEma50 = prepared.ema50[prepared.ema50.length - 1];
      const lastEma200 = prepared.ema200[prepared.ema200.length - 1];
      const lastBbU = prepared.bbUpper[prepared.bbUpper.length - 1];
      const lastBbL = prepared.bbLower[prepared.bbLower.length - 1];
      if ((showEMA || showMagicOverlay) && lastEma20) ema20SeriesRef.current?.update(lastEma20);
      if ((showEMA || showMagicOverlay) && lastEma50) ema50SeriesRef.current?.update(lastEma50);
      if (showEMA && lastEma200) ema200SeriesRef.current?.update(lastEma200);
      if (showBB && lastBbU) bbUpperSeriesRef.current?.update(lastBbU);
      if (showBB && lastBbL) bbLowerSeriesRef.current?.update(lastBbL);
      if (showVolume && prepared.hasVolume && volSeriesRef.current) {
        volSeriesRef.current.update({
          time: lastBar.time as UTCTimestamp,
          value: lastBar.volume,
          color:
            lastBar.close >= lastBar.open
              ? 'rgba(0, 200, 83, 0.18)'
              : 'rgba(244, 63, 94, 0.18)',
        });
      }
      return;
    }

    const isLeftPrepend = isSameView && firstT < prev.firstTime && bars.length > prev.count;
    const prevRange = isLeftPrepend ? chart.timeScale().getVisibleLogicalRange() : null;
    const addedLeft = isLeftPrepend ? bars.length - prev.count : 0;

    lastMetaRef.current = {
      assetId: asset.id,
      timeframe,
      count: bars.length,
      firstTime: firstT,
      lastTime: lastBar.time,
    };

    const up = prepared.periodChangePct >= 0;
    main.applyOptions({
      lineColor: up ? '#00C853' : '#F43F5E',
      topColor: up ? 'rgba(0, 200, 83, 0.24)' : 'rgba(244, 63, 94, 0.24)',
      bottomColor: up ? 'rgba(0, 200, 83, 0.01)' : 'rgba(244, 63, 94, 0.01)',
      crosshairMarkerBorderColor: isDark ? '#141416' : '#FFFFFF',
      crosshairMarkerBackgroundColor: up ? '#00C853' : '#F43F5E',
    });
    const areaData: LineData<Time>[] = bars.map((b) => ({
      time: b.time as UTCTimestamp,
      value: b.close,
    }));
    main.setData(areaData);

    if (volSeriesRef.current) {
      if (showVolume && prepared.hasVolume) {
        const volData: HistogramData<Time>[] = bars.map((b) => ({
          time: b.time as UTCTimestamp,
          value: b.volume,
          color:
            b.close >= b.open ? 'rgba(0, 200, 83, 0.18)' : 'rgba(244, 63, 94, 0.18)',
        }));
        volSeriesRef.current.setData(volData);
      } else {
        volSeriesRef.current.setData([]);
      }
    }

    ema20SeriesRef.current?.setData(showEMA || showMagicOverlay ? prepared.ema20 : []);
    ema50SeriesRef.current?.setData(showEMA || showMagicOverlay ? prepared.ema50 : []);
    ema200SeriesRef.current?.setData(showEMA ? prepared.ema200 : []);
    bbUpperSeriesRef.current?.setData(showBB ? prepared.bbUpper : []);
    bbLowerSeriesRef.current?.setData(showBB ? prepared.bbLower : []);

    suppressBackfillUntilRef.current = Date.now() + 260;
    if (isLeftPrepend && prevRange) {
      chart.timeScale().setVisibleLogicalRange({
        from: prevRange.from + addedLeft,
        to: prevRange.to + addedLeft,
      });
    } else if (prepared.initialWindowCount > 0 && prepared.initialWindowCount < bars.length) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, bars.length - prepared.initialWindowCount),
        to: bars.length + 3,
      });
    } else {
      chart.timeScale().fitContent();
    }
  }, [prepared, asset.id, timeframe, showVolume, showEMA, showBB, showMagicOverlay, seriesEpoch]);

  // 5) Toggle indicators without resetting viewport
  useEffect(() => {
    ema20SeriesRef.current?.setData(showEMA || showMagicOverlay ? prepared.ema20 : []);
    ema50SeriesRef.current?.setData(showEMA || showMagicOverlay ? prepared.ema50 : []);
    ema200SeriesRef.current?.setData(showEMA ? prepared.ema200 : []);
    bbUpperSeriesRef.current?.setData(showBB ? prepared.bbUpper : []);
    bbLowerSeriesRef.current?.setData(showBB ? prepared.bbLower : []);
    if (volSeriesRef.current) {
      if (showVolume && prepared.hasVolume) {
        volSeriesRef.current.setData(
          prepared.visibleBars.map((b) => ({
            time: b.time as UTCTimestamp,
            value: b.volume,
            color:
              b.close >= b.open ? 'rgba(0, 200, 83, 0.18)' : 'rgba(244, 63, 94, 0.18)',
          }))
        );
      } else {
        volSeriesRef.current.setData([]);
      }
    }
  }, [showEMA, showBB, showVolume, showMagicOverlay]); // eslint-disable-line react-hooks/exhaustive-deps

  // 6) Clean, Non-Overlapping Overlays (Yellow Entry Zone + TP1 + SL, optional Magic Trendlines)
  useEffect(() => {
    const main = mainSeriesRef.current;
    if (!main) return;

    for (const pl of priceLinesRef.current) {
      try {
        main.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = [];

    if (entryPrimitiveRef.current) {
      try {
        main.detachPrimitive(entryPrimitiveRef.current);
      } catch {
        // ignore
      }
      entryPrimitiveRef.current = null;
    }

    for (const p of extraPrimitivesRef.current) {
      try {
        main.detachPrimitive(p);
      } catch {
        // ignore
      }
    }
    extraPrimitivesRef.current = [];

    if (showMagicOverlay && magicData && prepared.visibleBars.length >= 14) {
      magicResSeriesRef.current?.setData(magicData.resistanceRay);
      magicSupSeriesRef.current?.setData(magicData.supportRay);
      markersPluginRef.current?.setMarkers(magicData.markers);

      // Draw Institutional SMC Bands (Demand Zone, Supply Zone, Order Block, FVG)
      const attachSmcBand = (
        band: [number, number] | null | undefined,
        label: string,
        tone: 'DEMAND' | 'SUPPLY' | 'OB' | 'FVG'
      ) => {
        if (!band || band[0] <= 0 || band[1] <= 0) return;
        const p = new EntryZoneBandPrimitive(band[0], band[1], isDark, label, tone);
        main.attachPrimitive(p);
        extraPrimitivesRef.current.push(p);
      };
      attachSmcBand(magicData.smc.demandZone, 'Demand Zone (ฐานแรงซื้อ)', 'DEMAND');
      attachSmcBand(magicData.smc.supplyZone, 'Supply Zone (ฐานแรงขาย)', 'SUPPLY');
      if (magicData.smc.orderBlock) {
        attachSmcBand(
          magicData.smc.orderBlock.band,
          magicData.smc.orderBlock.dir === 'BULL' ? 'Bullish OB (Order Block)' : 'Bearish OB (Order Block)',
          'OB'
        );
      }
      attachSmcBand(magicData.smc.fvgZone, 'FVG Imbalance (ช่องว่างราคา)', 'FVG');

      if (magicData.resistanceLevel !== null) {
        priceLinesRef.current.push(
          main.createPriceLine({
            price: magicData.resistanceLevel,
            color: 'rgba(244, 63, 94, 0.55)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'แนวต้าน (High)',
          })
        );
      }
      if (magicData.supportLevel !== null) {
        priceLinesRef.current.push(
          main.createPriceLine({
            price: magicData.supportLevel,
            color: 'rgba(0, 200, 83, 0.55)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'แนวรับ (Low)',
          })
        );
      }

      // Clean AI Chart Overlay: Fibonacci lines intentionally omitted per user design — Entry Zone + TP1/TP2 + SL only
    } else {
      magicResSeriesRef.current?.setData([]);
      magicSupSeriesRef.current?.setData([]);
      markersPluginRef.current?.setMarkers([]);
    }

    if ((showPlanOverlay || showMagicOverlay) && activePlan && prepared.visibleBars.length >= 2) {
      const isShortDir = activePlan.direction === 'SHORT';
      const zoneLabel = isShortDir
        ? activePlan.action === 'ENTRY'
          ? 'โซนเข้า SELL'
          : 'โซนดัก SELL'
        : activePlan.action === 'EXIT'
        ? 'แนวรับเฝ้าระวัง'
        : activePlan.action === 'WAIT'
        ? 'โซนรอรับ'
        : 'โซนเข้าซื้อ';
      const tpLabel = isShortDir
        ? 'เป้าทำกำไร TP1'
        : activePlan.action === 'EXIT'
        ? 'แนวต้านรีบาวด์'
        : 'เป้าทำกำไร TP1';
      const slLabel = isShortDir ? 'ตัดขาดทุน SL (บน)' : 'ตัดขาดทุน SL';

      if (activePlan.entryLow > 0 && activePlan.entryHigh > 0) {
        const prim = new EntryZoneBandPrimitive(
          activePlan.entryLow,
          activePlan.entryHigh,
          isDark,
          zoneLabel,
          'YELLOW'
        );
        main.attachPrimitive(prim);
        entryPrimitiveRef.current = prim;
      }

      if (activePlan.takeProfit1 > 0) {
        priceLinesRef.current.push(
          main.createPriceLine({
            price: activePlan.takeProfit1,
            color: '#00C853',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: tpLabel,
          })
        );
      }

      if ((showPlanOverlay || showMagicOverlay) && activePlan.takeProfit2 > 0) {
        priceLinesRef.current.push(
          main.createPriceLine({
            price: activePlan.takeProfit2,
            color: 'rgba(16, 185, 129, 0.55)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'เป้าไกล TP2',
          })
        );
      }

      if (activePlan.stopLoss > 0) {
        priceLinesRef.current.push(
          main.createPriceLine({
            price: activePlan.stopLoss,
            color: '#F43F5E',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: slLabel,
          })
        );
      }
    }
  }, [
    showMagicOverlay,
    magicData,
    showPlanOverlay,
    activePlan,
    isDark,
    prepared.visibleBars.length,
    seriesEpoch,
  ]);

  const handleResetZoom = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const total = prepared.visibleBars.length;
    suppressBackfillUntilRef.current = Date.now() + 260;
    if (prepared.initialWindowCount > 0 && prepared.initialWindowCount < total) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - prepared.initialWindowCount),
        to: total + 3,
      });
    } else {
      chart.timeScale().fitContent();
    }
  };

  const activeExtraCount = (showEMA ? 1 : 0) + (showBB ? 1 : 0);
  const firstVisibleClose = prepared.visibleBars[0]?.close ?? 0;
  const hoverChgFromPeriodPct =
    hoveredCandle && firstVisibleClose > 0
      ? ((hoveredCandle.close - firstVisibleClose) / firstVisibleClose) * 100
      : 0;

  return (
    <div className="space-y-3 select-none">
      {/* Row 1: Calm, Minimal Control Bar — Real-Time Curve Pill + AI Plan/Magic/Tools */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-2 rounded-xl kairo-recessed px-3 py-1.5">
          {prepared.periodChangePct >= 0 ? (
            <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
          ) : (
            <TrendingDown className="w-3.5 h-3.5 text-rose-500" />
          )}
          <span className="text-xs font-extrabold text-[var(--kairo-ink)]">
            กราฟราคาเรียลไทม์ ({timeframe})
          </span>
          <span
            className={`text-[11px] font-black tabular-nums px-1.5 py-0.5 rounded-md ${
              prepared.periodChangePct >= 0
                ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatPercent(prepared.periodChangePct)}
          </span>
        </div>

        {/* Right: Kairo Core Plan Overlay + Real-Data Indicators Popover */}
        <div className="flex items-center gap-1.5">
          {activePlan && (
            <button
              type="button"
              onClick={() => setShowPlanOverlay((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                showPlanOverlay
                  ? 'bg-[var(--kairo-accent-soft)] border-[var(--kairo-accent)]/40 text-[var(--kairo-accent)]'
                  : 'kairo-recessed text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              <span>แผน Kairo Core</span>
            </button>
          )}

          <div ref={toolsPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => setShowToolsMenu((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                showToolsMenu || activeExtraCount > 0
                  ? 'bg-[var(--kairo-accent)] border-[var(--kairo-accent)] text-white'
                  : 'kairo-recessed text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>ตัวชี้วัด</span>
              {activeExtraCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-white/22 text-white text-[10px] font-black">
                  {activeExtraCount}
                </span>
              )}
            </button>

            <AnimatePresence>
              {showToolsMenu && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute right-0 mt-2 w-56 rounded-2xl kairo-surface shadow-[var(--kairo-shadow-elevated)] p-2 z-30 space-y-1"
                >
                  <button
                    type="button"
                    onClick={() => setShowEMA((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink)] transition cursor-pointer"
                  >
                    <span>เส้นค่าเฉลี่ย (EMA 20/50/200)</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        showEMA ? 'bg-[#0F9670] dark:bg-[#30C596]' : 'bg-[var(--kairo-svg-track)]'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBB((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink)] transition cursor-pointer"
                  >
                    <span>กรอบความผันผวน (BB)</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        showBB ? 'bg-[#0F9670] dark:bg-[#30C596]' : 'bg-[var(--kairo-svg-track)]'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVolume((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink)] transition cursor-pointer"
                  >
                    <span>ปริมาณซื้อขาย (Volume)</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        showVolume ? 'bg-[#0F9670] dark:bg-[#30C596]' : 'bg-[var(--kairo-svg-track)]'
                      }`}
                    />
                  </button>
                  <div className="border-t border-[var(--kairo-border)] my-1 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        handleResetZoom();
                        setShowToolsMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>รีเซ็ตระยะซูมกราฟ</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Row 2: Single Whisper-Quiet Status Line (Swaps smoothly to price point details when hovering!) */}
      <div className="flex items-center justify-between gap-2 min-h-[24px] px-1 text-[11px] tabular-nums">
        {hoveredCandle ? (
          <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap font-bold text-[#475569]">
            <span className="text-[#94A3B8]">
              {formatThaiTimestamp(hoveredCandle.time, isIntraday)}
            </span>
            <span>
              ราคา{' '}
              <strong className="text-[#111111]">
                {formatAssetPrice(hoveredCandle.close, asset)}
              </strong>
            </span>
            <span className={hoverChgFromPeriodPct >= 0 ? 'text-[#00A83E]' : 'text-[#E11D48]'}>
              {formatPercent(hoverChgFromPeriodPct)} จากต้นช่วง
            </span>
            {hoveredCandle.volume > 0 && (
              <span className="text-[#94A3B8]">
                ปริมาณ {hoveredCandle.volume.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
            )}
          </div>
        ) : lockedPlanRecord && activePlan ? (
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-[#64748B]">
              <Lock className="w-3 h-3 text-[#00A83E]" />
              <span>แผน AI เมื่อ {lockedPlanRecord.createdDateThai}</span>
            </span>
            {planStatusLabel && (
              <span
                className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                  planLiveStatus === 'WATCH_SL'
                    ? 'bg-[#FFF1F3] text-[#E11D48]'
                    : planLiveStatus === 'TP1_HIT' || planLiveStatus === 'TP2_HIT'
                    ? 'bg-[#EEFCF3] text-[#047857]'
                    : 'bg-[#FFF9EB] text-[#B45309]'
                }`}
              >
                {planStatusLabel}
              </span>
            )}
            {onForceRefreshPlan && (
              <button
                type="button"
                onClick={onForceRefreshPlan}
                title="วิเคราะห์แผน AI ใหม่"
                className="inline-flex items-center gap-1 text-[10px] font-bold text-[#94A3B8] hover:text-[#111111] transition cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>อัปเดตแผน</span>
              </button>
            )}
          </div>
        ) : (
          <span className="text-[#94A3B8] font-medium">
            ลากกราฟไปทางซ้ายเพื่อดูราคาย้อนหลังได้ไม่จำกัด
          </span>
        )}

        <div className="text-[11px] font-extrabold shrink-0">
          <span className="text-[#94A3B8] mr-1">{timeframe}</span>
          <span className={prepared.periodChangePct >= 0 ? 'text-[#00A83E]' : 'text-[#E11D48]'}>
            {formatPercent(prepared.periodChangePct)}
          </span>
        </div>
      </div>

      {/* Main Clean TradingView Canvas (Seamless Midnight Slate / Nordic Porcelain) */}
      <div className="relative w-full h-[350px] rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] overflow-hidden">
        <div ref={containerRef} className="w-full h-full" />

        {/* Subtle Transient Pill ONLY while loading older history or when reached full listing start */}
        {!loading && loadingMoreHistory && (
          <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full kairo-glass-bar border text-[10px] font-bold text-[#0E7F5F] dark:text-[#4AD1A6] shadow-xs">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>กำลังโหลดข้อมูลจริงย้อนหลัง...</span>
            </span>
          </div>
        )}

        {!loading && !loadingMoreHistory && !hasMoreHistory && prepared.visibleBars.length > 0 && (
          <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full kairo-glass-bar border text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
              ครบข้อมูลจริงตั้งแต่ปี {prepared.rangeLabel}
            </span>
          </div>
        )}

        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[var(--kairo-surface)]/80 backdrop-blur-[2px]">
            <Loader2 className="w-6 h-6 text-[var(--kairo-accent)] animate-spin" />
            <span className="text-xs font-bold text-[var(--kairo-ink-muted)]">กำลังโหลดกราฟ ({timeframe})...</span>
          </div>
        )}

        {!loading && prepared.visibleBars.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 px-6 text-center bg-[var(--kairo-surface)]/92">
            <Activity className="w-7 h-7 text-[var(--kairo-ink-subtle)]" />
            <div className="text-xs font-extrabold text-[var(--kairo-ink)]">
              ยังไม่มีข้อมูลราคาสำหรับไทม์เฟรม {timeframe}
            </div>
            <div className="text-[11px] font-medium text-[var(--kairo-ink-muted)]">
              ลองสลับไปดูไทม์เฟรม 1M, 3M หรือ 1Y แทนครับ
            </div>
          </div>
        )}
      </div>

      {/* Clean Kairo Core 3-Level Summary Bar (Entry Zone | TP1 | SL — Zero Legacy Magic Map) */}
      {showPlanOverlay && activePlan && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl kairo-recessed border-[#B47415]/25 dark:border-[#E5AF52]/25 px-2.5 py-2 flex flex-col justify-center min-w-0">
            <div className="text-[10px] font-extrabold text-[#965F0E] dark:text-[#EBB962] truncate">
              {activePlan.direction === 'SHORT'
                ? 'โซนเข้า SELL'
                : activePlan.action === 'WAIT'
                ? 'โซนรอรับ (Entry)'
                : 'โซนเข้าซื้อ (Entry)'}
            </div>
            <div className="text-[11px] sm:text-xs font-black text-[var(--kairo-ink)] tabular-nums mt-0.5 leading-tight">
              <span className="block sm:inline">{formatAssetPrice(activePlan.entryLow, asset)}</span>
              <span className="hidden sm:inline"> – </span>
              <span className="block sm:inline text-[10px] sm:text-xs font-bold sm:font-black text-[var(--kairo-ink-secondary)] sm:text-[var(--kairo-ink)]">
                <span className="sm:hidden">– </span>
                {formatAssetPrice(activePlan.entryHigh, asset)}
              </span>
            </div>
          </div>
          <div className="rounded-xl kairo-recessed border-[#0F9670]/25 dark:border-[#30C596]/25 px-2.5 py-2 flex flex-col justify-center min-w-0">
            <div className="text-[10px] font-extrabold text-[#0E7F5F] dark:text-[#4AD1A6] truncate">
              {activePlan.direction === 'SHORT' ? 'เป้ากำไร SELL (TP1)' : 'เป้าทำกำไร (TP1)'}
            </div>
            <div className="text-xs font-black text-[#0E7F5F] dark:text-[#4AD1A6] tabular-nums mt-0.5 truncate">
              {formatAssetPrice(activePlan.takeProfit1, asset)}
            </div>
          </div>
          <div className="rounded-xl kairo-recessed border-[#C83E56]/25 dark:border-[#EB6B80]/25 px-2.5 py-2 flex flex-col justify-center min-w-0">
            <div className="text-[10px] font-extrabold text-[#B53149] dark:text-[#F07C8F] truncate">
              {activePlan.direction === 'SHORT' ? 'จุดตัดขาดทุน SL (บน)' : 'จุดตัดขาดทุน (SL)'}
            </div>
            <div className="text-xs font-black text-[#B53149] dark:text-[#F07C8F] tabular-nums mt-0.5 truncate">
              {formatAssetPrice(activePlan.stopLoss, asset)}
            </div>
          </div>
        </div>
      )}

      {/* Clean Timeframe Bar (Isolated Forex vs Equity Timeframes!) */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 no-scrollbar">
        {visibleTimeframes.map((tf) => {
          const active = timeframe === tf.id;
          return (
            <button
              key={tf.id}
              type="button"
              onClick={() => onTimeframeChange(tf.id)}
              className={`relative px-3 py-1.5 rounded-xl text-xs font-extrabold transition shrink-0 cursor-pointer ${
                active ? 'text-white' : 'text-[#64748B] hover:text-[#111111]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="kairo-tf-active-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="kairo-spring-pill absolute inset-0 rounded-xl shadow-xs"
                />
              )}
              <span className="relative z-10">{tf.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
