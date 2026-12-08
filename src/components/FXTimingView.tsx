import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Calculator,
  ChevronDown,
  BellPlus,
  ArrowLeftRight,
  Sparkles,
} from 'lucide-react';
import { FXCurrencyCode, FXTimingAnalysis } from '../types';
import { FX_CURRENCY_METAS } from '../utils/technicalAnalysis';
import { SessionBadge } from './SignalScannerView';
import { MiniSparklineSVG, RsiGaugeSVG } from './VisualWidgets';
import { formatCurrency } from '../utils/format';
import { getAssetLogoUrl } from '../engine/httpClient';
import { ForexMarketZonesBar } from './ForexMarketZonesBar';
import { EconomicCalendarCard } from './EconomicCalendarCard';

interface FXTimingViewProps {
  fxMap: Partial<Record<FXCurrencyCode, FXTimingAnalysis>>;
  selectedCode: FXCurrencyCode;
  onSelectCode: (code: FXCurrencyCode) => void;
  onOpenFXAlert: (fx: FXTimingAnalysis) => void;
}

const ASIA_CODES = new Set<FXCurrencyCode>(['JPY', 'CNY', 'SGD', 'KRW', 'HKD', 'MYR', 'INR']);
const WEST_CODES = new Set<FXCurrencyCode>(['USD', 'EUR', 'GBP', 'AUD', 'CHF', 'CAD', 'NZD']);

export const FXTimingView: React.FC<FXTimingViewProps> = ({
  fxMap,
  selectedCode,
  onSelectCode,
  onOpenFXAlert,
}) => {
  const [regionFilter, setRegionFilter] = useState<'ALL' | 'GOOD' | 'ASIA' | 'WEST'>('ALL');
  const [rangeBars, setRangeBars] = useState<number>(65);
  const [budgetTHB, setBudgetTHB] = useState<string>('30000');
  const [converterMode, setConverterMode] = useState<'THB_TO_FX' | 'FX_TO_THB'>('THB_TO_FX');
  const [converterInput, setConverterInput] = useState<string>('30000');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showReasons, setShowReasons] = useState<boolean>(false);

  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const [chartW, setChartW] = useState<number>(620);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 120) setChartW(w);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedCode]);

  const fxAnalysis = fxMap[selectedCode] ?? fxMap.USD ?? Object.values(fxMap)[0] ?? null;
  const chartH = chartW < 460 ? 220 : 265;
  const padL = 10;
  const padR = 10;
  const padT = 30;
  const padB = 30;

  const filteredMetas = useMemo(() => {
    return FX_CURRENCY_METAS.filter((m) => {
      if (regionFilter === 'GOOD') return fxMap[m.code]?.verdict === 'EXCHANGE_NOW';
      if (regionFilter === 'ASIA') return ASIA_CODES.has(m.code);
      if (regionFilter === 'WEST') return WEST_CODES.has(m.code);
      return true;
    });
  }, [regionFilter, fxMap]);

  const goodCount = useMemo(
    () => FX_CURRENCY_METAS.filter((m) => fxMap[m.code]?.verdict === 'EXCHANGE_NOW').length,
    [fxMap]
  );

  // True 1:1 pixel-ratio FX chart computation
  const chart = useMemo(() => {
    if (!fxAnalysis || fxAnalysis.candles.length === 0) return null;
    const sliced = fxAnalysis.candles.slice(-rangeBars);
    const closes = sliced.map((c) => c.close);
    const rawMin = Math.min(...closes, fxAnalysis.avg90d);
    const rawMax = Math.max(...closes, fxAnalysis.avg90d);
    const padVal = Math.max(0.005, (rawMax - rawMin) * 0.1);
    const min = rawMin - padVal;
    const max = rawMax + padVal;
    const span = Math.max(0.002, max - min);

    const usableW = Math.max(80, chartW - padL - padR);
    const usableH = Math.max(80, chartH - padT - padB);
    const toY = (v: number) => padT + usableH - ((v - min) / span) * usableH;

    let peakIdx = 0;
    let troughIdx = 0;
    for (let i = 1; i < closes.length; i++) {
      if (closes[i] > closes[peakIdx]) peakIdx = i;
      if (closes[i] < closes[troughIdx]) troughIdx = i;
    }

    const coords = sliced.map((c, i) => ({
      x: padL + (i / Math.max(1, sliced.length - 1)) * usableW,
      y: toY(c.close),
      rate: c.close,
      dateStr: c.dateStr,
    }));

    const pointsStr = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaStr = `${coords[0].x.toFixed(1)},${chartH - padB + 12} ${pointsStr} ${coords[
      coords.length - 1
    ].x.toFixed(1)},${chartH - padB + 12}`;

    return {
      coords,
      pointsStr,
      areaStr,
      avg90Y: toY(fxAnalysis.avg90d),
      peakPt: coords[peakIdx],
      troughPt: coords[troughIdx],
      lastPt: coords[coords.length - 1],
      gridYs: [toY(max), toY((max + min) / 2), toY(min)],
      startDate: coords[0]?.dateStr || '',
      midDate: coords[Math.floor(coords.length / 2)]?.dateStr || '',
      endDate: coords[coords.length - 1]?.dateStr || '',
    };
  }, [fxAnalysis, rangeBars, chartW, chartH]);

  const formatForeignAmount = (thbAmount: number, ratePerUnit: number) => {
    if (!fxAnalysis || ratePerUnit <= 0) return '—';
    const { meta } = fxAnalysis;
    const foreignVal = (thbAmount / ratePerUnit) * meta.unit;
    const fracDigits = meta.unit >= 100 ? 0 : 2;
    return `${meta.symbolPrefix}${foreignVal.toLocaleString('en-US', {
      minimumFractionDigits: fracDigits,
      maximumFractionDigits: fracDigits,
    })} ${meta.code}`;
  };

  const handleChartPointer = (clientX: number) => {
    if (!chartWrapRef.current || !chart) return;
    const rect = chartWrapRef.current.getBoundingClientRect();
    const rel = Math.max(
      0,
      Math.min(1, (clientX - rect.left - padL) / Math.max(1, rect.width - padL - padR))
    );
    setHoverIdx(Math.round(rel * (chart.coords.length - 1)));
  };

  // Live 2-way converter calculation
  const convNumeric = Math.max(0, parseFloat(converterInput) || 0);
  const convertedResult = useMemo(() => {
    if (!fxAnalysis || fxAnalysis.currentRate <= 0) return '—';
    const { meta, currentRate } = fxAnalysis;
    if (converterMode === 'THB_TO_FX') {
      const foreign = (convNumeric / currentRate) * meta.unit;
      const d = meta.unit >= 100 ? 0 : 2;
      return `${meta.symbolPrefix}${foreign.toLocaleString('en-US', {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })} ${meta.code}`;
    } else {
      const thb = (convNumeric / meta.unit) * currentRate;
      return formatCurrency(thb, 'THB', 2, 2);
    }
  }, [fxAnalysis, converterMode, convNumeric]);

  const activePoint = hoverIdx !== null && chart ? chart.coords[hoverIdx] : null;

  return (
    <div className="space-y-5">
      {/* 0. LIVE 4-ZONE FOREX SESSION CLOCKS */}
      <ForexMarketZonesBar compact />

      {/* 0B. LIVE GLOBAL ECONOMIC CALENDAR (HIGH-IMPACT MACRO EVENTS) */}
      <EconomicCalendarCard defaultExpanded={false} />

      {/* 1. HEADER & 14-CURRENCY VISUAL SELECTOR GRID */}
      <section className="rounded-3xl kairo-surface p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl kairo-ai-gradient text-white flex items-center justify-center shrink-0 shadow-[0_6px_16px_-4px_rgba(37,99,235,0.45)]">
              <ArrowLeftRight className="w-4.5 h-4.5" />
            </div>
            <div>
              <h1 className="text-base font-black text-[var(--kairo-ink)] leading-tight">
                อัตราแลกเปลี่ยนเรียลไทม์ ({FX_CURRENCY_METAS.length} สกุลเงินโลก)
              </h1>
              <p className="text-xs font-semibold text-[var(--kairo-ink-muted)]">
                เทียบค่าเงินบาทไทย (THB) สด 24 ชม. พร้อมสัญญาณจังหวะแลกคุ้ม
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap max-w-full">
            {fxAnalysis && (
              <SessionBadge
                session={fxAnalysis.session ?? 'OPEN'}
                label={fxAnalysis.session === 'CLOSED' ? 'ตลาดปิดสุดสัปดาห์' : 'เรทสด 24 ชม.'}
              />
            )}
            <div className="flex items-center overflow-x-auto no-scrollbar max-w-full kairo-recessed p-1 rounded-full">
              {(
                [
                  { id: 'ALL', label: `ทั้งหมด (${FX_CURRENCY_METAS.length})` },
                  { id: 'GOOD', label: `น่าแลก (${goodCount})` },
                  { id: 'ASIA', label: 'เอเชีย' },
                  { id: 'WEST', label: 'ยุโรป/อเมริกา' },
                ] as const
              ).map((tab) => {
                const active = regionFilter === tab.id;
                return (
                  <motion.button
                    key={tab.id}
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={() => setRegionFilter(tab.id)}
                    className={`relative px-3 py-1 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="kairo-fx-region"
                        transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                        className="absolute inset-0 rounded-full kairo-ai-gradient shadow-xs"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 14-Currency Visual Cards with Real Sparklines */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {filteredMetas.map((meta) => {
            const item = fxMap[meta.code];
            const isSelected = fxAnalysis?.meta.code === meta.code;
            const verdict = item?.verdict;
            const sparkVals = item ? item.candles.slice(-30).map((c) => c.close) : [];
            const isCheaperToday = (item?.changePercent ?? 0) <= 0;

            const dotColor =
              verdict === 'EXCHANGE_NOW'
                ? 'bg-[#00C853]'
                : verdict === 'WAIT_THB_WEAK'
                ? 'bg-[#EB3B5A]'
                : 'bg-[#F59E0B]';

            return (
              <motion.button
                key={meta.code}
                type="button"
                whileHover={{ y: -3, scale: 1.015 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => {
                  onSelectCode(meta.code);
                  setHoverIdx(null);
                }}
                className={`rounded-2xl p-3 text-left border transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                  isSelected
                    ? 'kairo-ai-gradient text-white border-blue-500 ring-2 ring-blue-500/30 shadow-[0_10px_24px_-8px_rgba(37,99,235,0.55)]'
                    : 'kairo-recessed hover:bg-[var(--kairo-surface)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <img
                      src={getAssetLogoUrl(meta.svgLogoid)}
                      alt={meta.code}
                      className="w-5 h-5 rounded-full object-cover border border-white/50 shrink-0"
                    />
                    <span className="text-xs font-black tracking-tight">{meta.code}</span>
                  </div>
                  <span
                    title={item?.shortBadge || ''}
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`}
                  />
                </div>

                <div>
                  <div className="text-base font-black tabular-nums leading-tight">
                    {item ? `฿${item.currentRate.toFixed(meta.decimals)}` : '—'}
                  </div>
                  <div className="flex items-center justify-between gap-1 mt-0.5">
                    <span
                      className={`text-[10px] font-bold truncate ${
                        isSelected ? 'text-white/80' : 'text-[var(--kairo-ink-muted)]'
                      }`}
                    >
                      {meta.unit > 1 ? `/${meta.unit}` : meta.countryThai}
                    </span>
                    {item && (
                      <span
                        className={`text-[10px] font-extrabold tabular-nums ${
                          isCheaperToday
                            ? isSelected
                              ? 'text-[#6EE7B7]'
                              : 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                            : isSelected
                            ? 'text-[#FDA4AF]'
                            : 'text-[#B53149] dark:text-[#F07C8F]'
                        }`}
                      >
                        {item.changePercent > 0 ? '+' : ''}
                        {item.changePercent.toFixed(2)}%
                      </span>
                    )}
                  </div>
                </div>

                {sparkVals.length >= 2 && (
                  <div className="pt-0.5">
                    <MiniSparklineSVG
                      values={sparkVals}
                      color={
                        verdict === 'EXCHANGE_NOW'
                          ? '#00C853'
                          : verdict === 'WAIT_THB_WEAK'
                          ? '#EB3B5A'
                          : isSelected
                          ? '#5DF591'
                          : '#0284C7'
                      }
                      height={22}
                    />
                  </div>
                )}
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* 2. PRO 2-COLUMN FX COCKPIT */}
      {!fxAnalysis ? (
        <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] py-16 text-center text-sm text-[var(--kairo-ink-muted)]">
          กำลังดึงอัตราแลกเปลี่ยนจริงทั้ง 14 สกุลเงิน...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT 7 COLS: HERO VERDICT + VISUAL GAUGES + 1:1 HISTORICAL CHART */}
          <div className="lg:col-span-7 space-y-5 min-w-0">
            {/* Hero Rate + RSI Gauge + 1Y Percentile Scale */}
            <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5">
                  <img
                    src={getAssetLogoUrl(fxAnalysis.meta.svgLogoid)}
                    alt={fxAnalysis.meta.code}
                    className="w-12 h-12 rounded-full object-cover border-2 border-[var(--kairo-border)] shadow-2xs shrink-0"
                  />
                  <div>
                    <div className="text-xs font-bold text-[var(--kairo-ink-muted)]">
                      {fxAnalysis.meta.currencyThai} ({fxAnalysis.meta.unitLabel})
                    </div>
                    <div className="flex items-baseline gap-2.5 flex-wrap mt-0.5">
                      <span className="text-3xl sm:text-4xl font-black text-[var(--kairo-ink)] tracking-tight tabular-nums">
                        ฿{fxAnalysis.currentRate.toFixed(fxAnalysis.meta.decimals)}
                      </span>
                      <span
                        className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full tabular-nums ${
                          fxAnalysis.changePercent <= 0
                            ? 'bg-[#E8FBF0] text-[#009939]'
                            : 'bg-[#FFF0F2] text-[#E11D48]'
                        }`}
                      >
                        {fxAnalysis.changePercent > 0 ? '+' : ''}
                        {fxAnalysis.changePercent.toFixed(2)}%{' '}
                        {fxAnalysis.changePercent <= 0 ? 'ถูกลง' : 'แพงขึ้น'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenFXAlert(fxAnalysis)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#5DF591] hover:bg-[#4BE880] text-[var(--kairo-ink)] text-xs font-extrabold transition cursor-pointer shadow-2xs"
                >
                  <BellPlus className="w-4 h-4" />
                  <span>ตั้งเตือนเรท</span>
                </button>
              </div>

              {/* Verdict Card + Real RSI Gauge Side-by-Side */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-stretch">
                <div
                  className={`sm:col-span-7 rounded-2xl p-4 border flex flex-col justify-between gap-2.5 ${
                    fxAnalysis.verdict === 'EXCHANGE_NOW'
                      ? 'bg-[#0F9670]/10 border-[#0F9670]/28'
                      : fxAnalysis.verdict === 'WAIT_THB_WEAK'
                      ? 'bg-[#FFF1F3] border-[#FECDD3]'
                      : 'bg-[#FFF9EB] border-[#FDE68A]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {fxAnalysis.verdict === 'EXCHANGE_NOW' ? (
                      <CheckCircle2 className="w-6 h-6 text-[#009939] shrink-0" />
                    ) : fxAnalysis.verdict === 'WAIT_THB_WEAK' ? (
                      <AlertTriangle className="w-6 h-6 text-[#E11D48] shrink-0" />
                    ) : (
                      <Clock className="w-6 h-6 text-[#B45309] shrink-0" />
                    )}
                    <div>
                      <div className="text-sm font-black text-[var(--kairo-ink)]">
                        {fxAnalysis.verdictTitle}
                      </div>
                      <div className="text-xs font-semibold text-[var(--kairo-ink-secondary)]">
                        {fxAnalysis.verdictSubtitle}
                      </div>
                    </div>
                  </div>
                  <p className="text-[13px] text-[var(--kairo-ink-secondary)] font-medium leading-relaxed">
                    {fxAnalysis.headline}
                  </p>
                </div>

                <div className="sm:col-span-5 rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 flex flex-col items-center justify-center">
                  <RsiGaugeSVG rsi={fxAnalysis.rsi14} />
                </div>
              </div>

              {/* Proportional 1-Year Rate Gauge */}
              <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-extrabold">
                  <span className="text-[#009939]">
                    ถูกสุด 1 ปี ฿{fxAnalysis.min1y.toFixed(fxAnalysis.meta.decimals)}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink)] tabular-nums">
                    Percentile {fxAnalysis.percentile1y}%
                  </span>
                  <span className="text-[#E11D48]">
                    แพงสุด 1 ปี ฿{fxAnalysis.max1y.toFixed(fxAnalysis.meta.decimals)}
                  </span>
                </div>

                <div className="relative h-5 flex items-center">
                  <div className="w-full h-3 rounded-full bg-gradient-to-r from-[#5DF591] via-[#FBBF24] to-[#FB7185] relative">
                    <span
                      style={{
                        left: `${Math.min(97, Math.max(3, fxAnalysis.percentile1y))}%`,
                      }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#111111] border-[2.5px] border-white ring-4 ring-[#111111]/12 shadow-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="bg-[var(--kairo-surface)] rounded-xl py-2.5 px-2 border border-[var(--kairo-border)]">
                    <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">เฉลี่ย 1 เดือน</div>
                    <div className="text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                      ฿{fxAnalysis.avg30d.toFixed(fxAnalysis.meta.decimals)}
                    </div>
                  </div>
                  <div className="bg-[var(--kairo-surface)] rounded-xl py-2.5 px-2 border border-[var(--kairo-border)]">
                    <div className="text-[11px] font-bold text-[#0284C7]">เฉลี่ย 3 เดือน</div>
                    <div className="text-sm font-black text-[#0284C7] mt-0.5 tabular-nums">
                      ฿{fxAnalysis.avg90d.toFixed(fxAnalysis.meta.decimals)}
                    </div>
                  </div>
                  <div className="bg-[var(--kairo-surface)] rounded-xl py-2.5 px-2 border border-[var(--kairo-border)]">
                    <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">เฉลี่ย 1 ปี</div>
                    <div className="text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                      ฿{fxAnalysis.avg1y.toFixed(fxAnalysis.meta.decimals)}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* True 1:1 Responsive Historical FX Chart */}
            {chart && (
              <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-black text-[var(--kairo-ink)]">
                      กราฟเรท {fxAnalysis.meta.code}/THB ย้อนหลัง
                    </h2>
                    <div className="text-xs text-[var(--kairo-ink-muted)] font-semibold">
                      เส้นประน้ำเงิน = เฉลี่ย 3 เดือน (฿
                      {fxAnalysis.avg90d.toFixed(fxAnalysis.meta.decimals)})
                    </div>
                  </div>

                  <div className="flex items-center gap-1 bg-[var(--kairo-surface-recessed)] p-1 rounded-full border border-[var(--kairo-border)] text-xs">
                    {[
                      { label: '1M', bars: 22 },
                      { label: '3M', bars: 65 },
                      { label: '6M', bars: 130 },
                      { label: '1Y', bars: 255 },
                    ].map((t) => (
                      <button
                        key={t.label}
                        type="button"
                        onClick={() => {
                          setRangeBars(t.bars);
                          setHoverIdx(null);
                        }}
                        className={`px-3 py-1 rounded-full font-extrabold cursor-pointer transition ${
                          rangeBars === t.bars
                            ? 'bg-[#111111] text-white'
                            : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  ref={chartWrapRef}
                  style={{ height: chartH }}
                  className="relative w-full rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[#EEF2F6] overflow-hidden select-none cursor-crosshair touch-none"
                  onMouseMove={(e) => handleChartPointer(e.clientX)}
                  onMouseLeave={() => setHoverIdx(null)}
                  onTouchStart={(e) => e.touches[0] && handleChartPointer(e.touches[0].clientX)}
                  onTouchMove={(e) => e.touches[0] && handleChartPointer(e.touches[0].clientX)}
                  onTouchEnd={() => setHoverIdx(null)}
                >
                  <svg
                    width={chartW}
                    height={chartH}
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="block w-full h-full"
                  >
                    <defs>
                      <linearGradient id="fx-pro-grad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#5DF591" stopOpacity="0.4" />
                        <stop offset="95%" stopColor="#5DF591" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>

                    {chart.gridYs.map((y, idx) => (
                      <line
                        key={idx}
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke="var(--kairo-svg-grid-fx)"
                        strokeWidth="1"
                      />
                    ))}

                    {/* 90D Average Reference Line */}
                    <line
                      x1={padL}
                      y1={chart.avg90Y}
                      x2={chartW - padR}
                      y2={chart.avg90Y}
                      stroke="var(--kairo-svg-sky)"
                      strokeOpacity="0.58"
                      strokeWidth="1.4"
                      strokeDasharray="5 4"
                    />

                    <polygon points={chart.areaStr} fill="url(#fx-pro-grad)" />
                    <polyline
                      fill="none"
                      stroke="var(--kairo-svg-accent-fx)"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={chart.pointsStr}
                    />

                    {/* Circular Peak & Trough Markers */}
                    {!activePoint && chart.peakPt && (
                      <circle
                        cx={chart.peakPt.x}
                        cy={chart.peakPt.y}
                        r="4.5"
                        fill="var(--kairo-svg-danger)"
                        stroke="var(--kairo-svg-stroke-white)"
                        strokeWidth="2"
                      />
                    )}
                    {!activePoint && chart.troughPt && (
                      <circle
                        cx={chart.troughPt.x}
                        cy={chart.troughPt.y}
                        r="4.5"
                        fill="var(--kairo-svg-accent)"
                        stroke="var(--kairo-svg-stroke-white)"
                        strokeWidth="2"
                      />
                    )}
                    {!activePoint && chart.lastPt && (
                      <g>
                        <circle
                          cx={chart.lastPt.x}
                          cy={chart.lastPt.y}
                          r="9"
                          fill="var(--kairo-svg-accent-fx)"
                          fillOpacity="0.2"
                        />
                        <circle
                          cx={chart.lastPt.x}
                          cy={chart.lastPt.y}
                          r="4.8"
                          fill="var(--kairo-svg-accent-fx)"
                          stroke="var(--kairo-svg-stroke-white)"
                          strokeWidth="2.2"
                        />
                      </g>
                    )}

                    {activePoint && (
                      <g>
                        <line
                          x1={activePoint.x}
                          y1={8}
                          x2={activePoint.x}
                          y2={chartH - 8}
                          stroke="var(--kairo-svg-crosshair)"
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                        />
                        <circle
                          cx={activePoint.x}
                          cy={activePoint.y}
                          r="6"
                          fill="var(--kairo-svg-accent-fx)"
                          stroke="var(--kairo-svg-stroke-white)"
                          strokeWidth="2.5"
                        />
                      </g>
                    )}
                  </svg>

                  {/* Crisp HTML High / Low Badges */}
                  {!activePoint && chart.peakPt && (
                    <div
                      style={{
                        left: `${Math.min(82, Math.max(18, (chart.peakPt.x / chartW) * 100))}%`,
                        top: Math.max(6, chart.peakPt.y - 26),
                      }}
                      className="absolute -translate-x-1/2 px-2 py-0.5 rounded-full bg-white/95 border border-[#FECDD3] text-[11px] font-black text-[#E11D48] pointer-events-none whitespace-nowrap tabular-nums"
                    >
                      แพงสุด ฿{chart.peakPt.rate.toFixed(fxAnalysis.meta.decimals)}
                    </div>
                  )}
                  {!activePoint && chart.troughPt && (
                    <div
                      style={{
                        left: `${Math.min(82, Math.max(18, (chart.troughPt.x / chartW) * 100))}%`,
                        top: Math.min(chartH - 26, chart.troughPt.y + 8),
                      }}
                      className="absolute -translate-x-1/2 px-2 py-0.5 rounded-full bg-white/95 border border-[#0F9670]/28 text-[11px] font-black text-[#008531] pointer-events-none whitespace-nowrap tabular-nums"
                    >
                      ถูกสุด ฿{chart.troughPt.rate.toFixed(fxAnalysis.meta.decimals)}
                    </div>
                  )}

                  {activePoint && (
                    <div
                      style={{
                        left: `${Math.min(80, Math.max(20, (activePoint.x / chartW) * 100))}%`,
                      }}
                      className="absolute top-2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#111111]/95 text-white text-xs font-extrabold shadow-md pointer-events-none whitespace-nowrap tabular-nums flex items-center gap-2"
                    >
                      <span className="text-[#94A3B8]">{activePoint.dateStr}</span>
                      <span className="text-[#5DF591]">
                        ฿{activePoint.rate.toFixed(fxAnalysis.meta.decimals)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] font-semibold text-[#94A3B8] px-1 tabular-nums">
                  <span>{chart.startDate}</span>
                  <span>{chart.midDate}</span>
                  <span>{chart.endDate}</span>
                </div>
              </section>
            )}
          </div>

          {/* RIGHT 5 COLS: LIVE 2-WAY CONVERTER + VISUAL 3-TRANCHE PLANNER */}
          <div className="lg:col-span-5 space-y-5 min-w-0">
            {/* Live Two-Way Currency Converter */}
            <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-[#E8FBF0] text-[#009939] flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-black text-[var(--kairo-ink)]">แปลงค่าเงินสดแบบเรียลไทม์</h3>
                </div>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.94 }}
                  onClick={() =>
                    setConverterMode((m) => (m === 'THB_TO_FX' ? 'FX_TO_THB' : 'THB_TO_FX'))
                  }
                  title="สลับทิศทางการแปลง"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] text-xs font-extrabold text-[var(--kairo-ink)] transition cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#00B843]" />
                  <span>สลับฝั่ง</span>
                </motion.button>
              </div>

              <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                      {converterMode === 'THB_TO_FX'
                        ? 'จำนวนเงินบาท (THB)'
                        : `จำนวน${fxAnalysis.meta.currencyThai} (${fxAnalysis.meta.code})`}
                    </div>
                    <div className="flex items-center gap-1">
                      {(converterMode === 'THB_TO_FX'
                        ? [10000, 30000, 50000, 100000]
                        : [100, 500, 1000, 5000]
                      ).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setConverterInput(String(preset))}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold transition cursor-pointer tabular-nums ${
                            Number(converterInput) === preset
                              ? 'bg-[var(--kairo-accent)] text-white'
                              : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                          }`}
                        >
                          {converterMode === 'THB_TO_FX'
                            ? `฿${preset / 1000}k`
                            : `${fxAnalysis.meta.symbolPrefix}${preset >= 1000 ? `${preset / 1000}k` : preset}`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="text-xl font-black text-[var(--kairo-ink)]">
                      {converterMode === 'THB_TO_FX' ? '฿' : fxAnalysis.meta.symbolPrefix}
                    </span>
                    <input
                      type="number"
                      min="0"
                      value={converterInput}
                      onChange={(e) => setConverterInput(e.target.value)}
                      className="w-full bg-transparent text-2xl font-black text-[var(--kairo-ink)] tabular-nums focus:outline-none"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--kairo-border)] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--kairo-ink-muted)]">แลกได้จริงประมาณ</span>
                    <span className="text-xl font-black text-[#009939] tabular-nums">
                      {convertedResult}
                    </span>
                  </div>
                  {converterMode === 'THB_TO_FX' && fxAnalysis.avg90d > 0 && convNumeric > 0 && (() => {
                    const diffPct = ((fxAnalysis.avg90d - fxAnalysis.currentRate) / fxAnalysis.avg90d) * 100;
                    const savingTHB = Math.round(convNumeric * (diffPct / 100));
                    return (
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-[var(--kairo-ink-muted)]">เทียบค่าเฉลี่ย 90 วัน</span>
                        <span className={savingTHB >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'}>
                          {savingTHB >= 0
                            ? `คุ้มกว่าเฉลี่ย +฿${savingTHB.toLocaleString()} (+${diffPct.toFixed(1)}%)`
                            : `แพงกว่าเฉลี่ย ฿${Math.abs(savingTHB).toLocaleString()} (${diffPct.toFixed(1)}%)`}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </section>

            {/* Visual 3-Step Split Exchange Planner */}
            <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-4">
              <div className="flex items-center gap-2 text-base font-black text-[var(--kairo-ink)]">
                <Calculator className="w-5 h-5 text-[#00B843]" />
                <span>แผนแบ่งไม้แลก {fxAnalysis.meta.code}</span>
              </div>

              <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 space-y-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-black text-[var(--kairo-ink)]">฿</span>
                  <input
                    type="number"
                    step="1000"
                    min="0"
                    value={budgetTHB}
                    onChange={(e) => setBudgetTHB(e.target.value)}
                    className="w-full bg-transparent text-2xl font-black text-[var(--kairo-ink)] tabular-nums focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[10000, 30000, 50000, 100000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setBudgetTHB(String(v))}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition cursor-pointer ${
                        Number(budgetTHB) === v
                          ? 'bg-[#111111] text-white'
                          : 'bg-[var(--kairo-surface)] border border-[#E2E7EE] text-[var(--kairo-ink-secondary)]'
                      }`}
                    >
                      ฿{(v / 1000).toFixed(0)}k
                    </button>
                  ))}
                </div>
              </div>

              {/* Proportional 3-Tranche Allocation Visual Bar */}
              <div className="space-y-1.5">
                <div className="h-3 w-full rounded-full overflow-hidden flex gap-0.5">
                  {fxAnalysis.tranches.map((tr, i) => (
                    <div
                      key={tr.step}
                      style={{ width: `${tr.allocationPct}%` }}
                      className={`h-full ${
                        i === 0
                          ? 'bg-[#00C853] rounded-l-full'
                          : i === 1
                          ? 'bg-[#5DF591]'
                          : 'bg-[#0284C7] rounded-r-full'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex justify-between text-[11px] font-extrabold text-[var(--kairo-ink-muted)] tabular-nums">
                  {fxAnalysis.tranches.map((tr) => (
                    <span key={tr.step}>
                      ไม้ {tr.step}: {tr.allocationPct}%
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                {fxAnalysis.tranches.map((tr) => {
                  const budgetVal = Math.max(0, parseFloat(budgetTHB) || 0);
                  const thbForTranche = (budgetVal * tr.allocationPct) / 100;
                  const ready = tr.status === 'READY_NOW';

                  return (
                    <div
                      key={tr.step}
                      className={`rounded-2xl p-3.5 border space-y-1.5 ${
                        ready
                          ? 'bg-[#0F9670]/10 border-[#0F9670]/28'
                          : 'bg-[var(--kairo-surface-recessed)] border-[var(--kairo-border)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full ${
                            ready
                              ? 'bg-[var(--kairo-accent)] text-white'
                              : 'bg-[var(--kairo-surface)] border border-[#DCE3EC] text-[var(--kairo-ink-secondary)]'
                          }`}
                        >
                          ไม้ {tr.step} • {tr.allocationPct}%
                        </span>
                        <span className="text-xs font-black text-[var(--kairo-ink)] tabular-nums">
                          เป้า ฿{tr.targetRate.toFixed(fxAnalysis.meta.decimals)}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-[var(--kairo-ink-secondary)]">{tr.label}</div>
                      <div className="text-sm font-black text-[#0E7F5F] dark:text-[#4AD1A6] pt-1 border-t border-[var(--kairo-border)] tabular-nums">
                        {formatCurrency(thbForTranche, 'THB', 0, 0)} ≈{' '}
                        {formatForeignAmount(thbForTranche, tr.targetRate)}
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowReasons((v) => !v)}
                className="w-full py-2.5 px-3.5 rounded-2xl bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-border)] flex items-center justify-between text-xs font-extrabold text-[var(--kairo-ink-secondary)] cursor-pointer"
              >
                <span>เหตุผลเชิงลึกจากเรทจริง (RSI {fxAnalysis.rsi14})</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${showReasons ? 'rotate-180' : ''}`}
                />
              </button>

              {showReasons && (
                <ul className="space-y-1.5 text-[13px] text-[var(--kairo-ink-secondary)] leading-relaxed">
                  {fxAnalysis.reasons.map((r, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#00C853] shrink-0 mt-2" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
