import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Star,
  BellPlus,
  ChevronRight,
  ChevronDown,
  Globe,
  Wallet,
  LayoutGrid,
  Layers,
  Compass,
  Flame,
  Coins,
  ShieldCheck,
  Calendar,
  CalendarClock,
  StickyNote,
  RotateCcw,
  RefreshCw,
  Pin,
  Copy,
  Check,
  Activity,
  Table2,
  Maximize2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { getCategoryTheme } from '../utils/themeTokens';
import { KAIRO_EASE_CINEMATIC, KAIRO_SPRING_SNAPPY } from '../utils/motion';
import { DEFAULT_KAIRO_AI_CONFIG, type RecentAssetEntry } from '../engine/appSettingsStore';
import { MiniScoreRing, TradeRangeTrackSVG } from './VisualWidgets';
import { isLeveragedFxInstrument } from '../engine/forexAiEngine';
import {
  AssetCategory,
  KairoAIConfig,
  MarketClockStatus,
  MarketPulseItem,
  PortfolioSummary,
  SectorFilter,
  SessionState,
  SignalAction,
  UniverseAssetItem,
} from '../types';
import type { EconomicCalendarEvent } from '../engine/economicCalendar';
import {
  QUANT_SCREENER_FILTERS,
  type QuantScreenerFilterId,
} from '../utils/quantScreener';
import {
  formatAssetPrice,
  formatAssetSymbol,
  formatCurrency,
  formatPercent,
  getForexPipSize,
} from '../utils/format';
import { apiFetch } from '../engine/apiFetch';
import { getAssetLogoUrl } from '../engine/httpClient';
import { getCryptoDisplayName, getCryptoLogoUrls } from '../utils/cryptoAssets';
import { ForexMarketZonesBar } from './ForexMarketZonesBar';
import { EconomicCalendarCard } from './EconomicCalendarCard';
import { AssetQuickInspector } from './AssetQuickInspector';

export const AssetLogoAvatar: React.FC<{
  asset: UniverseAssetItem;
  size?: 'sm' | 'md' | 'lg';
}> = ({ asset, size = 'md' }) => {
  const [svgStage, setSvgStage] = useState<'big' | 'std' | 'failed'>('big');
  const [quoteSvgFailed, setQuoteSvgFailed] = useState(false);
  const [pngFailed, setPngFailed] = useState(false);
  const [cryptoLogoIdx, setCryptoLogoIdx] = useState(0);

  const cryptoLogoCandidates = useMemo(
    () =>
      asset.category === 'CRYPTO'
        ? getCryptoLogoUrls(asset.symbol || asset.id, asset.logoid, getAssetLogoUrl)
        : [],
    [asset.category, asset.symbol, asset.id, asset.logoid]
  );

  useEffect(() => {
    setSvgStage('big');
    setQuoteSvgFailed(false);
    setPngFailed(false);
    setCryptoLogoIdx(0);
  }, [asset.id, asset.logoid, asset.baseLogoid, asset.quoteLogoid]);

  const dim =
    size === 'lg'
      ? 'w-12 h-12 sm:w-13 sm:h-13 text-sm'
      : size === 'sm'
      ? 'w-8 h-8 text-[10px]'
      : 'w-10 h-10 sm:w-10.5 sm:h-10.5 text-xs';

  // Dedicated Real Crypto Logo Cascade (CoinCap -> SpotHQ -> TradingView SVG -> Binance CDN)
  if (asset.category === 'CRYPTO') {
    const activeUrl = cryptoLogoCandidates[cryptoLogoIdx];
    if (activeUrl) {
      return (
        <img
          key={activeUrl}
          src={activeUrl}
          alt={asset.symbol}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setCryptoLogoIdx((idx) => idx + 1)}
          className={`${dim} rounded-full object-cover bg-white dark:bg-[#1E2B42] border border-[var(--kairo-border)] shadow-2xs shrink-0`}
        />
      );
    }
    return (
      <div
        className={`${dim} rounded-full kairo-recessed flex items-center justify-center text-[var(--kairo-ink-muted)] shrink-0`}
        title={asset.name}
      >
        <Coins className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} />
      </div>
    );
  }

  if (
    asset.category === 'FOREX' &&
    asset.baseLogoid &&
    asset.quoteLogoid &&
    svgStage !== 'failed' &&
    !quoteSvgFailed
  ) {
    const outer =
      size === 'lg'
        ? 'w-12 h-12 sm:w-13 sm:h-13'
        : size === 'sm'
        ? 'w-8 h-8'
        : 'w-10 h-10 sm:w-10.5 sm:h-10.5';
    const flagDim =
      size === 'lg'
        ? 'w-7 h-7 sm:w-8 sm:h-8'
        : size === 'sm'
        ? 'w-5 h-5'
        : 'w-6 h-6';
    return (
      <div className={`${outer} relative shrink-0`}>
        <img
          src={getAssetLogoUrl(asset.baseLogoid, svgStage === 'std' ? 'std' : 'big')}
          alt={asset.symbol.slice(0, 3)}
          loading="lazy"
          onError={() => setSvgStage((s) => (s === 'big' ? 'std' : 'failed'))}
          className={`${flagDim} rounded-full object-cover bg-[var(--kairo-surface-recessed)] border-2 border-[var(--kairo-surface)] shadow-xs absolute top-0 left-0 z-10`}
        />
        <img
          src={getAssetLogoUrl(asset.quoteLogoid, 'big')}
          alt={asset.symbol.slice(3, 6)}
          loading="lazy"
          onError={() => setQuoteSvgFailed(true)}
          className={`${flagDim} rounded-full object-cover bg-[var(--kairo-surface-recessed)] border-2 border-[var(--kairo-surface)] shadow-xs absolute bottom-0 right-0`}
        />
      </div>
    );
  }

  if (asset.logoid && svgStage !== 'failed') {
    return (
      <img
        src={getAssetLogoUrl(asset.logoid, svgStage === 'std' ? 'std' : 'big')}
        alt={asset.symbol}
        loading="lazy"
        onError={() => setSvgStage((s) => (s === 'big' ? 'std' : 'failed'))}
        className={`${dim} rounded-full object-cover bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] shadow-2xs shrink-0`}
      />
    );
  }

  const isUS = asset.category === 'US_STOCK' || asset.category === 'US_ETF';
  if (isUS && !pngFailed) {
    return (
      <img
        src={`https://assets.parqet.com/logos/symbol/${encodeURIComponent(asset.symbol)}?format=png`}
        alt={asset.symbol}
        loading="lazy"
        onError={() => setPngFailed(true)}
        className={`${dim} rounded-full object-cover bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${dim} rounded-full bg-[var(--kairo-accent)]/14 border border-[var(--kairo-accent)]/30 flex items-center justify-center font-black text-[var(--kairo-accent)] shrink-0`}
    >
      {asset.symbol.slice(0, 4)}
    </div>
  );
};

export const SessionBadge: React.FC<{
  session: SessionState;
  label: string;
}> = ({ session, label }) => {
  if (session === 'OPEN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-[#0F9670]/12 dark:bg-[#30C596]/14 text-[#0E7F5F] dark:text-[#4AD1A6] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[#0F9670] dark:bg-[#30C596] animate-pulse" />
        {label}
      </span>
    );
  }
  if (session === 'PRE_MARKET' || session === 'LUNCH_BREAK') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#B47415]/12 dark:bg-[#E5AF52]/14 text-[#965F0E] dark:text-[#E5AF52] whitespace-nowrap">
        <span
          className={`w-1.5 h-1.5 rounded-full bg-[#B47415] dark:bg-[#E5AF52] ${
            session === 'PRE_MARKET' ? 'animate-pulse' : ''
          }`}
        />
        {label}
      </span>
    );
  }
  if (session === 'POST_MARKET') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--kairo-accent-soft)] text-[var(--kairo-accent)] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--kairo-accent)] animate-pulse" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)] whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-[var(--kairo-ink-subtle)]" />
      {label}
    </span>
  );
};

export const PriceFlashSpan: React.FC<{
  price: number;
  className?: string;
  showArrow?: boolean;
  children: React.ReactNode;
}> = ({ price, className = '', showArrow = true, children }) => {
  const prevRef = useRef<number>(price);
  const [flash, setFlash] = useState<{ dir: 'up' | 'down'; seq: number } | null>(null);

  useEffect(() => {
    if (prevRef.current !== price) {
      const dir = price > prevRef.current ? 'up' : 'down';
      prevRef.current = price;
      setFlash((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }));
      const t = setTimeout(() => setFlash(null), 1500);
      return () => clearTimeout(t);
    }
  }, [price]);

  const flashClass =
    flash?.dir === 'up'
      ? 'price-flash-up'
      : flash?.dir === 'down'
      ? 'price-flash-down'
      : '';

  return (
    <span
      key={flash ? `f-${flash.seq}` : 'idle'}
      className={`inline-flex items-center gap-1 px-1 -mx-1 transition-colors ${flashClass} ${className}`}
    >
      <span>{children}</span>
      {showArrow && flash && (
        <span
          className={`text-[10px] font-black leading-none ${
            flash.dir === 'up'
              ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
              : 'text-[#B53149] dark:text-[#F07C8F]'
          }`}
        >
          {flash.dir === 'up' ? '▲' : '▼'}
        </span>
      )}
    </span>
  );
};

interface SignalScannerViewProps {
  items: UniverseAssetItem[];
  loading: boolean;
  clocks: MarketClockStatus[];
  marketPulse: MarketPulseItem[];
  counts: { entry: number; wait: number; exit: number };
  categoryTotals: Record<string, number>;
  filteredTotal: number;
  hasMore: boolean;
  portfolioSummary: PortfolioSummary;
  categoryFilter: 'ALL' | 'WATCHLIST' | AssetCategory;
  sectorFilter: SectorFilter;
  signalFilter: 'ALL' | SignalAction;
  quantFilters?: QuantScreenerFilterId[];
  onToggleQuantFilter?: (filterId: QuantScreenerFilterId) => void;
  onClearQuantFilters?: () => void;
  watchlist: string[];
  costNotes: Record<string, number>;
  onCategoryChange: (c: 'ALL' | 'WATCHLIST' | AssetCategory) => void;
  onSectorChange: (s: SectorFilter) => void;
  onSignalChange: (s: 'ALL' | SignalAction) => void;
  onLoadMore: () => void;
  onSelectAsset: (asset: UniverseAssetItem) => void;
  onInspectAssetIdChange?: (id: string | null) => void;
  onOpenPortfolio: () => void;
  onToggleWatchlist: (assetId: string) => void;
  onQuickCreateAlert: (asset: UniverseAssetItem) => void;
  onQuickSetPlanAlerts?: (asset: UniverseAssetItem, tp1: number, sl: number) => void;
  kairoAIConfig?: KairoAIConfig;
  geminiApiKey?: string;
  onOpenAISettings?: () => void;
  economicEvents?: EconomicCalendarEvent[];
  activePreset?: string | null;
  onApplyPreset?: (presetId: 'AI_BUY' | 'HIGH_DIV' | 'MOMENTUM' | 'SAFE_HAVEN' | 'NEAR_XD' | null) => void;
  recentAssets?: RecentAssetEntry[];
  onSelectRecentById?: (assetId: string) => void;
  displayCurrency?: 'NATIVE' | 'THB';
  usdThbRate?: number;
  onToggleDisplayCurrency?: () => void;
  assetMemos?: Record<string, string>;
  onQuickStarIds?: (ids: string[]) => void;
  onClearAllFilters?: () => void;
  lastUpdated?: string;
  onRefreshMarket?: () => void;
}

const MARKET_SVG_MAP: Record<string, string> = {
  TH: 'country/TH',
  US: 'country/US',
  GOLD: 'metal/gold',
};

const DEFAULT_AI_CONFIG: KairoAIConfig = DEFAULT_KAIRO_AI_CONFIG;

export const SignalScannerView: React.FC<SignalScannerViewProps> = ({
  items,
  loading,
  clocks,
  marketPulse,
  counts,
  categoryTotals,
  filteredTotal,
  hasMore,
  portfolioSummary,
  categoryFilter,
  sectorFilter,
  signalFilter,
  quantFilters = [],
  onToggleQuantFilter,
  onClearQuantFilters,
  watchlist,
  costNotes,
  onCategoryChange,
  onSectorChange,
  onSignalChange,
  onLoadMore,
  onSelectAsset,
  onInspectAssetIdChange,
  onOpenPortfolio,
  onToggleWatchlist,
  onQuickCreateAlert,
  onQuickSetPlanAlerts,
  kairoAIConfig = DEFAULT_AI_CONFIG,
  geminiApiKey,
  onOpenAISettings,
  economicEvents = [],
  activePreset = null,
  onApplyPreset,
  recentAssets = [],
  onSelectRecentById,
  displayCurrency = 'NATIVE',
  usdThbRate = 34.5,
  onToggleDisplayCurrency,
  assetMemos = {},
  onQuickStarIds,
  onClearAllFilters,
  lastUpdated = '',
  onRefreshMarket,
}) => {
  const [viewMode, setViewMode] = useState<'TABLE' | 'GRID'>(() => {
    try {
      const saved = localStorage.getItem('kairo_scanner_view_v1');
      if (saved === 'TABLE' || saved === 'GRID') return saved;
    } catch {}
    return typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'TABLE' : 'GRID';
  });

  const handleSetViewMode = (mode: 'TABLE' | 'GRID') => {
    setViewMode(mode);
    try {
      localStorage.setItem('kairo_scanner_view_v1', mode);
    } catch {}
  };

  const [inspectedId, setInspectedId] = useState<string | null>(null);
  useEffect(() => {
    onInspectAssetIdChange?.(inspectedId);
  }, [inspectedId, onInspectAssetIdChange]);
  const [showCalendarCard, setShowCalendarCard] = useState<boolean>(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('kairo_pinned_assets_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const togglePinAsset = (assetId: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(assetId)
        ? prev.filter((id) => id !== assetId)
        : [assetId, ...prev].slice(0, 12);
      try {
        localStorage.setItem('kairo_pinned_assets_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleCopyPrice = (asset: UniverseAssetItem) => {
    const cleanPrice = formatAssetPrice(asset.price, asset);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(cleanPrice).catch(() => {});
    }
    setCopiedId(asset.id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === asset.id ? null : cur));
    }, 1400);
  };

  const orderedItems = useMemo(() => {
    if (pinnedIds.length === 0) return items;
    const pinSet = new Set(pinnedIds);
    const pinned: UniverseAssetItem[] = [];
    const rest: UniverseAssetItem[] = [];
    for (const item of items) {
      if (pinSet.has(item.id)) pinned.push(item);
      else rest.push(item);
    }
    return [...pinned, ...rest];
  }, [items, pinnedIds]);

  const inspectedAsset = useMemo(
    () => (inspectedId ? orderedItems.find((x) => x.id === inspectedId) || null : null),
    [inspectedId, orderedItems]
  );

  // Desktop xl+ single-click opens split Quick-Inspector; mobile/smaller opens fullscreen directly
  const handleAssetRowClick = (asset: UniverseAssetItem) => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1280) {
      setInspectedId((prev) => (prev === asset.id ? null : asset.id));
    } else {
      onSelectAsset(asset);
    }
  };

  const liveBreadth = useMemo(() => {
    if (items.length === 0) return null;
    let upCount = 0;
    let downCount = 0;
    let surgeCount = 0;
    for (const a of items) {
      if (a.changePercent >= 0) upCount++;
      else downCount++;
      if (
        typeof a.volume === 'number' &&
        typeof a.avgVolume30d === 'number' &&
        a.volume > 0 &&
        a.avgVolume30d > 0 &&
        a.volume >= a.avgVolume30d * 1.4
      ) {
        surgeCount++;
      }
    }
    const upPct = Math.round((upCount / items.length) * 100);
    return { upCount, downCount, upPct, surgeCount };
  }, [items]);

  const prefetchedRef = useRef<Map<string, number>>(new Map());
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedulePrefetch = (assetId: string) => {
    const last = prefetchedRef.current.get(assetId) || 0;
    if (Date.now() - last < 35_000) return;
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => {
      prefetchedRef.current.set(assetId, Date.now());
      apiFetch(`/api/universe/detail?id=${encodeURIComponent(assetId)}`).catch(() => {});
    }, 160);
  };

  const cancelPrefetch = () => {
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const isStarred = (asset: UniverseAssetItem) =>
    watchlist.includes(asset.id) || watchlist.includes(asset.symbol);

  const totalSignals = Math.max(1, counts.entry + counts.wait + counts.exit);
  const entryPct = Math.round((counts.entry / totalSignals) * 100);
  const waitPct = Math.round((counts.wait / totalSignals) * 100);
  const exitPct = Math.max(0, 100 - entryPct - waitPct);

  const totalUniverseCount = useMemo(() => {
    if (typeof categoryTotals.ALL === 'number' && categoryTotals.ALL > 0) {
      return categoryTotals.ALL;
    }
    const sum = Object.entries(categoryTotals)
      .filter(([k]) => k !== 'ALL' && k !== 'WATCHLIST')
      .reduce((acc, [, v]) => acc + (Number(v) || 0), 0);
    return sum > 0 ? sum : filteredTotal;
  }, [categoryTotals, filteredTotal]);

  const categoryTabs: Array<{
    id: 'ALL' | 'WATCHLIST' | AssetCategory;
    label: string;
    count: number;
    svgLogo?: string;
  }> = [
    { id: 'ALL', label: 'ทั้งหมด', count: totalUniverseCount },
    { id: 'WATCHLIST', label: 'รายการโปรด', count: watchlist.length },
    { id: 'GOLD', label: 'ทอง & แร่', count: categoryTotals.GOLD || 0, svgLogo: 'metal/gold' },
    { id: 'CRYPTO', label: 'คริปโต', count: categoryTotals.CRYPTO || 0, svgLogo: 'crypto/XTVCBTC' },
    { id: 'FOREX', label: 'ฟอเร็กซ์', count: categoryTotals.FOREX || 0 },
    { id: 'US_STOCK', label: 'หุ้นสหรัฐฯ', count: categoryTotals.US_STOCK || 0, svgLogo: 'country/US' },
    { id: 'US_ETF', label: 'ETF โลก', count: categoryTotals.US_ETF || 0 },
    { id: 'TH_STOCK', label: 'หุ้นไทย', count: categoryTotals.TH_STOCK || 0, svgLogo: 'country/TH' },
    { id: 'TH_DR', label: 'DR ไทย', count: categoryTotals.TH_DR || 0 },
  ];

  const heldSymbolSet = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of portfolioSummary.holdings) {
      m.set(h.assetId, h.unrealizedPnlPct);
      m.set(h.symbol.toUpperCase(), h.unrealizedPnlPct);
    }
    return m;
  }, [portfolioSummary.holdings]);

  const marketBrief = useMemo(() => {
    const pulseValid = marketPulse.filter((m) => Number.isFinite(m.changePercent));
    const avgPulseChg =
      pulseValid.length > 0
        ? pulseValid.reduce((s, m) => s + m.changePercent, 0) / pulseValid.length
        : 0;
    const breadthBias = (entryPct - exitPct) * 0.45;
    const moodScore = Math.max(8, Math.min(94, Math.round(50 + breadthBias + avgPulseChg * 12)));
    const moodLabel =
      moodScore >= 70
        ? 'คึกคัก / มั่นใจสูง'
        : moodScore >= 56
        ? 'เชิงบวกอ่อนๆ'
        : moodScore >= 44
        ? 'สมดุล / เลือกตัวเล่น'
        : moodScore >= 30
        ? 'ระมัดระวัง / เก็บแนวรับ'
        : 'ผันผวนสูง / ตั้งรับ';
    const moodToneClass =
      moodScore >= 60
        ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
        : moodScore >= 42
        ? 'text-[#965F0E] dark:text-[#E5AF52]'
        : 'text-[#B53149] dark:text-[#F07C8F]';

    const headline =
      moodScore >= 58
        ? `ตลาดโลกภาพรวมเป็นบวก — พบสินทรัพย์ในโซนเข้า ${counts.entry.toLocaleString()} รายการ`
        : moodScore >= 42
        ? `ตลาดโลกแกว่งตัวสมดุล — คัดกรองจังหวะย่อรับตามโซน (${counts.entry.toLocaleString()} ตัวพร้อมเข้า)`
        : `ตลาดยังมีแรงขายกดดัน — เน้นตั้งรับแนวรับสำคัญ (${counts.wait.toLocaleString()} ตัวรอจังหวะ)`;

    return { moodScore, moodLabel, moodToneClass, headline };
  }, [marketPulse, entryPct, exitPct, counts.entry, counts.wait]);

  const moodAngleDeg = -90 + (marketBrief.moodScore / 100) * 180;

  return (
    <div className="space-y-4">
      {/* ═══════════════════════════════════════════════════════════════════
          BAND 1: OPEN-CANVAS MARKET TELEMETRY HEADER (ZERO NESTED BENTO BOXES)
         ═══════════════════════════════════════════════════════════════════ */}
      <section className="pb-4 border-b border-[var(--kairo-border)] grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* Left (7 cols): Precision Mood Semicircle + Headline + World Clocks + Recents */}
        <div className="lg:col-span-7 flex flex-col gap-2.5 min-w-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="relative w-[68px] h-[38px] shrink-0 flex items-end justify-center"
              title={`อารมณ์ตลาด ${marketBrief.moodScore}/100 (${marketBrief.moodLabel})`}
            >
              <svg width="68" height="38" viewBox="0 0 76 44" className="overflow-visible">
                <defs>
                  <linearGradient id="kairoMoodArcV2" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#C83E56" />
                    <stop offset="50%" stopColor="#C98A2E" />
                    <stop offset="100%" stopColor="#0F9670" />
                  </linearGradient>
                </defs>
                <path
                  d="M 8 38 A 30 30 0 0 1 68 38"
                  fill="none"
                  stroke="var(--kairo-svg-track)"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
                <motion.path
                  d="M 8 38 A 30 30 0 0 1 68 38"
                  fill="none"
                  stroke="url(#kairoMoodArcV2)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  initial={{ strokeDasharray: '0 95' }}
                  animate={{ strokeDasharray: `${(marketBrief.moodScore / 100) * 94.25} 95` }}
                  transition={{ duration: 0.55, ease: KAIRO_EASE_CINEMATIC }}
                />
                <g transform={`translate(38, 38) rotate(${moodAngleDeg})`}>
                  <line
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="-24"
                    stroke="var(--kairo-svg-text)"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <circle cx="0" cy="0" r="2.8" fill="var(--kairo-svg-text)" />
                </g>
              </svg>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-base sm:text-lg font-black text-[var(--kairo-ink)] tracking-tight leading-none">
                  สแกนเนอร์ตลาดโลก
                </h1>
                <span className={`text-xs font-extrabold tabular-nums ${marketBrief.moodToneClass}`}>
                  {marketBrief.moodScore}/100 · {marketBrief.moodLabel}
                </span>
                {onRefreshMarket && (
                  <button
                    type="button"
                    onClick={onRefreshMarket}
                    title={lastUpdated ? `ซิงก์สดล่าสุด ${lastUpdated}` : 'รีเฟรชข้อมูลสด'}
                    className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] tabular-nums transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 text-[#0F9670] dark:text-[#30C596] ${loading ? 'animate-spin' : ''}`} />
                    {lastUpdated && <span>{lastUpdated}</span>}
                  </button>
                )}
              </div>
              <p className="text-xs font-medium text-[var(--kairo-ink-muted)] mt-1 truncate">
                {marketBrief.headline}
              </p>
            </div>
          </div>

          {/* World Session Dots + Recent Assets Inline Strip */}
          <div className="flex items-center gap-2 flex-wrap">
            {clocks.map((clk) => {
              const isOpen = clk.state === 'OPEN';
              const isMid = clk.state === 'PRE_MARKET' || clk.state === 'LUNCH_BREAK';
              const svgId = MARKET_SVG_MAP[clk.market];
              const targetCat: AssetCategory =
                clk.market === 'TH'
                  ? 'TH_STOCK'
                  : clk.market === 'US'
                  ? 'US_STOCK'
                  : clk.market === 'GOLD'
                  ? 'GOLD'
                  : 'FOREX';
              const isSelected = categoryFilter === targetCat;
              return (
                <button
                  key={clk.market}
                  type="button"
                  onClick={() => onCategoryChange(isSelected ? 'ALL' : targetCat)}
                  title={`${clk.nameThai} — ${clk.labelThai}`}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-bold border transition cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--kairo-accent)] text-white border-[var(--kairo-accent)]'
                      : 'border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)]'
                  }`}
                >
                  {svgId ? (
                    <img
                      src={getAssetLogoUrl(svgId)}
                      alt={clk.market}
                      className="w-3 h-3 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <Globe className="w-3 h-3 text-[#0F9670] dark:text-[#30C596] shrink-0" />
                  )}
                  <span>{clk.market === 'TH' ? 'ไทย' : clk.market === 'US' ? 'สหรัฐฯ' : clk.market === 'GOLD' ? 'ทอง' : 'Forex'}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isOpen
                        ? 'bg-[#0F9670] dark:bg-[#30C596] animate-pulse'
                        : isMid
                        ? 'bg-[#B47415] dark:bg-[#E5AF52]'
                        : 'bg-[var(--kairo-ink-subtle)]'
                    }`}
                  />
                </button>
              );
            })}

            {recentAssets.length > 0 && onSelectRecentById && (
              <>
                <span className="w-px h-3.5 bg-[var(--kairo-border)] hidden sm:inline-block" />
                <div className="inline-flex items-center gap-1.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--kairo-ink-subtle)]">
                    <Clock className="w-3 h-3" />
                    ล่าสุด:
                  </span>
                  {recentAssets.slice(0, 4).map((rec) => (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => onSelectRecentById(rec.id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[10.5px] font-extrabold text-[var(--kairo-ink)] transition cursor-pointer tabular-nums"
                    >
                      <span>{formatAssetSymbol(rec.symbol, rec.category)}</span>
                      <span
                        className={`text-[9.5px] ${
                          rec.changePercent >= 0
                            ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                            : 'text-[#B53149] dark:text-[#F07C8F]'
                        }`}
                      >
                        {formatPercent(rec.changePercent)}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right (5 cols): Interactive Signal Breadth Strip + Inline Portfolio Strip */}
        <div className="lg:col-span-5 lg:border-l lg:border-[var(--kairo-border)] lg:pl-5 flex flex-col gap-2.5 min-w-0">
          {/* Segmented Horizontal Signal Breadth Bar + Clickable Counts */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold tabular-nums flex-wrap">
              {(
                [
                  {
                    id: 'ENTRY' as const,
                    label: 'เข้าซื้อได้',
                    count: counts.entry,
                    pct: entryPct,
                    dot: 'bg-[#0F9670] dark:bg-[#30C596]',
                    activeText: 'text-[#0E7F5F] dark:text-[#4AD1A6]',
                  },
                  {
                    id: 'WAIT' as const,
                    label: 'รอก่อน',
                    count: counts.wait,
                    pct: waitPct,
                    dot: 'bg-[#B47415] dark:bg-[#E5AF52]',
                    activeText: 'text-[#965F0E] dark:text-[#E5AF52]',
                  },
                  {
                    id: 'EXIT' as const,
                    label: 'ระวัง/ขาย',
                    count: counts.exit,
                    pct: exitPct,
                    dot: 'bg-[#C83E56] dark:bg-[#EB6B80]',
                    activeText: 'text-[#B53149] dark:text-[#F07C8F]',
                  },
                ]
              ).map((sigBtn) => {
                const active = signalFilter === sigBtn.id;
                return (
                  <button
                    key={sigBtn.id}
                    type="button"
                    onClick={() => onSignalChange(active ? 'ALL' : sigBtn.id)}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md transition cursor-pointer ${
                      active
                        ? 'bg-[var(--kairo-surface)] border border-[var(--kairo-border-strong)] shadow-2xs'
                        : 'hover:bg-[var(--kairo-surface-recessed)] opacity-85 hover:opacity-100'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${sigBtn.dot}`} />
                    <span className="text-[var(--kairo-ink-secondary)]">{sigBtn.label}</span>
                    <span className={sigBtn.activeText}>{sigBtn.count.toLocaleString()}</span>
                  </button>
                );
              })}
            </div>

            <div className="h-1.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-[var(--kairo-svg-track)]">
              <button
                type="button"
                aria-label={`กรองสัญญาณเข้าซื้อได้ ${entryPct}%`}
                onClick={() => onSignalChange(signalFilter === 'ENTRY' ? 'ALL' : 'ENTRY')}
                style={{ width: `${Math.max(2, entryPct)}%` }}
                className={`h-full bg-[#0F9670] dark:bg-[#30C596] transition-opacity cursor-pointer ${
                  signalFilter !== 'ALL' && signalFilter !== 'ENTRY' ? 'opacity-25' : ''
                }`}
              />
              <button
                type="button"
                aria-label={`กรองสัญญาณรอก่อน ${waitPct}%`}
                onClick={() => onSignalChange(signalFilter === 'WAIT' ? 'ALL' : 'WAIT')}
                style={{ width: `${Math.max(2, waitPct)}%` }}
                className={`h-full bg-[#B47415] dark:bg-[#E5AF52] transition-opacity cursor-pointer ${
                  signalFilter !== 'ALL' && signalFilter !== 'WAIT' ? 'opacity-25' : ''
                }`}
              />
              <button
                type="button"
                aria-label={`กรองสัญญาณระวัง/ขาย ${exitPct}%`}
                onClick={() => onSignalChange(signalFilter === 'EXIT' ? 'ALL' : 'EXIT')}
                style={{ width: `${Math.max(2, exitPct)}%` }}
                className={`h-full bg-[#C83E56] dark:bg-[#EB6B80] transition-opacity cursor-pointer ${
                  signalFilter !== 'ALL' && signalFilter !== 'EXIT' ? 'opacity-25' : ''
                }`}
              />
            </div>
          </div>

          {/* Inline Hairline Portfolio Summary */}
          <button
            type="button"
            onClick={onOpenPortfolio}
            className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--kairo-border)] text-left group cursor-pointer"
          >
            <div className="inline-flex items-center gap-1.5 min-w-0">
              <Wallet className="w-3.5 h-3.5 text-[var(--kairo-accent)] shrink-0" />
              {portfolioSummary.holdings.length > 0 ? (
                <span className="text-xs font-bold text-[var(--kairo-ink-secondary)] truncate">
                  พอร์ตจริง ({portfolioSummary.holdings.length} สินทรัพย์)
                </span>
              ) : (
                <span className="text-xs font-bold text-[var(--kairo-ink-muted)] group-hover:text-[var(--kairo-ink)] truncate transition">
                  บันทึกพอร์ตจริงหรือสแกนสลิปเพื่อติดตามต้นทุน
                </span>
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 shrink-0 tabular-nums">
              {portfolioSummary.holdings.length > 0 && (
                <div className="kairo-private-amount inline-flex items-center gap-1.5">
                  <span className="text-xs font-black text-[var(--kairo-ink)]">
                    {formatCurrency(portfolioSummary.totalValueTHB, 'THB', 0, 0)}
                  </span>
                  <span
                    className={`text-[10.5px] font-extrabold ${
                      portfolioSummary.totalUnrealizedPnlTHB >= 0
                        ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                        : 'text-[#B53149] dark:text-[#F07C8F]'
                    }`}
                  >
                    {formatPercent(portfolioSummary.totalUnrealizedPnlPct)}
                  </span>
                </div>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-[var(--kairo-ink-subtle)] group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════════
          BAND 2: CATEGORY DOCK + PRO QUANT SCREENER BAR + VIEW TOGGLE
         ═══════════════════════════════════════════════════════════════════ */}
      <section className="space-y-2.5">
        {/* Row A: Horizontal Category Tabs + Right Controls (Currency, Calendar, View Mode) */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2.5 pb-2.5 border-b border-[var(--kairo-border)]">
          <div className="flex items-center gap-1 overflow-x-auto xl:overflow-visible xl:flex-wrap no-scrollbar w-full xl:w-auto xl:min-w-0 xl:flex-1 pb-0.5 xl:pb-0">
            {categoryTabs.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onCategoryChange(cat.id)}
                  className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-extrabold transition shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[var(--kairo-accent)] text-white shadow-2xs'
                      : 'text-[var(--kairo-ink-secondary)] hover:bg-[var(--kairo-surface-recessed)] hover:text-[var(--kairo-ink)]'
                  }`}
                >
                  {cat.svgLogo ? (
                    <img
                      src={getAssetLogoUrl(cat.svgLogo)}
                      alt={cat.label}
                      className="w-3.5 h-3.5 rounded-full object-cover shrink-0"
                    />
                  ) : cat.id === 'ALL' ? (
                    <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                  ) : cat.id === 'WATCHLIST' ? (
                    <Star className="w-3.5 h-3.5 fill-current shrink-0" />
                  ) : cat.id === 'FOREX' ? (
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                  ) : cat.id === 'US_ETF' ? (
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Compass className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="whitespace-nowrap">{cat.label}</span>
                  <span
                    className={`text-[10px] font-black tabular-nums ${
                      active ? 'text-white/85' : 'text-[var(--kairo-ink-subtle)]'
                    }`}
                  >
                    {cat.count.toLocaleString()}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {onToggleDisplayCurrency && (
              <button
                type="button"
                onClick={onToggleDisplayCurrency}
                title="สลับแสดงราคาหุ้นสหรัฐฯ/ทองเป็นเงินบาท (฿) หรือสกุลตลาด ($)"
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                  displayCurrency === 'THB'
                    ? 'bg-[#0F9670] text-white border-[#0F9670]'
                    : 'border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)]'
                }`}
              >
                {displayCurrency === 'THB' ? '฿ THB' : '$ ตลาด'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowCalendarCard((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                showCalendarCard
                  ? 'bg-[#C83E56]/12 text-[#B53149] dark:text-[#F07C8F] border-[#C83E56]/35'
                  : 'border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)]'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">ปฏิทินข่าว</span>
            </button>

            {/* Pro Table vs Open Grid Switcher */}
            <div
              className="inline-flex items-center rounded-lg border border-[var(--kairo-border)] bg-[var(--kairo-surface-recessed)] p-0.5"
              role="group"
              aria-label="มุมมองสแกนเนอร์"
            >
              <button
                type="button"
                onClick={() => handleSetViewMode('TABLE')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-extrabold transition cursor-pointer ${
                  viewMode === 'TABLE'
                    ? 'bg-[var(--kairo-surface)] text-[var(--kairo-ink)] shadow-2xs'
                    : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>ตารางโปร</span>
              </button>
              <button
                type="button"
                onClick={() => handleSetViewMode('GRID')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-extrabold transition cursor-pointer ${
                  viewMode === 'GRID'
                    ? 'bg-[var(--kairo-surface)] text-[var(--kairo-ink)] shadow-2xs'
                    : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>การ์ดเปิด</span>
              </button>
            </div>
          </div>
        </div>

        {/* Row B: Pro Multi-Condition Quant Screener Bar (Full 12,000+ Universe Query) */}
        {onToggleQuantFilter && (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-extrabold text-[var(--kairo-ink-muted)] mr-0.5">
                <SlidersHorizontal className="w-3 h-3 text-[var(--kairo-accent)]" />
                <span>สแกนโปร:</span>
              </span>
              {QUANT_SCREENER_FILTERS.map((f) => {
                const active = quantFilters.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onToggleQuantFilter(f.id)}
                    title={f.shortDescThai}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold border transition cursor-pointer ${
                      active
                        ? 'bg-[var(--kairo-accent)] text-white border-[var(--kairo-accent)] shadow-2xs'
                        : 'bg-[var(--kairo-surface)] border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)]'
                    }`}
                  >
                    <span>{f.labelThai}</span>
                  </button>
                );
              })}
              {quantFilters.length > 0 && onClearQuantFilters && (
                <button
                  type="button"
                  onClick={onClearQuantFilters}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] font-extrabold text-[#B53149] dark:text-[#F07C8F] hover:bg-[#C83E56]/10 transition cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>ล้าง ({quantFilters.length})</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
              <span>{filteredTotal.toLocaleString()} รายการ</span>
              {liveBreadth && (
                <span className="hidden sm:inline-flex items-center gap-1.5">
                  <Activity className="w-3 h-3 text-[#0F9670] dark:text-[#30C596]" />
                  <span>บวก {liveBreadth.upCount}</span>
                  <span className="w-12 h-1 rounded-full overflow-hidden bg-[#C83E56]/25 inline-flex">
                    <span
                      className="h-full bg-[#0F9670] dark:bg-[#30C596]"
                      style={{ width: `${liveBreadth.upPct}%` }}
                    />
                  </span>
                  <span>ลบ {liveBreadth.downCount}</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Row C: 1-Click Beginner Smart Presets (Compact Secondary Strip) */}
        {onApplyPreset && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10.5px] font-bold text-[var(--kairo-ink-subtle)] shrink-0 mr-0.5">
              คัดด่วน:
            </span>
            {(
              [
                { id: 'AI_BUY', label: 'น่าสะสมตอนนี้', icon: <CheckCircle2 className="w-3 h-3 text-[#0F9670]" /> },
                { id: 'HIGH_DIV', label: 'สายปันผลเด่น', icon: <Coins className="w-3 h-3 text-[#B47415]" /> },
                { id: 'MOMENTUM', label: 'วิ่งแรงวันนี้', icon: <Flame className="w-3 h-3 text-[#C83E56]" /> },
                { id: 'SAFE_HAVEN', label: 'หลบภัยทอง & แร่', icon: <ShieldCheck className="w-3 h-3 text-[var(--kairo-accent)]" /> },
                { id: 'NEAR_XD', label: 'ใกล้ขึ้น XD', icon: <Calendar className="w-3 h-3 text-[var(--kairo-accent)]" /> },
              ] as const
            ).map((p) => {
              const active = activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onApplyPreset(active ? null : p.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border transition cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[var(--kairo-ink)] text-[var(--kairo-surface)] border-[var(--kairo-ink)]'
                      : 'border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                  }`}
                >
                  {p.icon}
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Forex Sub-Groups & Live Market Zones */}
        {categoryFilter === 'FOREX' && (
          <div className="space-y-2.5 pt-2 border-t border-[var(--kairo-border)]">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { id: 'ALL', label: 'ทุกคู่เงิน' },
                { id: 'FX_MAJOR', label: 'คู่หลัก (Majors)' },
                { id: 'FX_THB', label: 'คู่เงินบาท (THB)' },
                { id: 'FX_CROSS', label: 'คู่รอง (Crosses)' },
                { id: 'FX_EXOTIC', label: 'เอเชีย & อื่นๆ' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSectorChange(s.id as SectorFilter)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap border transition cursor-pointer shrink-0 ${
                    sectorFilter === s.id
                      ? 'bg-[var(--kairo-accent)] text-white border-[var(--kairo-accent)]'
                      : 'bg-[var(--kairo-surface)] border-[var(--kairo-border)] text-[var(--kairo-ink-secondary)] hover:border-[var(--kairo-border-strong)]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <ForexMarketZonesBar compact />
          </div>
        )}
      </section>

      {/* Expandable Global Economic Calendar */}
      {showCalendarCard && <EconomicCalendarCard defaultExpanded={true} />}

      {/* ═══════════════════════════════════════════════════════════════════
          BAND 3: SPLIT-WORKBENCH (PRO TABLE / OPEN GRID + QUICK-INSPECTOR)
         ═══════════════════════════════════════════════════════════════════ */}
      {loading && items.length === 0 ? (
        <div className="space-y-3">
          <div className="py-3 flex items-center justify-center gap-2 text-[var(--kairo-ink-secondary)]">
            <Loader2 className="w-4 h-4 text-[var(--kairo-accent)] animate-spin" />
            <p className="text-xs font-bold">กำลังซิงก์ข้อมูลราคาสดแบบเรียลไทม์...</p>
          </div>
          <div className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] divide-y divide-[var(--kairo-border)] overflow-hidden">
            {Array.from({ length: 7 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3.5 flex items-center gap-4">
                <div className="w-8 h-8 rounded-full skeleton-shimmer shrink-0" />
                <div className="space-y-1.5 w-36 shrink-0">
                  <div className="h-3.5 w-20 rounded skeleton-shimmer" />
                  <div className="h-2.5 w-28 rounded skeleton-shimmer" />
                </div>
                <div className="h-5 w-24 rounded skeleton-shimmer shrink-0" />
                <div className="h-4 flex-1 rounded skeleton-shimmer" />
                <div className="w-10 h-10 rounded-full skeleton-shimmer shrink-0" />
              </div>
            ))}
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] py-12 px-5 text-center space-y-3">
          {categoryFilter === 'WATCHLIST' ? (
            <>
              <div className="w-10 h-10 mx-auto rounded-xl bg-[#B47415]/12 border border-[#B47415]/25 text-[#B47415] dark:text-[#E5AF52] flex items-center justify-center">
                <Star className="w-5 h-5 fill-current" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-black text-[var(--kairo-ink)]">
                  ยังไม่มีสินทรัพย์ในรายการโปรด
                </h3>
                <p className="text-xs text-[var(--kairo-ink-muted)] max-w-md mx-auto">
                  กดรูปดาวบนสินทรัพย์ที่สนใจเพื่อรับแจ้งเตือนทันทีเมื่อราคาเข้าโซนซื้อ หรือเพิ่มชุดยอดนิยมเริ่มต้นได้ในคลิกเดียว
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                {onQuickStarIds && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickStarIds([
                        'NASDAQ:NVDA',
                        'NASDAQ:AAPL',
                        'AMEX:VOO',
                        'OANDA:XAUUSD',
                        'SET:PTT',
                      ])
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--kairo-accent)] hover:opacity-92 text-white text-xs font-extrabold cursor-pointer transition"
                  >
                    <Star className="w-3.5 h-3.5 fill-white" />
                    <span>เพิ่ม 5 ตัวท็อปยอดนิยม (NVDA, AAPL, VOO, ทอง, PTT)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onCategoryChange('ALL')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink)] text-xs font-extrabold cursor-pointer transition"
                >
                  <span>ดูสินทรัพย์ทั้งหมด</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <h3 className="text-sm font-black text-[var(--kairo-ink)]">
                  ไม่พบสินทรัพย์ตามเงื่อนไขที่เลือก
                </h3>
                <p className="text-xs text-[var(--kairo-ink-muted)]">
                  ลองปรับตัวกรองสแกนโปร หมวดหมู่ หรือคำค้นหาดูนะครับ
                </p>
              </div>
              {onClearAllFilters && (
                <button
                  type="button"
                  onClick={onClearAllFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[var(--kairo-ink)] text-[var(--kairo-surface)] text-xs font-extrabold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#30C596]" />
                  <span>ล้างตัวกรองทั้งหมด</span>
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-5">
          {/* LEFT WORKBENCH PANE (Table or Open Grid) */}
          <div className="flex-1 min-w-0 space-y-4">
            {viewMode === 'TABLE' ? (
              /* ── PRO SCREENER TABLE VIEW ────────────────────────────── */
              <div className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className={`w-full border-collapse text-left ${inspectedAsset ? 'min-w-[650px]' : 'min-w-[740px]'}`}>
                    <thead>
                      <tr className="border-b border-[var(--kairo-border)] bg-[var(--kairo-surface-recessed)]/65 text-[10.5px] font-extrabold text-[var(--kairo-ink-muted)]">
                        <th className="py-2.5 pl-3.5 pr-2.5">สินทรัพย์</th>
                        <th className="py-2.5 px-2.5 text-right">ราคาล่าสุด</th>
                        <th className={`py-2.5 px-2.5 ${inspectedAsset ? 'min-w-[195px]' : 'min-w-[235px]'}`}>
                          สเกลแผนเทรด (SL · โซนเข้า · TP1)
                        </th>
                        <th className={`py-2.5 px-2.5 text-right ${inspectedAsset ? 'hidden 2xl:table-cell' : 'hidden md:table-cell'}`}>RSI / 52W</th>
                        <th className="py-2.5 px-2.5 text-right">คะแนน & R:R</th>
                        <th className="py-2.5 pl-1.5 pr-3 text-right">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kairo-border)]">
                      {orderedItems.map((asset) => {
                        const sig = asset.signal;
                        const up = asset.changePercent >= 0;
                        const starred = isStarred(asset);
                        const pinned = pinnedIds.includes(asset.id);
                        const copied = copiedId === asset.id;
                        const isSelected = inspectedId === asset.id;
                        const heldPnlPct =
                          heldSymbolSet.get(asset.id) ??
                          heldSymbolSet.get(asset.symbol.toUpperCase());
                        const myCost = costNotes[asset.id] ?? costNotes[asset.symbol];
                        const myPnlPct =
                          myCost && myCost > 0 ? ((asset.price - myCost) / myCost) * 100 : null;
                        const myMemo = assetMemos[asset.id] || assetMemos[asset.symbol] || '';
                        const showThbMain =
                          displayCurrency === 'THB' &&
                          asset.currency === 'USD' &&
                          asset.category !== 'FOREX' &&
                          usdThbRate > 1;
                        const displayMainPriceStr = showThbMain
                          ? formatCurrency(
                              asset.price * usdThbRate,
                              'THB',
                              asset.price * usdThbRate >= 100 ? 0 : 2,
                              asset.price * usdThbRate >= 100 ? 0 : 2
                            )
                          : formatAssetPrice(asset.price, asset);
                        const has52w = asset.high52w > asset.low52w && asset.low52w > 0;
                        const pct52 = has52w
                          ? Math.min(
                              100,
                              Math.max(
                                0,
                                Math.round(
                                  ((asset.price - asset.low52w) /
                                    Math.max(1e-6, asset.high52w - asset.low52w)) *
                                    100
                                )
                              )
                            )
                          : null;
                        const volRatio =
                          typeof asset.volume === 'number' &&
                          typeof asset.avgVolume30d === 'number' &&
                          asset.volume > 0 &&
                          asset.avgVolume30d > 0
                            ? asset.volume / asset.avgVolume30d
                            : 0;
                        const hasVolSurge = volRatio >= 1.4 && volRatio < 100;
                        const isShortSig =
                          Boolean(
                            sig.actionLabel?.includes('SELL') || sig.shortReason?.includes('SELL')
                          ) ||
                          (sig.stopLoss > sig.idealEntryHigh && sig.takeProfit1 < sig.idealEntryLow);
                        const isFxUnit = isLeveragedFxInstrument(asset);
                        const pipSz = isFxUnit
                          ? asset.pipSize || getForexPipSize(asset.symbol, asset.price)
                          : 0;
                        const formatLevelDist = (targetPx: number) => {
                          if (!Number.isFinite(targetPx) || targetPx <= 0 || asset.price <= 0)
                            return '';
                          const diffPct = ((targetPx - asset.price) / asset.price) * 100;
                          const sign = diffPct >= 0 ? '+' : '';
                          if (isFxUnit && pipSz > 0) {
                            const pips = Math.round(Math.abs(targetPx - asset.price) / pipSz);
                            return `${sign}${pips}p`;
                          }
                          return `${sign}${diffPct.toFixed(1)}%`;
                        };
                        const entryAnchorPx = isShortSig ? sig.idealEntryHigh : sig.idealEntryLow;
                        const inEntryZone =
                          asset.price >= Math.min(sig.idealEntryLow, sig.idealEntryHigh) &&
                          asset.price <= Math.max(sig.idealEntryLow, sig.idealEntryHigh);
                        const catTheme = getCategoryTheme(asset.category);

                        const pillClass =
                          sig.action === 'ENTRY'
                            ? isShortSig
                              ? 'bg-[#C83E56]/12 dark:bg-[#EB6B80]/14 text-[#B53149] dark:text-[#F07C8F]'
                              : 'bg-[#0F9670] text-white'
                            : sig.action === 'WAIT'
                            ? 'bg-[#B47415]/12 dark:bg-[#E5AF52]/14 text-[#965F0E] dark:text-[#E5AF52]'
                            : 'bg-[#C83E56]/12 dark:bg-[#EB6B80]/14 text-[#B53149] dark:text-[#F07C8F]';

                        return (
                          <tr
                            key={asset.id}
                            onMouseEnter={() => schedulePrefetch(asset.id)}
                            onMouseLeave={cancelPrefetch}
                            onClick={() => handleAssetRowClick(asset)}
                            onDoubleClick={() => onSelectAsset(asset)}
                            className={`kairo-row-interactive group cursor-pointer ${
                              isSelected ? 'bg-[var(--kairo-accent-soft)]' : ''
                            }`}
                          >
                            {/* Col 1: Asset Identity */}
                            <td className="py-2.5 pl-4 pr-3 max-w-[240px]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <AssetLogoAvatar asset={asset} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-black text-[13.5px] text-[var(--kairo-ink)] tracking-tight truncate">
                                      {formatAssetSymbol(asset.symbol, asset.category)}
                                    </span>
                                    {asset.session === 'OPEN' && (
                                      <span
                                        className="w-1.5 h-1.5 rounded-full bg-[#0F9670] dark:bg-[#30C596] shrink-0"
                                        title={asset.sessionLabelThai}
                                      />
                                    )}
                                    <span className="text-[9.5px] font-bold text-[var(--kairo-ink-subtle)] truncate">
                                      {catTheme.labelThai}
                                    </span>
                                    {pinned && (
                                      <Pin className="w-2.5 h-2.5 text-[var(--kairo-accent)] fill-current shrink-0" />
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--kairo-ink-muted)] truncate">
                                    <span className="truncate">
                                      {asset.category === 'CRYPTO'
                                        ? getCryptoDisplayName(asset.symbol, asset.name)
                                        : asset.name}
                                    </span>
                                    {heldPnlPct !== undefined && (
                                      <span
                                        className={`text-[9.5px] font-extrabold shrink-0 tabular-nums ${
                                          heldPnlPct >= 0
                                            ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                            : 'text-[#B53149] dark:text-[#F07C8F]'
                                        }`}
                                      >
                                        • ถือ {formatPercent(heldPnlPct)}
                                      </span>
                                    )}
                                    {heldPnlPct === undefined && myPnlPct !== null && (
                                      <span className="text-[9.5px] font-extrabold shrink-0 tabular-nums text-[var(--kairo-ink-secondary)]">
                                        • ทุน {formatPercent(myPnlPct)}
                                      </span>
                                    )}
                                    {myMemo && (
                                      <StickyNote
                                        className="w-2.5 h-2.5 text-[#B47415] shrink-0"
                                        aria-label={myMemo}
                                      />
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Col 2: Live Price + % Change */}
                            <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                              <div className="flex flex-col items-end">
                                <PriceFlashSpan
                                  price={asset.price}
                                  className="text-sm font-black text-[var(--kairo-ink)] leading-tight"
                                >
                                  {displayMainPriceStr}
                                </PriceFlashSpan>
                                <div className="flex items-center gap-1.5 mt-0.5">
                                  <span
                                    className={`text-[11px] font-extrabold ${
                                      up
                                        ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                        : 'text-[#B53149] dark:text-[#F07C8F]'
                                    }`}
                                  >
                                    {up ? '▲' : '▼'} {formatPercent(asset.changePercent)}
                                  </span>
                                  {hasVolSurge && (
                                    <span className="text-[9.5px] font-extrabold text-[#965F0E] dark:text-[#E5AF52]">
                                      {volRatio.toFixed(1)}x
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Col 3: Inline Vernier Scale + SL · Entry · TP1 Coordinates */}
                            <td className={`py-2.5 px-2.5 ${inspectedAsset ? 'min-w-[195px]' : 'min-w-[235px]'}`}>
                              <div className="space-y-1">
                                <TradeRangeTrackSVG
                                  asset={asset}
                                  currentPrice={asset.price}
                                  stopLoss={sig.stopLoss}
                                  entryLow={sig.idealEntryLow}
                                  entryHigh={sig.idealEntryHigh}
                                  tp1={sig.takeProfit1}
                                  direction={isShortSig ? 'SHORT' : 'LONG'}
                                  action={sig.action}
                                  compact
                                />
                                <div className="flex items-center justify-between gap-2 text-[10px] font-bold tabular-nums">
                                  <span className="text-[#B53149] dark:text-[#F07C8F] truncate">
                                    SL {formatAssetPrice(sig.stopLoss, asset)}
                                  </span>
                                  <span
                                    className={`truncate ${
                                      inEntryZone
                                        ? 'text-[#965F0E] dark:text-[#E5AF52] font-black'
                                        : 'text-[var(--kairo-ink-muted)]'
                                    }`}
                                  >
                                    เข้า {formatAssetPrice(entryAnchorPx, asset)}
                                  </span>
                                  <span className="text-[#0E7F5F] dark:text-[#4AD1A6] truncate">
                                    TP1 {formatAssetPrice(sig.takeProfit1, asset)}{' '}
                                    <span className="opacity-75">
                                      ({formatLevelDist(sig.takeProfit1)})
                                    </span>
                                  </span>
                                </div>
                              </div>
                            </td>

                            {/* Col 4: RSI & 52W Range */}
                            <td className={`py-2.5 px-2.5 text-right whitespace-nowrap tabular-nums ${inspectedAsset ? 'hidden 2xl:table-cell' : 'hidden md:table-cell'}`}>
                              <div className="flex flex-col items-end gap-1">
                                <span
                                  className={`text-[11px] font-extrabold ${
                                    sig.rsi14 <= 32
                                      ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                      : sig.rsi14 >= 68
                                      ? 'text-[#B53149] dark:text-[#F07C8F]'
                                      : 'text-[var(--kairo-ink-secondary)]'
                                  }`}
                                >
                                  RSI {Math.round(sig.rsi14)}
                                </span>
                                {pct52 !== null && (
                                  <div className="inline-flex items-center gap-1.5 text-[10px] font-bold text-[var(--kairo-ink-subtle)]">
                                    <span className="w-10 h-1 rounded-full bg-[var(--kairo-svg-track)] overflow-hidden inline-flex">
                                      <span
                                        className="h-full bg-[var(--kairo-accent)]"
                                        style={{ width: `${Math.max(5, pct52)}%` }}
                                      />
                                    </span>
                                    <span>{pct52}%</span>
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Col 5: Signal Pill + Score Ring + R:R */}
                            <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                              <div className="inline-flex items-center justify-end gap-2">
                                <div className="flex flex-col items-end gap-0.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-black leading-tight ${pillClass}`}
                                  >
                                    {sig.actionLabel ||
                                      (sig.action === 'ENTRY'
                                        ? isShortSig
                                          ? 'เข้า SELL'
                                          : 'เข้าซื้อได้'
                                        : sig.action === 'WAIT'
                                        ? 'รอจังหวะ'
                                        : 'ระวัง/ขาย')}
                                  </span>
                                  <span className="text-[10px] font-extrabold text-[var(--kairo-ink-muted)]">
                                    R:R {sig.riskReward}x
                                  </span>
                                </div>
                                <MiniScoreRing score={sig.score} size={36} strokeWidth={3.2} />
                              </div>
                            </td>

                            {/* Col 6: Quick Inline Actions */}
                            <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinAsset(asset.id);
                                  }}
                                  title={pinned ? 'เลิกปักหมุด' : 'ปักหมุด'}
                                  className={`p-1.5 rounded-md transition cursor-pointer ${
                                    pinned
                                      ? 'text-[var(--kairo-accent)] bg-[var(--kairo-accent-soft)]'
                                      : 'text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)]'
                                  }`}
                                >
                                  <Pin className={`w-3.5 h-3.5 ${pinned ? 'fill-current' : ''}`} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyPrice(asset);
                                  }}
                                  title={copied ? 'คัดลอกแล้ว' : 'คัดลอกราคาสด'}
                                  className={`p-1.5 rounded-md transition cursor-pointer ${
                                    copied
                                      ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                      : 'text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)]'
                                  }`}
                                >
                                  {copied ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onQuickCreateAlert(asset);
                                  }}
                                  title="ตั้งเตือนราคา"
                                  className="p-1.5 rounded-md text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)] transition cursor-pointer"
                                >
                                  <BellPlus className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatchlist(asset.id);
                                  }}
                                  title={starred ? 'นำออกจากรายการโปรด' : 'เพิ่มรายการโปรด'}
                                  className="p-1.5 rounded-md hover:bg-[var(--kairo-surface-recessed)] transition cursor-pointer"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      starred
                                        ? 'fill-amber-500 text-amber-500'
                                        : 'text-[var(--kairo-ink-subtle)]'
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectAsset(asset);
                                  }}
                                  title="เปิดกราฟเต็มจอ"
                                  className="p-1.5 rounded-md text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-accent)] hover:bg-[var(--kairo-surface-recessed)] transition cursor-pointer"
                                >
                                  <Maximize2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              /* ── OPEN-CANVAS HAIRLINE GRID VIEW (ZERO NESTED PODS/BOXES) ─ */
              <div
                className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 ${
                  inspectedAsset ? 'xl:grid-cols-2' : 'xl:grid-cols-3'
                }`}
              >
                {orderedItems.map((asset) => {
                  const sig = asset.signal;
                  const up = asset.changePercent >= 0;
                  const starred = isStarred(asset);
                  const pinned = pinnedIds.includes(asset.id);
                  const copied = copiedId === asset.id;
                  const isSelected = inspectedId === asset.id;
                  const myCost = costNotes[asset.id] ?? costNotes[asset.symbol];
                  const myMemo = assetMemos[asset.id] || assetMemos[asset.symbol] || '';
                  const showThbMain =
                    displayCurrency === 'THB' &&
                    asset.currency === 'USD' &&
                    asset.category !== 'FOREX' &&
                    usdThbRate > 1;
                  const displayMainPriceStr = showThbMain
                    ? formatCurrency(
                        asset.price * usdThbRate,
                        'THB',
                        asset.price * usdThbRate >= 100 ? 0 : 2,
                        asset.price * usdThbRate >= 100 ? 0 : 2
                      )
                    : formatAssetPrice(asset.price, asset);
                  const myPnlPct =
                    myCost && myCost > 0 ? ((asset.price - myCost) / myCost) * 100 : null;
                  const heldPnlPct =
                    heldSymbolSet.get(asset.id) ?? heldSymbolSet.get(asset.symbol.toUpperCase());
                  const volRatio =
                    typeof asset.volume === 'number' &&
                    typeof asset.avgVolume30d === 'number' &&
                    asset.volume > 0 &&
                    asset.avgVolume30d > 0
                      ? asset.volume / asset.avgVolume30d
                      : 0;
                  const hasVolSurge = volRatio >= 1.4 && volRatio < 100;
                  const isShortSig =
                    Boolean(
                      sig.actionLabel?.includes('SELL') || sig.shortReason?.includes('SELL')
                    ) || (sig.stopLoss > sig.idealEntryHigh && sig.takeProfit1 < sig.idealEntryLow);
                  const isFxUnit = isLeveragedFxInstrument(asset);
                  const pipSz = isFxUnit
                    ? asset.pipSize || getForexPipSize(asset.symbol, asset.price)
                    : 0;
                  const formatLevelDist = (targetPx: number) => {
                    if (!Number.isFinite(targetPx) || targetPx <= 0 || asset.price <= 0) return '';
                    const diffPct = ((targetPx - asset.price) / asset.price) * 100;
                    const sign = diffPct >= 0 ? '+' : '';
                    if (isFxUnit && pipSz > 0) {
                      const pips = Math.round(Math.abs(targetPx - asset.price) / pipSz);
                      return `${sign}${pips}p`;
                    }
                    return `${sign}${diffPct.toFixed(1)}%`;
                  };
                  const entryAnchorPx = isShortSig ? sig.idealEntryHigh : sig.idealEntryLow;
                  const inEntryZone =
                    asset.price >= Math.min(sig.idealEntryLow, sig.idealEntryHigh) &&
                    asset.price <= Math.max(sig.idealEntryLow, sig.idealEntryHigh);
                  const catTheme = getCategoryTheme(asset.category);

                  const statusPill =
                    sig.action === 'ENTRY'
                      ? isShortSig
                        ? 'bg-[#C83E56]/12 dark:bg-[#EB6B80]/14 text-[#B53149] dark:text-[#F07C8F]'
                        : 'bg-[#0F9670] text-white'
                      : sig.action === 'WAIT'
                      ? 'bg-[#B47415]/12 dark:bg-[#E5AF52]/14 text-[#965F0E] dark:text-[#E5AF52]'
                      : 'bg-[#C83E56]/12 dark:bg-[#EB6B80]/14 text-[#B53149] dark:text-[#F07C8F]';

                  return (
                    <motion.article
                      key={asset.id}
                      whileHover={{ y: -2 }}
                      transition={KAIRO_SPRING_SNAPPY}
                      onMouseEnter={() => schedulePrefetch(asset.id)}
                      onMouseLeave={cancelPrefetch}
                      onClick={() => handleAssetRowClick(asset)}
                      onDoubleClick={() => onSelectAsset(asset)}
                      className={`group rounded-2xl border bg-[var(--kairo-surface)] p-4 cursor-pointer flex flex-col justify-between gap-3.5 min-w-0 transition-colors ${
                        isSelected
                          ? 'border-[var(--kairo-accent)] ring-1 ring-[var(--kairo-accent)]/35'
                          : pinned
                          ? 'border-[var(--kairo-accent)]/50'
                          : 'border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)]'
                      }`}
                    >
                      {/* Row 1: Identity + Signal + Inline Actions */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <AssetLogoAvatar asset={asset} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-black text-base text-[var(--kairo-ink)] tracking-tight truncate">
                                {formatAssetSymbol(asset.symbol, asset.category)}
                              </span>
                              {asset.session === 'OPEN' && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-[#0F9670] dark:bg-[#30C596] animate-pulse shrink-0"
                                  title={asset.sessionLabelThai}
                                />
                              )}
                              <span className="text-[10px] font-bold text-[var(--kairo-ink-subtle)] truncate">
                                {catTheme.labelThai}
                              </span>
                            </div>
                            <div className="text-xs text-[var(--kairo-ink-muted)] truncate">
                              {asset.category === 'CRYPTO'
                                ? getCryptoDisplayName(asset.symbol, asset.name)
                                : asset.name}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-black whitespace-nowrap ${statusPill}`}
                          >
                            {sig.actionLabel ||
                              (sig.action === 'ENTRY'
                                ? isShortSig
                                  ? 'เข้า SELL'
                                  : 'เข้าซื้อได้'
                                : sig.action === 'WAIT'
                                ? 'รอจังหวะ'
                                : 'ระวัง/ขาย')}
                          </span>
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                togglePinAsset(asset.id);
                              }}
                              title={pinned ? 'เลิกปักหมุด' : 'ปักหมุด'}
                              className={`p-1 rounded-md transition cursor-pointer ${
                                pinned
                                  ? 'text-[var(--kairo-accent)]'
                                  : 'text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)]'
                              }`}
                            >
                              <Pin className={`w-3 h-3 ${pinned ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyPrice(asset);
                              }}
                              title={copied ? 'คัดลอกแล้ว' : 'คัดลอกราคาสด'}
                              className="p-1 rounded-md text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] transition cursor-pointer"
                            >
                              {copied ? (
                                <Check className="w-3 h-3 text-[#0F9670]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickCreateAlert(asset);
                              }}
                              title="ตั้งเตือนราคา"
                              className="p-1 rounded-md text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] transition cursor-pointer"
                            >
                              <BellPlus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchlist(asset.id);
                              }}
                              title={starred ? 'นำออกจากรายการโปรด' : 'เพิ่มรายการโปรด'}
                              className="p-1 rounded-md transition cursor-pointer"
                            >
                              <Star
                                className={`w-3 h-3 ${
                                  starred
                                    ? 'fill-amber-500 text-amber-500'
                                    : 'text-[var(--kairo-ink-subtle)]'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Row 2: Hero Price + Meta + Score Ring */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <PriceFlashSpan
                              price={asset.price}
                              className="text-2xl font-black text-[var(--kairo-ink)] tabular-nums tracking-tight leading-none"
                            >
                              {displayMainPriceStr}
                            </PriceFlashSpan>
                            <span
                              className={`text-xs font-extrabold tabular-nums ${
                                up
                                  ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                  : 'text-[#B53149] dark:text-[#F07C8F]'
                              }`}
                            >
                              {up ? '▲' : '▼'} {formatPercent(asset.changePercent)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap text-[11px] font-semibold text-[var(--kairo-ink-muted)] tabular-nums">
                            {showThbMain ? (
                              <span>{formatAssetPrice(asset.price, asset)}</span>
                            ) : asset.currency === 'USD' &&
                              asset.category !== 'FOREX' &&
                              usdThbRate > 1 ? (
                              <span>
                                ≈{' '}
                                {formatCurrency(
                                  asset.price * usdThbRate,
                                  'THB',
                                  asset.price * usdThbRate >= 100 ? 0 : 2,
                                  asset.price * usdThbRate >= 100 ? 0 : 2
                                )}
                              </span>
                            ) : null}
                            <span>RSI {Math.round(sig.rsi14)}</span>
                            {hasVolSurge && (
                              <span className="text-[#965F0E] dark:text-[#E5AF52] font-extrabold">
                                วอลุ่ม {volRatio.toFixed(1)}x
                              </span>
                            )}
                            {heldPnlPct !== undefined && (
                              <span
                                className={`font-extrabold ${
                                  heldPnlPct >= 0
                                    ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                    : 'text-[#B53149] dark:text-[#F07C8F]'
                                }`}
                              >
                                ถืออยู่ {formatPercent(heldPnlPct)}
                              </span>
                            )}
                            {heldPnlPct === undefined && myPnlPct !== null && (
                              <span className="font-extrabold">
                                ทุน {formatPercent(myPnlPct)}
                              </span>
                            )}
                          </div>

                          {myMemo && (
                            <div className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[#965F0E] dark:text-[#E5AF52] truncate max-w-full">
                              <StickyNote className="w-3 h-3 shrink-0" />
                              <span className="truncate">{myMemo}</span>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col items-center gap-0.5 shrink-0 tabular-nums">
                          <MiniScoreRing score={sig.score} size={42} strokeWidth={3.6} />
                          <span className="text-[10px] font-extrabold text-[var(--kairo-ink-muted)]">
                            R:R {sig.riskReward}x
                          </span>
                        </div>
                      </div>

                      {/* Row 3: Open-Canvas Precision Vernier Scale (NO Nested Box, Hairline Divider Only) */}
                      <div className="pt-3 border-t border-[var(--kairo-border)] space-y-2">
                        <TradeRangeTrackSVG
                          asset={asset}
                          currentPrice={asset.price}
                          stopLoss={sig.stopLoss}
                          entryLow={sig.idealEntryLow}
                          entryHigh={sig.idealEntryHigh}
                          tp1={sig.takeProfit1}
                          direction={isShortSig ? 'SHORT' : 'LONG'}
                          action={sig.action}
                          compact
                        />

                        <div className="grid grid-cols-3 gap-2 text-[10.5px] tabular-nums">
                          <div className="min-w-0">
                            <div className="text-[9.5px] font-extrabold text-[#B53149] dark:text-[#F07C8F] flex items-center gap-1">
                              <span>SL</span>
                              <span className="opacity-80">{formatLevelDist(sig.stopLoss)}</span>
                            </div>
                            <div className="font-black text-[var(--kairo-ink)] truncate">
                              {formatAssetPrice(sig.stopLoss, asset)}
                            </div>
                          </div>

                          <div className="min-w-0 text-center">
                            <div className="text-[9.5px] font-extrabold text-[#965F0E] dark:text-[#E5AF52]">
                              {inEntryZone ? 'อยู่ในโซนเข้า' : isShortSig ? 'โซน SELL' : 'โซนเข้า'}
                            </div>
                            <div className="font-black text-[var(--kairo-ink)] truncate">
                              {formatAssetPrice(entryAnchorPx, asset)}
                            </div>
                          </div>

                          <div className="min-w-0 text-right">
                            <div className="text-[9.5px] font-extrabold text-[#0E7F5F] dark:text-[#4AD1A6] flex items-center justify-end gap-1">
                              <span className="opacity-80">{formatLevelDist(sig.takeProfit1)}</span>
                              <span>TP1</span>
                            </div>
                            <div className="font-black text-[var(--kairo-ink)] truncate">
                              {formatAssetPrice(sig.takeProfit1, asset)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] font-bold text-[var(--kairo-ink-subtle)] pt-0.5">
                          <span>{isFxUnit ? 'Engine B • FX/โลหะ' : 'Engine A • Spot'}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAsset(asset);
                            }}
                            className="inline-flex items-center gap-0.5 text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-accent)] transition cursor-pointer"
                          >
                            <span>เปิดกราฟเต็ม</span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            )}

            {hasMore && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="px-6 py-2.5 rounded-full border border-[var(--kairo-border)] bg-[var(--kairo-surface)] hover:border-[var(--kairo-border-strong)] text-xs sm:text-sm font-extrabold text-[var(--kairo-ink)] inline-flex items-center gap-2 transition cursor-pointer"
                >
                  <ChevronDown className="w-4 h-4" />
                  <span>
                    โหลดเพิ่ม ({items.length.toLocaleString()} / {filteredTotal.toLocaleString()})
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* RIGHT SPLIT QUICK-INSPECTOR PANE (Desktop xl+ Only) */}
          <AnimatePresence>
            {inspectedAsset && (
              <AssetQuickInspector
                asset={inspectedAsset}
                usdThbRate={usdThbRate}
                kairoAIConfig={kairoAIConfig}
                geminiApiKey={geminiApiKey}
                economicEvents={economicEvents}
                isStarred={isStarred(inspectedAsset)}
                isPinned={pinnedIds.includes(inspectedAsset.id)}
                onToggleStar={() => onToggleWatchlist(inspectedAsset.id)}
                onTogglePin={() => togglePinAsset(inspectedAsset.id)}
                onQuickCreateAlert={() => onQuickCreateAlert(inspectedAsset)}
                onQuickSetPlanAlerts={
                  onQuickSetPlanAlerts
                    ? (tp1, sl) => onQuickSetPlanAlerts(inspectedAsset, tp1, sl)
                    : undefined
                }
                onOpenAISettings={onOpenAISettings}
                onExpandFullscreen={(a) => onSelectAsset(a)}
                onClose={() => setInspectedId(null)}
              />
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
};
