import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Scale,
  TrendingUp,
  Search,
  X,
  Plus,
  Loader2,
  Award,
  Sparkles,
  ArrowUpRight,
  Calendar,
  Coins,
  BarChart2,
} from 'lucide-react';
import { AIAnalysisReport, RawCandle, UniverseAssetItem } from '../types';
import { AssetLogoAvatar } from './SignalScannerView';
import {
  formatAssetPrice,
  formatAssetSymbol,
  formatCurrency,
  formatPercent,
  formatShares,
  getForexPipSize,
} from '../utils/format';
import { apiFetch } from '../engine/apiFetch';

interface ToolsViewProps {
  usdThbRate: number;
  onSelectAsset: (asset: UniverseAssetItem) => void;
}

interface CompareEntry {
  item: UniverseAssetItem;
  candles: RawCandle[];
  aiReport: AIAnalysisReport | null;
}

interface DcaSeriesPoint {
  dateStr: string;
  price: number;
  investedTHB: number;
  valueTHB: number;
  shares: number;
  pnlPct: number;
}

interface DcaResult {
  item: UniverseAssetItem;
  years: number;
  monthsCount: number;
  monthlyThb: number;
  fxRate: number;
  totalInvestedTHB: number;
  finalValueTHB: number;
  totalProfitTHB: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  totalShares: number;
  avgCostNative: number;
  currentPrice: number;
  series: DcaSeriesPoint[];
}

const MAX_COMPARE = 8;

const COMPARE_COLORS = [
  '#00C853',
  '#38BDF8',
  '#A855F7',
  '#F59E0B',
  '#FB7185',
  '#14B8A6',
  '#F97316',
  '#818CF8',
];

const COMPARE_PRESETS = [
  { label: 'AI & ชิป (5)', ids: ['NASDAQ:NVDA', 'NASDAQ:AMD', 'NASDAQ:AVGO', 'NYSE:TSM', 'NASDAQ:MSFT'] },
  { label: 'ETF โลก (4)', ids: ['AMEX:VOO', 'NASDAQ:QQQ', 'AMEX:SCHD', 'AMEX:VTI'] },
  { label: 'หุ้นไทยหลัก (5)', ids: ['SET:PTT', 'SET:PTTEP', 'SET:KBANK', 'SET:ADVANC', 'SET:AOT'] },
  { label: 'ทอง + น้ำมัน + BTC + EUR/USD', ids: ['OANDA:XAUUSD', 'TVC:UKOIL', 'CRYPTO:BTCUSD', 'OANDA:EURUSD'] },
  { label: 'คู่เงิน Forex (4)', ids: ['OANDA:EURUSD', 'OANDA:GBPUSD', 'OANDA:USDJPY', 'FX_IDC:USDTHB'] },
];

const DCA_PRESETS = [
  { label: 'VOO (S&P 500)', id: 'AMEX:VOO' },
  { label: 'QQQ (Nasdaq)', id: 'NASDAQ:QQQ' },
  { label: 'NVDA', id: 'NASDAQ:NVDA' },
  { label: 'SCHD (ปันผล)', id: 'AMEX:SCHD' },
  { label: 'PTT (หุ้นไทย)', id: 'SET:PTT' },
  { label: 'ทองคำโลก', id: 'OANDA:XAUUSD' },
];

const THAI_SHORT_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function formatThaiDateShort(dateStr: string): string {
  if (!dateStr) return '';
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const yrBE = (parseInt(m[1], 10) + 543) % 100;
    const moName = THAI_SHORT_MONTHS[parseInt(m[2], 10) - 1] || m[2];
    return `${parseInt(m[3], 10)} ${moName} ${String(yrBE).padStart(2, '0')}`;
  }
  const mYm = dateStr.match(/^(\d{4})-(\d{2})$/);
  if (mYm) {
    const yrBE = (parseInt(mYm[1], 10) + 543) % 100;
    const moName = THAI_SHORT_MONTHS[parseInt(mYm[2], 10) - 1] || mYm[2];
    return `${moName} ${String(yrBE).padStart(2, '0')}`;
  }
  return dateStr;
}

function formatThaiDateFull(dateStr: string): string {
  if (!dateStr) return '';
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const yrBE = parseInt(m[1], 10) + 543;
    const moName = THAI_SHORT_MONTHS[parseInt(m[2], 10) - 1] || m[2];
    return `${parseInt(m[3], 10)} ${moName} ${yrBE}`;
  }
  const mYm = dateStr.match(/^(\d{4})-(\d{2})$/);
  if (mYm) {
    const yrBE = parseInt(mYm[1], 10) + 543;
    const moName = THAI_SHORT_MONTHS[parseInt(mYm[2], 10) - 1] || mYm[2];
    return `${moName} ${yrBE}`;
  }
  return dateStr;
}

function getCutoffDateStr(range: '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL'): string {
  const now = new Date();
  if (range === 'ALL') return '1900-01-01';
  if (range === 'YTD') return `${now.getFullYear()}-01-01`;
  const d = new Date(now);
  if (range === '1M') d.setMonth(d.getMonth() - 1);
  else if (range === '3M') d.setMonth(d.getMonth() - 3);
  else if (range === '6M') d.setMonth(d.getMonth() - 6);
  else d.setFullYear(d.getFullYear() - 1);
  return d.toISOString().slice(0, 10);
}

export const ToolsView: React.FC<ToolsViewProps> = ({ onSelectAsset }) => {
  const [subTab, setSubTab] = useState<'COMPARE' | 'DCA'>('COMPARE');

  // ── Multi-Asset Compare State (up to 8 assets simultaneously) ──────────
  const [compareIds, setCompareIds] = useState<string[]>([
    'NASDAQ:NVDA',
    'NASDAQ:AMD',
    'AMEX:VOO',
    'OANDA:XAUUSD',
  ]);
  const [compareRange, setCompareRange] = useState<'1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL'>('3M');
  const [compareData, setCompareData] = useState<CompareEntry[]>([]);
  const [loadingCompare, setLoadingCompare] = useState<boolean>(false);
  const [compareSearch, setCompareSearch] = useState<string>('');
  const [compareSuggestions, setCompareSuggestions] = useState<UniverseAssetItem[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const compareChartWrapRef = useRef<HTMLDivElement | null>(null);
  const [compareBoxW, setCompareBoxW] = useState<number>(720);

  // ── DCA Simulator State ───────────────────────────────────────────────
  const [dcaId, setDcaId] = useState<string>('AMEX:VOO');
  const [dcaYears, setDcaYears] = useState<1 | 2 | 3 | 5>(3);
  const [dcaMonthly, setDcaMonthly] = useState<number>(5000);
  const [dcaResult, setDcaResult] = useState<DcaResult | null>(null);
  const [loadingDca, setLoadingDca] = useState<boolean>(false);
  const [dcaSearch, setDcaSearch] = useState<string>('');
  const [dcaSuggestions, setDcaSuggestions] = useState<UniverseAssetItem[]>([]);
  const [dcaHoverIdx, setDcaHoverIdx] = useState<number | null>(null);
  const dcaChartWrapRef = useRef<HTMLDivElement | null>(null);
  const [dcaBoxW, setDcaBoxW] = useState<number>(720);

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Observe real container pixel widths for crisp 1:1 non-distorted SVG rendering
  useEffect(() => {
    const obs = new ResizeObserver((entries) => {
      for (const e of entries) {
        const w = Math.floor(e.contentRect.width);
        if (w < 200) continue;
        if (e.target === compareChartWrapRef.current) setCompareBoxW(w);
        if (e.target === dcaChartWrapRef.current) setDcaBoxW(w);
      }
    });
    if (compareChartWrapRef.current) obs.observe(compareChartWrapRef.current);
    if (dcaChartWrapRef.current) obs.observe(dcaChartWrapRef.current);
    return () => obs.disconnect();
  }, [subTab, compareData.length, dcaResult]);

  // Fetch Compare Data
  useEffect(() => {
    if (subTab !== 'COMPARE' || compareIds.length === 0) return;
    let cancelled = false;
    setLoadingCompare(true);
    apiFetch(
      `/api/universe/compare?ids=${encodeURIComponent(compareIds.join(','))}&full=${
        compareRange === 'ALL' ? '1' : '0'
      }`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && Array.isArray(json?.items)) {
          setCompareData(json.items);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingCompare(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, compareIds, compareRange === 'ALL']);

  // Fetch DCA Data
  useEffect(() => {
    if (subTab !== 'DCA' || !dcaId) return;
    let cancelled = false;
    setLoadingDca(true);
    apiFetch(
      `/api/universe/dca?id=${encodeURIComponent(dcaId)}&years=${dcaYears}&monthlyThb=${dcaMonthly}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && !json.error) {
          setDcaResult(json);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDca(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, dcaId, dcaYears, dcaMonthly]);

  // Live cross-market ticker search (US, Thai, ETFs, Crypto, Gold, Forex)
  const handleLiveSearch = (
    q: string,
    setter: React.Dispatch<React.SetStateAction<UniverseAssetItem[]>>
  ) => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!q.trim()) {
      setter([]);
      return;
    }
    searchTimerRef.current = setTimeout(() => {
      apiFetch(`/api/universe/query?q=${encodeURIComponent(q.trim())}&limit=10&includeFx=1`)
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (Array.isArray(json?.items)) setter(json.items.slice(0, 8));
        })
        .catch(() => {});
    }, 110);
  };

  // Date-Aligned Multi-Asset % Return Chart Geometry (1:1 pixel ratio, real DD/MM/YYYY date axis!)
  const compareChart = useMemo(() => {
    if (compareData.length === 0) return null;
    const cutoff = getCutoffDateStr(compareRange);

    const perAssetMaps = compareData.map((entry) => {
      const m = new Map<string, number>();
      const raw = entry.candles.filter((c) => c.dateStr && c.close > 0);
      const filtered = raw.filter((c) => c.dateStr.slice(0, 10) >= cutoff);
      const source = filtered.length >= 2 ? filtered : raw.slice(-22);
      for (const c of source) {
        m.set(c.dateStr.slice(0, 10), c.close);
      }
      return { entry, map: m, dates: Array.from(m.keys()).sort() };
    });

    const dateSet = new Set<string>();
    for (const a of perAssetMaps) {
      for (const d of a.dates) dateSet.add(d);
    }
    const allDates = Array.from(dateSet).sort();
    if (allDates.length < 2) return null;

    const alignedSeries = perAssetMaps
      .map(({ entry, map, dates }, idx) => {
        if (dates.length < 2) return null;
        // Forward-fill missing dates (cross-market holidays) safely relative to each asset's first close in window
        let lastPx = map.get(dates[0]) || entry.item.price || 1;
        let started = false;
        let basePx = 0;

        const points = allDates.map((dt) => {
          const exact = map.get(dt);
          if (exact !== undefined && exact > 0) {
            if (!started) {
              started = true;
              basePx = exact;
            }
            lastPx = exact;
          }
          const curPx = started ? lastPx : basePx || map.get(dates[0]) || 1;
          const refBase = basePx || curPx || 1;
          const pct = Number((((curPx - refBase) / refBase) * 100).toFixed(2));
          return { date: dt, price: curPx, pct };
        });

        const finalPct = points[points.length - 1]?.pct ?? 0;
        return {
          id: entry.item.id,
          symbol: formatAssetSymbol(entry.item.symbol, entry.item.category),
          name: entry.item.name,
          item: entry.item,
          color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
          points,
          finalPct,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (alignedSeries.length === 0) return null;

    const allPcts = alignedSeries.flatMap((s) => s.points.map((p) => p.pct));
    const rawMinY = Math.min(...allPcts, 0);
    const rawMaxY = Math.max(...allPcts, 0);
    const pad = Math.max(2, (rawMaxY - rawMinY) * 0.14);
    const minY = rawMinY - pad;
    const maxY = rawMaxY + pad;

    const chartH = 290;
    const padL = 8;
    const padR = 54;
    const padT = 18;
    const padB = 34;
    const plotW = Math.max(160, compareBoxW - padL - padR);
    const plotH = chartH - padT - padB;
    const spanY = Math.max(1e-6, maxY - minY);

    const toX = (i: number) =>
      padL + (i / Math.max(1, allDates.length - 1)) * plotW;
    const toY = (v: number) =>
      padT + ((maxY - v) / spanY) * plotH;

    const yGrid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = maxY - t * spanY;
      return { y: toY(val), val };
    });

    const zeroY = toY(0);
    const xLabelCount = Math.min(5, allDates.length);
    const xTicks = Array.from({ length: xLabelCount }, (_, k) => {
      const i = Math.round((k / Math.max(1, xLabelCount - 1)) * (allDates.length - 1));
      return {
        idx: i,
        x: toX(i),
        label: formatThaiDateShort(allDates[i]),
      };
    });

    const ranked = [...alignedSeries].sort((a, b) => b.finalPct - a.finalPct);

    return {
      dates: allDates,
      startLabel: formatThaiDateFull(allDates[0]),
      endLabel: formatThaiDateFull(allDates[allDates.length - 1]),
      series: alignedSeries,
      ranked,
      chartH,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      zeroY,
      yGrid,
      xTicks,
      toX,
      toY,
    };
  }, [compareData, compareRange, compareBoxW]);

  const topScoreId = useMemo(() => {
    if (compareData.length < 2) return null;
    let bestId: string | null = null;
    let bestScore = -1;
    for (const c of compareData) {
      const sc = c.aiReport?.convictionScore ?? c.item.signal.score;
      if (sc > bestScore) {
        bestScore = sc;
        bestId = c.item.id;
      }
    }
    return bestId;
  }, [compareData]);

  return (
    <div className="space-y-4 pb-14">
      {/* Header + 2-Pill Mode Switcher */}
      <div className="rounded-3xl kairo-surface p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-[var(--kairo-ink)] tracking-tight">
            เครื่องมือเปรียบเทียบ & จำลองลงทุน
          </h2>
          <p className="text-xs text-[var(--kairo-ink-muted)] mt-0.5">
            เปรียบเทียบผลตอบแทนและ AI Score พร้อมกันได้สูงสุด {MAX_COMPARE} สินทรัพย์ (หุ้น, ETF, ทอง, คริปโต, Forex)
          </p>
        </div>

        <div className="inline-flex kairo-recessed p-1 rounded-full self-start sm:self-auto">
          {(
            [
              { id: 'COMPARE' as const, label: 'เปรียบเทียบหลายสินทรัพย์', icon: <Scale className="w-3.5 h-3.5" /> },
              { id: 'DCA' as const, label: 'จำลองออม DCA', icon: <TrendingUp className="w-3.5 h-3.5" /> },
            ]
          ).map((tab) => {
            const active = subTab === tab.id;
            return (
              <motion.button
                key={tab.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => setSubTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-extrabold transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="kairo-tools-tab"
                    transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                    className="absolute inset-0 rounded-full kairo-ai-gradient shadow-[0_6px_16px_-4px_rgba(37,99,235,0.45)]"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {tab.icon}
                  <span>{tab.label}</span>
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* TAB 1: MULTI-ASSET COMPARE (UP TO 8 ASSETS SIMULTANEOUSLY)       */}
      {/* ════════════════════════════════════════════════════════════════ */}
      {subTab === 'COMPARE' && (
        <div className="space-y-4">
          {/* Selector Bar */}
          <div className="rounded-3xl kairo-surface p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">ชุดเทียบยอดนิยม:</span>
                {COMPARE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setCompareIds(p.ids);
                      setHoverIdx(null);
                    }}
                    className="px-2.5 py-1 rounded-full bg-[#F6F8FB] hover:bg-[#EAEFF5] border border-[var(--kairo-border)] text-[11px] font-bold text-[var(--kairo-ink-secondary)] cursor-pointer transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-extrabold text-[var(--kairo-ink-muted)] tabular-nums">
                เลือกได้สูงสุด {MAX_COMPARE} รายการ ({compareIds.length}/{MAX_COMPARE})
              </span>
            </div>

            {/* Selected Pills + Add Search */}
            <div className="flex items-center gap-2 flex-wrap">
              {compareIds.map((id, idx) => {
                const entry = compareData.find((d) => d.item.id === id);
                const sym = entry
                  ? formatAssetSymbol(entry.item.symbol, entry.item.category)
                  : id.includes(':')
                  ? id.split(':')[1]
                  : id;
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-extrabold text-[var(--kairo-ink)]"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                    />
                    {sym}
                    {compareIds.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCompareIds((prev) => prev.filter((x) => x !== id))}
                        className="text-[var(--kairo-ink-muted)] hover:text-[#E11D48] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </span>
                );
              })}

              {compareIds.length < MAX_COMPARE && (
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-[var(--kairo-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={compareSearch}
                    onChange={(e) => {
                      setCompareSearch(e.target.value);
                      handleLiveSearch(e.target.value, setCompareSuggestions);
                    }}
                    placeholder="เพิ่มหุ้น, ETF, ทอง, BTC, EURUSD..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-full bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-semibold text-[var(--kairo-ink)] placeholder:text-[#94A3B8]"
                  />
                  {compareSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-2xl bg-[var(--kairo-surface)] border border-[#E2E7EE] shadow-xl overflow-hidden max-h-72 overflow-y-auto divide-y divide-[var(--kairo-border)]">
                      {compareSuggestions.map((s) => {
                        const already = compareIds.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            disabled={already}
                            onClick={() => {
                              if (!already && compareIds.length < MAX_COMPARE) {
                                setCompareIds((prev) => [...prev, s.id]);
                              }
                              setCompareSearch('');
                              setCompareSuggestions([]);
                            }}
                            className="w-full px-3.5 py-2 text-left hover:bg-[#F6F8FB] disabled:opacity-45 flex items-center justify-between gap-2 text-xs cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <AssetLogoAvatar asset={s} />
                              <div className="min-w-0">
                                <div className="font-extrabold text-[var(--kairo-ink)] truncate">
                                  {formatAssetSymbol(s.symbol, s.category)}
                                </div>
                                <div className="text-[10.5px] text-[var(--kairo-ink-muted)] truncate">{s.name}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 tabular-nums">
                              <span className="font-extrabold text-[var(--kairo-ink)]">
                                {formatAssetPrice(s.price, s)}
                              </span>
                              <Plus className="w-3.5 h-3.5 text-[#00A83E]" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {loadingCompare && compareData.length === 0 ? (
            <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] py-16 flex items-center justify-center gap-2 text-xs text-[var(--kairo-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
              <span>กำลังดึงข้อมูลกราฟจริงและวิเคราะห์เปรียบเทียบ...</span>
            </div>
          ) : (
            <>
              {/* True 1:1 Date-Aligned Interactive Normalized % Return Chart */}
              {compareChart && (
                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5 shadow-[0_2px_12px_rgba(17,17,17,0.02)] space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-black text-[var(--kairo-ink)]">
                          กราฟเทียบผลตอบแทนสะสม (%)
                        </h3>
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-secondary)] tabular-nums">
                          {compareChart.startLabel} – {compareChart.endLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--kairo-ink-muted)] mt-0.5">
                        เลื่อนเมาส์หรือแตะบนกราฟเพื่อดูผลตอบแทนเทียบกัน ณ วันนั้น ({compareChart.dates.length} วันทำการ)
                      </p>
                    </div>

                    <div className="inline-flex bg-[#F3F5F8] p-0.5 rounded-full">
                      {(['1M', '3M', '6M', 'YTD', '1Y', 'ALL'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setCompareRange(r);
                            setHoverIdx(null);
                          }}
                          className={`px-3 py-1 rounded-full text-[11px] font-extrabold cursor-pointer transition-colors ${
                            compareRange === r
                              ? 'bg-[#111111] text-white'
                              : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Interactive Legend Readout (Updates Live on Crosshair Move!) */}
                  <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] px-3.5 py-2.5 flex items-center gap-3 flex-wrap text-xs">
                    {compareChart.series.map((s) => {
                      const idx =
                        hoverIdx !== null
                          ? Math.min(compareChart.dates.length - 1, Math.max(0, hoverIdx))
                          : s.points.length - 1;
                      const pt = s.points[idx];
                      return (
                        <div key={s.id} className="inline-flex items-center gap-1.5 font-extrabold">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: s.color }}
                          />
                          <span className="text-[var(--kairo-ink)]">{s.symbol}</span>
                          {pt && (
                            <>
                              <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                                ({formatAssetPrice(pt.price, s.item)})
                              </span>
                              <span
                                className={`tabular-nums ${
                                  pt.pct >= 0 ? 'text-[#00A83E]' : 'text-[#E11D48]'
                                }`}
                              >
                                {formatPercent(pt.pct)}
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })}
                    <span className="text-[11px] font-extrabold text-[var(--kairo-ink)] ml-auto tabular-nums">
                      {hoverIdx !== null && compareChart.dates[hoverIdx]
                        ? `วันที่ ${formatThaiDateFull(compareChart.dates[hoverIdx])}`
                        : `ล่าสุด ${compareChart.endLabel}`}
                    </span>
                  </div>

                  {/* Crisp 1:1 SVG Chart Canvas */}
                  <div
                    ref={compareChartWrapRef}
                    className="relative w-full select-none cursor-crosshair touch-none"
                    style={{ height: `${compareChart.chartH}px` }}
                    onMouseLeave={() => setHoverIdx(null)}
                    onMouseMove={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = e.clientX - rect.left - compareChart.padL;
                      const ratio = Math.max(0, Math.min(1, relX / Math.max(1, compareChart.plotW)));
                      setHoverIdx(Math.round(ratio * (compareChart.dates.length - 1)));
                    }}
                    onTouchMove={(e) => {
                      const t = e.touches[0];
                      if (!t) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const relX = t.clientX - rect.left - compareChart.padL;
                      const ratio = Math.max(0, Math.min(1, relX / Math.max(1, compareChart.plotW)));
                      setHoverIdx(Math.round(ratio * (compareChart.dates.length - 1)));
                    }}
                    onTouchEnd={() => setHoverIdx(null)}
                  >
                    <svg
                      width={compareBoxW}
                      height={compareChart.chartH}
                      viewBox={`0 0 ${compareBoxW} ${compareChart.chartH}`}
                      className="block overflow-visible"
                    >
                      {/* Horizontal % Gridlines + Right Labels */}
                      {compareChart.yGrid.map((g, gi) => (
                        <g key={gi}>
                          <line
                            x1={compareChart.padL}
                            y1={g.y}
                            x2={compareChart.padL + compareChart.plotW}
                            y2={g.y}
                            stroke="var(--kairo-svg-grid-fx)"
                            strokeWidth="1"
                          />
                          <text
                            x={compareChart.padL + compareChart.plotW + 6}
                            y={g.y + 3.5}
                            fontSize="10.5"
                            fontWeight="700"
                            fill="var(--kairo-svg-text-muted)"
                            className="tabular-nums"
                          >
                            {g.val >= 0 ? `+${g.val.toFixed(0)}%` : `${g.val.toFixed(0)}%`}
                          </text>
                        </g>
                      ))}

                      {/* Zero % Baseline */}
                      {compareChart.zeroY >= compareChart.padT &&
                        compareChart.zeroY <= compareChart.padT + compareChart.plotH && (
                          <line
                            x1={compareChart.padL}
                            y1={compareChart.zeroY}
                            x2={compareChart.padL + compareChart.plotW}
                            y2={compareChart.zeroY}
                            stroke="var(--kairo-svg-crosshair)"
                            strokeDasharray="4 4"
                            strokeWidth="1.2"
                          />
                        )}

                      {/* Asset Curves + End Dots */}
                      {compareChart.series.map((s) => {
                        const dPath = s.points
                          .map((p, i) => {
                            const x = compareChart.toX(i);
                            const y = compareChart.toY(p.pct);
                            return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ');
                        const activeI =
                          hoverIdx !== null
                            ? Math.min(s.points.length - 1, Math.max(0, hoverIdx))
                            : s.points.length - 1;
                        const dotPt = s.points[activeI];
                        return (
                          <g key={s.id}>
                            <path
                              d={dPath}
                              fill="none"
                              stroke={s.color}
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                            {dotPt && (
                              <circle
                                cx={compareChart.toX(activeI)}
                                cy={compareChart.toY(dotPt.pct)}
                                r={hoverIdx !== null ? 4.8 : 3.8}
                                fill={s.color}
                                stroke="var(--kairo-svg-stroke-white)"
                                strokeWidth="2"
                              />
                            )}
                          </g>
                        );
                      })}

                      {/* Interactive Vertical Crosshair */}
                      {hoverIdx !== null && (
                        <line
                          x1={compareChart.toX(hoverIdx)}
                          y1={compareChart.padT}
                          x2={compareChart.toX(hoverIdx)}
                          y2={compareChart.padT + compareChart.plotH}
                          stroke="var(--kairo-svg-crosshair)"
                          strokeDasharray="3 3"
                          strokeWidth="1.2"
                        />
                      )}

                      {/* X-Axis Real Thai Dates (dd MMM yy) */}
                      {compareChart.xTicks.map((tk) => (
                        <text
                          key={tk.idx}
                          x={tk.x}
                          y={compareChart.chartH - 8}
                          textAnchor={
                            tk.idx === 0
                              ? 'start'
                              : tk.idx >= compareChart.dates.length - 2
                              ? 'end'
                              : 'middle'
                          }
                          fontSize="10.5"
                          fontWeight="700"
                          fill="var(--kairo-svg-text-muted)"
                        >
                          {tk.label}
                        </text>
                      ))}
                    </svg>
                  </div>
                </div>
              )}

              {/* Visual Return Ranking Leaderboard Bar Chart */}
              {compareChart && compareChart.ranked.length >= 2 && (
                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5 shadow-[0_2px_12px_rgba(17,17,17,0.02)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart2 className="w-4 h-4 text-[#00B843]" />
                      <h3 className="text-xs sm:text-sm font-black text-[var(--kairo-ink)]">
                        อันดับผลตอบแทนในช่วง {compareRange} ({compareChart.startLabel} – {compareChart.endLabel})
                      </h3>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
                    {(() => {
                      const maxAbs = Math.max(
                        2,
                        ...compareChart.ranked.map((r) => Math.abs(r.finalPct))
                      );
                      return compareChart.ranked.map((r, rankIdx) => {
                        const isUp = r.finalPct >= 0;
                        const barW = Math.max(5, Math.min(100, (Math.abs(r.finalPct) / maxAbs) * 100));
                        return (
                          <div key={r.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <div className="flex items-center gap-1.5 font-extrabold text-[var(--kairo-ink)] truncate">
                                <span className="text-[10.5px] font-black text-[var(--kairo-ink-muted)] w-4">
                                  #{rankIdx + 1}
                                </span>
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: r.color }}
                                />
                                <span>{r.symbol}</span>
                              </div>
                              <span
                                className={`font-black ${isUp ? 'text-[#009939]' : 'text-[#E11D48]'}`}
                              >
                                {formatPercent(r.finalPct)}
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-[#EAEFF5] overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${barW}%`,
                                  backgroundColor: r.color,
                                }}
                              />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}

              {/* Side-by-Side Responsive Multi-Asset Cards */}
              <div
                className={`grid gap-3 ${
                  compareData.length === 1
                    ? 'grid-cols-1 max-w-md'
                    : compareData.length === 2
                    ? 'grid-cols-1 md:grid-cols-2'
                    : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {compareData.map((entry, idx) => {
                  const { item, aiReport } = entry;
                  const isWinner = item.id === topScoreId;
                  const up = item.changePercent >= 0;
                  const upside =
                    item.targetPrice1Y && item.price > 0
                      ? ((item.targetPrice1Y - item.price) / item.price) * 100
                      : null;
                  const score = aiReport?.convictionScore ?? item.signal.score;
                  const isFxOrCommodity =
                    item.category === 'FOREX' ||
                    item.category === 'CRYPTO' ||
                    item.category === 'GOLD';

                  return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={`rounded-3xl bg-[var(--kairo-surface)] border p-4 sm:p-5 flex flex-col justify-between space-y-4  ${
                        isWinner ? 'border-[#5DF591] ring-2 ring-[#5DF591]/30' : 'border-[var(--kairo-border)]'
                      }`}
                    >
                      <div className="space-y-3.5">
                        {/* Header */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <AssetLogoAvatar asset={item} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                                />
                                <span className="font-black text-base text-[var(--kairo-ink)]">
                                  {formatAssetSymbol(item.symbol, item.category)}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--kairo-ink-muted)] truncate">{item.name}</div>
                            </div>
                          </div>
                          {isWinner && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--kairo-accent)] text-white text-[10px] font-black shrink-0">
                              <Award className="w-3 h-3" />
                              AI เด่นสุด
                            </span>
                          )}
                        </div>

                        {/* Price */}
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xl font-black text-[var(--kairo-ink)] tabular-nums">
                            {formatAssetPrice(item.price, item)}
                          </span>
                          <span
                            className={`text-xs font-extrabold tabular-nums ${
                              up ? 'text-[#00A83E]' : 'text-[#E11D48]'
                            }`}
                          >
                            {formatPercent(item.changePercent)}
                          </span>
                        </div>

                        {/* AI Conviction + 4 Pillars */}
                        <div className="rounded-2xl bg-[#F6F8FB] p-3 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-extrabold text-[var(--kairo-ink)] inline-flex items-center gap-1">
                              <Sparkles className="w-3.5 h-3.5 text-[#00A83E]" />
                              AI Score
                            </span>
                            <span className="font-black text-[#008531] tabular-nums">
                              {score}/100
                            </span>
                          </div>
                          {aiReport?.factorScores && (
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[10px]">
                              {[
                                { l: 'กราฟ', v: aiReport.factorScores.technical },
                                { l: 'โมเมนตัม', v: aiReport.factorScores.momentum },
                                { l: item.category === 'FOREX' ? 'Carry/ดอกเบี้ย' : 'พื้นฐาน', v: aiReport.factorScores.fundamental },
                                { l: 'ข่าว/สถาบัน', v: aiReport.factorScores.sentiment },
                              ].map((f) => (
                                <div key={f.l}>
                                  <div className="flex justify-between font-bold text-[var(--kairo-ink-muted)]">
                                    <span>{f.l}</span>
                                    <span className="text-[var(--kairo-ink)] tabular-nums">{f.v}</span>
                                  </div>
                                  <div className="h-1 bg-[var(--kairo-svg-track)] rounded-full mt-0.5 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        f.v >= 70 ? 'bg-[#00C853]' : f.v >= 50 ? 'bg-[#F59E0B]' : 'bg-[#E11D48]'
                                      }`}
                                      style={{ width: `${f.v}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Key Metrics Table tailored cleanly by asset class */}
                        <div className="divide-y divide-[#F1F4F8] text-xs">
                          {isFxOrCommodity ? (
                            <>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">แนวโน้มหลัก</span>
                                <span className="font-extrabold text-[var(--kairo-ink)] truncate max-w-[160px]">
                                  {item.signal.trendThai}
                                </span>
                              </div>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">
                                  {item.category === 'FOREX' ? 'ความผันผวน (ATR Pips)' : 'ความผันผวน (ATR)'}
                                </span>
                                <span className="font-extrabold text-[var(--kairo-ink)] tabular-nums">
                                  {item.category === 'FOREX'
                                    ? `~${Math.round(
                                        (item.signal.atr14 || 0) /
                                          Math.max(0.00001, getForexPipSize(item.symbol, item.price))
                                      )} pips/วัน`
                                    : formatAssetPrice(item.signal.atr14 || 0, item)}
                                </span>
                              </div>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">กรอบ 52 สัปดาห์</span>
                                <span className="font-extrabold text-[var(--kairo-ink)] tabular-nums">
                                  {item.low52w && item.high52w
                                    ? `${formatAssetPrice(item.low52w, item)} – ${formatAssetPrice(
                                        item.high52w,
                                        item
                                      )}`
                                    : '-'}
                                </span>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">P/E Ratio</span>
                                <span className="font-extrabold text-[var(--kairo-ink)] tabular-nums">
                                  {item.peRatio ? `${item.peRatio.toFixed(1)}x` : '-'}
                                </span>
                              </div>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">เงินปันผล (Yield)</span>
                                <span className="font-extrabold text-[var(--kairo-ink)] tabular-nums">
                                  {item.divYield ? `${item.divYield.toFixed(2)}%` : '-'}
                                </span>
                              </div>
                              <div className="py-1.5 flex justify-between">
                                <span className="text-[var(--kairo-ink-muted)]">เป้านักวิเคราะห์ 1 ปี</span>
                                <span
                                  className={`font-extrabold tabular-nums ${
                                    upside !== null && upside >= 0 ? 'text-[#00A83E]' : 'text-[var(--kairo-ink-muted)]'
                                  }`}
                                >
                                  {upside !== null ? `${upside >= 0 ? '+' : ''}${upside.toFixed(1)}%` : '-'}
                                </span>
                              </div>
                            </>
                          )}
                          <div className="py-1.5 flex justify-between">
                            <span className="text-[var(--kairo-ink-muted)]">RSI(14) • R:R</span>
                            <span className="font-extrabold text-[var(--kairo-ink)] tabular-nums">
                              {item.signal.rsi14} • {item.signal.riskReward}x
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectAsset(item)}
                        className="w-full py-2.5 rounded-full bg-[#111111] hover:bg-[#222222] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <span>ดูกราฟ & AI วิเคราะห์เต็ม</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </motion.div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* TAB 2: REAL-DATA DCA SIMULATOR (1Y–5Y)                          */}
      {/* ════════════════════════════════════════════════════════════════ */}
      {subTab === 'DCA' && (
        <div className="space-y-4">
          {/* DCA Controls Card */}
          <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5 space-y-4 shadow-[0_2px_12px_rgba(17,17,17,0.02)]">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {DCA_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setDcaId(p.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-extrabold cursor-pointer transition-all ${
                      dcaId === p.id
                        ? 'bg-[var(--kairo-accent)] text-white'
                        : 'bg-[#F6F8FB] hover:bg-[#EAEFF5] text-[var(--kairo-ink-secondary)] border border-[var(--kairo-border)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-[var(--kairo-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dcaSearch}
                  onChange={(e) => {
                    setDcaSearch(e.target.value);
                    handleLiveSearch(e.target.value, setDcaSuggestions);
                  }}
                  placeholder="ค้นหาหุ้น/ETF/ทองที่อยากลองออม..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-full bg-[#F6F8FB] border border-[#E2E7EE] text-xs font-semibold text-[var(--kairo-ink)] placeholder:text-[#94A3B8]"
                />
                {dcaSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-2xl bg-[var(--kairo-surface)] border border-[#E2E7EE] shadow-lg overflow-hidden divide-y divide-[var(--kairo-border)]">
                    {dcaSuggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setDcaId(s.id);
                          setDcaSearch('');
                          setDcaSuggestions([]);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-[#F6F8FB] flex items-center justify-between text-xs cursor-pointer"
                      >
                        <div className="truncate">
                          <span className="font-extrabold text-[var(--kairo-ink)]">{s.symbol}</span>
                          <span className="text-[var(--kairo-ink-muted)] ml-1.5">{s.name}</span>
                        </div>
                        <span className="text-[10px] font-bold text-[#00A83E]">เลือก</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#F1F4F8]">
              <div>
                <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] flex items-center gap-1 mb-1.5">
                  <Coins className="w-3.5 h-3.5 text-[#00A83E]" />
                  เงินออมต่อเดือน (บาท)
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[2000, 5000, 10000, 20000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDcaMonthly(amt)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold cursor-pointer ${
                        dcaMonthly === amt
                          ? 'bg-[#111111] text-white'
                          : 'bg-[#F6F8FB] text-[var(--kairo-ink-secondary)] border border-[var(--kairo-border)]'
                      }`}
                    >
                      ฿{amt.toLocaleString()}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={500}
                    step={500}
                    value={dcaMonthly}
                    onChange={(e) => setDcaMonthly(Math.max(500, Number(e.target.value) || 500))}
                    className="w-24 px-3 py-1 rounded-full bg-[#F6F8FB] border border-[#DCE3EC] text-xs font-extrabold text-[var(--kairo-ink)] tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-[var(--kairo-ink-muted)] flex items-center gap-1 mb-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#00A83E]" />
                  ระยะเวลาย้อนหลัง (ข้อมูลราคาจริงรายเดือน)
                </label>
                <div className="flex items-center gap-1.5">
                  {([1, 2, 3, 5] as const).map((y) => (
                    <button
                      key={y}
                      type="button"
                      onClick={() => setDcaYears(y)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold cursor-pointer ${
                        dcaYears === y
                          ? 'bg-[#111111] text-white'
                          : 'bg-[#F6F8FB] text-[var(--kairo-ink-secondary)] border border-[var(--kairo-border)]'
                      }`}
                    >
                      {y} ปี
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {loadingDca && !dcaResult ? (
            <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] py-16 flex items-center justify-center gap-2 text-xs text-[var(--kairo-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
              <span>กำลังจำลองการออม DCA จากราคาปิดรายเดือนย้อนหลังจริง...</span>
            </div>
          ) : dcaResult ? (
            <div className="space-y-4">
              {/* 4 Clean KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4">
                  <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                    เงินต้นออมสะสม ({dcaResult.monthsCount} เดือน)
                  </div>
                  <div className="text-xl font-black text-[var(--kairo-ink)] mt-1 tabular-nums">
                    ฿{dcaResult.totalInvestedTHB.toLocaleString()}
                  </div>
                </div>

                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4">
                  <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">มูลค่าพอร์ตปัจจุบัน</div>
                  <div className="text-xl font-black text-[var(--kairo-ink)] mt-1 tabular-nums">
                    ฿{dcaResult.finalValueTHB.toLocaleString()}
                  </div>
                </div>

                <div
                  className={`rounded-3xl border p-4 ${
                    dcaResult.totalProfitTHB >= 0
                      ? 'bg-[#0F9670]/10 border-[#0F9670]/28'
                      : 'bg-[#FFF0F2] border-[#FECDD3]'
                  }`}
                >
                  <div className="text-[11px] font-bold text-[var(--kairo-ink-secondary)]">กำไร / ขาดทุนจริง</div>
                  <div
                    className={`text-xl font-black mt-1 tabular-nums ${
                      dcaResult.totalProfitTHB >= 0 ? 'text-[#008531]' : 'text-[#E11D48]'
                    }`}
                  >
                    {dcaResult.totalProfitTHB >= 0 ? '+' : ''}฿
                    {dcaResult.totalProfitTHB.toLocaleString()}
                  </div>
                  <div
                    className={`text-[11px] font-extrabold tabular-nums ${
                      dcaResult.totalProfitTHB >= 0 ? 'text-[#00A83E]' : 'text-[#E11D48]'
                    }`}
                  >
                    {formatPercent(dcaResult.totalReturnPct)} • เฉลี่ย {dcaResult.cagrPct.toFixed(1)}%/ปี
                  </div>
                </div>

                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4">
                  <div className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                    จำนวนหน่วย & ต้นทุนเฉลี่ย
                  </div>
                  <div className="text-lg font-black text-[var(--kairo-ink)] mt-1 tabular-nums">
                    {formatShares(dcaResult.totalShares)} หน่วย
                  </div>
                  <div className="text-[11px] font-semibold text-[var(--kairo-ink-muted)] tabular-nums">
                    ทุนเฉลี่ย {formatAssetPrice(dcaResult.avgCostNative, dcaResult.item)} (ล่าสุด{' '}
                    {formatAssetPrice(dcaResult.currentPrice, dcaResult.item)})
                  </div>
                </div>
              </div>

              {/* True 1:1 Interactive DCA Growth Chart with Dates & Y-Axis */}
              {dcaResult.series.length >= 2 && (
                <div className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 sm:p-5 shadow-[0_2px_12px_rgba(17,17,17,0.02)] space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2.5">
                      <AssetLogoAvatar asset={dcaResult.item} />
                      <div>
                        <div className="text-sm font-black text-[var(--kairo-ink)]">
                          กราฟเติบโต DCA: {formatAssetSymbol(dcaResult.item.symbol, dcaResult.item.category)} ({dcaResult.years} ปี)
                        </div>
                        <div className="text-[11px] text-[var(--kairo-ink-muted)]">
                          เส้นเขียว = มูลค่าพอร์ตจริง • เส้นประ = เงินต้นสะสม • Max Drawdown{' '}
                          <span className="text-[#E11D48] font-bold">
                            {dcaResult.maxDrawdownPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectAsset(dcaResult.item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F6F8FB] hover:bg-[#EAEFF5] border border-[#E2E7EE] text-xs font-extrabold text-[var(--kairo-ink)] cursor-pointer"
                    >
                      <span>ดูรายละเอียด {dcaResult.item.symbol}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Hover readout */}
                  {(() => {
                    const pt =
                      dcaHoverIdx !== null && dcaResult.series[dcaHoverIdx]
                        ? dcaResult.series[dcaHoverIdx]
                        : dcaResult.series[dcaResult.series.length - 1];
                    return (
                      <div className="flex items-center gap-4 flex-wrap text-xs bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] rounded-2xl px-3.5 py-2 tabular-nums">
                        <span className="font-bold text-[var(--kairo-ink-muted)]">
                          วันที่ {formatThaiDateFull(pt.dateStr)}
                        </span>
                        <span className="font-extrabold text-[var(--kairo-ink)]">
                          เงินต้น {formatCurrency(pt.investedTHB, 'THB', 0, 0)}
                        </span>
                        <span className="font-extrabold text-[#008531]">
                          มูลค่าพอร์ต {formatCurrency(pt.valueTHB, 'THB', 0, 0)}
                        </span>
                        <span
                          className={`font-extrabold ${
                            pt.pnlPct >= 0 ? 'text-[#00A83E]' : 'text-[#E11D48]'
                          }`}
                        >
                          ({formatPercent(pt.pnlPct)})
                        </span>
                      </div>
                    );
                  })()}

                  <div
                    ref={dcaChartWrapRef}
                    className="relative w-full select-none cursor-crosshair touch-none"
                    style={{ height: '270px' }}
                    onMouseLeave={() => setDcaHoverIdx(null)}
                    onMouseMove={(e) => {
                      const s = dcaResult.series;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const plotW = Math.max(120, rect.width - 66);
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - 8) / plotW));
                      setDcaHoverIdx(Math.round(ratio * (s.length - 1)));
                    }}
                  >
                    {(() => {
                      const s = dcaResult.series;
                      const chartH = 270;
                      const padL = 8;
                      const padR = 58;
                      const padT = 16;
                      const padB = 32;
                      const plotW = Math.max(160, dcaBoxW - padL - padR);
                      const plotH = chartH - padT - padB;
                      const maxVal = Math.max(
                        ...s.map((p) => Math.max(p.valueTHB, p.investedTHB)),
                        1
                      );
                      const toX = (i: number) => padL + (i / Math.max(1, s.length - 1)) * plotW;
                      const toY = (v: number) => padT + ((maxVal - v) / maxVal) * plotH;

                      const valPath = s
                        .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.valueTHB).toFixed(1)}`)
                        .join(' ');
                      const areaPath = `${valPath} L${(padL + plotW).toFixed(1)},${padT + plotH} L${padL},${padT + plotH} Z`;
                      const invPath = s
                        .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.investedTHB).toFixed(1)}`)
                        .join(' ');

                      const activeI = dcaHoverIdx !== null ? dcaHoverIdx : s.length - 1;
                      const activePt = s[activeI];

                      return (
                        <svg
                          width={dcaBoxW}
                          height={chartH}
                          viewBox={`0 0 ${dcaBoxW} ${chartH}`}
                          className="block overflow-visible"
                        >
                          <defs>
                            <linearGradient id="dcaFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#5DF591" stopOpacity="0.4" />
                              <stop offset="100%" stopColor="#5DF591" stopOpacity="0.02" />
                            </linearGradient>
                          </defs>

                          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                            const v = maxVal * (1 - t);
                            const y = toY(v);
                            return (
                              <g key={t}>
                                <line
                                  x1={padL}
                                  y1={y}
                                  x2={padL + plotW}
                                  y2={y}
                                  stroke="var(--kairo-svg-grid-fx)"
                                  strokeWidth="1"
                                />
                                <text
                                  x={padL + plotW + 6}
                                  y={y + 3.5}
                                  fontSize="10"
                                  fontWeight="700"
                                  fill="var(--kairo-svg-text-muted)"
                                  className="tabular-nums"
                                >
                                  {v >= 1000 ? `฿${(v / 1000).toFixed(0)}k` : `฿${Math.round(v)}`}
                                </text>
                              </g>
                            );
                          })}

                          <path d={areaPath} fill="url(#dcaFill)" />
                          <path
                            d={invPath}
                            fill="none"
                            stroke="var(--kairo-svg-text-muted)"
                            strokeWidth="2"
                            strokeDasharray="5 4"
                          />
                          <path
                            d={valPath}
                            fill="none"
                            stroke="var(--kairo-svg-accent)"
                            strokeWidth="2.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />

                          {activePt && (
                            <>
                              <circle
                                cx={toX(activeI)}
                                cy={toY(activePt.valueTHB)}
                                r="4.8"
                                fill="var(--kairo-svg-accent)"
                                stroke="var(--kairo-svg-stroke-white)"
                                strokeWidth="2"
                              />
                              <circle
                                cx={toX(activeI)}
                                cy={toY(activePt.investedTHB)}
                                r="3.8"
                                fill="var(--kairo-svg-text-muted)"
                                stroke="var(--kairo-svg-stroke-white)"
                                strokeWidth="2"
                              />
                            </>
                          )}

                          {dcaHoverIdx !== null && (
                            <line
                              x1={toX(dcaHoverIdx)}
                              y1={padT}
                              x2={toX(dcaHoverIdx)}
                              y2={padT + plotH}
                              stroke="var(--kairo-svg-crosshair)"
                              strokeDasharray="3 3"
                              strokeWidth="1.2"
                            />
                          )}

                          {[0, 0.25, 0.5, 0.75, 1].map((t, ti) => {
                            const i = Math.round(t * (s.length - 1));
                            return (
                              <text
                                key={ti}
                                x={toX(i)}
                                y={chartH - 8}
                                textAnchor={ti === 0 ? 'start' : ti === 4 ? 'end' : 'middle'}
                                fontSize="10.5"
                                fontWeight="700"
                                fill="var(--kairo-svg-text-muted)"
                              >
                                {formatThaiDateShort(s[i].dateStr)}
                              </text>
                            );
                          })}
                        </svg>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
