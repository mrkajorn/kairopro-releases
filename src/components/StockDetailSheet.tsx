import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Star,
  Target,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Users,
  Newspaper,
  ExternalLink,
  BookmarkCheck,
  BellPlus,
  Loader2,
  Award,
  Calendar,
  Calculator,
  Copy,
  Check,
  Building2,
  ShoppingBag,
  Gem,
  Compass,
  Coins,
  ChevronDown,
  Languages,
  BarChart3,
  Timer,
  Globe,
  Activity,
  FileText,
  Wallet,
  Share2,
  StickyNote,
} from 'lucide-react';
import {
  AIAnalysisReport,
  CompanyProfileReport,
  DividendReport,
  InstitutionalReport,
  KairoAIConfig,
  KairoCoreAnalysis,
  MarketDetailSnapshot,
  NewsArticleItem,
  PortfolioHolding,
  RawCandle,
  Timeframe,
  TimeframeTradePlan,
  TradeHorizon,
  UniverseAssetItem,
} from '../types';
import { InteractiveChart } from './InteractiveChart';
import { KairoCorePanel } from './KairoCorePanel';
import { GlossaryHint } from './GlossaryHint';
import { DEFAULT_KAIRO_AI_CONFIG } from '../engine/appSettingsStore';
import {
  evaluateKairoCorePlanStatus,
  extractKairoCoreLevels,
  loadPersistedKairoCorePlan,
  recomputeKairoCoreSizing,
  runKairoCoreAnalysis,
  runQuantFallbackKairoCore,
} from '../engine/kairoCoreEngine';
import { getCategoryTheme } from '../utils/themeTokens';
import { KAIRO_SPRING_SNAPPY } from '../utils/motion';
import { generateShareSnapshotBlob } from '../utils/shareSnapshotCard';
import { AssetLogoAvatar, PriceFlashSpan, SessionBadge } from './SignalScannerView';
import {
  AnalystTargetSVG,
  DividendBarChartSVG,
  InstitutionalDonutSVG,
  MiniScoreRing,
  PriceRangeScaleSVG,
  QuarterlyEpsChartSVG,
  RsiGaugeSVG,
  TechnicalMatrixSVG,
} from './VisualWidgets';
import { computeForexPositionSizing } from '../engine/assetClassQuant';
import { isLeveragedFxInstrument } from '../engine/forexAiEngine';
import { mergeLiveTickIntoCandles, sanitizeCandles } from '../utils/candleSanitizer';
import { getSafeBinanceUsdtPair, isPlausibleLiveTick } from '../utils/cryptoPriceGuard';
import {
  formatAssetPrice,
  formatAssetSymbol,
  formatCurrency,
  formatPercent,
  formatShares,
  getAssetPriceDecimals,
  getForexPipSize,
} from '../utils/format';
import { apiFetch } from '../engine/apiFetch';
import { ForexMarketZonesBar } from './ForexMarketZonesBar';
import type { EconomicCalendarEvent } from '../engine/economicCalendar';
import { evaluateNewsRiskShield } from '../utils/newsRiskShield';

interface StockDetailSheetProps {
  asset: UniverseAssetItem;
  fxRate: number;
  holding?: PortfolioHolding | null;
  isStarred: boolean;
  savedCost?: number;
  savedMemo?: string;
  geminiApiKey?: string;
  kairoAIConfig?: KairoAIConfig;
  economicEvents?: EconomicCalendarEvent[];
  onOpenAISettings?: () => void;
  onSaveGeminiKey: (key: string) => void;
  onBack: () => void;
  onToggleStar: () => void;
  onSaveCostNote: (cost: number | null) => void;
  onSaveAssetMemo?: (memo: string | null) => void;
  onOpenCreateAlert: () => void;
  onQuickSetPlanAlerts?: (tp1: number, sl: number) => void;
}

function timeframeToHorizon(tf: Timeframe): TradeHorizon {
  if (tf === 'M15' || tf === 'H1' || tf === '1D' || tf === '5D' || tf === '1M') return 'SHORT';
  if (tf === 'W1' || tf === 'MN' || tf === '3Y' || tf === '5Y' || tf === '10Y' || tf === 'MAX') {
    return 'LONG';
  }
  return 'MEDIUM';
}

function formatRelativeThaiTime(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'เมื่อสักครู่';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ชม. ที่แล้ว`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} วันที่แล้ว`;
  return new Date(ms).toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
  });
}

function formatLargeNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return '—';
  if (val >= 1e12) return `${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return val.toLocaleString('en-US');
}

function formatThaiDateShort(tsSec: number | null): string | null {
  if (!tsSec) return null;
  try {
    return new Date(tsSec * 1000).toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });
  } catch {
    return null;
  }
}

/**
 * Clean visual metric tile with optional mini progress bar or color status dot.
 */
const MetricVisualTile: React.FC<{
  label: React.ReactNode;
  value: string;
  sub?: string;
  accent?: 'green' | 'red' | 'amber' | 'neutral';
  barPct?: number | null;
}> = ({ label, value, sub, accent = 'neutral', barPct = null }) => {
  const valueColor =
    accent === 'green'
      ? 'text-[#009939]'
      : accent === 'red'
      ? 'text-[#E11D48]'
      : accent === 'amber'
      ? 'text-[#B45309]'
      : 'text-[var(--kairo-ink)]';
  const dotColor =
    accent === 'green'
      ? 'bg-[#00C853]'
      : accent === 'red'
      ? 'bg-[#EB3B5A]'
      : accent === 'amber'
      ? 'bg-[#F59E0B]'
      : 'bg-[#CBD5E1]';

  return (
    <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 flex flex-col justify-between gap-1.5">
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)] truncate">{label}</span>
        {accent !== 'neutral' && <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />}
      </div>
      <div className={`text-base font-black tabular-nums leading-tight ${valueColor}`}>
        {value}
      </div>
      {barPct !== null && (
        <div className="h-1.5 w-full rounded-full bg-[#EAEFF5] overflow-hidden mt-0.5">
          <div
            className={`h-full rounded-full ${dotColor}`}
            style={{ width: `${Math.min(100, Math.max(6, barPct))}%` }}
          />
        </div>
      )}
      {sub && <div className="text-[11px] font-semibold text-[#94A3B8] truncate">{sub}</div>}
    </div>
  );
};

export const StockDetailSheet: React.FC<StockDetailSheetProps> = ({
  asset,
  fxRate,
  holding,
  isStarred,
  savedCost,
  savedMemo = '',
  geminiApiKey,
  kairoAIConfig = DEFAULT_KAIRO_AI_CONFIG,
  economicEvents = [],
  onOpenAISettings,
  onBack,
  onToggleStar,
  onSaveCostNote,
  onSaveAssetMemo,
  onOpenCreateAlert,
  onQuickSetPlanAlerts,
}) => {
  const [timeframe, setTimeframe] = useState<Timeframe>(() =>
    isLeveragedFxInstrument(asset) ? 'H4' : '3M'
  );
  const [selectedHorizon, setSelectedHorizon] = useState<TradeHorizon>(() =>
    timeframeToHorizon(isLeveragedFxInstrument(asset) ? 'H4' : '3M')
  );
  const [heroRightTab, setHeroRightTab] = useState<'KAIRO' | 'SIZER'>('KAIRO');
  const [kairoCorePlan, setKairoCorePlan] = useState<KairoCoreAnalysis | null>(null);
  const [loadingKairoCore, setLoadingKairoCore] = useState<boolean>(false);
  const [kcBalanceUsd, setKcBalanceUsd] = useState<number>(
    () => kairoAIConfig.defaultAccountBalanceUsd || 10000
  );
  const [kcRiskPct, setKcRiskPct] = useState<number>(() =>
    isLeveragedFxInstrument(asset)
      ? kairoAIConfig.defaultForexRiskPct || 1
      : kairoAIConfig.defaultStockRiskPct || 3
  );
  const [kcLeverage, setKcLeverage] = useState<number>(
    () => kairoAIConfig.defaultForexLeverage || 100
  );
  const [detailBentoTab, setDetailBentoTab] = useState<'SIGNALS' | 'FUNDAMENTALS' | 'NEWS'>('SIGNALS');
  const [newsFilter, setNewsFilter] = useState<'ALL' | 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE'>('ALL');
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);

  // Daily 1Y base candles + per-timeframe candle cache
  const [dailyCandles, setDailyCandles] = useState<RawCandle[]>([]);
  const [tfCandlesMap, setTfCandlesMap] = useState<Partial<Record<Timeframe, RawCandle[]>>>({});
  const [loadingTfChart, setLoadingTfChart] = useState<boolean>(false);

  const [news, setNews] = useState<NewsArticleItem[]>([]);
  const [newsExpanded, setNewsExpanded] = useState<boolean>(false);
  const [translateNews, setTranslateNews] = useState<boolean>(true);
  const [translatingNews, setTranslatingNews] = useState<boolean>(false);
  const [translatedTitles, setTranslatedTitles] = useState<Record<string, string>>({});

  const [holders, setHolders] = useState<InstitutionalReport | null>(null);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfileReport | null>(null);
  const [aiReport, setAiReport] = useState<AIAnalysisReport | null>(null);
  const [marketSnapshot, setMarketSnapshot] = useState<MarketDetailSnapshot | null>(null);
  const [dividendReport, setDividendReport] = useState<DividendReport | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(true);

  // Progressive disclosure toggles (ONLY for deep raw tables & long narratives!)
  const [showFullAbout, setShowFullAbout] = useState<boolean>(false);
  const [showDivTools, setShowDivTools] = useState<boolean>(false);
  const [showAllInstitutions, setShowAllInstitutions] = useState<boolean>(false);
  const [showCostForm, setShowCostForm] = useState<boolean>(Boolean(savedCost || savedMemo));

  const [divCalcMode, setDivCalcMode] = useState<'BUDGET_THB' | 'SHARES' | 'TARGET_MONTHLY'>('BUDGET_THB');
  const [divCalcInput, setDivCalcInput] = useState<string>('100000');
  const [divIncludeTax, setDivIncludeTax] = useState<boolean>(true);
  const [divHistoryRange, setDivHistoryRange] = useState<'1Y' | '3Y' | '5Y' | 'ALL'>('3Y');

  const [costInput, setCostInput] = useState<string>(savedCost ? String(savedCost) : '');
  const [memoInput, setMemoInput] = useState<string>(savedMemo || '');
  const [planBudgetTHB, setPlanBudgetTHB] = useState<string>('30000');
  const [stockSimMode, setStockSimMode] = useState<'LUMP' | 'DCA'>('LUMP');
  const [stockTranches, setStockTranches] = useState<1 | 2 | 3>(2);
  const [stockDcaYears, setStockDcaYears] = useState<number>(5);
  const [fxRiskPct, setFxRiskPct] = useState<number>(1);
  const [fxLeverage, setFxLeverage] = useState<number>(100);
  const [fxSplitOrders, setFxSplitOrders] = useState<number>(2);
  const [sharingCard, setSharingCard] = useState<boolean>(false);
  const [shareDone, setShareDone] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);
  const tfAbortRef = useRef<AbortController | null>(null);

  const loadFullDetail = useCallback(
    (overrideKey?: string) => {
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoadingDetail(true);
      const activeKey = overrideKey ?? geminiApiKey;
      const headers: Record<string, string> = {};
      if (activeKey && activeKey.trim()) headers['x-gemini-key'] = activeKey.trim();

      apiFetch(`/api/universe/detail?id=${encodeURIComponent(asset.id)}`, {
        headers,
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((json) => {
          if (controller.signal.aborted) return;
          if (Array.isArray(json.candles)) setDailyCandles(json.candles);
          if (Array.isArray(json.news)) setNews(json.news);
          if (json.holders) setHolders(json.holders);
          if (json.companyProfile) setCompanyProfile(json.companyProfile);
          if (json.aiReport) setAiReport(json.aiReport);
          if (json.marketSnapshot) setMarketSnapshot(json.marketSnapshot);
          if (json.dividendReport) setDividendReport(json.dividendReport);
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setLoadingDetail(false);
        });
    },
    [asset.id, geminiApiKey]
  );

  const prevAssetId = useRef(asset.id);
  const tfCacheAtRef = useRef<Record<string, number>>({});
  const backfillAbortRef = useRef<AbortController | null>(null);
  const backfillInFlightRef = useRef<boolean>(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState<boolean>(false);
  const [exhaustedHistoryMap, setExhaustedHistoryMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (prevAssetId.current !== asset.id) {
      if (tfAbortRef.current) tfAbortRef.current.abort();
      if (backfillAbortRef.current) backfillAbortRef.current.abort();
      backfillInFlightRef.current = false;
      tfCacheAtRef.current = {};
      setDailyCandles([]);
      setTfCandlesMap({});
      setLoadingTfChart(false);
      setLoadingMoreHistory(false);
      setExhaustedHistoryMap({});
      setHoverPrice(null);
      setHoverLabel(null);
      setNews([]);
      setTranslatedTitles({});
      setTranslateNews(true);
      setNewsExpanded(false);
      setHolders(null);
      setCompanyProfile(null);
      setAiReport(null);
      setMarketSnapshot(null);
      setDividendReport(null);
      const nextDefaultTf: Timeframe = isLeveragedFxInstrument(asset) ? 'H4' : '3M';
      setCostInput(savedCost ? String(savedCost) : '');
      setMemoInput(savedMemo || '');
      setShowCostForm(Boolean(savedCost || savedMemo));
      setTimeframe(nextDefaultTf);
      setSelectedHorizon(timeframeToHorizon(nextDefaultTf));
      setFxRiskPct(1);
      setFxLeverage(100);
      setFxSplitOrders(2);
      setShareDone(false);
      setHeroRightTab('KAIRO');
      setKairoCorePlan(null);
      setKcRiskPct(
        isLeveragedFxInstrument(asset)
          ? kairoAIConfig.defaultForexRiskPct || 1
          : kairoAIConfig.defaultStockRiskPct || 3
      );
      setDetailBentoTab('SIGNALS');
      setNewsFilter('ALL');
      setShowFullAbout(false);
      setShowDivTools(false);
      setShowAllInstitutions(false);
      prevAssetId.current = asset.id;
    }
    loadFullDetail();
    if (isLeveragedFxInstrument(asset)) {
      const fxDefaultTf: Timeframe = 'H4';
      setTimeframe(fxDefaultTf);
      setSelectedHorizon(timeframeToHorizon(fxDefaultTf));
      if (tfAbortRef.current) tfAbortRef.current.abort();
      const ctrl = new AbortController();
      tfAbortRef.current = ctrl;
      setLoadingTfChart(true);
      apiFetch(
        `/api/universe/chart?id=${encodeURIComponent(asset.id)}&tf=${encodeURIComponent(fxDefaultTf)}`,
        { signal: ctrl.signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!ctrl.signal.aborted && Array.isArray(json?.candles)) {
            tfCacheAtRef.current[fxDefaultTf] = Date.now();
            setTfCandlesMap((prev) => ({ ...prev, [fxDefaultTf]: json.candles }));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setLoadingTfChart(false);
        });
    }
    return () => {
      if (abortRef.current) abortRef.current.abort();
      if (tfAbortRef.current) tfAbortRef.current.abort();
      if (backfillAbortRef.current) backfillAbortRef.current.abort();
    };
  }, [asset.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoadMoreHistory = useCallback(
    (oldestTimeSec: number) => {
      const isDailyWindow =
        timeframe === '1M' ||
        timeframe === '3M' ||
        timeframe === '6M' ||
        timeframe === 'YTD' ||
        timeframe === '1Y' ||
        timeframe === 'D1';
      const bucketKey = isDailyWindow ? 'DAILY' : timeframe;
      if (
        !Number.isFinite(oldestTimeSec) ||
        oldestTimeSec <= 0 ||
        backfillInFlightRef.current ||
        exhaustedHistoryMap[bucketKey]
      ) {
        return;
      }

      backfillInFlightRef.current = true;
      setLoadingMoreHistory(true);
      if (backfillAbortRef.current) backfillAbortRef.current.abort();
      const ctrl = new AbortController();
      backfillAbortRef.current = ctrl;

      apiFetch(
        `/api/universe/chart?id=${encodeURIComponent(asset.id)}&tf=${encodeURIComponent(
          timeframe
        )}&before=${Math.floor(oldestTimeSec)}`,
        { signal: ctrl.signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (ctrl.signal.aborted) return;
          const older: RawCandle[] = Array.isArray(json?.candles) ? json.candles : [];
          const hasMore = Boolean(json?.hasMore);

          if (older.length > 0) {
            const mergeUnique = (prev: RawCandle[]) => {
              const map = new Map<number, RawCandle>();
              for (const c of older) map.set(c.time, c);
              for (const c of prev) map.set(c.time, c);
              return Array.from(map.values()).sort((a, b) => a.time - b.time);
            };
            if (isDailyWindow) {
              setDailyCandles((prev) => mergeUnique(prev));
            } else {
              setTfCandlesMap((prev) => ({
                ...prev,
                [timeframe]: mergeUnique(prev[timeframe] || []),
              }));
            }
          }

          if (!hasMore || older.length === 0) {
            setExhaustedHistoryMap((prev) => ({ ...prev, [bucketKey]: true }));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) {
            backfillInFlightRef.current = false;
            setLoadingMoreHistory(false);
          }
        });
    },
    [asset.id, timeframe, exhaustedHistoryMap]
  );

  const handleTimeframeChange = useCallback(
    (tf: Timeframe) => {
      setTimeframe(tf);
      setSelectedHorizon(timeframeToHorizon(tf));
      setHoverPrice(null);
      setHoverLabel(null);

      const isDailyWindow =
        tf === '1M' ||
        tf === '3M' ||
        tf === '6M' ||
        tf === 'YTD' ||
        tf === '1Y' ||
        tf === 'D1';
      const ttlMs =
        tf === '1D' || tf === 'M15'
          ? 30_000
          : tf === '5D' || tf === 'H1'
          ? 60_000
          : tf === 'H4'
          ? 90_000
          : 5 * 60_000;
      const cachedAt = tfCacheAtRef.current[tf] || 0;
      const isFreshCache = Boolean(tfCandlesMap[tf]?.length) && Date.now() - cachedAt < ttlMs;

      if (isDailyWindow || isFreshCache) {
        if (tfAbortRef.current) tfAbortRef.current.abort();
        setLoadingTfChart(false);
        return;
      }

      if (tfAbortRef.current) tfAbortRef.current.abort();
      const ctrl = new AbortController();
      tfAbortRef.current = ctrl;
      setLoadingTfChart(true);

      apiFetch(
        `/api/universe/chart?id=${encodeURIComponent(asset.id)}&tf=${encodeURIComponent(tf)}`,
        { signal: ctrl.signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!ctrl.signal.aborted && Array.isArray(json?.candles)) {
            tfCacheAtRef.current[tf] = Date.now();
            setTfCandlesMap((prev) => ({ ...prev, [tf]: json.candles }));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setLoadingTfChart(false);
        });
    },
    [asset.id, tfCandlesMap]
  );

  const translateHeadlineList = useCallback(async (itemsToTranslate: NewsArticleItem[]) => {
    const untranslated = itemsToTranslate.filter(
      (n) => n.lang !== 'TH' && !/[\u0E00-\u0E7F]/.test(n.title)
    );
    if (untranslated.length === 0) return;

    setTranslatingNews(true);
    try {
      const res = await apiFetch('/api/universe/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: untranslated.map((n) => n.title) }),
      });
      if (res.ok) {
        const json = await res.json();
        const arr: string[] = Array.isArray(json?.translations) ? json.translations : [];
        const mapPatch: Record<string, string> = {};
        untranslated.forEach((n, idx) => {
          if (arr[idx]) mapPatch[n.id] = arr[idx];
        });
        setTranslatedTitles((prev) => ({ ...prev, ...mapPatch }));
      }
    } catch {
      // ignore
    } finally {
      setTranslatingNews(false);
    }
  }, []);

  useEffect(() => {
    if (!translateNews || news.length === 0) return;
    const missing = news.filter(
      (n) => n.lang !== 'TH' && !/[\u0E00-\u0E7F]/.test(n.title) && !translatedTitles[n.id]
    );
    if (missing.length > 0) {
      void translateHeadlineList(missing);
    }
  }, [translateNews, news, translatedTitles, translateHeadlineList]);

  const handleToggleTranslateNews = async () => {
    if (translateNews) {
      setTranslateNews(false);
      return;
    }
    setTranslateNews(true);
    const untranslated = news.filter(
      (n) => n.lang !== 'TH' && !/[\u0E00-\u0E7F]/.test(n.title) && !translatedTitles[n.id]
    );
    if (untranslated.length > 0) {
      await translateHeadlineList(untranslated);
    }
  };

  // TradingView-speed real-time live quote engine (WebSocket for Crypto + sub-second fast-path for FX/Gold/Stocks)
  const [liveExtQuote, setLiveExtQuote] = useState<{
    price: number | null;
    changePercent: number | null;
    preMarketPrice: number | null;
    preMarketChangePct: number | null;
    postMarketPrice: number | null;
    postMarketChangePct: number | null;
    overnightPrice: number | null;
    overnightChangePct: number | null;
    updatedAt: string | null;
  } | null>(null);

  useEffect(() => {
    setLiveExtQuote(null);
    let cancelled = false;
    let inFlight = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let ws: WebSocket | null = null;
    let wsConnected = false;
    let tickCount = 0;

    const isCrypto = asset.category === 'CRYPTO';
    const isSpotFast =
      asset.category === 'FOREX' ||
      asset.id === 'OANDA:XAUUSD' ||
      asset.id === 'OANDA:XAGUSD' ||
      asset.id === 'TVC:SILVER' ||
      asset.symbol === 'XAGUSD';
    const intervalMs = isCrypto ? 1000 : isSpotFast ? 280 : 750;
    const pxDec =
      asset.priceDecimals ??
      (asset.category === 'FOREX'
        ? asset.price > 20
          ? 3
          : 5
        : asset.price >= 100
        ? 2
        : asset.price >= 1
        ? 3
        : 5);

    // 1) Direct per-symbol Binance WebSocket for Crypto (guarded against stablecoin/ticker collisions & outlier spikes!)
    const safeWsPair = isCrypto ? getSafeBinanceUsdtPair(asset.symbol) : null;
    if (isCrypto && safeWsPair) {
      const bSymLower = safeWsPair.toLowerCase();
      let lastWsApply = 0;
      try {
        ws = new WebSocket(`wss://stream.binance.com:9443/ws/${bSymLower}@miniTicker`);
        ws.onopen = () => {
          wsConnected = true;
        };
        ws.onmessage = (ev) => {
          if (cancelled || document.hidden) return;
          const now = Date.now();
          if (now - lastWsApply < 250) return;
          try {
            const row = JSON.parse(ev.data);
            const c = parseFloat(row?.c);
            const o = parseFloat(row?.o);
            if (!isPlausibleLiveTick(c, asset.price)) return;
            lastWsApply = now;
            const px = Number(c.toFixed(pxDec));
            const chg =
              Number.isFinite(o) && o > 0
                ? Number((((c - o) / o) * 100).toFixed(2))
                : null;
            setLiveExtQuote((prev) => {
              if (prev && prev.price === px && (chg === null || prev.changePercent === chg)) {
                return prev;
              }
              return {
                price: px,
                changePercent: chg ?? prev?.changePercent ?? null,
                preMarketPrice: null,
                preMarketChangePct: null,
                postMarketPrice: null,
                postMarketChangePct: null,
                overnightPrice: null,
                overnightChangePct: null,
                updatedAt: new Date().toISOString(),
              };
            });
          } catch {}
        };
        ws.onclose = () => {
          wsConnected = false;
        };
        ws.onerror = () => {
          wsConnected = false;
        };
      } catch {}
    }

    // 2) Sub-second / per-second fast-path HTTP tick loop (FX/Gold ~500ms, Stocks/ETFs ~750ms, Crypto fallback)
    const poll = async () => {
      if (cancelled) return;
      if (inFlight || document.hidden || (isCrypto && wsConnected)) {
        timerId = setTimeout(poll, intervalMs);
        return;
      }
      inFlight = true;
      const tStart = Date.now();
      const useFast = isSpotFast || (tickCount > 0 && tickCount % 8 !== 0);
      tickCount += 1;
      try {
        const r = await apiFetch(
          `/api/universe/live-quote?id=${encodeURIComponent(asset.id)}${useFast ? '&fast=1' : ''}&_ts=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (r.ok && !cancelled) {
          const d = await r.json();
          setLiveExtQuote((prev) => ({
            price: typeof d.price === 'number' && d.price > 0 ? d.price : prev?.price ?? null,
            changePercent:
              typeof d.changePercent === 'number' ? d.changePercent : prev?.changePercent ?? null,
            preMarketPrice: d.preMarketPrice ?? (useFast ? prev?.preMarketPrice ?? null : null),
            preMarketChangePct:
              d.preMarketChangePct ?? (useFast ? prev?.preMarketChangePct ?? null : null),
            postMarketPrice: d.postMarketPrice ?? (useFast ? prev?.postMarketPrice ?? null : null),
            postMarketChangePct:
              d.postMarketChangePct ?? (useFast ? prev?.postMarketChangePct ?? null : null),
            overnightPrice: d.overnightPrice ?? (useFast ? prev?.overnightPrice ?? null : null),
            overnightChangePct:
              d.overnightChangePct ?? (useFast ? prev?.overnightChangePct ?? null : null),
            updatedAt: d.updatedAt ?? new Date().toISOString(),
          }));
        }
      } catch {
        // ignore transient errors
      } finally {
        inFlight = false;
        if (!cancelled) {
          const elapsed = Date.now() - tStart;
          timerId = setTimeout(poll, Math.max(120, intervalMs - elapsed));
        }
      }
    };

    void poll();
    const onVis = () => {
      if (!document.hidden && !inFlight) {
        if (timerId) clearTimeout(timerId);
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVis);
      try {
        ws?.close();
      } catch {}
    };
  }, [asset.id, asset.symbol, asset.category]);

  const liveMainPrice = liveExtQuote?.price ?? asset.price;
  const liveMainChangePct = liveExtQuote?.changePercent ?? asset.changePercent;

  const cleanedBaseCandles = useMemo(() => {
    const isDailyWindow =
      timeframe === '1M' ||
      timeframe === '3M' ||
      timeframe === '6M' ||
      timeframe === 'YTD' ||
      timeframe === '1Y' ||
      timeframe === 'D1';
    const isIntraday =
      timeframe === '1D' ||
      timeframe === '5D' ||
      timeframe === 'M15' ||
      timeframe === 'H1' ||
      timeframe === 'H4';
    const isLongTerm =
      timeframe === '3Y' ||
      timeframe === '5Y' ||
      timeframe === '10Y' ||
      timeframe === 'MAX' ||
      timeframe === 'W1' ||
      timeframe === 'MN';
    const base = isDailyWindow ? dailyCandles : tfCandlesMap[timeframe] || [];
    if (!base || base.length === 0) return [];
    const dec = getAssetPriceDecimals(asset);
    return sanitizeCandles(base, dec, isIntraday, isLongTerm, asset.category === 'FOREX');
  }, [timeframe, dailyCandles, tfCandlesMap, asset]);

  const activeCandles = useMemo(() => {
    if (cleanedBaseCandles.length === 0) return [];
    const dec = getAssetPriceDecimals(asset);
    const timeframeKind =
      timeframe === '1D' || timeframe === '5D' || timeframe === 'M15' || timeframe === 'H1' || timeframe === 'H4'
        ? 'intraday'
        : timeframe === '3Y' || timeframe === '5Y' || timeframe === 'W1'
        ? 'weekly'
        : timeframe === '10Y' || timeframe === 'MAX' || timeframe === 'MN'
        ? 'monthly'
        : 'daily';
    const maxJumpPct = asset.category === 'GOLD' ? 0.025 : 0.12;
    return mergeLiveTickIntoCandles(
      cleanedBaseCandles,
      liveMainPrice,
      dec,
      timeframeKind === 'daily' ? marketSnapshot?.open ?? asset.openPrice ?? null : null,
      timeframeKind === 'daily' ? marketSnapshot?.dayHigh ?? asset.dayHigh ?? null : null,
      timeframeKind === 'daily' ? marketSnapshot?.dayLow ?? asset.dayLow ?? null : null,
      { timeframeKind, maxJumpPct }
    );
  }, [
    cleanedBaseCandles,
    timeframe,
    liveMainPrice,
    asset,
    marketSnapshot?.open,
    marketSnapshot?.dayHigh,
    marketSnapshot?.dayLow,
  ]);

  const shownPrice = hoverPrice ?? liveMainPrice;
  const up = liveMainChangePct >= 0;
  const sig = asset.signal;
  const isForex = asset.category === 'FOREX';
  const isLeveragedFx = isLeveragedFxInstrument(asset);
  const displaySymbol = formatAssetSymbol(asset.symbol, asset.category);
  const fxPipSize = isLeveragedFx ? asset.pipSize || getForexPipSize(asset.symbol, liveMainPrice) : 0.01;

  // Hydrate Kairo Core Dual-Engine instantly from persisted setup or deterministic Quant fallback
  const runKairoCoreLive = useCallback(
    async (forceRefresh = false) => {
      setLoadingKairoCore(true);
      try {
        const res = await runKairoCoreAnalysis(
          {
            asset: { ...asset, price: liveMainPrice },
            timeframe,
            candles: activeCandles,
            quantReport: aiReport,
            accountBalanceUsd: kcBalanceUsd,
            riskPct: kcRiskPct,
            leverage: kcLeverage,
            usdThbRate: fxRate,
            forceRefresh,
          },
          kairoAIConfig,
          geminiApiKey
        );
        setKairoCorePlan(res);
      } catch {
        // Keep existing or fallback silently
      } finally {
        setLoadingKairoCore(false);
      }
    },
    [
      asset,
      liveMainPrice,
      timeframe,
      activeCandles,
      aiReport,
      kcBalanceUsd,
      kcRiskPct,
      kcLeverage,
      fxRate,
      kairoAIConfig,
      geminiApiKey,
    ]
  );

  const autoAnalyzedScopeRef = useRef<string>('');

  // 1. Hydrate Kairo Core immediately from persisted plan (with live recalculated sizing) or Quant fallback
  useEffect(() => {
    const persisted = loadPersistedKairoCorePlan(asset.id, timeframe);
    if (persisted) {
      setKairoCorePlan(
        recomputeKairoCoreSizing(persisted, {
          asset: { ...asset, price: liveMainPrice },
          atr14: aiReport?.computedIndicators?.atr14 ?? asset.signal?.atr14,
          accountBalanceUsd: kcBalanceUsd,
          riskPct: kcRiskPct,
          leverage: kcLeverage,
          usdThbRate: fxRate,
        })
      );
      return;
    }
    const instant = runQuantFallbackKairoCore({
      asset: { ...asset, price: liveMainPrice },
      timeframe,
      candles: activeCandles,
      quantReport: aiReport,
      accountBalanceUsd: kcBalanceUsd,
      riskPct: kcRiskPct,
      leverage: kcLeverage,
      usdThbRate: fxRate,
    });
    setKairoCorePlan(instant);
  }, [asset.id, timeframe, kcBalanceUsd, kcRiskPct, kcLeverage]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Trigger autoAnalyzeOnOpen cleanly once candles arrive (fires once per asset+timeframe scope)
  useEffect(() => {
    if (!kairoAIConfig.autoAnalyzeOnOpen || activeCandles.length < 5) return;
    const scope = `${asset.id}::${timeframe}`;
    if (autoAnalyzedScopeRef.current === scope) return;
    const persisted = loadPersistedKairoCorePlan(asset.id, timeframe);
    if (persisted && evaluateKairoCorePlanStatus(persisted, liveMainPrice) === 'ACTIVE') {
      autoAnalyzedScopeRef.current = scope;
      return;
    }
    autoAnalyzedScopeRef.current = scope;
    void runKairoCoreLive(false);
  }, [asset.id, timeframe, activeCandles.length, kairoAIConfig.autoAnalyzeOnOpen, liveMainPrice, runKairoCoreLive]);

  // 3. Build effectiveChartPlan EXCLUSIVELY from Kairo Core AI (Single Source of Truth)
  const kairoCoreLiveStatus = useMemo(
    () => (kairoCorePlan ? evaluateKairoCorePlanStatus(kairoCorePlan, liveMainPrice) : null),
    [kairoCorePlan, liveMainPrice]
  );

  const effectiveChartPlan: TimeframeTradePlan | null = useMemo(() => {
    if (!kairoCorePlan) return null;
    const lv = kairoCorePlan._meta?.levels || extractKairoCoreLevels(kairoCorePlan);
    const hasLevels = Boolean(lv.entryLow && lv.entryHigh && lv.stopLoss && lv.tp1);
    if (!hasLevels) return null;
    const isBuyOrSell =
      kairoCorePlan.signal === 'STRONG BUY' ||
      kairoCorePlan.signal === 'BUY' ||
      kairoCorePlan.signal === 'STRONG SELL' ||
      kairoCorePlan.signal === 'SELL';
    const mappedAction: 'ENTRY' | 'WAIT' | 'EXIT' = isBuyOrSell ? 'ENTRY' : 'WAIT';
    const mid = (lv.entryLow! + lv.entryHigh!) / 2;
    const risk = Math.max(1e-6, Math.abs(mid - lv.stopLoss!));
    const reward = Math.abs(lv.tp1! - mid);
    return {
      horizon: selectedHorizon,
      labelThai: `Kairo Core (${timeframe})`,
      timeframeHint: timeframe,
      timeframeCode: timeframe,
      action: mappedAction,
      actionLabelThai: kairoCorePlan.signal,
      direction: lv.direction,
      convictionScore: kairoCorePlan.conviction_score,
      entryLow: lv.entryLow!,
      entryHigh: lv.entryHigh!,
      stopLoss: lv.stopLoss!,
      takeProfit1: lv.tp1!,
      takeProfit2: lv.tp2 ?? lv.tp1!,
      riskReward: Number((reward / risk).toFixed(2)),
      estimatedDurationThai: timeframe,
      durationBasisThai: `Kairo Core ${kairoCorePlan.analysis_engine}`,
      invalidationThai: `SL ${kairoCorePlan.execution_plan.stop_loss}`,
      trendThai: kairoCorePlan.market_context,
      strategyTagThai: kairoCorePlan.analysis_engine,
      reasoningThai: kairoCorePlan.beginner_translation,
      planStepsThai: [kairoCorePlan.beginner_translation],
    };
  }, [kairoCorePlan, selectedHorizon, timeframe]);

  // Unified Single Source of Truth: Kairo Core powers Chart, Sizer, Share Card & Alerts
  const activePlan: TimeframeTradePlan | null = effectiveChartPlan;

  const effectiveChartLiveStatus = kairoCoreLiveStatus
    ? kairoCoreLiveStatus === 'SL_BREACHED'
      ? 'WATCH_SL'
      : kairoCoreLiveStatus === 'TP2_HIT'
      ? 'TP2_HIT'
      : kairoCoreLiveStatus === 'TP1_HIT'
      ? 'TP1_HIT'
      : 'IN_ZONE'
    : undefined;

  const effectiveChartStatusLabel = kairoCoreLiveStatus
    ? kairoCoreLiveStatus === 'SL_BREACHED'
      ? 'Kairo Core: ทะลุ SL แล้ว'
      : kairoCoreLiveStatus === 'TP2_HIT'
      ? 'Kairo Core: ถึงเป้า TP2 แล้ว'
      : kairoCoreLiveStatus === 'TP1_HIT'
      ? 'Kairo Core: ถึงเป้า TP1 แล้ว'
      : `Kairo Core (${kairoCorePlan?.signal || 'ACTIVE'})`
    : undefined;

  const assetCatTheme = getCategoryTheme(asset.category);

  // Unified real-candle indicators for the Left AI Deep Analysis panel (matches Chart & Trade Plan 100%)
  const effectiveSig = useMemo(() => {
    const ci = aiReport?.computedIndicators;
    if (!ci) return sig;
    return {
      ...sig,
      rsi14: ci.rsi14,
      ema20: ci.ema20,
      ema50: ci.ema50,
      sma200: ci.sma200,
      macdHistogram: ci.macdHistogram,
      atr14: ci.atr14,
      support1: ci.support1,
      resistance1: ci.resistance1,
      trendStatus: ci.trendStatus,
      score: activePlan?.convictionScore ?? aiReport.convictionScore,
      action: activePlan?.action ?? sig.action,
    };
  }, [sig, aiReport, activePlan]);

  const fxAtrPips = isLeveragedFx
    ? Math.round((effectiveSig.atr14 || 0) / Math.max(0.00001, fxPipSize))
    : 0;

  const planEntryRef = useMemo(() => {
    if (!activePlan) return liveMainPrice;
    return activePlan.action === 'ENTRY'
      ? liveMainPrice
      : (activePlan.entryLow + activePlan.entryHigh) / 2;
  }, [activePlan, liveMainPrice]);

  const planTp1Pips =
    isLeveragedFx && activePlan
      ? Math.max(0, Math.round(Math.abs(activePlan.takeProfit1 - planEntryRef) / Math.max(0.00001, fxPipSize)))
      : 0;
  const planSlPips =
    isLeveragedFx && activePlan
      ? Math.max(0, Math.round(Math.abs(planEntryRef - activePlan.stopLoss) / Math.max(0.00001, fxPipSize)))
      : 0;

  const myCostVal = savedCost && savedCost > 0 ? savedCost : null;
  const myPnlPct = myCostVal !== null ? ((liveMainPrice - myCostVal) / myCostVal) * 100 : null;
  const nextEarningsDate = formatThaiDateShort(asset.nextEarningsTs);
  const exDivDate =
    formatThaiDateShort(asset.upcomingExDivTs) || formatThaiDateShort(asset.recentExDivTs);

  // Position sizing math synced 100% with activePlan's unified entry reference (zero Baht vs % mismatch!)
  const budgetTHBNum = Math.max(0, parseFloat(planBudgetTHB) || 0);
  const fxSizing = useMemo(() => {
    if (!isLeveragedFx || !activePlan) return null;
    const slPipsDist = Math.max(
      5,
      Math.round(Math.abs(planEntryRef - activePlan.stopLoss) / Math.max(0.00001, fxPipSize))
    );
    const tp1PipsDist = Math.max(
      5,
      Math.round(Math.abs(activePlan.takeProfit1 - planEntryRef) / Math.max(0.00001, fxPipSize))
    );
    return computeForexPositionSizing({
      symbol: asset.symbol,
      livePrice: liveMainPrice,
      entryLow: activePlan.entryLow,
      entryHigh: activePlan.entryHigh,
      usdThbRate: fxRate,
      pipSize: fxPipSize,
      priceDecimals: getAssetPriceDecimals(asset),
      slPips: slPipsDist,
      tp1Pips: tp1PipsDist,
      budgetTHB: budgetTHBNum,
      riskPct: fxRiskPct,
      leverage: fxLeverage,
      splitOrders: fxSplitOrders,
      direction: activePlan.direction,
    });
  }, [
    isLeveragedFx,
    activePlan,
    planEntryRef,
    liveMainPrice,
    fxPipSize,
    asset,
    fxRate,
    budgetTHBNum,
    fxRiskPct,
    fxLeverage,
    fxSplitOrders,
  ]);

  const budgetNative =
    asset.currency === 'USD' ? budgetTHBNum / Math.max(1, fxRate) : budgetTHBNum;
  const estShares = planEntryRef > 0 ? budgetNative / planEntryRef : 0;
  const estProfitTHB = fxSizing
    ? fxSizing.estProfitTHB
    : activePlan
    ? estShares *
      Math.max(0, activePlan.takeProfit1 - planEntryRef) *
      (asset.currency === 'USD' ? fxRate : 1)
    : 0;
  const estLossTHB = fxSizing
    ? fxSizing.estLossTHB
    : activePlan
    ? estShares *
      Math.max(0, planEntryRef - activePlan.stopLoss) *
      (asset.currency === 'USD' ? fxRate : 1)
    : 0;
  const totalRewardRisk = Math.max(1, estProfitTHB + estLossTHB);
  const rewardBarPct = Math.min(88, Math.max(12, (estProfitTHB / totalRewardRisk) * 100));

  const handleShareSnapshot = async () => {
    if (sharingCard) return;
    setSharingCard(true);
    try {
      const { blob, filename } = await generateShareSnapshotBlob({
        asset,
        livePrice: liveMainPrice,
        changePct: liveMainChangePct,
        timeframe,
        candles: activeCandles,
        plan: effectiveChartPlan,
      });
      const file = new File([blob], filename, { type: 'image/png' });

      // 1) Native OS share sheet on mobile / supported browsers
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: `KairoPro — ${displaySymbol}`,
        });
      } else {
        // 2) Copy PNG to clipboard (best-effort) + download crisp PNG immediately
        try {
          if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          }
        } catch {
          // ignore clipboard restrictions
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }

      setShareDone(true);
      setTimeout(() => setShareDone(false), 2400);
    } catch {
      // ignore cancelled share
    } finally {
      setSharingCard(false);
    }
  };

  const handleCostSave = (e: React.FormEvent) => {
    e.preventDefault();
    const v = parseFloat(costInput);
    if (!v || v <= 0) {
      onSaveCostNote(null);
      setCostInput('');
    } else {
      onSaveCostNote(Number(v.toFixed(getAssetPriceDecimals(asset))));
    }
  };

  // Real merged market metrics (every field sourced strictly from live feeds)
  const mOpen = marketSnapshot?.open ?? asset.openPrice ?? null;
  const mPrevClose = marketSnapshot?.prevClose ?? null;
  const rawDayLow = marketSnapshot?.dayLow ?? asset.dayLow ?? null;
  const rawDayHigh = marketSnapshot?.dayHigh ?? asset.dayHigh ?? null;
  const mDayLow = rawDayLow !== null && liveMainPrice > 0 ? Math.min(rawDayLow, liveMainPrice) : rawDayLow;
  const mDayHigh = rawDayHigh !== null && liveMainPrice > 0 ? Math.max(rawDayHigh, liveMainPrice) : rawDayHigh;
  const m52Low = marketSnapshot?.week52Low ?? asset.low52w;
  const m52High = marketSnapshot?.week52High ?? asset.high52w;
  const mCap = marketSnapshot?.marketCap ?? asset.marketCap;
  const mVol = marketSnapshot?.volume ?? asset.volume ?? null;
  const mAvgVol = marketSnapshot?.avgVolume30d ?? asset.avgVolume30d ?? null;
  const mEps = marketSnapshot?.epsTTM ?? asset.epsDilutedTTM ?? asset.epsBasicTTM ?? null;
  const mEpsFwd = marketSnapshot?.epsForward ?? null;
  const mPe = marketSnapshot?.peRatio ?? asset.peRatio;
  const mPb = marketSnapshot?.priceToBook ?? asset.priceToBook ?? null;
  const mBeta = marketSnapshot?.beta1Y ?? asset.beta1Y ?? null;

  const hasEnglishNews = news.some((n) => n.lang !== 'TH' && !/[\u0E00-\u0E7F]/.test(n.title));
  const newsSentimentStats = useMemo(() => {
    let pos = 0;
    let neu = 0;
    let neg = 0;
    for (const item of news) {
      if (item.sentiment === 'POSITIVE') pos += 1;
      else if (item.sentiment === 'NEGATIVE') neg += 1;
      else neu += 1;
    }
    const total = news.length;
    return {
      pos,
      neu,
      neg,
      total,
      posPct: total > 0 ? Math.round((pos / total) * 100) : 0,
      neuPct: total > 0 ? Math.round((neu / total) * 100) : 0,
      negPct: total > 0 ? Math.max(0, 100 - Math.round((pos / total) * 100) - Math.round((neu / total) * 100)) : 0,
    };
  }, [news]);

  const filteredNews = useMemo(() => {
    if (newsFilter === 'ALL') return news;
    return news.filter((n) => (n.sentiment || 'NEUTRAL') === newsFilter);
  }, [news, newsFilter]);

  const visibleNews = newsExpanded ? filteredNews : filteredNews.slice(0, 6);

  // Live real-time recalculation of the user's holding in this asset (if owned in Portfolio)
  const liveHolding = useMemo(() => {
    if (!holding || holding.shares <= 0) return null;
    const isUsd = holding.currency === 'USD';
    const mult = isUsd ? Math.max(1, fxRate) : 1;
    const marketValueNative = holding.shares * liveMainPrice;
    const marketValueTHB = marketValueNative * mult;
    const totalCostNative = holding.totalCostNative;
    const unrealizedPnlNative = marketValueNative - totalCostNative;
    const unrealizedPnlTHB = unrealizedPnlNative * mult;
    const unrealizedPnlPct =
      totalCostNative > 0 ? (unrealizedPnlNative / totalCostNative) * 100 : 0;
    const prevCloseEst =
      liveMainChangePct !== -100 ? liveMainPrice / (1 + liveMainChangePct / 100) : liveMainPrice;
    const todayPnlTHB = holding.shares * (liveMainPrice - prevCloseEst) * mult;

    return {
      ...holding,
      marketValueNative,
      marketValueTHB,
      unrealizedPnlNative,
      unrealizedPnlTHB,
      unrealizedPnlPct,
      todayPnlTHB,
    };
  }, [holding, fxRate, liveMainPrice, liveMainChangePct]);

  return (
    <div className="space-y-5">
      {/* ════════════════════════════════════════════════════════════════
          1. SYMMETRICAL 8/4 HERO COCKPIT (LEFT: LIVE CHART | RIGHT: KAIRO CORE AI)
          ════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-8 space-y-4 min-w-0 flex flex-col">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="flex-1 rounded-3xl kairo-surface p-4 sm:p-6 space-y-4"
          >
            {/* Clean Top Control Row Inside the Unified Asset Frame */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--kairo-border)]">
              <button
                type="button"
                onClick={onBack}
                title="กลับหน้ารวม"
                aria-label="กลับหน้ารวม"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-border)] text-[var(--kairo-ink)] text-xs font-extrabold transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>ย้อนกลับ</span>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleShareSnapshot}
                  disabled={sharingCard}
                  title="แชร์การ์ดสรุปเป็นรูปภาพ (PNG)"
                  aria-label="แชร์การ์ดสรุปเป็นรูปภาพ"
                  className={`h-9 rounded-full border flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    shareDone
                      ? 'px-3 bg-[#E8FBF0] border-[#0F9670]/28 text-[#008531]'
                      : 'w-9 bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                  }`}
                >
                  {sharingCard ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : shareDone ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span className="text-[11px] font-extrabold">บันทึกรูปแล้ว</span>
                    </>
                  ) : (
                    <Share2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCostForm((v) => !v)}
                  title="จดต้นทุน & โน้ตส่วนตัว"
                  aria-label="จดต้นทุนและโน้ตส่วนตัว"
                  className={`w-9 h-9 rounded-full border flex items-center justify-center transition cursor-pointer ${
                    myCostVal !== null || Boolean(savedMemo) || showCostForm
                      ? 'bg-[var(--kairo-accent)] border-[var(--kairo-accent)] text-white'
                      : 'bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-border)] border-[var(--kairo-border)] text-[var(--kairo-ink-muted)]'
                  }`}
                >
                  <BookmarkCheck className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onOpenCreateAlert}
                  title="ตั้งเตือนราคา"
                  aria-label="ตั้งเตือนราคา"
                  className="w-9 h-9 rounded-full bg-[var(--kairo-accent)] hover:opacity-92 text-white flex items-center justify-center transition cursor-pointer shadow-2xs"
                >
                  <BellPlus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onToggleStar}
                  title={isStarred ? 'ลบออกจากรายการโปรด' : 'เก็บไว้ดู'}
                  aria-label={isStarred ? 'ลบออกจากรายการโปรด' : 'เก็บไว้ดู'}
                  className="w-9 h-9 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] border border-[var(--kairo-border)] flex items-center justify-center transition cursor-pointer"
                >
                  <Star
                    className={`w-4 h-4 ${
                      isStarred ? 'fill-[#F59E0B] text-[#F59E0B]' : 'text-[var(--kairo-ink-muted)]'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <AssetLogoAvatar asset={asset} size="lg" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-xl sm:text-2xl font-black text-[var(--kairo-ink)] tracking-tight">
                      {displaySymbol}
                    </h1>
                    <SessionBadge session={asset.session} label={asset.sessionLabelThai} />
                    <span
                      className={`inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2.5 py-0.5 rounded-full border ${assetCatTheme.softSurfaceClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${assetCatTheme.dotClass}`} />
                      <span>{assetCatTheme.labelThai}</span>
                    </span>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full kairo-recessed text-[var(--kairo-ink-muted)]">
                      {asset.exchange}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--kairo-ink-muted)] font-medium truncate mt-0.5">
                    {asset.name}
                  </p>
                </div>
              </div>

              <div className="text-left sm:text-right shrink-0">
                <div className="flex items-baseline sm:justify-end gap-2 flex-wrap">
                  <PriceFlashSpan
                    price={shownPrice}
                    className="text-3xl sm:text-4xl font-black text-[var(--kairo-ink)] tracking-tight tabular-nums"
                  >
                    {formatAssetPrice(shownPrice, asset)}
                  </PriceFlashSpan>
                  {hoverLabel ? (
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink)] border border-[var(--kairo-border)]">
                      {hoverLabel}
                    </span>
                  ) : (
                    <span
                      className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full tabular-nums ${
                        up ? 'bg-[#E8FBF0] text-[#009939]' : 'bg-[#FFF0F2] text-[#E11D48]'
                      }`}
                    >
                      {formatPercent(liveMainChangePct)}
                    </span>
                  )}
                </div>

                <div className="text-xs text-[var(--kairo-ink-muted)] font-semibold mt-1 flex items-center sm:justify-end gap-2 flex-wrap">
                  {isForex ? (
                    <span>
                      1 Pip = {fxPipSize} • ATR ≈ {fxAtrPips.toLocaleString()} pips/วัน
                    </span>
                  ) : asset.currency === 'USD' ? (
                    <span>
                      ≈ {formatCurrency(shownPrice * fxRate, 'THB')}
                      {asset.symbol === 'XAUUSD' &&
                        ` • ทอง 99.99% ≈ ฿${Math.round(
                          (shownPrice / 31.1035) * 15.244 * fxRate
                        ).toLocaleString()}/บาททอง`}
                    </span>
                  ) : null}
                  {liveExtQuote?.updatedAt && (
                    <span className="inline-flex items-center gap-1.5 text-[#009939] font-bold tabular-nums">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#00C853] animate-pulse" />
                      {new Date(liveExtQuote.updatedAt).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Extended-hours compact pills */}
            {(() => {
              const preP =
                liveExtQuote?.preMarketPrice ??
                marketSnapshot?.preMarketPrice ??
                (asset.extLabel === 'Pre-Market' ? asset.extPrice : null);
              const preC =
                liveExtQuote?.preMarketChangePct ??
                marketSnapshot?.preMarketChangePct ??
                (asset.extLabel === 'Pre-Market' ? asset.extChangePercent : null);
              const postP =
                liveExtQuote?.postMarketPrice ??
                marketSnapshot?.postMarketPrice ??
                (asset.extLabel === 'After-Hours' ? asset.extPrice : null);
              const postC =
                liveExtQuote?.postMarketChangePct ??
                marketSnapshot?.postMarketChangePct ??
                (asset.extLabel === 'After-Hours' ? asset.extChangePercent : null);
              const ovP = liveExtQuote?.overnightPrice ?? marketSnapshot?.overnightPrice ?? null;
              const ovC =
                liveExtQuote?.overnightChangePct ?? marketSnapshot?.overnightChangePct ?? null;
              if (!preP && !postP && !ovP) return null;
              return (
                <div className="flex items-center flex-wrap gap-2 text-xs">
                  {preP !== null && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFFBF2] border border-[#FDE68A] font-bold text-[#B45309] tabular-nums">
                      <span>ก่อนเปิด</span>
                      <span className="text-[var(--kairo-ink)] font-extrabold">
                        {formatAssetPrice(preP, asset)}
                      </span>
                      {preC !== null && (
                        <span className={preC >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'}>
                          {formatPercent(preC)}
                        </span>
                      )}
                    </span>
                  )}
                  {postP !== null && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FAF7FF] border border-[#E9D5FF] font-bold text-[#7E22CE] tabular-nums">
                      <span>หลังปิด</span>
                      <span className="text-[var(--kairo-ink)] font-extrabold">
                        {formatAssetPrice(postP, asset)}
                      </span>
                      {postC !== null && (
                        <span className={postC >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'}>
                          {formatPercent(postC)}
                        </span>
                      )}
                    </span>
                  )}
                  {ovP !== null && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F3FCF7] border border-[#0F9670]/28 font-bold text-[#047857] tabular-nums">
                      <span>24H</span>
                      <span className="text-[var(--kairo-ink)] font-extrabold">
                        {formatAssetPrice(ovP, asset)}
                      </span>
                      {ovC !== null && (
                        <span className={ovC >= 0 ? 'text-[#009939]' : 'text-[#E11D48]'}>
                          {formatPercent(ovC)}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              );
            })()}

            <InteractiveChart
              key={asset.id}
              asset={asset}
              candles={activeCandles}
              activePlan={effectiveChartPlan ?? undefined}
              aiReport={null}
              lockedPlanRecord={null}
              planLiveStatus={effectiveChartLiveStatus}
              planStatusLabel={effectiveChartStatusLabel}
              onForceRefreshPlan={() => {
                void runKairoCoreLive(true);
              }}
              loading={(loadingDetail && dailyCandles.length === 0) || loadingTfChart}
              loadingMoreHistory={loadingMoreHistory}
              hasMoreHistory={
                !exhaustedHistoryMap[
                  timeframe === '1M' ||
                  timeframe === '3M' ||
                  timeframe === '6M' ||
                  timeframe === 'YTD' ||
                  timeframe === '1Y' ||
                  timeframe === 'D1'
                    ? 'DAILY'
                    : timeframe
                ]
              }
              onLoadMoreHistory={handleLoadMoreHistory}
              timeframe={timeframe}
              onTimeframeChange={handleTimeframeChange}
              onHoverPrice={(p, lbl) => {
                setHoverPrice(p);
                setHoverLabel(lbl);
              }}
            />
          </motion.section>

          {isLeveragedFx && <ForexMarketZonesBar compact />}
        </div>

        {/* ════════════════════════════════════════════════════════════════
            HERO RIGHT (4 COLS): KAIRO CORE DUAL-ENGINE + MTF + SIZER
            ════════════════════════════════════════════════════════════════ */}
        <div className="xl:col-span-4 min-w-0 flex flex-col">
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: 0.03 }}
            className="flex-1 rounded-3xl kairo-surface p-4 sm:p-5 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-4">
              {/* Symmetrical 2-Mode Cockpit Switcher: Kairo Core AI | Budget / Lot Sizer */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="w-full grid grid-cols-2 p-1 rounded-2xl kairo-recessed">
                  {(
                    [
                      { id: 'KAIRO' as const, label: 'Kairo Core AI', icon: Sparkles },
                      { id: 'SIZER' as const, label: isLeveragedFx ? 'คำนวณ Lot' : 'คำนวณงบจริง', icon: Calculator },
                    ]
                  ).map((t) => {
                    const active = heroRightTab === t.id;
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setHeroRightTab(t.id)}
                        className={`relative px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="kairo-hero-right-tab"
                            transition={KAIRO_SPRING_SNAPPY}
                            className={`absolute inset-0 rounded-xl shadow-xs ${
                              t.id === 'KAIRO' ? 'kairo-ai-gradient' : 'kairo-spring-pill'
                            }`}
                          />
                        )}
                        <Icon className="w-3.5 h-3.5 relative z-10 shrink-0" />
                        <span className="relative z-10 whitespace-nowrap truncate">{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                {heroRightTab === 'SIZER' && (
                  <span className="text-xs font-black text-[#0E7F5F] dark:text-[#4AD1A6] bg-[#0F9670]/12 border border-[#0F9670]/28 px-2.5 py-1 rounded-full tabular-nums shrink-0">
                    {isLeveragedFx && fxSizing
                      ? `${fxSizing.totalLots.toFixed(2)} Lot`
                      : `${formatShares(estShares)} ${
                          asset.category === 'CRYPTO'
                            ? asset.symbol.replace(/USD$/i, '')
                            : asset.category === 'GOLD'
                            ? 'หน่วย'
                            : 'หุ้น'
                        }`}
                  </span>
                )}
              </div>

              {heroRightTab === 'KAIRO' ? (
                <KairoCorePanel
                  asset={asset}
                  livePrice={liveMainPrice}
                  timeframe={timeframe}
                  plan={kairoCorePlan}
                  loading={loadingKairoCore}
                  config={kairoAIConfig}
                  accountBalanceUsd={kcBalanceUsd}
                  riskPct={kcRiskPct}
                  leverage={kcLeverage}
                  onChangeBalanceUsd={setKcBalanceUsd}
                  onChangeRiskPct={setKcRiskPct}
                  onChangeLeverage={setKcLeverage}
                  onRunLiveAnalysis={(force) => {
                    void runKairoCoreLive(force);
                  }}
                  onOpenAISettings={onOpenAISettings}
                  onQuickSetAlerts={onQuickSetPlanAlerts}
                  newsRiskAlert={evaluateNewsRiskShield(asset, economicEvents)}
                />
              ) : isLeveragedFx && fxSizing ? (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                      <span>ทุนในพอร์ต Forex (Equity)</span>
                      <span className="text-[var(--kairo-ink)] font-extrabold tabular-nums">
                        ≈ ${fxSizing.equityUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                      </span>
                    </div>
                    <div className="bg-[var(--kairo-surface-recessed)] rounded-2xl border border-[var(--kairo-border)] px-3.5 py-2 flex items-center gap-2">
                      <span className="text-sm font-black text-[var(--kairo-ink)]">฿</span>
                      <input
                        type="number"
                        min="100"
                        step="500"
                        value={planBudgetTHB}
                        onChange={(e) => setPlanBudgetTHB(e.target.value)}
                        className="w-full bg-transparent text-sm font-black text-[var(--kairo-ink)] tabular-nums focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">ความเสี่ยง (% Risk)</span>
                      <div className="flex items-center gap-1">
                        {[0.5, 1, 2, 3, 5].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setFxRiskPct(r)}
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-extrabold transition cursor-pointer tabular-nums ${
                              fxRiskPct === r
                                ? 'bg-[var(--kairo-accent)] text-white'
                                : 'bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink-secondary)]'
                            }`}
                          >
                            {r}%
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">เลเวอเรจ</span>
                      <div className="flex items-center gap-1 flex-wrap">
                        {[50, 100, 200, 500, 1000].map((lv) => (
                          <button
                            key={lv}
                            type="button"
                            onClick={() => setFxLeverage(lv)}
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-extrabold transition cursor-pointer tabular-nums ${
                              fxLeverage === lv
                                ? 'bg-[#111111] text-white'
                                : 'bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink-secondary)]'
                            }`}
                          >
                            1:{lv}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">แบ่งไม้เข้า</span>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3].map((cnt) => (
                          <button
                            key={cnt}
                            type="button"
                            onClick={() => setFxSplitOrders(cnt)}
                            className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                              fxSplitOrders === cnt
                                ? 'bg-[#111111] text-white'
                                : 'bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink-secondary)]'
                            }`}
                          >
                            {cnt} ไม้
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[10.5px] font-extrabold text-[var(--kairo-ink-muted)]">
                      <span>จุดออกไม้แนะนำ ({fxSizing.orders} ไม้ × {fxSizing.perOrderLot.toFixed(2)} Lot)</span>
                      <span className="text-[#E11D48] tabular-nums">
                        SL {formatAssetPrice(activePlan?.stopLoss ?? liveMainPrice, asset)} ({fxSizing.slPips}p)
                      </span>
                    </div>
                    <div className="space-y-1">
                      {fxSizing.entryLadder.map((step) => (
                        <div
                          key={step.orderIndex}
                          className="flex items-center justify-between text-[11px] bg-[var(--kairo-surface)] rounded-xl px-2.5 py-1.5 border border-[var(--kairo-border)] tabular-nums"
                        >
                          <span className="font-bold text-[var(--kairo-ink-secondary)]">{step.roleThai}</span>
                          <div className="flex items-center gap-2 font-black text-[var(--kairo-ink)]">
                            <span>@ {formatAssetPrice(step.price, asset)}</span>
                            <span className="text-[#008531] bg-[#E8FBF0] px-1.5 py-0.5 rounded-md text-[10px]">
                              {step.lots.toFixed(2)} Lot
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                    <div className="rounded-xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-2">
                      <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">Margin ที่ใช้ (1:{fxLeverage})</div>
                      <div className="font-black text-[var(--kairo-ink)] mt-0.5">
                        ฿{fxSizing.marginRequiredTHB.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-2 text-right">
                      <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">Margin Level ({fxSizing.safetyLabelThai})</div>
                      <div className="font-black text-[#009939] mt-0.5">
                        {fxSizing.marginLevelPct >= 9999 ? '9,999%+' : `${fxSizing.marginLevelPct.toLocaleString()}%`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs font-black tabular-nums px-1">
                    <span className="text-[#009939]">+{formatCurrency(estProfitTHB, 'THB', 0, 0)} (TP1)</span>
                    <span className="text-[#E11D48]">-{formatCurrency(estLossTHB, 'THB', 0, 0)} (SL)</span>
                  </div>
                </div>
              ) : (() => {
                const budgetVal = Math.max(0, parseFloat(planBudgetTHB) || 0);
                const thbPerUnit = asset.currency === 'USD' ? Math.max(1, fxRate) : 1;
                const unitLabel =
                  asset.category === 'CRYPTO'
                    ? asset.symbol.replace(/USD$/i, '')
                    : asset.category === 'GOLD'
                    ? 'หน่วย'
                    : 'หุ้น';
                const entryRef = planEntryRef || liveMainPrice || 1;
                const tp1Px = activePlan?.takeProfit1 ?? liveMainPrice * 1.08;
                const tp2Px = activePlan?.takeProfit2 ?? liveMainPrice * 1.15;
                const slPx = activePlan?.stopLoss ?? liveMainPrice * 0.94;
                const eHiPx = activePlan?.entryHigh ?? liveMainPrice * 0.98;
                const eLoPx = activePlan?.entryLow ?? liveMainPrice * 0.95;
                const isEntryNow = activePlan?.action === 'ENTRY';

                const tp2ProfitTHB =
                  entryRef > 0 && tp2Px > entryRef
                    ? ((tp2Px - entryRef) / entryRef) * budgetVal
                    : estProfitTHB * 1.6;
                const tp1Pct = entryRef > 0 ? ((tp1Px - entryRef) / entryRef) * 100 : 0;
                const tp2Pct = entryRef > 0 ? ((tp2Px - entryRef) / entryRef) * 100 : 0;
                const slPct = entryRef > 0 ? ((slPx - entryRef) / entryRef) * 100 : 0;
                const rrRatio = activePlan?.riskReward ?? (estLossTHB > 0 ? estProfitTHB / estLossTHB : 0);

                const divYieldPct =
                  dividendReport?.divYieldPct ??
                  (typeof asset.divYield === 'number' && asset.divYield > 0 ? asset.divYield : 0);
                const taxMult = asset.currency === 'USD' ? 0.85 : 0.9;
                const estDivAnnualTHB =
                  divYieldPct > 0 ? budgetVal * (divYieldPct / 100) * taxMult : 0;

                const firstPrice = isEntryNow ? liveMainPrice : Math.min(liveMainPrice, eHiPx);
                const trancheWeights =
                  stockTranches === 1 ? [1] : stockTranches === 2 ? [0.5, 0.5] : [0.4, 0.35, 0.25];
                const tranchePrices =
                  stockTranches === 1
                    ? [firstPrice]
                    : stockTranches === 2
                    ? [firstPrice, Math.min(firstPrice, eLoPx)]
                    : [
                        firstPrice,
                        Math.min(firstPrice, (eLoPx + eHiPx) / 2),
                        Math.min(firstPrice, eLoPx),
                      ];
                const trancheLabels =
                  stockTranches === 1
                    ? [isEntryNow ? 'ไม้เดียว (ราคาปัจจุบัน)' : 'ไม้เดียว (รอเข้าโซนรับ AI)']
                    : stockTranches === 2
                    ? [
                        isEntryNow ? 'ไม้ที่ 1 (ราคาปัจจุบัน)' : 'ไม้ที่ 1 (ขอบบนโซนรับ AI)',
                        'ไม้ที่ 2 (ขอบล่างโซนรับ AI)',
                      ]
                    : [
                        isEntryNow ? 'ไม้ที่ 1 (ราคาปัจจุบัน)' : 'ไม้ที่ 1 (ขอบบนโซนรับ AI)',
                        'ไม้ที่ 2 (กลางโซนรับ AI)',
                        'ไม้ที่ 3 (ขอบล่างโซนรับ AI)',
                      ];

                const baseAnnualGrowth =
                  asset.category === 'TH_STOCK' || asset.category === 'TH_DR'
                    ? 0.055
                    : asset.category === 'GOLD'
                    ? 0.065
                    : 0.085;
                const netDivRate = (divYieldPct / 100) * taxMult;
                const totalAnnualRate = Math.min(0.15, baseAnnualGrowth + netDivRate);
                const monthlyRate = totalAnnualRate / 12;
                const totalMonths = stockDcaYears * 12;
                const dcaPrincipal = budgetVal * totalMonths;
                const dcaFutureVal =
                  monthlyRate > 0
                    ? budgetVal * ((Math.pow(1 + monthlyRate, totalMonths) - 1) / monthlyRate)
                    : dcaPrincipal;
                const dcaGain = Math.max(0, dcaFutureVal - dcaPrincipal);
                const dcaPrincipalPct =
                  dcaFutureVal > 0 ? Math.min(95, Math.max(15, (dcaPrincipal / dcaFutureVal) * 100)) : 100;

                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)]">
                      {(
                        [
                          { id: 'LUMP' as const, label: 'ลงทุนก้อนเดียว' },
                          { id: 'DCA' as const, label: 'DCA รายเดือน' },
                        ]
                      ).map((m) => {
                        const active = stockSimMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setStockSimMode(m.id)}
                            className={`relative py-1.5 rounded-xl text-[11px] font-extrabold transition-colors cursor-pointer ${
                              active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="kairo-stock-sim-tab"
                                transition={{ type: 'spring', stiffness: 440, damping: 32 }}
                                className="absolute inset-0 rounded-xl kairo-spring-pill shadow-2xs"
                              />
                            )}
                            <span className="relative z-10">{m.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(stockSimMode === 'LUMP'
                        ? [5000, 10000, 30000, 50000, 100000]
                        : [3000, 5000, 10000, 20000, 30000]
                      ).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setPlanBudgetTHB(String(v))}
                          className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer tabular-nums ${
                            Number(planBudgetTHB) === v
                              ? 'bg-[var(--kairo-accent)] text-white'
                              : 'bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                          }`}
                        >
                          ฿{(v / 1000).toFixed(0)}k
                        </button>
                      ))}
                    </div>

                    <div className="bg-[var(--kairo-surface-recessed)] rounded-2xl border border-[var(--kairo-border)] px-3.5 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span className="text-sm font-black text-[var(--kairo-ink)]">฿</span>
                        <input
                          type="number"
                          min="50"
                          step="500"
                          value={planBudgetTHB}
                          onChange={(e) => setPlanBudgetTHB(e.target.value)}
                          className="w-full bg-transparent text-sm font-black text-[var(--kairo-ink)] tabular-nums focus:outline-none"
                        />
                      </div>
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)] shrink-0 tabular-nums">
                        {stockSimMode === 'DCA'
                          ? '/ เดือน'
                          : asset.currency === 'USD'
                          ? `≈ $${(budgetVal / thbPerUnit).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
                          : `${formatShares(estShares)} ${unitLabel}`}
                      </span>
                    </div>

                    {stockSimMode === 'LUMP' ? (
                      <>
                        <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-extrabold text-[var(--kairo-ink)]">
                              แผนแบ่งไม้ทยอยซื้อ
                            </span>
                            <div className="inline-flex items-center gap-1">
                              {([1, 2, 3] as const).map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() => setStockTranches(cnt)}
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold transition cursor-pointer ${
                                    stockTranches === cnt
                                      ? 'bg-[#111111] text-white'
                                      : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)]'
                                  }`}
                                >
                                  {cnt} ไม้
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {trancheWeights.map((w, idx) => {
                              const tBudget = budgetVal * w;
                              const tPrice = tranchePrices[idx] || liveMainPrice || 1;
                              const tShares = (tBudget / thbPerUnit) / Math.max(0.0001, tPrice);
                              return (
                                <div
                                  key={idx}
                                  className="flex items-center justify-between gap-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] px-2.5 py-1.5 text-[11px] tabular-nums"
                                >
                                  <span className="font-bold text-[var(--kairo-ink-muted)] truncate">
                                    {trancheLabels[idx]}
                                  </span>
                                  <span className="font-black text-[var(--kairo-ink)] shrink-0">
                                    ฿{Math.round(tBudget).toLocaleString()}{' '}
                                    <span className="text-[#009939] font-extrabold">
                                      ({formatShares(tShares)})
                                    </span>
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-center tabular-nums">
                          <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-2">
                            <div className="text-[9.5px] font-bold text-[#008531]">เป้าแรก TP1</div>
                            <div className="text-xs font-black text-[#009939] mt-0.5">
                              +{formatCurrency(estProfitTHB, 'THB', 0, 0)}
                            </div>
                            <div className="text-[9.5px] font-bold text-[#008531]">
                              {tp1Pct >= 0 ? '+' : ''}
                              {tp1Pct.toFixed(1)}%
                            </div>
                          </div>
                          <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-2">
                            <div className="text-[9.5px] font-bold text-[#008531]">เป้าหลัก TP2</div>
                            <div className="text-xs font-black text-[#009939] mt-0.5">
                              +{formatCurrency(tp2ProfitTHB, 'THB', 0, 0)}
                            </div>
                            <div className="text-[9.5px] font-bold text-[#008531]">
                              {tp2Pct >= 0 ? '+' : ''}
                              {tp2Pct.toFixed(1)}%
                            </div>
                          </div>
                          <div className="rounded-2xl bg-[#FFF0F2] border border-[#FECDD3] p-2">
                            <div className="text-[9.5px] font-bold text-[#E11D48]">ตัดขาดทุน SL</div>
                            <div className="text-xs font-black text-[#E11D48] mt-0.5">
                              -{formatCurrency(estLossTHB, 'THB', 0, 0)}
                            </div>
                            <div className="text-[9.5px] font-bold text-[#E11D48]">
                              {slPct.toFixed(1)}%
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10.5px] font-bold">
                            <span className="text-[var(--kairo-ink-muted)]">สัดส่วนผลตอบแทนต่อความเสี่ยง</span>
                            <span className="font-black text-[var(--kairo-ink)] tabular-nums">
                              R:R 1 : {rrRatio.toFixed(1)}
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full overflow-hidden flex bg-[var(--kairo-surface-recessed)]">
                            <div className="bg-[#00C853] h-full" style={{ width: `${rewardBarPct}%` }} />
                            <div className="bg-[#EB3B5A] h-full" style={{ width: `${100 - rewardBarPct}%` }} />
                          </div>
                        </div>

                        {estDivAnnualTHB > 0 && (
                          <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <span className="font-extrabold text-[#008531] truncate">ปันผลสุทธิจากงบนี้</span>
                            <span className="font-black text-[#009939] tabular-nums shrink-0">
                              ฿{Math.round(estDivAnnualTHB).toLocaleString()}/ปี
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">ระยะเวลาสะสม</span>
                          <div className="flex items-center gap-1">
                            {[1, 3, 5, 10].map((yr) => (
                              <button
                                key={yr}
                                type="button"
                                onClick={() => setStockDcaYears(yr)}
                                className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                                  stockDcaYears === yr
                                    ? 'bg-[#111111] text-white'
                                    : 'bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)]'
                                }`}
                              >
                                {yr} ปี
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 space-y-2.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                              พอร์ตคาดการณ์ ({stockDcaYears} ปี)
                            </span>
                            <span className="text-lg font-black text-[#009939] tabular-nums">
                              ฿{Math.round(dcaFutureVal).toLocaleString()}
                            </span>
                          </div>
                          <div className="h-3 w-full rounded-full overflow-hidden flex bg-[#EAEFF5]">
                            <div className="h-full bg-[#64748B]" style={{ width: `${dcaPrincipalPct}%` }} />
                            <div className="h-full bg-[#00C853]" style={{ width: `${100 - dcaPrincipalPct}%` }} />
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                            <div>
                              <div className="text-[var(--kairo-ink-muted)] font-bold">เงินต้นสะสม</div>
                              <div className="font-black text-[var(--kairo-ink)] mt-0.5">
                                ฿{Math.round(dcaPrincipal).toLocaleString()}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-[#008531] font-bold">ผลตอบแทนทบต้น</div>
                              <div className="font-black text-[#009939] mt-0.5">
                                +฿{Math.round(dcaGain).toLocaleString()}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer Quick Cross-Jump Pill */}
            <button
              type="button"
              onClick={() => setHeroRightTab((v) => (v === 'KAIRO' ? 'SIZER' : 'KAIRO'))}
              className="w-full py-2.5 px-3.5 rounded-2xl kairo-recessed hover:border-[var(--kairo-border-strong)] flex items-center justify-between text-xs font-extrabold text-[var(--kairo-ink)] transition cursor-pointer"
            >
              <span>
                {heroRightTab === 'KAIRO'
                  ? `คำนวณขนาดไม้จริงด้วยงบ ฿${Math.round(parseFloat(planBudgetTHB) || 30000).toLocaleString()}`
                  : 'กลับไปดูแผนเทรด Kairo Core AI'}
              </span>
              <span className="text-[var(--kairo-accent)] font-black tabular-nums">
                {heroRightTab === 'KAIRO'
                  ? isLeveragedFx && fxSizing
                    ? `${fxSizing.totalLots.toFixed(2)} Lot →`
                    : `${formatShares(estShares)} หน่วย →`
                  : 'Kairo Core →'}
              </span>
            </button>
          </motion.section>
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════
          2. FULL-WIDTH PORTFOLIO HOLDING & COST/MEMO STRIP
          ════════════════════════════════════════════════════════════════ */}
      {liveHolding && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="rounded-3xl bg-[#111111] text-white p-4 sm:p-5 shadow-[0_8px_28px_rgba(17,17,17,0.14)] space-y-3.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-[var(--kairo-accent)] text-white flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-black text-white leading-tight">
                  สินทรัพย์ในพอร์ตของคุณ
                </div>
                <div className="text-xs font-semibold text-[#94A3B8] mt-0.5 tabular-nums">
                  ถืออยู่ {formatShares(liveHolding.shares)} {isForex ? 'หน่วย' : 'หุ้น'} • สัดส่วน{' '}
                  {liveHolding.weightPct.toFixed(1)}% ของพอร์ต
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right shrink-0">
              <div className="text-xl sm:text-2xl font-black text-white tabular-nums tracking-tight kairo-private-amount">
                {formatCurrency(liveHolding.marketValueNative, liveHolding.currency)}
              </div>
              {liveHolding.currency === 'USD' && (
                <div className="text-xs font-bold text-[#94A3B8] tabular-nums kairo-private-amount">
                  ≈ {formatCurrency(liveHolding.marketValueTHB, 'THB', 0, 0)}
                </div>
              )}
            </div>
          </div>

          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#5DF591] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(4, liveHolding.weightPct))}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-3 min-w-0">
              <div className="text-[11px] font-bold text-[#94A3B8]">ต้นทุนเฉลี่ย</div>
              <div className="text-sm font-black text-white mt-0.5 tabular-nums truncate">
                {formatCurrency(liveHolding.avgCost, liveHolding.currency)}
              </div>
              <div className="text-[10px] font-semibold text-[#94A3B8] tabular-nums truncate mt-0.5 kairo-private-amount">
                ทุนรวม {formatCurrency(liveHolding.totalCostTHB, 'THB', 0, 0)}
              </div>
            </div>

            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-3 min-w-0">
              <div className="text-[11px] font-bold text-[#94A3B8]">ราคาปัจจุบัน</div>
              <div className="text-sm font-black text-white mt-0.5 tabular-nums truncate">
                {formatAssetPrice(liveMainPrice, asset)}
              </div>
              <div className={`text-[10px] font-extrabold tabular-nums mt-0.5 ${up ? 'text-[#5DF591]' : 'text-[#FDA4AF]'}`}>
                วันนี้ {formatPercent(liveMainChangePct)}
              </div>
            </div>

            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-3 min-w-0">
              <div className="text-[11px] font-bold text-[#94A3B8]">กำไร/ขาดทุนรวม</div>
              <div
                className={`text-sm font-black mt-0.5 tabular-nums truncate kairo-private-amount ${
                  liveHolding.unrealizedPnlNative >= 0 ? 'text-[#5DF591]' : 'text-[#FDA4AF]'
                }`}
              >
                {liveHolding.unrealizedPnlNative >= 0 ? '+' : ''}
                {formatCurrency(liveHolding.unrealizedPnlTHB, 'THB', 0, 0)}
              </div>
              <div
                className={`text-[11px] font-extrabold tabular-nums mt-0.5 ${
                  liveHolding.unrealizedPnlPct >= 0 ? 'text-[#5DF591]' : 'text-[#FDA4AF]'
                }`}
              >
                {formatPercent(liveHolding.unrealizedPnlPct)}
              </div>
            </div>

            <div className="rounded-2xl bg-white/[0.06] border border-white/10 p-3 min-w-0">
              <div className="text-[11px] font-bold text-[#94A3B8]">
                {liveHolding.estAnnualDivTHB > 0 ? 'กำไรวันนี้ / ปันผลปี' : 'กำไร/ขาดทุนวันนี้'}
              </div>
              <div
                className={`text-sm font-black mt-0.5 tabular-nums truncate kairo-private-amount ${
                  liveHolding.todayPnlTHB >= 0 ? 'text-[#5DF591]' : 'text-[#FDA4AF]'
                }`}
              >
                {liveHolding.todayPnlTHB >= 0 ? '+' : ''}
                {formatCurrency(liveHolding.todayPnlTHB, 'THB', 0, 0)}
              </div>
              <div className="text-[10px] font-semibold text-[#94A3B8] tabular-nums truncate mt-0.5 kairo-private-amount">
                {liveHolding.estAnnualDivTHB > 0
                  ? `ปันผล ~${formatCurrency(liveHolding.estAnnualDivTHB, 'THB', 0, 0)}/ปี`
                  : `ซื้อ ${liveHolding.buyCount} ครั้ง`}
              </div>
            </div>
          </div>
        </motion.section>
      )}

      {(showCostForm || myCostVal !== null || Boolean(savedMemo)) && (
        <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-4 shadow-[0_2px_16px_rgba(17,17,17,0.025)] grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-[var(--kairo-ink)] flex items-center gap-1.5">
                <BookmarkCheck className="w-4 h-4 text-[#00B843]" />
                <span>ต้นทุนเฉลี่ยส่วนตัว</span>
              </span>
              {myPnlPct !== null && (
                <span
                  className={`text-xs font-black px-2 py-0.5 rounded-full tabular-nums ${
                    myPnlPct >= 0 ? 'bg-[#E8FBF0] text-[#009939]' : 'bg-[#FFF0F2] text-[#E11D48]'
                  }`}
                >
                  {formatPercent(myPnlPct)}
                </span>
              )}
            </div>
            <form onSubmit={handleCostSave} className="flex gap-1.5">
              <input
                type="number"
                step="any"
                min="0"
                value={costInput}
                onChange={(e) => setCostInput(e.target.value)}
                placeholder={`ราคาต้นทุนของฉัน (เช่น ${liveMainPrice})`}
                className="flex-1 min-w-0 px-3.5 py-2 rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[#E2E7EE] focus:border-[#111111] text-sm font-bold text-[var(--kairo-ink)] tabular-nums"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-2xl bg-[#5DF591] hover:bg-[#4BE880] text-xs font-extrabold text-[var(--kairo-ink)] cursor-pointer"
              >
                บันทึก
              </button>
              {myCostVal !== null && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveCostNote(null);
                    setCostInput('');
                  }}
                  className="px-3 py-2 rounded-2xl bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink-muted)] cursor-pointer"
                >
                  ลบ
                </button>
              )}
            </form>
          </div>

          {onSaveAssetMemo && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSaveAssetMemo(memoInput.trim() || null);
              }}
              className="space-y-2"
            >
              <label className="text-xs font-extrabold text-[var(--kairo-ink)] flex items-center gap-1.5">
                <StickyNote className="w-4 h-4 text-[#F59E0B]" />
                <span>โน้ตเตือนความจำ (เฉพาะเครื่องคุณ)</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={140}
                  value={memoInput}
                  onChange={(e) => setMemoInput(e.target.value)}
                  placeholder="เช่น รอเก็บเพิ่มถ้าย่อลงแนวรับ..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[#E2E7EE] focus:border-[#111111] text-xs font-semibold text-[var(--kairo-ink)]"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-2xl bg-[#111111] hover:bg-[#262626] text-xs font-extrabold text-white cursor-pointer shrink-0"
                >
                  จดโน้ต
                </button>
                {savedMemo && (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveAssetMemo(null);
                      setMemoInput('');
                    }}
                    className="px-2.5 py-2 rounded-2xl bg-[var(--kairo-surface-recessed)] text-xs font-bold text-[var(--kairo-ink-muted)] cursor-pointer shrink-0"
                  >
                    ลบ
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      )}

      {/* ════════════════════════════════════════════════════════════════
          3. INTERACTIVE VISUAL BENTO WORKSPACE SWITCHER
          ════════════════════════════════════════════════════════════════ */}
      <div className="rounded-3xl kairo-surface p-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              {
                id: 'SIGNALS' as const,
                label: 'เทคนิค & ข้อมูลตลาดจริง',
                icon: Activity,
                badge: kairoCorePlan ? `${kairoCorePlan.conviction_score}` : null,
              },
              {
                id: 'FUNDAMENTALS' as const,
                label: isForex ? 'โปรไฟล์คู่เงิน & ตลาดโลก' : 'ธุรกิจ ปันผล & สถาบัน 13F',
                icon: Building2,
                badge: !isForex && dividendReport?.paysDividend && dividendReport.divYieldPct ? `${dividendReport.divYieldPct}%` : null,
              },
              {
                id: 'NEWS' as const,
                label: 'ข่าวล่าสุด & เซนติเมนต์',
                icon: Newspaper,
                badge: news.length > 0 ? String(news.length) : null,
              },
            ]
          ).map((tab) => {
            const active = detailBentoTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDetailBentoTab(tab.id)}
                className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-extrabold transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="kairo-detail-bento-tab"
                    transition={KAIRO_SPRING_SNAPPY}
                    className="kairo-ai-gradient absolute inset-0 rounded-2xl shadow-[0_6px_16px_-4px_rgba(37,99,235,0.45)]"
                  />
                )}
                <Icon className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`relative z-10 text-[10px] font-black px-1.5 py-0.5 rounded-full tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'kairo-recessed text-[var(--kairo-ink-secondary)]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Live Telemetry Quick Jump Pills */}
        <div className="hidden sm:flex items-center gap-1.5 pr-1">
          <button
            type="button"
            onClick={() => setDetailBentoTab('SIGNALS')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)] tabular-nums transition cursor-pointer"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                effectiveSig.rsi14 <= 35 ? 'bg-[#00C853]' : effectiveSig.rsi14 >= 70 ? 'bg-[#EB3B5A]' : 'bg-[#F59E0B]'
              }`}
            />
            <span>RSI {effectiveSig.rsi14}</span>
          </button>
          {newsSentimentStats.total > 0 && (
            <button
              type="button"
              onClick={() => setDetailBentoTab('NEWS')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0F9670]/10 hover:bg-[#0F9670]/18 border border-[#0F9670]/28 text-[11px] font-extrabold text-[#0E7F5F] dark:text-[#4AD1A6] tabular-nums transition cursor-pointer"
            >
              <span>ข่าวเชิงบวก {newsSentimentStats.posPct}%</span>
            </button>
          )}
        </div>
      </div>

      {/* ════════════════════════════════════════════════════════════════
          4. BENTO TAB WORKSPACES
          ════════════════════════════════════════════════════════════════ */}
      <AnimatePresence mode="wait">
        {detailBentoTab === 'SIGNALS' && (
          <motion.div
            key="bento-signals"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            {/* LEFT 7 COLS: REAL-DATA TECHNICAL TELEMETRY & LIVE RANGE SCALES */}
            <div className="lg:col-span-7 space-y-5 min-w-0">
              <section className="rounded-3xl kairo-surface p-5 sm:p-6 space-y-5">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-2xl kairo-ai-gradient text-white flex items-center justify-center shrink-0 shadow-xs">
                      <Activity className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-[var(--kairo-ink)] leading-tight">
                        ตัวชี้วัดเทคนิค & ช่วงราคาจริงจากตลาด
                      </h2>
                      <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)]">
                        ข้อมูลตัวเลขจริงแบบเรียลไทม์ (RSI, EMA, Bollinger Band, แนวรับ–แนวต้าน) ใช้ประกอบแผน Kairo Core
                      </p>
                    </div>
                  </div>
                  {kairoCorePlan && (
                    <MiniScoreRing score={kairoCorePlan.conviction_score} size={40} strokeWidth={3.6} />
                  )}
                </div>

                <div className="space-y-4">
                    {/* RSI Semicircle Gauge + Live Price Range Scales Side-by-Side */}
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
                      <div className="md:col-span-5 rounded-2xl kairo-recessed p-4 flex flex-col items-center justify-center gap-2.5">
                        <RsiGaugeSVG rsi={effectiveSig.rsi14} />
                        <div className="flex items-center gap-3 text-[11px] font-bold text-[var(--kairo-ink-muted)] tabular-nums flex-wrap justify-center">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#00C853]" />
                            Oversold ≤30
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#EB3B5A]" />
                            Overbought ≥70
                          </span>
                        </div>
                      </div>

                      <div className="md:col-span-7 flex flex-col gap-3 justify-center">
                        {mDayLow !== null && mDayHigh !== null && mDayHigh > mDayLow && (
                          <PriceRangeScaleSVG
                            label="กรอบราคาวันนี้"
                            low={mDayLow}
                            high={mDayHigh}
                            current={liveMainPrice}
                            asset={asset}
                          />
                        )}
                        {m52High > m52Low && (
                          <PriceRangeScaleSVG
                            label="กรอบราคา 52 สัปดาห์"
                            low={m52Low}
                            high={m52High}
                            current={liveMainPrice}
                            asset={asset}
                          />
                        )}
                      </div>
                    </div>

                    {/* Full-Width Technical Indicator Matrix (Zero Cramping!) */}
                    <TechnicalMatrixSVG asset={asset} price={liveMainPrice} sig={effectiveSig} />

                    {asset.targetPrice1Y && asset.targetPrice1Y > 0 && !isForex && (
                      <AnalystTargetSVG
                        current={liveMainPrice}
                        target={asset.targetPrice1Y}
                        asset={asset}
                      />
                    )}
                  </div>
              </section>
            </div>

            {/* RIGHT 5 COLS: KPI VISUAL GRID + PATTERNS + RISKS + AI NARRATIVE */}
            <div className="lg:col-span-5 space-y-5 min-w-0">
              <section className="rounded-3xl kairo-surface p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-2xl bg-[#EFF6FF] text-[#0284C7] flex items-center justify-center shrink-0">
                      <BarChart3 className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-black text-[var(--kairo-ink)]">
                      {isForex ? 'ตัวเลขสำคัญตลาดฟอเร็กซ์' : 'ตัวเลขมูลค่า & งบจริง'}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {nextEarningsDate && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[var(--kairo-ink)]">
                        <Calendar className="w-3 h-3 text-[#0284C7]" />
                        <span>งบ {nextEarningsDate}</span>
                      </span>
                    )}
                    {exDivDate && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-[#0F9670]/10 border border-[#0F9670]/28 text-[#008531]">
                        <Coins className="w-3 h-3" />
                        <span>XD {exDivDate}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Complete Real KPI Visual Grid */}
                {isForex ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <MetricVisualTile
                      label="ราคาเปิด (Open)"
                      value={mOpen !== null ? formatAssetPrice(mOpen, asset) : '—'}
                    />
                    <MetricVisualTile
                      label="ปิดก่อนหน้า"
                      value={mPrevClose !== null ? formatAssetPrice(mPrevClose, asset) : '—'}
                    />
                    <MetricVisualTile
                      label={
                        <span className="inline-flex items-center gap-1">
                          <span>ความผันผวน ATR 14D</span>
                          <GlossaryHint term="ATR" />
                        </span>
                      }
                      value={`~${fxAtrPips.toLocaleString()} pips`}
                      accent="green"
                    />
                    <MetricVisualTile
                      label={
                        <span className="inline-flex items-center gap-1">
                          <span>1 Pip Size</span>
                          <GlossaryHint term="PIP" />
                        </span>
                      }
                      value={String(fxPipSize)}
                    />
                    <MetricVisualTile
                      label={
                        <span className="inline-flex items-center gap-1">
                          <span>RSI (14)</span>
                          <GlossaryHint term="RSI" />
                        </span>
                      }
                      value={String(sig.rsi14)}
                      accent={sig.rsi14 <= 35 ? 'green' : sig.rsi14 >= 70 ? 'red' : 'neutral'}
                      barPct={sig.rsi14}
                    />
                    <MetricVisualTile
                      label="กลุ่มคู่เงิน"
                      value={asset.sector || 'Forex'}
                      accent="green"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <MetricVisualTile
                      label="Market Cap"
                      value={formatLargeNumber(mCap)}
                      sub={asset.floatPct !== null ? `Float ${asset.floatPct}%` : undefined}
                    />
                    <MetricVisualTile
                      label={
                        <span className="inline-flex items-center gap-1">
                          <span>P/E Ratio</span>
                          <GlossaryHint term="PE" />
                        </span>
                      }
                      value={mPe !== null ? `${mPe}x` : '—'}
                      accent={
                        mPe === null ? 'neutral' : mPe <= 22 ? 'green' : mPe >= 45 ? 'amber' : 'neutral'
                      }
                      sub={mPb !== null ? `P/B ${mPb}x` : undefined}
                    />
                    <MetricVisualTile
                      label="EPS (TTM)"
                      value={mEps !== null ? formatCurrency(mEps, asset.currency) : '—'}
                      sub={
                        mEpsFwd !== null
                          ? `Fwd ${formatCurrency(mEpsFwd, asset.currency)}`
                          : undefined
                      }
                    />
                    <MetricVisualTile
                      label={
                        <span className="inline-flex items-center gap-1">
                          <span>ROE (ผลตอบแทนทุน)</span>
                          <GlossaryHint term="ROE" />
                        </span>
                      }
                      value={asset.roe !== null ? `${asset.roe}%` : '—'}
                      accent={
                        asset.roe === null
                          ? 'neutral'
                          : asset.roe >= 15
                          ? 'green'
                          : asset.roe < 0
                          ? 'red'
                          : 'amber'
                      }
                      barPct={asset.roe !== null ? Math.min(100, Math.max(0, asset.roe * 2)) : null}
                    />
                    <MetricVisualTile
                      label="รายได้โต YoY"
                      value={
                        asset.revenueGrowthYoY !== null
                          ? `${asset.revenueGrowthYoY > 0 ? '+' : ''}${asset.revenueGrowthYoY}%`
                          : '—'
                      }
                      accent={
                        asset.revenueGrowthYoY === null
                          ? 'neutral'
                          : asset.revenueGrowthYoY >= 10
                          ? 'green'
                          : asset.revenueGrowthYoY < 0
                          ? 'red'
                          : 'amber'
                      }
                      barPct={
                        asset.revenueGrowthYoY !== null
                          ? Math.min(100, Math.max(8, Math.abs(asset.revenueGrowthYoY) * 2))
                          : null
                      }
                    />
                    <MetricVisualTile
                      label="อัตรากำไรสุทธิ"
                      value={asset.netMargin !== null ? `${asset.netMargin}%` : '—'}
                      accent={
                        asset.netMargin === null
                          ? 'neutral'
                          : asset.netMargin >= 15
                          ? 'green'
                          : asset.netMargin < 0
                          ? 'red'
                          : 'amber'
                      }
                      barPct={
                        asset.netMargin !== null ? Math.min(100, Math.max(0, asset.netMargin * 2)) : null
                      }
                    />
                    <MetricVisualTile
                      label="หนี้สิน / ทุน (D/E)"
                      value={asset.debtToEquity !== null ? `${asset.debtToEquity}x` : '—'}
                      accent={
                        asset.debtToEquity === null
                          ? 'neutral'
                          : asset.debtToEquity <= 1.2
                          ? 'green'
                          : asset.debtToEquity >= 2.5
                          ? 'red'
                          : 'amber'
                      }
                    />
                    <MetricVisualTile
                      label="ปันผล (Yield)"
                      value={asset.divYield !== null ? `${asset.divYield}%` : '—'}
                      accent={asset.divYield && asset.divYield >= 3 ? 'green' : 'neutral'}
                      sub={mBeta !== null ? `Beta ${mBeta.toFixed(2)}` : undefined}
                    />
                  </div>
                )}

              </section>
            </div>
          </motion.div>
        )}

        {detailBentoTab === 'FUNDAMENTALS' && (
          <motion.div
            key="bento-fundamentals"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-6 space-y-5 min-w-0">
              {!isForex &&
                marketSnapshot?.quarterlyEps &&
                marketSnapshot.quarterlyEps.length > 0 && (
                  <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.025)]">
                    <QuarterlyEpsChartSVG
                      rows={marketSnapshot.quarterlyEps}
                      currency={asset.currency}
                    />
                  </section>
                )}

          {/* 4. ALWAYS-VISIBLE VISUAL COMPANY / CENTRAL BANK PROFILE BENTO */}
          <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-[#E8FBF0] text-[#009939] flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-black text-[var(--kairo-ink)]">
                    {isForex ? `โปรไฟล์คู่เงิน & ธนาคารกลาง` : `โปรไฟล์ธุรกิจ & จุดแข็ง`}
                  </h2>
                  {companyProfile && (
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="text-xs font-bold text-[#009939]">
                        {companyProfile.sectorThai}
                      </span>
                      <span className="text-[#CBD5E1]">•</span>
                      <span className="text-xs font-semibold text-[var(--kairo-ink-muted)]">
                        {companyProfile.industry}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {companyProfile && (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-secondary)] border border-[var(--kairo-border)]">
                    <Globe className="w-3.5 h-3.5 text-[#0284C7]" />
                    <span>{companyProfile.country}</span>
                  </span>
                  {companyProfile.website && (
                    <a
                      href={
                        companyProfile.website.startsWith('http')
                          ? companyProfile.website
                          : `https://${companyProfile.website}`
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      title="เปิดเว็บไซต์ทางการ"
                      className="w-8 h-8 rounded-full bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] border border-[var(--kairo-border)] flex items-center justify-center text-[var(--kairo-ink)] transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {companyProfile ? (
              <div className="space-y-4">
                {/* Clean Breathable Overview */}
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-2">
                  <p
                    className={`text-sm text-[#1E293B] font-medium leading-relaxed ${
                      showFullAbout ? '' : 'line-clamp-3'
                    }`}
                  >
                    {companyProfile.aboutThai}
                  </p>
                  {companyProfile.aboutThai.length > 180 && (
                    <button
                      type="button"
                      onClick={() => setShowFullAbout((v) => !v)}
                      className="text-xs font-extrabold text-[#009939] hover:text-[#007A2D] cursor-pointer"
                    >
                      {showFullAbout ? 'ย่อลง' : 'อ่านเพิ่มเติม'}
                    </button>
                  )}
                </div>

                {/* Visual Strength Cards (Comfortable Typography & Icons) */}
                {companyProfile.strengthsThai.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {companyProfile.strengthsThai.map((st, idx) => (
                      <div
                        key={idx}
                        className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] px-4 py-3 flex items-start gap-3"
                      >
                        <span className="w-7 h-7 rounded-xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0 mt-0.5">
                          <Gem className="w-3.5 h-3.5" />
                        </span>
                        <p className="text-[13px] font-semibold text-[#1E293B] leading-relaxed">
                          {st}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Products / Drivers + Strategy Highlight */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-[#0284C7]">
                      <ShoppingBag className="w-4 h-4" />
                      <span>{isForex ? 'ธนาคารกลาง & ปัจจัยหลัก' : 'รายได้ & ผลิตภัณฑ์หลัก'}</span>
                    </div>
                    <p className="text-[13px] text-[var(--kairo-ink-secondary)] font-medium leading-relaxed">
                      {companyProfile.productsThai}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-[#008531]">
                      <Compass className="w-4 h-4" />
                      <span>ทิศทาง & กลยุทธ์</span>
                    </div>
                    <p className="text-[13px] text-[var(--kairo-ink)] font-semibold leading-relaxed">
                      {companyProfile.strategyThai}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--kairo-ink-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
                <span>กำลังโหลดโปรไฟล์จริง...</span>
              </div>
            )}
          </section>

            </div>

            <div className="lg:col-span-6 space-y-5 min-w-0">
            {/* 5A. Institutional & Guru Ownership Card */}
            <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-[#EEF2FF] text-[#6366F1] flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-[var(--kairo-ink)] truncate">
                    {isForex ? 'โครงสร้างตลาดฟอเร็กซ์' : 'สถาบัน & กูรูระดับโลก (13F)'}
                  </h3>
                  {holders && (
                    <p className="text-[11px] text-[var(--kairo-ink-muted)] font-semibold truncate">
                      {holders.sourceLabel}
                    </p>
                  )}
                </div>
              </div>

              {holders ? (
                <div className="space-y-4">
                  {/* Donut + Summary */}
                  {!isForex && holders.institutionalPct ? (
                    <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3.5 flex items-center gap-4">
                      <InstitutionalDonutSVG pctString={holders.institutionalPct} />
                      <div className="space-y-1 min-w-0">
                        <div className="text-xs font-bold text-[var(--kairo-ink-muted)]">ถือโดยสถาบัน</div>
                        <div className="text-lg font-black text-[var(--kairo-ink)] tabular-nums">
                          {holders.institutionalPct}
                        </div>
                        {holders.totalHoldingsValue && (
                          <div className="text-xs font-semibold text-[#6366F1] truncate">
                            มูลค่า {holders.totalHoldingsValue}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--kairo-ink-secondary)] leading-relaxed bg-[var(--kairo-surface-recessed)] rounded-2xl p-3.5 border border-[var(--kairo-border)]">
                      {holders.note}
                    </p>
                  )}

                  {/* Top Gurus Badges */}
                  {holders.gurus.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#B45309]">
                        <Award className="w-4 h-4 text-[#F59E0B]" />
                        <span>กูรูที่ถืออยู่ ({holders.gurus.length})</span>
                      </div>
                      <div className="space-y-2">
                        {holders.gurus.slice(0, 4).map((g, idx) => (
                          <div
                            key={idx}
                            className="rounded-2xl bg-[#FFFDF5] border border-[#FDE68A] px-3.5 py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-[var(--kairo-ink)] truncate">
                                {g.guruAlias || g.ownerName}
                              </div>
                              <div className="text-[11px] font-semibold text-[var(--kairo-ink-muted)]">
                                {g.sharesHeld} หุ้น • {g.date}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-xs font-black text-[var(--kairo-ink)] tabular-nums">
                                {g.marketValue}
                              </div>
                              <div
                                className={`inline-flex items-center gap-0.5 text-[11px] font-extrabold ${
                                  g.changeDirection === 'UP'
                                    ? 'text-[#009939]'
                                    : g.changeDirection === 'DOWN'
                                    ? 'text-[#E11D48]'
                                    : 'text-[var(--kairo-ink-muted)]'
                                }`}
                              >
                                {g.changeDirection === 'UP' && <TrendingUp className="w-3 h-3" />}
                                {g.changeDirection === 'DOWN' && (
                                  <TrendingDown className="w-3 h-3" />
                                )}
                                <span>{g.sharesChangePct}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Expandable Full Institutional Table */}
                  {holders.topInstitutions.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowAllInstitutions((v) => !v)}
                        className="w-full py-2 px-3 rounded-2xl bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] flex items-center justify-between text-xs font-extrabold text-[var(--kairo-ink-secondary)] transition cursor-pointer"
                      >
                        <span>สถาบันรายใหญ่ ({holders.topInstitutions.length})</span>
                        <ChevronDown
                          className={`w-4 h-4 transition-transform ${
                            showAllInstitutions ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <AnimatePresence initial={false}>
                        {showAllInstitutions && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-2 divide-y divide-[var(--kairo-border)] max-h-56 overflow-y-auto">
                              {holders.topInstitutions.map((h, i) => (
                                <div
                                  key={i}
                                  className="py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-bold text-[var(--kairo-ink)] truncate">
                                    {h.ownerName}
                                  </span>
                                  <span className="font-black text-[var(--kairo-ink)] shrink-0 tabular-nums">
                                    {h.marketValue}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-6 flex items-center justify-center">
                  <Loader2 className="w-4 h-4 animate-spin text-[#6366F1]" />
                </div>
              )}
            </section>

            {/* 5B. Redesigned Interactive Dividend & Passive Income Calculator (Non-Forex) */}
            {!isForex && (
              <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-4">
                {/* Header */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-2xl bg-[#E8FBF0] text-[#009939] flex items-center justify-center shrink-0">
                      <Coins className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-black text-[var(--kairo-ink)] truncate">
                        คำนวณเงินปันผล (XD)
                      </h3>
                      {dividendReport && (
                        <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)] truncate">
                          {dividendReport.paysDividend
                            ? dividendReport.frequencyThai
                            : 'สินทรัพย์นี้ไม่จ่ายเงินปันผลเป็นเงินสด'}
                        </p>
                      )}
                    </div>
                  </div>
                  {dividendReport?.paysDividend && dividendReport.divYieldPct !== null && (
                    <span className="text-xs sm:text-sm font-black px-3 py-1 rounded-full bg-[#E8FBF0] text-[#009939] tabular-nums shrink-0">
                      Yield {dividendReport.divYieldPct}%
                    </span>
                  )}
                </div>

                {!dividendReport ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-[var(--kairo-ink-muted)]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#00B843]" />
                    <span>กำลังโหลดข้อมูลปันผลจริง...</span>
                  </div>
                ) : !dividendReport.paysDividend ? (
                  <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 text-[13px] font-semibold text-[var(--kairo-ink-muted)] leading-relaxed">
                    {displaySymbol} เน้นนำกำไรกลับไปลงทุนเพื่อการเติบโตของราคา (Growth) จึงไม่มีการจ่ายปันผลเป็นเงินสด
                  </div>
                ) : (() => {
                  const rawInput = Math.max(0, parseFloat(divCalcInput) || 0);
                  const dps = dividendReport.annualDividendPerShare ?? 0;
                  const yieldPct = dividendReport.divYieldPct ?? (liveMainPrice > 0 ? (dps / liveMainPrice) * 100 : 0);
                  const taxRate = asset.currency === 'USD' ? 0.15 : 0.1;
                  const taxMult = divIncludeTax ? 1 - taxRate : 1;
                  const thbPerUnit = asset.currency === 'USD' ? Math.max(1, fxRate) : 1;
                  const dpsNetTHB = dps * thbPerUnit * taxMult;
                  const payoutsPerYear = Math.max(1, dividendReport.payoutsPerYear || 4);

                  // Compute shares, invested THB, and annual net dividend across 3 modes
                  let calcShares = 0;
                  let calcInvestTHB = 0;
                  let calcAnnualNetTHB = 0;

                  if (divCalcMode === 'BUDGET_THB') {
                    calcInvestTHB = rawInput;
                    calcShares = liveMainPrice > 0 ? (rawInput / thbPerUnit) / liveMainPrice : 0;
                    calcAnnualNetTHB = calcShares * dpsNetTHB;
                  } else if (divCalcMode === 'SHARES') {
                    calcShares = rawInput;
                    calcInvestTHB = rawInput * liveMainPrice * thbPerUnit;
                    calcAnnualNetTHB = calcShares * dpsNetTHB;
                  } else {
                    // TARGET_MONTHLY: user wants X THB/month passive income
                    calcAnnualNetTHB = rawInput * 12;
                    calcShares = dpsNetTHB > 0 ? calcAnnualNetTHB / dpsNetTHB : 0;
                    calcInvestTHB = calcShares * liveMainPrice * thbPerUnit;
                  }

                  const calcMonthlyNetTHB = calcAnnualNetTHB / 12;
                  const calcPerPayoutTHB = calcAnnualNetTHB / payoutsPerYear;
                  const netYieldPct = yieldPct * taxMult;

                  // 5-Year DRIP Compounding Preview (reinvesting net dividends annually)
                  const dripRate = Math.max(0.002, netYieldPct / 100);
                  const dripYears = [1, 2, 3, 4, 5].map((yr) => {
                    const mult = Math.pow(1 + dripRate, yr - 1);
                    return {
                      yr,
                      annualTHB: calcAnnualNetTHB * mult,
                    };
                  });
                  const maxDrip = Math.max(1, ...dripYears.map((d) => d.annualTHB));

                  const cutoffSec =
                    divHistoryRange === '1Y'
                      ? Date.now() / 1000 - 365 * 86400
                      : divHistoryRange === '3Y'
                      ? Date.now() / 1000 - 3 * 365 * 86400
                      : divHistoryRange === '5Y'
                      ? Date.now() / 1000 - 5 * 365 * 86400
                      : 0;
                  const histFiltered = dividendReport.history.filter(
                    (h) => h.exDateTs >= cutoffSec
                  );

                  const quickPresets =
                    divCalcMode === 'BUDGET_THB'
                      ? [
                          { label: '฿10k', val: 10000 },
                          { label: '฿50k', val: 50000 },
                          { label: '฿100k', val: 100000 },
                          { label: '฿500k', val: 500000 },
                          { label: '฿1M', val: 1000000 },
                        ]
                      : divCalcMode === 'SHARES'
                      ? [
                          { label: '10 หุ้น', val: 10 },
                          { label: '50 หุ้น', val: 50 },
                          { label: '100 หุ้น', val: 100 },
                          { label: '500 หุ้น', val: 500 },
                        ]
                      : [
                          { label: '฿1k/ด.', val: 1000 },
                          { label: '฿3k/ด.', val: 3000 },
                          { label: '฿5k/ด.', val: 5000 },
                          { label: '฿10k/ด.', val: 10000 },
                        ];

                  const payoutHealth =
                    dividendReport.payoutRatioPct === null
                      ? null
                      : dividendReport.payoutRatioPct <= 60
                      ? { label: 'ปลอดภัย', color: 'text-[#009939]' }
                      : dividendReport.payoutRatioPct <= 85
                      ? { label: 'ปานกลาง', color: 'text-[#D97706]' }
                      : { label: 'จ่ายสูง', color: 'text-[#E11D48]' };

                  return (
                    <div className="space-y-4">
                      {/* 3 Clean Summary Metrics */}
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-2.5 text-center">
                          <div className="text-[10px] font-bold text-[#008531]">ปันผล/หุ้นต่อปี</div>
                          <div className="text-xs sm:text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                            {dividendReport.annualDividendPerShare !== null
                              ? formatCurrency(dividendReport.annualDividendPerShare, asset.currency, 2, 3)
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-2.5 text-center">
                          <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">Payout Ratio</div>
                          <div className="text-xs sm:text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                            {dividendReport.payoutRatioPct !== null
                              ? `${dividendReport.payoutRatioPct}%`
                              : '—'}
                          </div>
                          {payoutHealth && (
                            <div className={`text-[9.5px] font-extrabold ${payoutHealth.color}`}>
                              {payoutHealth.label}
                            </div>
                          )}
                        </div>
                        <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-2.5 text-center">
                          <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">จ่ายล่าสุด (XD)</div>
                          <div className="text-xs sm:text-sm font-black text-[#009939] mt-0.5 tabular-nums">
                            {dividendReport.lastAmount !== null
                              ? formatCurrency(dividendReport.lastAmount, asset.currency, 2, 3)
                              : '—'}
                          </div>
                        </div>
                      </div>

                      {/* Always-Visible Interactive Dividend Calculator */}
                      <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-3">
                        {/* 3-Mode Selector + Tax Toggle */}
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="inline-flex bg-[var(--kairo-surface)] rounded-full p-0.5 border border-[var(--kairo-border)]">
                            <button
                              type="button"
                              onClick={() => {
                                setDivCalcMode('BUDGET_THB');
                                setDivCalcInput('100000');
                              }}
                              className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                                divCalcMode === 'BUDGET_THB'
                                  ? 'bg-[#111111] text-white'
                                  : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                              }`}
                            >
                              ใส่เงิน (฿)
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDivCalcMode('SHARES');
                                setDivCalcInput(holding ? String(Math.max(1, Math.round(holding.shares))) : '100');
                              }}
                              className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                                divCalcMode === 'SHARES'
                                  ? 'bg-[#111111] text-white'
                                  : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                              }`}
                            >
                              จำนวนหุ้น
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDivCalcMode('TARGET_MONTHLY');
                                setDivCalcInput('3000');
                              }}
                              className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer ${
                                divCalcMode === 'TARGET_MONTHLY'
                                  ? 'bg-[var(--kairo-accent)] text-white'
                                  : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                              }`}
                            >
                              ตั้งเป้า/เดือน
                            </button>
                          </div>

                          <label className="inline-flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--kairo-ink-muted)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={divIncludeTax}
                              onChange={(e) => setDivIncludeTax(e.target.checked)}
                              className="accent-[#00C853] rounded"
                            />
                            <span>หักภาษี {asset.currency === 'USD' ? '15%' : '10%'}</span>
                          </label>
                        </div>

                        {/* Quick Chips + Input */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {quickPresets.map((p) => (
                            <button
                              key={p.val}
                              type="button"
                              onClick={() => setDivCalcInput(String(p.val))}
                              className={`px-2.5 py-1 rounded-full text-[10.5px] font-extrabold transition cursor-pointer tabular-nums ${
                                Number(divCalcInput) === p.val
                                  ? 'bg-[#111111] text-white'
                                  : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                          {holding && holding.shares > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDivCalcMode('SHARES');
                                setDivCalcInput(String(Number(holding.shares.toFixed(4))));
                              }}
                              className="px-2.5 py-1 rounded-full text-[10.5px] font-extrabold bg-[#E8FBF0] text-[#009939] cursor-pointer"
                            >
                              ใช้พอร์ตฉัน ({formatShares(holding.shares)})
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2 bg-[var(--kairo-surface)] rounded-2xl border border-[var(--kairo-border)] px-3.5 py-2">
                          <span className="text-xs font-black text-[var(--kairo-ink-muted)] shrink-0">
                            {divCalcMode === 'BUDGET_THB'
                              ? 'งบลงทุน ฿'
                              : divCalcMode === 'SHARES'
                              ? 'ถืออยู่'
                              : 'เป้าปันผล ฿'}
                          </span>
                          <input
                            type="number"
                            min="0"
                            value={divCalcInput}
                            onChange={(e) => setDivCalcInput(e.target.value)}
                            className="w-full bg-transparent text-sm font-black text-[var(--kairo-ink)] tabular-nums focus:outline-none"
                          />
                          <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)] shrink-0">
                            {divCalcMode === 'SHARES'
                              ? 'หุ้น'
                              : divCalcMode === 'TARGET_MONTHLY'
                              ? '/ เดือน'
                              : 'บาท'}
                          </span>
                        </div>

                        {/* Result Highlight Cards */}
                        {divCalcMode === 'TARGET_MONTHLY' ? (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-3">
                              <div className="text-[10px] font-bold text-[#008531]">
                                ต้องใช้เงินลงทุนประมาณ
                              </div>
                              <div className="text-base font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                                ฿{Math.round(calcInvestTHB).toLocaleString()}
                              </div>
                              <div className="text-[10px] font-bold text-[#008531] mt-0.5 tabular-nums">
                                ≈ {formatShares(calcShares)} หุ้น
                              </div>
                            </div>
                            <div className="rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-3">
                              <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">
                                ปันผลสุทธิรวมต่อปี
                              </div>
                              <div className="text-base font-black text-[#009939] mt-0.5 tabular-nums">
                                ฿{Math.round(calcAnnualNetTHB).toLocaleString()}
                              </div>
                              <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)] mt-0.5 tabular-nums">
                                Yield สุทธิ {netYieldPct.toFixed(2)}%
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-3 gap-2">
                            <div className="rounded-2xl bg-[#0F9670]/10 border border-[#0F9670]/28 p-2.5">
                              <div className="text-[10px] font-bold text-[#008531]">รับสุทธิ / ปี</div>
                              <div className="text-sm font-black text-[#009939] mt-0.5 tabular-nums">
                                ฿{Math.round(calcAnnualNetTHB).toLocaleString()}
                              </div>
                              <div className="text-[9.5px] font-bold text-[#008531] tabular-nums">
                                {netYieldPct.toFixed(2)}% สุทธิ
                              </div>
                            </div>
                            <div className="rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-2.5">
                              <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">เฉลี่ย / เดือน</div>
                              <div className="text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                                ฿{Math.round(calcMonthlyNetTHB).toLocaleString()}
                              </div>
                              <div className="text-[9.5px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                                {formatShares(calcShares)} หุ้น
                              </div>
                            </div>
                            <div className="rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-2.5">
                              <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">
                                ต่อรอบ XD ({payoutsPerYear}x)
                              </div>
                              <div className="text-sm font-black text-[var(--kairo-ink)] mt-0.5 tabular-nums">
                                ฿{Math.round(calcPerPayoutTHB).toLocaleString()}
                              </div>
                              <div className="text-[9.5px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
                                มูลค่า ฿{Math.round(calcInvestTHB).toLocaleString()}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* 5-Year DRIP Compounding Mini Visual Bar Chart */}
                        {calcAnnualNetTHB > 0 && (
                          <div className="pt-2 border-t border-[var(--kairo-border)] space-y-1.5">
                            <div className="flex items-center justify-between text-[10.5px]">
                              <span className="font-bold text-[var(--kairo-ink-muted)]">
                                พลังทบต้นปันผล 5 ปี (DRIP)
                              </span>
                              <span className="font-extrabold text-[#009939] tabular-nums">
                                ปีที่ 5 ≈ ฿{Math.round(dripYears[4].annualTHB).toLocaleString()}/ปี
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1.5 items-end h-12 pt-1">
                              {dripYears.map((d, i) => {
                                const hPct = Math.max(28, Math.round((d.annualTHB / maxDrip) * 100));
                                return (
                                  <div
                                    key={d.yr}
                                    className="flex flex-col items-center gap-0.5 h-full justify-end"
                                  >
                                    <motion.div
                                      initial={{ height: 0 }}
                                      animate={{ height: `${hPct}%` }}
                                      transition={{ type: 'spring', stiffness: 260, damping: 24, delay: i * 0.05 }}
                                      className="w-full rounded-t-lg"
                                      style={{
                                        backgroundColor: i === 4 ? '#00C853' : '#5DF591',
                                        opacity: 0.55 + i * 0.11,
                                      }}
                                    />
                                    <span className="text-[9px] font-bold text-[var(--kairo-ink-muted)]">
                                      ปี {d.yr}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Historical Dividend Bar Chart */}
                      {dividendReport.history.length > 0 && (
                        <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3">
                          <DividendBarChartSVG
                            history={dividendReport.history}
                            currency={asset.currency}
                          />
                        </div>
                      )}

                      {/* Collapsible Raw XD History Table */}
                      {dividendReport.history.length > 0 && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowDivTools((v) => !v)}
                            className="w-full py-2 px-3 rounded-2xl bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] flex items-center justify-between text-xs font-extrabold text-[var(--kairo-ink-secondary)] transition cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5 text-[#00B843]" />
                              <span>ประวัติวันขึ้น XD ย้อนหลัง ({dividendReport.history.length} รอบ)</span>
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform ${
                                showDivTools ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          <AnimatePresence initial={false}>
                            {showDivTools && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                className="overflow-hidden"
                              >
                                <div className="mt-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="font-bold text-[var(--kairo-ink-muted)]">ช่วงเวลาย้อนหลัง</span>
                                    <div className="flex gap-1">
                                      {(['1Y', '3Y', '5Y', 'ALL'] as const).map((r) => (
                                        <button
                                          key={r}
                                          type="button"
                                          onClick={() => setDivHistoryRange(r)}
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                                            divHistoryRange === r
                                              ? 'bg-[#111111] text-white'
                                              : 'bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)]'
                                          }`}
                                        >
                                          {r}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="divide-y divide-[var(--kairo-border)] max-h-36 overflow-y-auto text-xs">
                                    {histFiltered.slice(0, 12).map((row) => (
                                      <div
                                        key={row.exDate}
                                        className="py-1.5 flex justify-between tabular-nums"
                                      >
                                        <span className="text-[var(--kairo-ink-muted)]">XD {row.exDate}</span>
                                        <span className="font-extrabold text-[#009939]">
                                          {formatCurrency(row.amount, asset.currency, 2, 4)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>
            )}
            </div>
          </motion.div>
        )}

        {detailBentoTab === 'NEWS' && (
          <motion.div
            key="bento-news"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="space-y-5"
          >
            {/* Visual Real-Time News & Sentiment Cockpit */}
            <section className="rounded-3xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] p-5 sm:p-6 shadow-[0_2px_16px_rgba(17,17,17,0.025)] space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-[#E8FBF0] flex items-center justify-center text-[#009939] shrink-0">
                    <Newspaper className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-black text-[var(--kairo-ink)]">
                      ข่าวล่าสุด & กระแสตลาด (อัปเดตสด)
                    </h2>
                    <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)]">
                      {newsSentimentStats.total > 0
                        ? `วิเคราะห์พาดหัวจริง ${newsSentimentStats.total} ข่าวล่าสุด • คลิกแถบสีเพื่อกรองข่าว`
                        : 'กำลังดึงข่าวล่าสุดของสินทรัพย์นี้'}
                    </p>
                  </div>
                </div>

                {hasEnglishNews && (
                  <button
                    type="button"
                    onClick={handleToggleTranslateNews}
                    disabled={translatingNews}
                    title={translateNews ? 'แสดงข่าวภาษาต้นฉบับ (EN)' : 'แปลพาดหัวข่าวเป็นภาษาไทย'}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-extrabold border transition cursor-pointer ${
                      translateNews
                        ? 'bg-[#111111] text-[#5DF591] border-[#111111]'
                        : 'bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] text-[var(--kairo-ink)] border-[#E2E7EE]'
                    }`}
                  >
                    {translatingNews ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Languages className="w-3.5 h-3.5" />
                    )}
                    <span>{translateNews ? 'แปลไทยอัตโนมัติ' : 'แปลข่าวเป็นไทย'}</span>
                  </button>
                )}
              </div>

              {/* Interactive Stacked Sentiment Meter + Clickable Filter Chips */}
              {newsSentimentStats.total > 0 && (
                <div className="rounded-2xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 space-y-3">
                  <div className="h-3 w-full rounded-full overflow-hidden flex bg-[#E2E8F0]">
                    {newsSentimentStats.posPct > 0 && (
                      <button
                        type="button"
                        onClick={() => setNewsFilter((f) => (f === 'POSITIVE' ? 'ALL' : 'POSITIVE'))}
                        title={`ข่าวเชิงบวก ${newsSentimentStats.pos} ข่าว`}
                        className="h-full bg-[#00C853] hover:opacity-90 transition cursor-pointer"
                        style={{ width: `${newsSentimentStats.posPct}%` }}
                      />
                    )}
                    {newsSentimentStats.neuPct > 0 && (
                      <button
                        type="button"
                        onClick={() => setNewsFilter((f) => (f === 'NEUTRAL' ? 'ALL' : 'NEUTRAL'))}
                        title={`ข่าวเป็นกลาง ${newsSentimentStats.neu} ข่าว`}
                        className="h-full bg-[#94A3B8] hover:opacity-90 transition cursor-pointer"
                        style={{ width: `${newsSentimentStats.neuPct}%` }}
                      />
                    )}
                    {newsSentimentStats.negPct > 0 && (
                      <button
                        type="button"
                        onClick={() => setNewsFilter((f) => (f === 'NEGATIVE' ? 'ALL' : 'NEGATIVE'))}
                        title={`ข่าวเชิงลบ ${newsSentimentStats.neg} ข่าว`}
                        className="h-full bg-[#EB3B5A] hover:opacity-90 transition cursor-pointer"
                        style={{ width: `${newsSentimentStats.negPct}%` }}
                      />
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {(
                      [
                        { id: 'ALL' as const, label: `ทั้งหมด (${newsSentimentStats.total})`, dot: 'bg-[#111111]' },
                        { id: 'POSITIVE' as const, label: `เชิงบวก ${newsSentimentStats.posPct}% (${newsSentimentStats.pos})`, dot: 'bg-[#00C853]' },
                        { id: 'NEUTRAL' as const, label: `เป็นกลาง ${newsSentimentStats.neuPct}% (${newsSentimentStats.neu})`, dot: 'bg-[#94A3B8]' },
                        { id: 'NEGATIVE' as const, label: `เชิงลบ ${newsSentimentStats.negPct}% (${newsSentimentStats.neg})`, dot: 'bg-[#EB3B5A]' },
                      ]
                    ).map((pill) => {
                      const active = newsFilter === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => setNewsFilter(pill.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border transition cursor-pointer tabular-nums ${
                            active
                              ? 'bg-[#111111] text-white border-[#111111]'
                              : 'bg-[var(--kairo-surface)] text-[var(--kairo-ink-secondary)] border-[var(--kairo-border)] hover:border-[#CBD5E1]'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full ${pill.dot}`} />
                          <span>{pill.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {loadingDetail && news.length === 0 ? (
                <div className="py-10 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[#00B843]" />
                </div>
              ) : filteredNews.length === 0 ? (
                <div className="py-8 text-center text-xs font-bold text-[#94A3B8]">
                  ยังไม่มีข่าวในหมวดที่เลือก
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {visibleNews.map((item) => {
                      const sentDot =
                        item.sentiment === 'POSITIVE'
                          ? 'bg-[#00C853]'
                          : item.sentiment === 'NEGATIVE'
                          ? 'bg-[#EB3B5A]'
                          : 'bg-[#CBD5E1]';
                      const sentTitle =
                        item.sentiment === 'POSITIVE'
                          ? 'ข่าวเชิงบวก'
                          : item.sentiment === 'NEGATIVE'
                          ? 'ข่าวเชิงลบ'
                          : 'ข่าวเป็นกลาง';
                      const thTitle = translateNews ? translatedTitles[item.id] : null;

                      return (
                        <a
                          key={item.id}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-2xl bg-[var(--kairo-surface-recessed)] hover:bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-4 transition group flex flex-col justify-between gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                title={sentTitle}
                                className={`w-2 h-2 rounded-full shrink-0 ${sentDot}`}
                              />
                              <span className="font-bold text-[var(--kairo-ink-secondary)] truncate">{item.source}</span>
                            </div>
                            <span className="text-[#009939] font-bold shrink-0">
                              {formatRelativeThaiTime(item.publishedMs)}
                            </span>
                          </div>
                          <div className="text-[13px] font-bold text-[var(--kairo-ink)] group-hover:text-[#008531] leading-snug flex items-start justify-between gap-2">
                            <div>
                              <span>{thTitle || item.title}</span>
                              {thTitle && thTitle !== item.title && (
                                <div className="text-[11px] font-normal text-[#94A3B8] mt-1">
                                  {item.title}
                                </div>
                              )}
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 text-[#94A3B8] shrink-0 mt-0.5" />
                          </div>
                        </a>
                      );
                    })}
                  </div>

                  {filteredNews.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setNewsExpanded((v) => !v)}
                      className="w-full py-2.5 rounded-2xl bg-[var(--kairo-surface-recessed)] hover:bg-[#EAEFF5] text-xs font-extrabold text-[var(--kairo-ink)] transition cursor-pointer flex items-center justify-center gap-1"
                    >
                      <span>{newsExpanded ? 'ย่อลง' : `ดูข่าวเพิ่มเติม (+${filteredNews.length - 6})`}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          newsExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  )}
                </>
              )}
            </section>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
