import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  TrendingUp,
  ArrowLeftRight,
  CheckCircle2,
  Bell,
  Wallet,
  Scale,
  Search,
  X,
  Loader2,
  Sun,
  Moon,
  SlidersHorizontal,
  Settings,
  ArrowUp,
  WifiOff,
  Sparkles,
  ChevronDown,
} from 'lucide-react';
import { getAIProviderDisplay } from './utils/themeTokens';
import { getEdgeAiState, subscribeEdgeAiState } from './engine/embeddedEdgeAi';
import { KAIRO_SPRING_SNAPPY } from './utils/motion';
import { DEFAULT_USD_THB_RATE } from './data/stocks';
import { APP_VERSION, DEFAULT_RELEASE_FEED_URL, compareSemver } from './data/appVersion';
import {
  AlertConditionType,
  AlertNotificationItem,
  AlertRule,
  AssetCategory,
  FXCurrencyCode,
  FXTimingAnalysis,
  MarketClockStatus,
  MarketPulseItem,
  PortfolioTrade,
  RawCandle,
  SectorFilter,
  SessionState,
  SignalAction,
  TrendingFilter,
  UniverseAssetItem,
  UserGuidePrefs,
} from './types';
import { FX_CURRENCY_METAS, analyzeFXTiming } from './utils/technicalAnalysis';
import { computePortfolioSummary } from './utils/portfolioEngine';
import { AssetLogoAvatar, SignalScannerView } from './components/SignalScannerView';
import { LiveMarketTape } from './components/LiveMarketTape';
import type { QuantScreenerFilterId } from './utils/quantScreener';
import type { EconomicCalendarEvent } from './engine/economicCalendar';
import {
  AlertCenterDrawer,
  CreateAssetAlertModal,
  CreateFXAlertModal,
} from './components/AlertCenterModal';
import { AppUpdateModal } from './components/AppUpdateModal';
import {
  StartupSplashScreen,
  type StartupChecklistState,
} from './components/StartupSplashScreen';
import { formatAssetPrice, formatAssetSymbol, formatPercent } from './utils/format';
import { apiFetch } from './engine/apiFetch';
import { loadBootSnapshot, saveBootSnapshot } from './engine/bootCacheStore';
import { triggerSoftHaptic } from './utils/haptics';

const preloadFXView = () => import('./components/FXTimingView');
const preloadPortfolioView = () => import('./components/PortfolioView');
const preloadToolsView = () => import('./components/ToolsView');
const preloadStockDetail = () => import('./components/StockDetailSheet');
const preloadSettingsModal = () => import('./components/AppSettingsModal');
const preloadCommandPalette = () => import('./components/CommandPaletteModal');

const FXTimingView = React.lazy(() =>
  preloadFXView().then((m) => ({ default: m.FXTimingView }))
);
const PortfolioView = React.lazy(() =>
  preloadPortfolioView().then((m) => ({ default: m.PortfolioView }))
);
const ToolsView = React.lazy(() =>
  preloadToolsView().then((m) => ({ default: m.ToolsView }))
);
const StockDetailSheet = React.lazy(() =>
  preloadStockDetail().then((m) => ({ default: m.StockDetailSheet }))
);
const AppSettingsModal = React.lazy(() =>
  preloadSettingsModal().then((m) => ({ default: m.AppSettingsModal }))
);
const CommandPaletteModal = React.lazy(() =>
  preloadCommandPalette().then((m) => ({ default: m.CommandPaletteModal }))
);
import {
  type AppRuntimeSettings,
  type RecentAssetEntry,
  type SyncedBundleData,
  applyAppSettingsToDocument,
  loadAppSettings,
  loadRecentAssets,
  recordRecentAsset,
  saveAppSettings,
} from './engine/appSettingsStore';
import {
  loadLocalPrefsSync,
  loadPrefsFromIdb,
  pickNewestPrefs,
  saveLocalPrefsSync,
  savePrefsToIdb,
} from './engine/localPrefsStore';

type GuideTab = 'STOCKS' | 'PORTFOLIO' | 'TOOLS' | 'FX';

interface ApiMultiFXItem {
  code: FXCurrencyCode;
  unit: number;
  priceTHB: number;
  changePercent: number;
  session: SessionState;
  candles: RawCandle[];
}

function playGentleAlertChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore audio block
  }
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<GuideTab>(() => {
    try {
      const saved = localStorage.getItem('dime_active_tab_v1') as GuideTab | null;
      if (saved && ['STOCKS', 'PORTFOLIO', 'TOOLS', 'FX'].includes(saved)) return saved;
    } catch {}
    return 'STOCKS';
  });
  const [selectedFXCode, setSelectedFXCode] = useState<FXCurrencyCode>(() => {
    try {
      const saved = localStorage.getItem('dime_selected_fx_v1') as FXCurrencyCode | null;
      if (saved) return saved;
    } catch {}
    return 'USD';
  });
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('kairo_theme_mode') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    const isDark = themeMode === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.dataset.theme = themeMode;
    try {
      localStorage.setItem('kairo_theme_mode', themeMode);
    } catch {}
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#0B111C' : '#EEF2F7');
    const metaApple = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (metaApple) metaApple.setAttribute('content', isDark ? 'black-translucent' : 'default');
    window.kairoDesktop?.setTheme?.(themeMode).catch(() => {});
  }, [themeMode]);

  // Universe Query Filters
  const [query, setQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'WATCHLIST' | AssetCategory>('ALL');
  const [trendingFilter, setTrendingFilter] = useState<TrendingFilter>('NONE');
  const [sectorFilter, setSectorFilter] = useState<SectorFilter>('ALL');
  const [signalFilter, setSignalFilter] = useState<'ALL' | SignalAction>('ALL');
  const [quantFilters, setQuantFilters] = useState<QuantScreenerFilterId[]>([]);
  const [openOnly, setOpenOnly] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<string>('POPULAR');
  const [showFilterDrawer, setShowFilterDrawer] = useState<boolean>(false);
  const [page, setPage] = useState<number>(1);

  // Live Server Data
  const [items, setItems] = useState<UniverseAssetItem[]>([]);
  const [clocks, setClocks] = useState<MarketClockStatus[]>([]);
  const [marketPulse, setMarketPulse] = useState<MarketPulseItem[]>([]);
  const [feedLatencyMs, setFeedLatencyMs] = useState<number | null>(null);
  const [economicEvents, setEconomicEvents] = useState<EconomicCalendarEvent[]>([]);
  const [counts, setCounts] = useState<{ entry: number; wait: number; exit: number }>({
    entry: 0,
    wait: 0,
    exit: 0,
  });
  const [categoryTotals, setCategoryTotals] = useState<Record<string, number>>({});
  const [filteredTotal, setFilteredTotal] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [fxMap, setFxMap] = useState<Partial<Record<FXCurrencyCode, FXTimingAnalysis>>>({});
  const [usdThbRate, setUsdThbRate] = useState<number>(DEFAULT_USD_THB_RATE);
  const [loadingMarket, setLoadingMarket] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  // User Preferences & Alerts (Triple-layer persistent: localStorage + IndexedDB + Server Disk DB)
  const [prefs, setPrefs] = useState<UserGuidePrefs>(() => loadLocalPrefsSync());
  const prefsHydratedRef = useRef<boolean>(false);

  const updatePrefs = useCallback(
    (updater: (prev: UserGuidePrefs) => UserGuidePrefs) => {
      setPrefs((prev) => ({
        ...updater(prev),
        updatedAt: Date.now(),
      }));
    },
    []
  );

  // Stable refs for data that fetchUniverse needs but should NOT trigger re-creation
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const [selectedAsset, setSelectedAsset] = useState<UniverseAssetItem | null>(null);
  const selectedAssetRef = useRef<UniverseAssetItem | null>(null);
  selectedAssetRef.current = selectedAsset;
  const inspectedAssetIdRef = useRef<string | null>(null);
  const [showAlertCenter, setShowAlertCenter] = useState<boolean>(false);
  const [showUpdateModal, setShowUpdateModal] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'GENERAL' | 'AI' | 'SYNC'>('GENERAL');
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);
  const [activePreset, setActivePreset] = useState<
    'AI_BUY' | 'HIGH_DIV' | 'MOMENTUM' | 'SAFE_HAVEN' | 'NEAR_XD' | null
  >(null);
  const [appSettings, setAppSettings] = useState<AppRuntimeSettings>(() => loadAppSettings());
  const appSettingsRef = useRef<AppRuntimeSettings>(appSettings);
  appSettingsRef.current = appSettings;
  const [recentAssets, setRecentAssets] = useState<RecentAssetEntry[]>(() => loadRecentAssets());
  const [hasAppUpdate, setHasAppUpdate] = useState<boolean>(false);
  const [assetAlertModal, setAssetAlertModal] = useState<UniverseAssetItem | null>(null);
  const [fxAlertModal, setFxAlertModal] = useState<FXTimingAnalysis | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);

  useEffect(() => {
    applyAppSettingsToDocument(appSettings);
    saveAppSettings(appSettings);
  }, [appSettings]);

  const handleUpdateAppSettings = useCallback((patch: Partial<AppRuntimeSettings>) => {
    setAppSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Portfolio Trades Database & Live Map
  const [trades, setTrades] = useState<PortfolioTrade[]>([]);
  const tradesRef = useRef<PortfolioTrade[]>([]);
  tradesRef.current = trades;
  const [liveAssetMap, setLiveAssetMap] = useState<Record<string, UniverseAssetItem>>({});

  // Startup Readiness Gate (real step-by-step initialization before entering app)
  const [startupChecks, setStartupChecks] = useState<StartupChecklistState>({
    prefsReady: false,
    tradesReady: false,
    fxReady: false,
    universeReady: false,
    fontsReady: false,
  });
  const [bootScreenDismissed, setBootScreenDismissed] = useState<boolean>(false);
  const [slowNetworkBoot, setSlowNetworkBoot] = useState<boolean>(false);

  const allStartupReady =
    startupChecks.prefsReady &&
    startupChecks.tradesReady &&
    startupChecks.fxReady &&
    startupChecks.universeReady &&
    startupChecks.fontsReady;

  useEffect(() => {
    let active = true;
    const finishFonts = () => {
      if (active) setStartupChecks((s) => (s.fontsReady ? s : { ...s, fontsReady: true }));
    };
    const fontTimeout = setTimeout(finishFonts, 1100);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(finishFonts).catch(finishFonts);
    } else {
      finishFonts();
    }
    const slowTimer = setTimeout(() => {
      if (active) setSlowNetworkBoot(true);
    }, 5500);
    const hardSafetyTimer = setTimeout(() => {
      if (active) setBootScreenDismissed(true);
    }, 15000);
    return () => {
      active = false;
      clearTimeout(fontTimeout);
      clearTimeout(slowTimer);
      clearTimeout(hardSafetyTimer);
    };
  }, []);

  useEffect(() => {
    if (!allStartupReady || bootScreenDismissed) return;
    const t = setTimeout(() => setBootScreenDismissed(true), 420);
    return () => clearTimeout(t);
  }, [allStartupReady, bootScreenDismissed]);

  useEffect(() => {
    // Purge legacy pre-Kairo-Core AI plan caches once so no stale old plans linger
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && /^(dime_ai_plan|kairo_ai_plan_lock|kairo_mtf_plan)/i.test(k)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) localStorage.removeItem(k);
    } catch {}
  }, []);

  useEffect(() => {
    apiFetch('/api/portfolio/trades')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (Array.isArray(json?.trades)) setTrades(json.trades);
      })
      .catch(() => {})
      .finally(() => {
        setStartupChecks((s) => (s.tradesReady ? s : { ...s, tradesReady: true }));
      });
  }, []);

  // Best-effort real economic calendar prefetch for News Risk Shield
  useEffect(() => {
    let active = true;
    apiFetch('/api/universe/economic-calendar')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && Array.isArray(json?.events)) {
          setEconomicEvents(json.events);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Track previous signal actions on watchlist to detect newly-entered Buy Zones!
  const prevWatchSignalsRef = useRef<Record<string, SignalAction>>({});

  // Persist active tab & selected FX code
  useEffect(() => {
    try {
      localStorage.setItem('dime_active_tab_v1', activeTab);
    } catch {}
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem('dime_selected_fx_v1', selectedFXCode);
    } catch {}
  }, [selectedFXCode]);

  // Hydrate persistent user preferences from IndexedDB + Server Disk DB on startup
  useEffect(() => {
    let active = true;
    Promise.all([
      loadPrefsFromIdb(),
      apiFetch('/api/user/prefs')
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j?.prefs ? (j.prefs as UserGuidePrefs) : null))
        .catch(() => null),
    ])
      .then(([idbPrefs, serverPrefs]) => {
        if (!active) return;
        const localNow = prefsRef.current;
        const winner = pickNewestPrefs(localNow, idbPrefs, serverPrefs);
        prefsHydratedRef.current = true;
        if (
          winner.updatedAt !== localNow.updatedAt ||
          winner.watchlist.length !== localNow.watchlist.length ||
          winner.alerts.length !== localNow.alerts.length
        ) {
          setPrefs(winner);
          saveLocalPrefsSync(winner);
          void savePrefsToIdb(winner);
        }
      })
      .catch(() => {
        prefsHydratedRef.current = true;
      })
      .finally(() => {
        if (active) setStartupChecks((s) => (s.prefsReady ? s : { ...s, prefsReady: true }));
      });
    return () => {
      active = false;
    };
  }, []);

  // Save prefs to localStorage, IndexedDB, and persistent Server Disk DB on every change
  useEffect(() => {
    saveLocalPrefsSync(prefs);
    void savePrefsToIdb(prefs);
    if (!prefsHydratedRef.current && !prefs.updatedAt) return;
    const t = setTimeout(() => {
      apiFetch('/api/user/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs }),
      }).catch(() => {});
    }, 220);
    return () => clearTimeout(t);
  }, [prefs]);

  // Ensure last-second saves flush even if the user closes the tab immediately
  useEffect(() => {
    const flush = () => {
      const latest = prefsRef.current;
      saveLocalPrefsSync(latest);
      if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
        try {
          navigator.sendBeacon(
            '/api/user/prefs',
            new Blob([JSON.stringify({ prefs: latest })], { type: 'application/json' })
          );
        } catch {}
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  // Debounce search query (90ms) for instant silky UX across 11,900+ symbols
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 90);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const savedScannerScrollRef = useRef<number>(0);

  // Restore scanner scroll position when returning from asset detail, otherwise scroll top
  useEffect(() => {
    if (selectedAsset) {
      mainScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (activeTab === 'STOCKS') {
      const target = savedScannerScrollRef.current;
      requestAnimationFrame(() => {
        mainScrollRef.current?.scrollTo({ top: target, behavior: 'auto' });
      });
    } else {
      mainScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [selectedAsset?.id, activeTab]);

  // Monitor browser/device online status & auto-resync when back online
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setToast('เชื่อมต่ออินเทอร์เน็ตแล้ว กำลังซิงก์ราคาสด...');
      void fetchUniverse(true);
    };
    const onOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist selected asset in URL hash so refresh & browser Back button work naturally
  useEffect(() => {
    const syncFromHash = () => {
      const h = window.location.hash;
      if (h.startsWith('#asset=')) {
        const id = decodeURIComponent(h.slice('#asset='.length));
        if (id && selectedAssetRef.current?.id !== id) {
          apiFetch(`/api/universe/detail?id=${encodeURIComponent(id)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((json) => {
              if (json?.item) setSelectedAsset(json.item);
            })
            .catch(() => {});
        }
      } else if (selectedAssetRef.current) {
        setSelectedAsset(null);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  const selectAssetAndSyncHash = useCallback((asset: UniverseAssetItem | null) => {
    if (asset && !selectedAssetRef.current && activeTabRef.current === 'STOCKS') {
      savedScannerScrollRef.current = mainScrollRef.current?.scrollTop || 0;
    }
    setSelectedAsset(asset);
    if (asset) {
      setRecentAssets(recordRecentAsset(asset));
      const targetHash = `#asset=${encodeURIComponent(asset.id)}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    } else if (window.location.hash) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const evaluateAlerts = useCallback(
    (
      trackedAssets: Record<string, UniverseAssetItem>,
      nextFxMap: Partial<Record<FXCurrencyCode, FXTimingAnalysis>>
    ) => {
      const prev = prefsRef.current;
      let changed = false;
      const newNotifications: AlertNotificationItem[] = [];

      // 1. Evaluate explicit user AlertRules
      const nextAlerts = prev.alerts.map((rule) => {
        if (!rule.enabled || rule.triggered) return rule;

        let hit = false;
        let title = '';
        let message = '';

        if (rule.targetType === 'ASSET') {
          const a = trackedAssets[rule.targetId];
          if (!a) return rule;
          const symDisp = formatAssetSymbol(a.symbol, a.category);
          if (rule.condition === 'PRICE_LTE' && rule.thresholdValue !== undefined) {
            if (a.price <= rule.thresholdValue) {
              hit = true;
              title = `🎯 ${symDisp} ลงมาแตะราคาเป้าหมายแล้ว!`;
              message = `ราคาล่าสุดอยู่ที่ ${formatAssetPrice(
                a.price,
                a
              )} (เป้าที่ตั้งไว้ ≤ ${formatAssetPrice(rule.thresholdValue, a)})`;
            }
          } else if (rule.condition === 'PRICE_GTE' && rule.thresholdValue !== undefined) {
            if (a.price >= rule.thresholdValue) {
              hit = true;
              title = `💰 ${symDisp} พุ่งแตะเป้าทำกำไรแล้ว!`;
              message = `ราคาล่าสุดอยู่ที่ ${formatAssetPrice(
                a.price,
                a
              )} (เป้าที่ตั้งไว้ ≥ ${formatAssetPrice(rule.thresholdValue, a)})`;
            }
          } else if (rule.condition === 'SIGNAL_ENTRY' && a.signal.action === 'ENTRY') {
            hit = true;
            title = `🟢 ${symDisp} เข้าโซนซื้อสะสม (Buy Zone)!`;
            message = `${a.signal.headline}`;
          } else if (rule.condition === 'SIGNAL_EXIT' && a.signal.action === 'EXIT') {
            hit = true;
            title = `🔴 ${symDisp} เข้าโซนแบ่งขาย / ระวัง!`;
            message = `${a.signal.headline}`;
          }
        } else {
          const fx = nextFxMap[rule.targetId as FXCurrencyCode];
          if (fx && rule.thresholdValue !== undefined && fx.currentRate <= rule.thresholdValue) {
            hit = true;
            title = `${fx.meta.flag} เรท${fx.meta.currencyThai}ลงมาถึงเป้าแล้ว!`;
            message = `เรทสดตอนนี้อยู่ที่ ฿${fx.currentRate.toFixed(
              fx.meta.decimals
            )} (เป้า ≤ ฿${rule.thresholdValue.toFixed(fx.meta.decimals)})`;
          }
        }

        if (hit) {
          changed = true;
          const nowIso = new Date().toISOString();
          newNotifications.push({
            id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            ruleId: rule.id,
            title,
            message,
            timestamp: nowIso,
            read: false,
            targetType: rule.targetType,
            targetId: rule.targetId,
          });
          return { ...rule, triggered: true, triggeredAt: nowIso };
        }

        return rule;
      });

      // 2. Auto Watchlist Buy-Zone Transition Radar
      if (prev.autoAlertWatchlistEntry) {
        for (const wId of prev.watchlist) {
          const a = trackedAssets[wId];
          if (!a) continue;
          const priorSig = prevWatchSignalsRef.current[a.id];
          prevWatchSignalsRef.current[a.id] = a.signal.action;

          if (priorSig && priorSig !== 'ENTRY' && a.signal.action === 'ENTRY') {
            changed = true;
            newNotifications.push({
              id: `notif-watch-${Date.now()}-${a.symbol}`,
              title: `★ รายการโปรด ${formatAssetSymbol(a.symbol, a.category)} เปลี่ยนเป็น "เข้าซื้อได้"!`,
              message: `ราคาล่าสุด ${formatAssetPrice(a.price, a)} • ${a.signal.headline}`,
              timestamp: new Date().toISOString(),
              read: false,
              targetType: 'ASSET' as const,
              targetId: a.id,
            });
          }
        }
      }

      if (!changed) return;

      if (newNotifications.length > 0) {
        const latest = newNotifications[0];
        setToast(latest.title);
        if (prev.soundEnabled && appSettingsRef.current.soundEnabled) playGentleAlertChime();
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(latest.title, { body: latest.message });
          } catch {
            // ignore
          }
        }
      }

      updatePrefs((curr) => ({
        ...curr,
        alerts: nextAlerts,
        notifications: [...newNotifications, ...curr.notifications].slice(0, 50),
      }));
    },
    []
  );

  const fxMapRef = useRef<Partial<Record<FXCurrencyCode, FXTimingAnalysis>>>({});
  fxMapRef.current = fxMap;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const queryAbortRef = useRef<AbortController | null>(null);

  const fetchUniverse = useCallback(
    async (force = false) => {
      if (queryAbortRef.current) queryAbortRef.current.abort();
      const controller = new AbortController();
      queryAbortRef.current = controller;

      try {
        const currentPrefs = prefsRef.current;
        const alertAssetIds = currentPrefs.alerts
          .filter((a) => a.targetType === 'ASSET' && a.enabled && !a.triggered)
          .map((a) => a.targetId);
        const portfolioAssetIds = Array.from(
          new Set(tradesRef.current.map((t) => t.assetId || t.symbol).filter(Boolean))
        );

        const needFx =
          force ||
          Object.keys(fxMapRef.current).length === 0 ||
          activeTabRef.current === 'FX';

        const params = new URLSearchParams({
          q: debouncedQuery,
          category: categoryFilter,
          trending: trendingFilter,
          sector: sectorFilter,
          signal: signalFilter,
          openOnly: openOnly ? '1' : '0',
          sort: sortBy,
          page: String(page),
          limit: '36',
          includeFx: needFx ? '1' : '0',
          watchlist: currentPrefs.watchlist.join(','),
          alertIds: alertAssetIds.join(','),
          portfolioIds: portfolioAssetIds.join(','),
          selectedId: selectedAssetRef.current?.id || '',
        });
        if (quantFilters.length > 0) params.set('quantFilters', quantFilters.join(','));
        if (force) params.set('force', '1');

        const res = await apiFetch(`/api/universe/query?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (controller.signal.aborted) return;

        const nowTick = Date.now();
        const incomingItems: UniverseAssetItem[] = json.items || [];
        const itemsByIdPrev = new Map(itemsRef.current.map((x) => [x.id, x]));
        const nextItems = incomingItems.map((it) => {
          const tickAge = nowTick - (lastLiveTickRef.current.get(it.id) || 0);
          const fresher = itemsByIdPrev.get(it.id);
          if (fresher && tickAge < 12_000) {
            return {
              ...it,
              price: fresher.price,
              changePercent: fresher.changePercent,
              extPrice: fresher.extPrice,
              extChangePercent: fresher.extChangePercent,
              extLabel: fresher.extLabel,
              dayHigh: fresher.dayHigh ?? it.dayHigh,
              dayLow: fresher.dayLow ?? it.dayLow,
            };
          }
          return it;
        });
        setItems(nextItems);
        setClocks(json.clocks || []);
        setMarketPulse(json.marketPulse || []);
        setCounts(json.counts || { entry: 0, wait: 0, exit: 0 });
        setCategoryTotals(json.categoryTotals || {});
        setFilteredTotal(json.filteredTotal || 0);
        setHasMore(Boolean(json.hasMore));

        // Update liveAssetMap for real-time Portfolio P&L (preserve fresher 1s ticks!)
        setLiveAssetMap((prevMap) => {
          const next = { ...prevMap, ...(json.trackedItems || {}) };
          for (const it of nextItems) {
            const tickAge = nowTick - (lastLiveTickRef.current.get(it.id) || 0);
            const cur = next[it.id];
            if (cur && tickAge < 12_000) continue;
            next[it.id] = it;
            next[it.symbol] = it;
          }
          return next;
        });

        // Keep selectedAsset live-synced ONLY if no recent 1s quote is fresher
        const curr = selectedAssetRef.current;
        if (curr && nowTick - (lastLiveTickRef.current.get(curr.id) || 0) >= 6000) {
          const updated =
            json.trackedItems?.[curr.id] ||
            nextItems.find((x) => x.id === curr.id);
          if (updated && (updated.price !== curr.price || updated.changePercent !== curr.changePercent)) {
            setSelectedAsset({ ...curr, price: updated.price, changePercent: updated.changePercent, session: updated.session, sessionLabelThai: updated.sessionLabelThai, extPrice: updated.extPrice, extChangePercent: updated.extChangePercent, extLabel: updated.extLabel });
          }
        }

        // Build FX Map ONLY when FX data was requested (saves 163 KB + CPU on every search/filter!)
        let activeFxMap = fxMapRef.current;
        if (json.fxCurrencies) {
          const fxCurrencies: Partial<Record<FXCurrencyCode, ApiMultiFXItem>> =
            json.fxCurrencies || {};
          const dxy = json.dxy;
          const nextFxMap: Partial<Record<FXCurrencyCode, FXTimingAnalysis>> = {};

          for (const meta of FX_CURRENCY_METAS) {
            const rawFx = fxCurrencies[meta.code];
            if (rawFx && rawFx.candles?.length) {
              const analyzed = analyzeFXTiming(
                meta,
                rawFx.candles,
                rawFx.priceTHB,
                rawFx.changePercent,
                dxy?.price ?? null,
                dxy?.changePercent ?? null
              );
              analyzed.session = rawFx.session;
              nextFxMap[meta.code] = analyzed;
              if (meta.code === 'USD') {
                setUsdThbRate(rawFx.priceTHB);
              }
            }
          }
          activeFxMap = nextFxMap;
          setFxMap(nextFxMap);
        }

        // Evaluate real-time alerts
        evaluateAlerts(json.trackedItems || {}, activeFxMap);

        // Save lightweight default scanner snapshot for instant Cache-First Boot next launch
        if (
          !debouncedQuery &&
          categoryFilter === 'ALL' &&
          trendingFilter === 'NONE' &&
          sectorFilter === 'ALL' &&
          signalFilter === 'ALL' &&
          quantFilters.length === 0 &&
          page === 1 &&
          nextItems.length > 0
        ) {
          void saveBootSnapshot({
            savedAt: Date.now(),
            items: nextItems,
            clocks: json.clocks || [],
            marketPulse: json.marketPulse || [],
            counts: json.counts || { entry: 0, wait: 0, exit: 0 },
            categoryTotals: json.categoryTotals || {},
            filteredTotal: json.filteredTotal || 0,
            hasMore: Boolean(json.hasMore),
            usdThbRate: activeFxMap.USD?.currentRate || DEFAULT_USD_THB_RATE,
          });
        }

        setStartupChecks((s) =>
          s.fxReady && s.universeReady
            ? s
            : {
                ...s,
                fxReady: s.fxReady || Boolean(json.fxCurrencies) || (json.clocks?.length ?? 0) > 0,
                universeReady: true,
              }
        );

        setLastUpdated(
          new Date().toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('Universe sync error:', err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMarket(false);
          setStartupChecks((s) =>
            s.fxReady && s.universeReady ? s : { ...s, fxReady: true, universeReady: true }
          );
        }
      }
    },
    [
      debouncedQuery,
      categoryFilter,
      trendingFilter,
      sectorFilter,
      signalFilter,
      quantFilters,
      openOnly,
      sortBy,
      page,
      evaluateAlerts,
    ]
  );

  const hasActiveMarketRef = useRef(true);
  useEffect(() => {
    hasActiveMarketRef.current =
      clocks.length === 0 ||
      clocks.some(
        (c) =>
          c.state === 'OPEN' ||
          c.state === 'PRE_MARKET' ||
          c.state === 'POST_MARKET'
      );
  }, [clocks]);

  const itemsRef = useRef<UniverseAssetItem[]>([]);
  itemsRef.current = items;
  const lastLiveTickRef = useRef<Map<string, number>>(new Map());

  // Adaptive Full Universe Polling: 20s when active, 45s when closed (rankings/signals/clocks)
  useEffect(() => {
    let active = true;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (!active) return;
      const delay = hasActiveMarketRef.current ? 20000 : 45000;
      timerId = setTimeout(async () => {
        if (!active) return;
        await fetchUniverse(false);
        scheduleNext();
      }, delay);
    };

    fetchUniverse(false).finally(() => {
      scheduleNext();
    });

    return () => {
      active = false;
      if (timerId) clearTimeout(timerId);
    };
  }, [fetchUniverse]);

  // TRUE Real-Time 1-Second Live Price Streamer (visible cards, portfolio, FX & market pulse!)
  useEffect(() => {
    let active = true;
    let inFlight = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const tickLivePrices = async () => {
      if (!active) return;
      const isDesktopHidden = Boolean(document.hidden && window.kairoDesktop?.isDesktop);
      if (inFlight || (document.hidden && !isDesktopHidden)) {
        timerId = setTimeout(tickLivePrices, 1500);
        return;
      }
      const idSet = new Set<string>();
      for (const it of itemsRef.current.slice(0, 36)) idSet.add(it.id);
      if (selectedAssetRef.current) idSet.add(selectedAssetRef.current.id);
      if (inspectedAssetIdRef.current) idSet.add(inspectedAssetIdRef.current);
      for (const t of tradesRef.current) {
        if (t.assetId) idSet.add(t.assetId);
      }
      for (const w of prefsRef.current.watchlist.slice(0, 10)) idSet.add(w);
      const ids = Array.from(idSet).slice(0, 50);
      if (ids.length === 0) {
        timerId = setTimeout(tickLivePrices, 1000);
        return;
      }

      inFlight = true;
      const reqStart = Date.now();
      const perfStart = typeof performance !== 'undefined' ? performance.now() : reqStart;
      try {
        const res = await apiFetch(
          `/api/universe/live-batch?ids=${encodeURIComponent(ids.join(','))}&_ts=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (!res.ok || !active) return;
        const json = await res.json();
        const perfEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
        setFeedLatencyMs(Math.max(1, Math.round(perfEnd - perfStart)));
        const quotes = (json.quotes || {}) as Record<
          string,
          {
            price: number;
            changePercent: number;
            extPrice: number | null;
            extChangePercent: number | null;
            extLabel: string | null;
            dayHigh: number | null;
            dayLow: number | null;
          }
        >;

        const tickMs = Date.now();
        const prevById = new Map(itemsRef.current.map((x) => [x.id, x]));
        for (const [qId, q] of Object.entries(quotes)) {
          const cur = prevById.get(qId);
          if (
            !cur ||
            q.price !== cur.price ||
            q.changePercent !== cur.changePercent ||
            q.extPrice !== cur.extPrice
          ) {
            lastLiveTickRef.current.set(qId, tickMs);
          }
        }

        if (Array.isArray(json.marketPulse) && json.marketPulse.length > 0) {
          setMarketPulse(json.marketPulse);
        }
        if (Array.isArray(json.clocks) && json.clocks.length > 0) {
          setClocks(json.clocks);
        }
        if (json.fxUpdates && typeof json.fxUpdates === 'object') {
          const fxUpd = json.fxUpdates as Record<string, { priceTHB: number; changePercent: number }>;
          if (fxUpd.USD?.priceTHB && fxUpd.USD.priceTHB > 20) {
            setUsdThbRate(fxUpd.USD.priceTHB);
          }
          setFxMap((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const [code, upd] of Object.entries(fxUpd)) {
              const cKey = code as FXCurrencyCode;
              const existing = next[cKey];
              if (
                existing &&
                upd?.priceTHB > 0 &&
                (existing.currentRate !== upd.priceTHB || existing.changePercent !== upd.changePercent)
              ) {
                changed = true;
                next[cKey] = {
                  ...existing,
                  currentRate: upd.priceTHB,
                  changePercent: upd.changePercent,
                };
              }
            }
            return changed ? next : prev;
          });
        }

        setItems((prev) => {
          let changed = false;
          const next = prev.map((it) => {
            const q = quotes[it.id];
            if (!q) return it;
            if (
              q.price === it.price &&
              q.changePercent === it.changePercent &&
              q.extPrice === it.extPrice &&
              q.extChangePercent === it.extChangePercent
            ) {
              return it;
            }
            changed = true;
            return {
              ...it,
              price: q.price,
              changePercent: q.changePercent,
              extPrice: q.extPrice,
              extChangePercent: q.extChangePercent,
              extLabel: q.extLabel,
              dayHigh: q.dayHigh ?? it.dayHigh,
              dayLow: q.dayLow ?? it.dayLow,
            };
          });
          return changed ? next : prev;
        });

        setLiveAssetMap((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [id, q] of Object.entries(quotes)) {
            const cur = next[id];
            if (!cur) continue;
            if (
              cur.price !== q.price ||
              cur.changePercent !== q.changePercent ||
              cur.extPrice !== q.extPrice ||
              (q.dayHigh !== null && cur.dayHigh !== q.dayHigh) ||
              (q.dayLow !== null && cur.dayLow !== q.dayLow)
            ) {
              changed = true;
              next[id] = {
                ...cur,
                price: q.price,
                changePercent: q.changePercent,
                extPrice: q.extPrice,
                extChangePercent: q.extChangePercent,
                extLabel: q.extLabel,
                dayHigh: q.dayHigh ?? cur.dayHigh,
                dayLow: q.dayLow ?? cur.dayLow,
              };
            }
          }
          return changed ? next : prev;
        });

        setSelectedAsset((prev) => {
          if (!prev) return prev;
          const q = quotes[prev.id];
          if (!q) return prev;
          if (
            q.price === prev.price &&
            q.changePercent === prev.changePercent &&
            q.extPrice === prev.extPrice
          ) {
            return prev;
          }
          return {
            ...prev,
            price: q.price,
            changePercent: q.changePercent,
            extPrice: q.extPrice,
            extChangePercent: q.extChangePercent,
            extLabel: q.extLabel,
          };
        });

        setLastUpdated(
          new Date().toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } catch {
        // ignore transient tick errors
      } finally {
        inFlight = false;
        if (active) {
          const elapsed = Date.now() - reqStart;
          const baseMs = document.hidden
            ? 12_000
            : appSettingsRef.current.powerMode === 'eco'
            ? 4_500
            : 650;
          const nextDelay = Math.max(200, baseMs - elapsed);
          timerId = setTimeout(tickLivePrices, nextDelay);
        }
      }
    };

    timerId = setTimeout(tickLivePrices, 700);
    const onVisChange = () => {
      if (!document.hidden && !inFlight) {
        if (timerId) clearTimeout(timerId);
        void tickLivePrices();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      active = false;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, []);

  // Sub-second live Binance WebSocket stream for all 250+ Crypto pairs (non-blocking)
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let pending = new Map<string, { price: number; open: number }>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      flushTimer = null;
      if (closed || pending.size === 0 || document.hidden) {
        pending.clear();
        return;
      }
      const snapshot = pending;
      pending = new Map();
      const tickMs = Date.now();

      const applyCryptoPatch = (it: UniverseAssetItem): UniverseAssetItem => {
        if (it.category !== 'CRYPTO') return it;
        const symKey = `${it.symbol.replace(/USD$/i, '')}USDT`;
        const p = snapshot.get(symKey);
        if (!p) return it;
        const dec = p.price >= 100 ? 2 : p.price >= 1 ? 3 : p.price >= 0.01 ? 4 : 6;
        const px = Number(p.price.toFixed(dec));
        const chg = p.open > 0 ? Number((((p.price - p.open) / p.open) * 100).toFixed(2)) : it.changePercent;
        if (px === it.price && chg === it.changePercent) return it;
        lastLiveTickRef.current.set(it.id, tickMs);
        return { ...it, price: px, changePercent: chg };
      };

      setItems((prev) => {
        let changed = false;
        const next = prev.map((it) => {
          const upd = applyCryptoPatch(it);
          if (upd !== it) changed = true;
          return upd;
        });
        return changed ? next : prev;
      });
      setLiveAssetMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [key, it] of Object.entries(prev)) {
          if (!it || it.category !== 'CRYPTO') continue;
          const upd = applyCryptoPatch(it);
          if (upd !== it) {
            changed = true;
            next[key] = upd;
          }
        }
        return changed ? next : prev;
      });
      setSelectedAsset((prev) => (prev ? applyCryptoPatch(prev) : prev));
    };

    try {
      ws = new WebSocket('wss://stream.binance.com:9443/ws/!miniTicker@arr');
      ws.onmessage = (ev) => {
        if (closed || document.hidden) return;
        try {
          const arr = JSON.parse(ev.data);
          if (!Array.isArray(arr)) return;
          for (const row of arr) {
            const sym = String(row?.s || '');
            if (!sym.endsWith('USDT')) continue;
            const c = parseFloat(row.c);
            const o = parseFloat(row.o);
            if (Number.isFinite(c) && c > 0) {
              pending.set(sym, { price: c, open: Number.isFinite(o) && o > 0 ? o : 0 });
            }
          }
          if (!flushTimer && pending.size > 0) {
            flushTimer = setTimeout(flush, 350);
          }
        } catch {}
      };
      ws.onerror = () => {};
    } catch {}

    return () => {
      closed = true;
      if (flushTimer) clearTimeout(flushTimer);
      try {
        ws?.close();
      } catch {}
    };
  }, []);

  const handleToggleWatchlist = (assetId: string) => {
    triggerSoftHaptic();
    updatePrefs((prev) => {
      const exists = prev.watchlist.includes(assetId);
      return {
        ...prev,
        watchlist: exists
          ? prev.watchlist.filter((x) => x !== assetId)
          : [assetId, ...prev.watchlist],
      };
    });
  };

  const handleSaveCostNote = (assetId: string, cost: number | null) => {
    updatePrefs((prev) => {
      const next = { ...(prev.costNotes || {}) };
      if (cost === null) delete next[assetId];
      else next[assetId] = cost;
      return { ...prev, costNotes: next };
    });
    setToast(cost ? 'บันทึกต้นทุนเรียบร้อย' : 'ลบต้นทุนแล้ว');
  };

  const handleSaveAssetMemo = (assetId: string, memo: string | null) => {
    updatePrefs((prev) => {
      const next = { ...(prev.assetMemos || {}) };
      if (!memo) delete next[assetId];
      else next[assetId] = memo;
      return { ...prev, assetMemos: next };
    });
    setToast(memo ? 'บันทึกโน้ตส่วนตัวเรียบร้อย' : 'ลบโน้ตแล้ว');
  };

  const handleQuickStarIds = (ids: string[]) => {
    updatePrefs((prev) => ({
      ...prev,
      watchlist: Array.from(new Set([...ids, ...prev.watchlist])),
    }));
    setToast(`เพิ่ม ${ids.length} สินทรัพย์ยอดนิยมเข้ารายการโปรดแล้ว!`);
  };

  const handleClearAllFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setCategoryFilter('ALL');
    setSignalFilter('ALL');
    setQuantFilters([]);
    setTrendingFilter('NONE');
    setSectorFilter('ALL');
    setOpenOnly(false);
    setActivePreset(null);
    setSortBy('POPULAR');
    setPage(1);
  };

  const handleToggleQuantFilter = useCallback((filterId: QuantScreenerFilterId) => {
    setActivePreset(null);
    setQuantFilters((prev) =>
      prev.includes(filterId) ? prev.filter((id) => id !== filterId) : [...prev, filterId]
    );
    setPage(1);
  }, []);

  const handleSendTestAlert = () => {
    const title = '🔔 ทดสอบแจ้งเตือน KairoPro สำเร็จ!';
    const body = 'ระบบแจ้งเตือนราคาและเสียงเตือนทำงานได้ปกติบนอุปกรณ์นี้';
    setToast(title);
    if (appSettingsRef.current.soundEnabled) playGentleAlertChime();
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') {
        try {
          new Notification(title, { body });
        } catch {}
      } else if (Notification.permission === 'default') {
        Notification.requestPermission()
          .then((perm) => {
            if (perm === 'granted') {
              try {
                new Notification(title, { body });
              } catch {}
            }
          })
          .catch(() => {});
      }
    }
    updatePrefs((curr) => ({
      ...curr,
      notifications: [
        {
          id: `notif-test-${Date.now()}`,
          title,
          message: body,
          timestamp: new Date().toISOString(),
          read: false,
          targetType: 'ASSET' as const,
          targetId: 'NASDAQ:NVDA',
        },
        ...curr.notifications,
      ].slice(0, 50),
    }));
  };

  const handleAddTrade = async (tradeData: Omit<PortfolioTrade, 'id' | 'createdAt'>) => {
    const res = await apiFetch('/api/portfolio/trades', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tradeData),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setToast(json.error || 'บันทึกรายการไม่สำเร็จ');
      return;
    }
    setTrades(json.trades || []);
    setToast(`บันทึก ${tradeData.side === 'BUY' ? 'ซื้อ' : 'ขาย'} ${tradeData.symbol} ลงพอร์ตแล้ว`);
    fetchUniverse(false);
  };

  const handleDeleteTrade = async (id: string) => {
    const res = await apiFetch(`/api/portfolio/trades?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = await res.json();
    if (json.ok) {
      setTrades(json.trades || []);
      setToast('ลบรายการออกจากฐานข้อมูลพอร์ตแล้ว');
    }
  };

  const handleCreateAssetAlert = (
    asset: UniverseAssetItem,
    condition: AlertConditionType,
    thresholdValue?: number
  ) => {
    const symDisp = formatAssetSymbol(asset.symbol, asset.category);
    const newRule: AlertRule = {
      id: `rule-${Date.now()}`,
      targetType: 'ASSET',
      targetId: asset.id,
      symbolLabel: symDisp,
      category: asset.category,
      currency: asset.currency,
      quoteCurrency: asset.quoteCurrency,
      priceDecimals: asset.priceDecimals,
      condition,
      thresholdValue,
      enabled: true,
      triggered: false,
      createdAt: new Date().toISOString(),
    };
    updatePrefs((prev) => ({
      ...prev,
      alerts: [newRule, ...prev.alerts],
      watchlist: prev.watchlist.includes(asset.id)
        ? prev.watchlist
        : [asset.id, ...prev.watchlist],
    }));
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    setToast(`ตั้งแจ้งเตือนสดสำหรับ ${symDisp} เรียบร้อย!`);
  };

  const handleQuickCreatePlanAlerts = (
    asset: UniverseAssetItem,
    tp1: number,
    sl: number
  ) => {
    const symDisp = formatAssetSymbol(asset.symbol, asset.category);
    const now = Date.now();
    const isShortPlan = tp1 > 0 && sl > 0 && tp1 < sl;
    const rulesToAdd: AlertRule[] = [];
    if (tp1 > 0) {
      rulesToAdd.push({
        id: `rule-tp1-${now}`,
        targetType: 'ASSET',
        targetId: asset.id,
        symbolLabel: `${symDisp} (TP1)`,
        category: asset.category,
        currency: asset.currency,
        quoteCurrency: asset.quoteCurrency,
        priceDecimals: asset.priceDecimals,
        condition: isShortPlan ? 'PRICE_LTE' : 'PRICE_GTE',
        thresholdValue: tp1,
        enabled: true,
        triggered: false,
        createdAt: new Date().toISOString(),
      });
    }
    if (sl > 0) {
      rulesToAdd.push({
        id: `rule-sl-${now + 1}`,
        targetType: 'ASSET',
        targetId: asset.id,
        symbolLabel: `${symDisp} (SL)`,
        category: asset.category,
        currency: asset.currency,
        quoteCurrency: asset.quoteCurrency,
        priceDecimals: asset.priceDecimals,
        condition: isShortPlan ? 'PRICE_GTE' : 'PRICE_LTE',
        thresholdValue: sl,
        enabled: true,
        triggered: false,
        createdAt: new Date().toISOString(),
      });
    }
    if (rulesToAdd.length === 0) return;
    updatePrefs((prev) => ({
      ...prev,
      alerts: [...rulesToAdd, ...prev.alerts],
      watchlist: prev.watchlist.includes(asset.id)
        ? prev.watchlist
        : [asset.id, ...prev.watchlist],
    }));
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    setToast(`ตั้งเตือน TP1 & SL สำหรับ ${symDisp} แล้ว (แจ้งเตือนเดสก์ท็อปพร้อมทำงาน)`);
  };

  const handleCreateFXAlert = (code: FXCurrencyCode, targetRate: number) => {
    const newRule: AlertRule = {
      id: `rule-fx-${Date.now()}`,
      targetType: 'FX',
      targetId: code,
      symbolLabel: code === 'JPY' ? '100 JPY' : code === 'KRW' ? '1,000 KRW' : code === 'INR' ? '100 INR' : code,
      currency: 'THB',
      condition: 'FX_LTE',
      thresholdValue: targetRate,
      enabled: true,
      triggered: false,
      createdAt: new Date().toISOString(),
    };
    updatePrefs((prev) => ({
      ...prev,
      alerts: [newRule, ...prev.alerts],
    }));
    setToast(`ตั้งเตือนเมื่อเรท ${code} ≤ ฿${targetRate} เรียบร้อย!`);
  };

  const unreadCount = prefs.notifications.filter((n) => !n.read).length;
  const activeAlertsCount = prefs.alerts.filter((a) => a.enabled && !a.triggered).length;
  const goodFxCount = Object.values(fxMap).filter(
    (x) => x?.verdict === 'EXCHANGE_NOW'
  ).length;

  // Hydrate instant Cache-First Boot Snapshot from IndexedDB while fresh network feed runs
  useEffect(() => {
    let active = true;
    loadBootSnapshot()
      .then((snap) => {
        if (!active || !snap) return;
        setItems((prev) => (prev.length === 0 ? snap.items : prev));
        setClocks((prev) => (prev.length === 0 ? snap.clocks : prev));
        setMarketPulse((prev) => (prev.length === 0 ? snap.marketPulse : prev));
        setCounts((prev) => (prev.entry + prev.wait + prev.exit === 0 ? snap.counts : prev));
        setCategoryTotals((prev) =>
          Object.keys(prev).length === 0 ? snap.categoryTotals : prev
        );
        setFilteredTotal((prev) => (prev === 0 ? snap.filteredTotal : prev));
        setHasMore((prev) => (prev ? prev : snap.hasMore));
        if (snap.usdThbRate > 20) setUsdThbRate((prev) => prev || snap.usdThbRate);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Dynamic Window / Tab Title & Native Dock/Taskbar Badge Count
  useEffect(() => {
    if (selectedAsset && selectedAsset.price > 0) {
      const sym = formatAssetSymbol(selectedAsset.symbol, selectedAsset.category);
      const px = formatAssetPrice(selectedAsset.price, selectedAsset);
      const sign = selectedAsset.changePercent >= 0 ? '+' : '';
      document.title = `${sym} ${px} (${sign}${selectedAsset.changePercent.toFixed(2)}%) — KairoPro`;
    } else if (unreadCount > 0) {
      document.title = `(${unreadCount}) KairoPro — © Mr.KAJORN`;
    } else {
      document.title = 'KairoPro — วิเคราะห์หุ้น ทอง ฟอเร็กซ์ & พอร์ตเรียลไทม์ © Mr.KAJORN';
    }
    window.kairoDesktop?.setBadgeCount?.(unreadCount).catch(() => {});
  }, [
    selectedAsset?.id,
    selectedAsset?.price,
    selectedAsset?.changePercent,
    unreadCount,
  ]);

  // Silent Background Update Check Badge (Desktop IPC status + Web/Mobile feed check)
  useEffect(() => {
    const unsub = window.kairoDesktop?.onUpdateStatus?.((st) => {
      if (st.state === 'available' || st.state === 'downloaded') setHasAppUpdate(true);
      else if (st.state === 'not-available') setHasAppUpdate(false);
    });
    const timer = setTimeout(() => {
      if (window.kairoDesktop?.isDesktop) return;
      const custom = (() => {
        try {
          return localStorage.getItem('kairopro_update_feed_url_v1') || DEFAULT_RELEASE_FEED_URL;
        } catch {
          return DEFAULT_RELEASE_FEED_URL;
        }
      })();
      fetch(`${custom}${custom.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.version && compareSemver(String(j.version), APP_VERSION) > 0) {
            setHasAppUpdate(true);
          }
        })
        .catch(() => {});
    }, 5000);
    return () => {
      if (unsub) unsub();
      clearTimeout(timer);
    };
  }, []);

  // Live Portfolio Summary & exact matching holding for the currently opened asset
  const portfolioSummary = useMemo(
    () => computePortfolioSummary(trades, liveAssetMap, usdThbRate),
    [trades, liveAssetMap, usdThbRate]
  );

  const selectedHolding = useMemo(() => {
    if (!selectedAsset) return null;
    const symUp = selectedAsset.symbol.toUpperCase();
    return (
      portfolioSummary.holdings.find(
        (h) => h.assetId === selectedAsset.id || h.symbol.toUpperCase() === symUp
      ) || null
    );
  }, [portfolioSummary.holdings, selectedAsset]);

  // Global Header Omni-Search state (works instantly from ANY tab or detail page!)
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [quickResults, setQuickResults] = useState<UniverseAssetItem[]>([]);
  const [searchingQuick, setSearchingQuick] = useState<boolean>(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const filterBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (filterBoxRef.current && !filterBoxRef.current.contains(e.target as Node)) {
        setShowFilterDrawer(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        setSearchOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (searchOpen || showFilterDrawer) {
          setSearchOpen(false);
          setShowFilterDrawer(false);
          return;
        }
        if (showCommandPalette) {
          setShowCommandPalette(false);
          return;
        }
        if (showSettingsModal) {
          setShowSettingsModal(false);
          return;
        }
        if (showUpdateModal) {
          setShowUpdateModal(false);
          return;
        }
        if (showAlertCenter) {
          setShowAlertCenter(false);
          return;
        }
        if (assetAlertModal) {
          setAssetAlertModal(null);
          return;
        }
        if (fxAlertModal) {
          setFxAlertModal(null);
          return;
        }
        if (selectedAssetRef.current) {
          selectAssetAndSyncHash(null);
        }
        return;
      }

      if (
        !isTyping &&
        !showCommandPalette &&
        !showSettingsModal &&
        !showUpdateModal &&
        !showAlertCenter
      ) {
        if (e.key === '/') {
          e.preventDefault();
          requestAnimationFrame(() => {
            searchInputRef.current?.focus();
            setSearchOpen(true);
          });
        } else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          void fetchUniverse(true);
        } else if (e.key.toLowerCase() === 't' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'));
        } else if (!e.metaKey && !e.ctrlKey && !e.altKey && ['1', '2', '3', '4'].includes(e.key)) {
          e.preventDefault();
          const tabMap: Record<string, GuideTab> = {
            '1': 'STOCKS',
            '2': 'PORTFOLIO',
            '3': 'FX',
            '4': 'TOOLS',
          };
          const nextTab = tabMap[e.key];
          if (nextTab) {
            selectAssetAndSyncHash(null);
            setActiveTab(nextTab);
          }
        }
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [
    searchOpen,
    showFilterDrawer,
    showCommandPalette,
    showSettingsModal,
    showUpdateModal,
    showAlertCenter,
    assetAlertModal,
    fxAlertModal,
    selectAssetAndSyncHash,
    fetchUniverse,
  ]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setQuickResults([]);
      setSearchingQuick(false);
      return;
    }
    const ctrl = new AbortController();
    setSearchingQuick(true);
    const t = setTimeout(() => {
      apiFetch(
        `/api/universe/query?q=${encodeURIComponent(trimmed)}&limit=8&includeFx=1`,
        { signal: ctrl.signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!ctrl.signal.aborted && Array.isArray(json?.items)) {
            setQuickResults(json.items);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingQuick(false);
        });
    }, 110);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const handleApplyPreset = useCallback(
    (presetId: 'AI_BUY' | 'HIGH_DIV' | 'MOMENTUM' | 'SAFE_HAVEN' | 'NEAR_XD' | null) => {
      setActivePreset(presetId);
      setQuantFilters([]);
      setOpenOnly(false);
      setPage(1);
      if (!presetId) {
        setCategoryFilter('ALL');
        setSignalFilter('ALL');
        setTrendingFilter('NONE');
        setSectorFilter('ALL');
        setSortBy('POPULAR');
        return;
      }
      if (presetId === 'AI_BUY') {
        setCategoryFilter('ALL');
        setSignalFilter('ENTRY');
        setTrendingFilter('NONE');
        setSectorFilter('ALL');
        setSortBy('SCORE_DESC');
      } else if (presetId === 'HIGH_DIV') {
        setCategoryFilter('ALL');
        setSignalFilter('ALL');
        setTrendingFilter('ETF_HIGH_DIV');
        setSectorFilter('ALL');
        setSortBy('SCORE_DESC');
      } else if (presetId === 'MOMENTUM') {
        setCategoryFilter('ALL');
        setSignalFilter('ALL');
        setTrendingFilter('TOP_GAINERS');
        setSectorFilter('ALL');
        setSortBy('CHANGE_DESC');
      } else if (presetId === 'SAFE_HAVEN') {
        setCategoryFilter('GOLD');
        setSignalFilter('ALL');
        setTrendingFilter('NONE');
        setSectorFilter('ALL');
        setSortBy('POPULAR');
      } else if (presetId === 'NEAR_XD') {
        setCategoryFilter('ALL');
        setSignalFilter('ALL');
        setTrendingFilter('NEAR_XD');
        setSectorFilter('ALL');
        setSortBy('SCORE_DESC');
      }
    },
    []
  );

  const handleSelectAssetById = useCallback(
    async (assetId: string) => {
      const local =
        itemsRef.current.find((x) => x.id === assetId) ||
        liveAssetMap[assetId] ||
        null;
      if (local) {
        selectAssetAndSyncHash(local);
        return;
      }
      try {
        const res = await apiFetch(`/api/universe/detail?id=${encodeURIComponent(assetId)}`);
        const json = await res.json();
        if (json?.item) selectAssetAndSyncHash(json.item);
      } catch {
        // ignore
      }
    },
    [liveAssetMap, selectAssetAndSyncHash]
  );

  const handleImportSyncedPrefs = useCallback(
    async (data: SyncedBundleData) => {
      updatePrefs((prev) => {
        const mergedWatchlist = Array.from(
          new Set([...(data.watchlist || []), ...prev.watchlist])
        );
        const mergedCosts = { ...prev.costNotes, ...(data.costNotes || {}) };
        const mergedMemos = { ...(prev.assetMemos || {}), ...(data.assetMemos || {}) };
        const existingAlertIds = new Set(prev.alerts.map((a) => a.id));
        const newAlerts = (data.alerts || []).filter((a) => !existingAlertIds.has(a.id));
        return {
          ...prev,
          watchlist: mergedWatchlist,
          costNotes: mergedCosts,
          assetMemos: mergedMemos,
          alerts: [...newAlerts, ...prev.alerts],
        };
      });
      if (data.settings) {
        setAppSettings((prev) => ({ ...prev, ...data.settings }));
      }

      if (Array.isArray(data.trades) && data.trades.length > 0) {
        const existingSig = new Set(
          tradesRef.current.map(
            (t) => `${t.symbol}|${t.side}|${t.shares}|${t.price}|${t.tradeDate}`
          )
        );
        for (const tr of data.trades) {
          const sig = `${tr.symbol}|${tr.side}|${tr.shares}|${tr.price}|${tr.tradeDate}`;
          if (existingSig.has(sig)) continue;
          existingSig.add(sig);
          const { id: _id, createdAt: _c, ...payload } = tr;
          try {
            const res = await apiFetch('/api/portfolio/trades', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });
            const json = await res.json();
            if (json?.ok && Array.isArray(json.trades)) {
              setTrades(json.trades);
            }
          } catch {
            // ignore individual trade error
          }
        }
      }

      setToast('นำเข้าข้อมูลพอร์ตและรายการโปรดจากรหัสซิงก์เรียบร้อยแล้ว!');
      fetchUniverse(false);
    },
    [updatePrefs, fetchUniverse]
  );

  // Stream concise live price summary to macOS Menu Bar / Windows System Tray (Electron Desktop only)
  const lastTrayLabelRef = useRef<string>('');
  useEffect(() => {
    const bridge = window.kairoDesktop;
    if (!bridge?.isDesktop || typeof bridge.updateTrayTicker !== 'function') return;

    const parts: string[] = [];
    // Prefer top watchlist item if loaded, otherwise Gold / BTC from marketPulse
    const favId = prefs.watchlist[0];
    const favAsset = favId ? liveAssetMap[favId] : null;
    if (favAsset && favAsset.price > 0) {
      const sym = formatAssetSymbol(favAsset.symbol, favAsset.category);
      const sign = favAsset.changePercent >= 0 ? '+' : '';
      parts.push(`${sym} ${formatAssetPrice(favAsset.price, favAsset)} (${sign}${favAsset.changePercent.toFixed(1)}%)`);
    }
    const goldPulse = marketPulse.find(
      (p) => /gold|xau|ทอง/i.test(p.label) || /gold|xau/i.test(p.symbol)
    );
    if (goldPulse && goldPulse.price && parts.length < 1) {
      const sign = goldPulse.changePercent >= 0 ? '+' : '';
      parts.push(`XAU ${goldPulse.price} (${sign}${goldPulse.changePercent.toFixed(1)}%)`);
    }
    if (parts.length === 0 && marketPulse[0]?.price) {
      const p0 = marketPulse[0];
      const sign = p0.changePercent >= 0 ? '+' : '';
      parts.push(`${p0.label} ${p0.price} (${sign}${p0.changePercent.toFixed(1)}%)`);
    }
    const label = parts.join(' • ');
    if (label && label !== lastTrayLabelRef.current) {
      lastTrayLabelRef.current = label;
      bridge.updateTrayTicker(label).catch(() => {});
    }
  }, [marketPulse, liveAssetMap, prefs.watchlist]);

  const navItems: Array<{
    id: GuideTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    dot?: boolean;
  }> = [
    { id: 'STOCKS', label: 'ตลาด', icon: <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" /> },
    {
      id: 'PORTFOLIO',
      label: 'พอร์ต',
      icon: <Wallet className="w-4 h-4 sm:w-5 sm:h-5" />,
      badge: trades.length > 0 ? trades.length : undefined,
    },
    { id: 'TOOLS', label: 'เทียบ', icon: <Scale className="w-4 h-4 sm:w-5 sm:h-5" /> },
    {
      id: 'FX',
      label: 'แลกเงิน',
      icon: <ArrowLeftRight className="w-4 h-4 sm:w-5 sm:h-5" />,
      dot: goodFxCount > 0,
    },
  ];

  const [embeddedInstalled, setEmbeddedInstalled] = useState<boolean>(() =>
    Boolean(getEdgeAiState().installedModelId)
  );
  useEffect(() => {
    return subscribeEdgeAiState((st) => setEmbeddedInstalled(Boolean(st.installedModelId || st.status === 'READY')));
  }, []);

  const aiBadge = useMemo(
    () => getAIProviderDisplay(appSettings.kairoAI, prefs.geminiApiKey, embeddedInstalled),
    [appSettings.kairoAI, prefs.geminiApiKey, embeddedInstalled]
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[var(--kairo-bg)] text-[var(--kairo-ink)]">
      {/* SYMMETRICAL 3-ZONE LUMINOUS GLASS TOP BAR */}
      <header className="shrink-0 z-40 kairo-glass-bar border-b pt-[env(safe-area-inset-top)]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-7 h-15 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* LEFT ZONE: Brand Identity */}
          <button
            type="button"
            onClick={() => {
              selectAssetAndSyncHash(null);
              setActiveTab('STOCKS');
              setSearchOpen(false);
            }}
            className="flex items-center gap-2.5 cursor-pointer shrink-0 group"
          >
            <div className="relative w-9 h-9 rounded-2xl kairo-ai-gradient flex items-center justify-center shadow-[0_6px_18px_-4px_rgba(37,99,235,0.45)] group-hover:scale-105 transition-transform shrink-0">
              <span className="text-white font-black text-base tracking-tighter leading-none">
                K
              </span>
              <span className="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-65" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border-2 border-[var(--kairo-surface)]" />
              </span>
            </div>
            <div className="hidden sm:flex flex-col items-start leading-none">
              <div className="font-black text-lg tracking-tight text-[var(--kairo-ink)]">
                Kairo<span className="text-blue-600 dark:text-blue-400">Pro</span>
              </div>
              <span className="text-[9.5px] font-bold text-[var(--kairo-ink-muted)] tracking-wide mt-0.5">
                © Mr.KAJORN
              </span>
            </div>
          </button>

          {/* CENTER ZONE: Universal Omni-Search Bar */}
          <div ref={searchBoxRef} className="relative flex-1 min-w-0 max-w-xl">
            <Search className="w-4 h-4 text-[var(--kairo-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="ค้นหาหุ้น, ETF, ทอง, ฟอเร็กซ์ (NVDA, PTT, EUR/USD)..."
              className="w-full pl-9 pr-14 py-2 rounded-full bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] focus:border-blue-500 focus:bg-[var(--kairo-surface)] text-xs sm:text-sm font-medium text-[var(--kairo-ink)] placeholder:text-[var(--kairo-ink-muted)] transition shadow-2xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDebouncedQuery('');
                  setQuickResults([]);
                }}
                aria-label="ล้างคำค้นหา"
                className="w-6 h-6 rounded-full bg-[#E2E8F0] hover:bg-[#CBD5E1] text-[#334155] flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                title="ค้นหาและสั่งงานด่วน (⌘K / Ctrl+K)"
                aria-label="เปิดแถบสั่งงานด่วน ⌘K"
                className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[10px] font-black text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] hover:border-[var(--kairo-border-strong)] absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer transition"
              >
                ⌘K
              </button>
            )}

            {/* Instant Search Results Dropdown (Works on Portfolio, FX, Tools, Detail & Market!) */}
            <AnimatePresence>
              {searchOpen && query.trim().length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.14 }}
                  className="fixed inset-x-3 top-[calc(3.75rem+env(safe-area-inset-top))] sm:absolute sm:inset-x-auto sm:left-0 sm:right-0 sm:top-[calc(100%+8px)] z-50 rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] shadow-[0_18px_48px_rgba(15,23,42,0.18)] overflow-hidden"
                >
                  {searchingQuick && quickResults.length === 0 ? (
                    <div className="py-6 flex items-center justify-center gap-2 text-xs font-bold text-[var(--kairo-ink-muted)]">
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--kairo-accent)]" />
                      <span>กำลังค้นหาสินทรัพย์...</span>
                    </div>
                  ) : quickResults.length === 0 ? (
                    <div className="py-6 text-center text-xs font-semibold text-[var(--kairo-ink-muted)]">
                      ไม่พบสินทรัพย์ที่ตรงกับ “{query.trim()}”
                    </div>
                  ) : (
                    <div className="max-h-[60vh] overflow-y-auto divide-y divide-[var(--kairo-border)]">
                      {quickResults.map((resAsset) => {
                        const isUp = resAsset.changePercent >= 0;
                        const sigDot =
                          resAsset.signal.action === 'ENTRY'
                            ? 'bg-[#0F9670]'
                            : resAsset.signal.action === 'WAIT'
                            ? 'bg-[#B47415]'
                            : 'bg-[#C83E56]';
                        return (
                          <button
                            key={resAsset.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              selectAssetAndSyncHash(resAsset);
                            }}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[var(--kairo-surface-recessed)] text-left transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <AssetLogoAvatar asset={resAsset} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm font-black text-[var(--kairo-ink)] truncate">
                                    {formatAssetSymbol(resAsset.symbol, resAsset.category)}
                                  </span>
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${sigDot}`} />
                                </div>
                                <div className="text-[11px] font-medium text-[var(--kairo-ink-muted)] truncate">
                                  {resAsset.name}
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0 tabular-nums">
                              <div className="text-sm font-black text-[var(--kairo-ink)]">
                                {formatAssetPrice(resAsset.price, resAsset)}
                              </div>
                              <div
                                className={`text-[11px] font-extrabold ${
                                  isUp
                                    ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                                    : 'text-[#B53149] dark:text-[#F07C8F]'
                                }`}
                              >
                                {formatPercent(resAsset.changePercent)}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Market Filter Popover + Separate Small Round Clear X + Sort Controls (inline right after Search Bar) */}
          {!selectedAsset && activeTab === 'STOCKS' && (
            <div ref={filterBoxRef} className="relative flex items-center gap-1.5 shrink-0">
              {(() => {
                const activeAdvCount =
                  (trendingFilter !== 'NONE' ? 1 : 0) +
                  (sectorFilter !== 'ALL' && !sectorFilter.startsWith('FX_') ? 1 : 0) +
                  (openOnly ? 1 : 0);
                const hasAnyFilter =
                  signalFilter !== 'ALL' ||
                  quantFilters.length > 0 ||
                  trendingFilter !== 'NONE' ||
                  sectorFilter !== 'ALL' ||
                  openOnly;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowFilterDrawer((v) => !v)}
                      title="ตัวกรองขั้นสูง"
                      aria-label="ตัวกรองขั้นสูง"
                      className={`h-9 px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 text-xs font-extrabold border transition cursor-pointer shrink-0 ${
                        showFilterDrawer || activeAdvCount > 0
                          ? 'bg-[var(--kairo-accent)] text-white border-[var(--kairo-accent)]'
                          : 'kairo-recessed hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)] hover:text-[var(--kairo-ink)]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">ตัวกรอง</span>
                      {activeAdvCount > 0 && (
                        <span className="w-4 h-4 rounded-full bg-white text-[var(--kairo-accent)] text-[9px] font-black flex items-center justify-center">
                          {activeAdvCount}
                        </span>
                      )}
                    </button>

                    {hasAnyFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setSignalFilter('ALL');
                          setQuantFilters([]);
                          setTrendingFilter('NONE');
                          setSectorFilter('ALL');
                          setOpenOnly(false);
                          setActivePreset(null);
                          setPage(1);
                        }}
                        title="ล้างตัวกรองทั้งหมด"
                        aria-label="ล้างตัวกรองทั้งหมด"
                        className="w-7 h-7 rounded-full bg-[#FFF0F2] text-[#E11D48] hover:bg-[#FFE4E8] border border-[#FECDD3] flex items-center justify-center cursor-pointer shrink-0 transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <div className="relative hidden md:inline-flex items-center shrink-0">
                      <select
                        value={sortBy}
                        onChange={(e) => {
                          setSortBy(e.target.value);
                          setPage(1);
                        }}
                        aria-label="เรียงลำดับสินทรัพย์"
                        className="appearance-none h-9 w-[142px] pl-3.5 pr-8 rounded-full kairo-recessed hover:border-[var(--kairo-border-strong)] text-xs font-extrabold text-[var(--kairo-ink)] cursor-pointer whitespace-nowrap truncate"
                      >
                        <option value="POPULAR">ยอดนิยม</option>
                        <option value="SCORE_DESC">คะแนน AI สูงสุด</option>
                        <option value="CHANGE_DESC">บวกแรงสุด</option>
                        <option value="CHANGE_ASC">ย่อแรงสุด</option>
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--kairo-ink-muted)]" />
                    </div>

                    {/* Top Bar Floating Filter Popover Panel (All filters live right here!) */}
                    <AnimatePresence>
                      {showFilterDrawer && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.98 }}
                          transition={{ duration: 0.15 }}
                          className="absolute right-0 sm:left-0 top-[calc(100%+10px)] z-50 w-[330px] sm:w-[440px] max-w-[calc(100vw-24px)] rounded-2xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] shadow-[0_20px_54px_rgba(15,23,42,0.22)] p-4 space-y-3.5"
                        >
                          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--kairo-border)]">
                            <div className="flex items-center gap-2">
                              <SlidersHorizontal className="w-4 h-4 text-[var(--kairo-accent)]" />
                              <span className="text-xs font-black text-[var(--kairo-ink)]">
                                ตัวกรองเพิ่มเติม
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setActivePreset(null);
                                  setOpenOnly((v) => !v);
                                  setPage(1);
                                }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                                  openOnly
                                    ? 'bg-[#0F9670]/12 border-[#0F9670]/40 text-[#0E7F5F] dark:text-[#4AD1A6]'
                                    : 'kairo-recessed text-[var(--kairo-ink-secondary)]'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    openOnly ? 'bg-[#0F9670] animate-pulse' : 'bg-[var(--kairo-ink-subtle)]'
                                  }`}
                                />
                                <span>เฉพาะตลาดเปิดสด</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowFilterDrawer(false)}
                                aria-label="ปิดตัวกรอง"
                                className="w-6 h-6 rounded-full kairo-recessed text-[var(--kairo-ink-muted)] flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <span className="text-[11px] font-extrabold text-[var(--kairo-ink-muted)]">
                              Trending / สแกนพิเศษ
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {[
                                { id: 'NONE', label: 'ทั้งหมด' },
                                { id: 'WHALE_RACE', label: 'วาฬซิ่ง' },
                                { id: 'SMALL_CAP_ROCKET', label: 'หุ้นจิ๋วพุ่งแรง' },
                                { id: 'NEAR_XD', label: 'ใกล้ขึ้น XD' },
                                { id: 'TOP_GAINERS', label: 'บวกแรง' },
                                { id: 'TOP_LOSERS', label: 'ดิ่งแรง' },
                                { id: 'ETF_HIGH_DIV', label: 'ETF ปันผล 10%+' },
                                { id: 'MOST_ACTIVE', label: 'ซื้อขายสูงสุด' },
                              ].map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => {
                                    setActivePreset(null);
                                    setTrendingFilter(t.id as TrendingFilter);
                                    setPage(1);
                                  }}
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                                    trendingFilter === t.id
                                      ? 'bg-[var(--kairo-accent)] text-white'
                                      : 'kairo-recessed text-[var(--kairo-ink-secondary)] hover:border-[var(--kairo-border-strong)]'
                                  }`}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {categoryFilter !== 'FOREX' && (
                            <div className="space-y-1.5">
                              <span className="text-[11px] font-extrabold text-[var(--kairo-ink-muted)]">
                                กลุ่มธุรกิจ (Sector)
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {[
                                  { id: 'ALL', label: 'ทุกกลุ่ม' },
                                  { id: 'TECH', label: 'Tech' },
                                  { id: 'COMM', label: 'Comm' },
                                  { id: 'CONSUMER', label: 'Consumer' },
                                  { id: 'CONSUMER_DEF', label: 'Defensive' },
                                  { id: 'HEALTHCARE', label: 'Healthcare' },
                                  { id: 'INDUSTRIALS', label: 'Industrials' },
                                  { id: 'MATERIALS', label: 'Materials' },
                                  { id: 'REAL_ESTATE', label: 'Real Estate' },
                                  { id: 'UTILITIES', label: 'Utilities' },
                                  { id: 'FINANCE', label: 'Finance' },
                                ].map((s) => (
                                  <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => {
                                      setActivePreset(null);
                                      setSectorFilter(s.id as SectorFilter);
                                      setPage(1);
                                    }}
                                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${
                                      sectorFilter === s.id
                                        ? 'bg-[var(--kairo-ink)] text-[var(--kairo-surface)]'
                                        : 'kairo-recessed text-[var(--kairo-ink-secondary)]'
                                    }`}
                                  >
                                    {s.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center justify-between pt-2 border-t border-[var(--kairo-border)]">
                            {hasAnyFilter ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setSignalFilter('ALL');
                                  setQuantFilters([]);
                                  setTrendingFilter('NONE');
                                  setSectorFilter('ALL');
                                  setOpenOnly(false);
                                  setActivePreset(null);
                                  setPage(1);
                                }}
                                className="text-[11px] font-extrabold text-[#B53149] dark:text-[#F07C8F] hover:underline cursor-pointer"
                              >
                                ล้างตัวกรองทั้งหมด
                              </button>
                            ) : (
                              <span className="text-[11px] font-medium text-[var(--kairo-ink-muted)]">
                                เลือกกรองผลลัพธ์ได้ทันที
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowFilterDrawer(false)}
                              className="px-3.5 py-1.5 rounded-full bg-[var(--kairo-accent)] text-white text-[11px] font-extrabold cursor-pointer"
                            >
                              เสร็จสิ้น
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </>
                );
              })()}
            </div>
          )}

          {/* RIGHT ZONE: Clean Symmetrical Controls (Kairo Core AI Pill + Theme + Settings + Alerts) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                setSettingsInitialTab('AI');
                setShowSettingsModal(true);
              }}
              className="h-9 px-2.5 sm:px-3 rounded-full kairo-recessed hover:border-blue-500/50 text-[11px] font-extrabold text-[var(--kairo-ink)] inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
              title="ตั้งค่า Kairo Core AI (Gemini / OpenAI / Ollama Local)"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="hidden md:inline max-w-[100px] truncate">{aiBadge.label}</span>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${aiBadge.dotClass}`} />
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.93 }}
              onClick={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              className="w-9 h-9 rounded-full kairo-recessed hover:border-[var(--kairo-border-strong)] inline-flex items-center justify-center transition cursor-pointer shrink-0"
              title={themeMode === 'dark' ? 'สลับเป็นธีมสว่าง (Warm Alabaster)' : 'สลับเป็นธีมมืด (Obsidian Velvet)'}
              aria-label={themeMode === 'dark' ? 'สลับเป็นธีมสว่าง' : 'สลับเป็นธีมมืด'}
            >
              {themeMode === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-indigo-600" />
              )}
            </motion.button>

            <button
              type="button"
              onClick={() => {
                setSettingsInitialTab('GENERAL');
                setShowSettingsModal(true);
              }}
              className="relative w-9 h-9 rounded-full kairo-recessed hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)] hover:text-[var(--kairo-ink)] flex items-center justify-center transition cursor-pointer shrink-0"
              title="ตั้งค่าแอป, Kairo Core AI และซิงก์ข้อมูล"
              aria-label="ตั้งค่าแอป"
            >
              <Settings className="w-4 h-4" />
              {hasAppUpdate && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              )}
            </button>

            <motion.button
              type="button"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.93 }}
              onClick={() => setShowAlertCenter(true)}
              className="relative w-9 h-9 rounded-full kairo-recessed hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)] hover:text-[var(--kairo-ink)] flex items-center justify-center transition cursor-pointer shrink-0"
              title="ศูนย์แจ้งเตือนราคา"
              aria-label="ศูนย์แจ้งเตือน"
            >
              <Bell className="w-4 h-4" />
              {(unreadCount > 0 || activeAlertsCount > 0) && (
                <span
                  className={`absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full text-[9px] font-black flex items-center justify-center border-2 border-[var(--kairo-surface)] ${
                    unreadCount > 0
                      ? 'bg-rose-500 text-white'
                      : 'bg-emerald-500 text-slate-950'
                  }`}
                >
                  {unreadCount > 0 ? unreadCount : activeAlertsCount}
                </span>
              )}
            </motion.button>
          </div>
        </div>
      </header>

      {/* EDGE-TO-EDGE LIVE MARKET TAPE + SESSION COUNTDOWN + REAL FEED LATENCY */}
      <LiveMarketTape
        pulse={marketPulse}
        feedLatencyMs={feedLatencyMs}
        isOnline={isOnline}
        activeCategory={categoryFilter}
        onSelectCategory={(cat) => {
          selectAssetAndSyncHash(null);
          setActiveTab('STOCKS');
          setActivePreset(null);
          setCategoryFilter(cat);
          setPage(1);
        }}
      />

      {/* Live Toast Banner */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 400, damping: 28 }}
            onClick={() => setShowAlertCenter(true)}
            className="fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] rounded-full bg-[#111111] text-white px-4 py-3 shadow-xl flex items-center gap-2.5 font-bold text-xs cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4 text-[#5DF591] shrink-0" />
            <span className="truncate">{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Offline / Reconnect Status Strip */}
      <AnimatePresence>
        {!isOnline && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="shrink-0 bg-[#FFF9EB] border-b border-[#FDE68A] px-4 py-1.5 flex items-center justify-center gap-2 text-xs font-extrabold text-[#92400E]"
          >
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>ไม่มีสัญญาณอินเทอร์เน็ต — กำลังแสดงข้อมูลล่าสุดบนเครื่อง (เมื่อต่อเน็ตจะซิงก์ให้อัตโนมัติ)</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* NATIVE INTERNAL SCROLL CANVAS (STRICT OVERFLOW-X-HIDDEN FOR ALL DEVICES) */}
      <div
        ref={mainScrollRef}
        onScroll={(e) => {
          const top = (e.currentTarget as HTMLDivElement).scrollTop;
          if (top > 460 && !showBackToTop) setShowBackToTop(true);
          else if (top <= 460 && showBackToTop) setShowBackToTop(false);
        }}
        className="flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden overscroll-contain"
      >
        <main className="max-w-[1440px] mx-auto w-full px-3 sm:px-6 lg:px-7 pt-3.5 sm:pt-5 pb-[calc(7rem+env(safe-area-inset-bottom))]">
          <AnimatePresence mode="wait">
            {selectedAsset ? (
              <motion.div
                key={`detail-${selectedAsset.id}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
              >
                <Suspense
                  fallback={
                    <div className="py-20 flex items-center justify-center gap-2 text-xs font-bold text-[#64748B]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#00B843]" />
                      <span>กำลังเปิดหน้ากราฟและแผนวิเคราะห์ AI...</span>
                    </div>
                  }
                >
                  <StockDetailSheet
                    asset={selectedAsset}
                    fxRate={usdThbRate}
                    holding={selectedHolding}
                    isStarred={
                      prefs.watchlist.includes(selectedAsset.id) ||
                      prefs.watchlist.includes(selectedAsset.symbol)
                    }
                    savedCost={
                      prefs.costNotes[selectedAsset.id] ?? prefs.costNotes[selectedAsset.symbol]
                    }
                    savedMemo={
                      prefs.assetMemos?.[selectedAsset.id] ??
                      prefs.assetMemos?.[selectedAsset.symbol] ??
                      ''
                    }
                    geminiApiKey={prefs.geminiApiKey}
                    kairoAIConfig={appSettings.kairoAI}
                    economicEvents={economicEvents}
                    onOpenAISettings={() => {
                      setSettingsInitialTab('AI');
                      setShowSettingsModal(true);
                    }}
                    onSaveGeminiKey={(key) =>
                      updatePrefs((p) => ({ ...p, geminiApiKey: key || undefined }))
                    }
                    onBack={() => selectAssetAndSyncHash(null)}
                    onToggleStar={() => handleToggleWatchlist(selectedAsset.id)}
                    onSaveCostNote={(cost) => handleSaveCostNote(selectedAsset.id, cost)}
                    onSaveAssetMemo={(memo) => handleSaveAssetMemo(selectedAsset.id, memo)}
                    onOpenCreateAlert={() => setAssetAlertModal(selectedAsset)}
                    onQuickSetPlanAlerts={(tp1, sl) =>
                      handleQuickCreatePlanAlerts(selectedAsset, tp1, sl)
                    }
                  />
                </Suspense>
              </motion.div>
            ) : activeTab === 'STOCKS' ? (
              <motion.div
                key="stocks-view"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18 }}
              >
                  <SignalScannerView
                    items={items}
                    loading={loadingMarket}
                    lastUpdated={lastUpdated}
                    onRefreshMarket={() => fetchUniverse(true)}
                    clocks={clocks}
                    marketPulse={marketPulse}
                    counts={counts}
                    categoryTotals={categoryTotals}
                    filteredTotal={filteredTotal}
                    hasMore={hasMore}
                    portfolioSummary={portfolioSummary}
                    categoryFilter={categoryFilter}
                    sectorFilter={sectorFilter}
                    signalFilter={signalFilter}
                    quantFilters={quantFilters}
                    onToggleQuantFilter={handleToggleQuantFilter}
                    onClearQuantFilters={() => {
                      setQuantFilters([]);
                      setPage(1);
                    }}
                    watchlist={prefs.watchlist}
                    costNotes={prefs.costNotes}
                    assetMemos={prefs.assetMemos || {}}
                    displayCurrency={appSettings.displayCurrency}
                    usdThbRate={usdThbRate}
                    kairoAIConfig={appSettings.kairoAI}
                    geminiApiKey={prefs.geminiApiKey}
                    economicEvents={economicEvents}
                    onOpenAISettings={() => {
                      setSettingsInitialTab('AI');
                      setShowSettingsModal(true);
                    }}
                    onQuickSetPlanAlerts={(asset, tp1, sl) =>
                      handleQuickCreatePlanAlerts(asset, tp1, sl)
                    }
                    onToggleDisplayCurrency={() =>
                      handleUpdateAppSettings({
                        displayCurrency:
                          appSettings.displayCurrency === 'THB' ? 'NATIVE' : 'THB',
                      })
                    }
                  onQuickStarIds={handleQuickStarIds}
                  onClearAllFilters={handleClearAllFilters}
                  activePreset={activePreset}
                  onApplyPreset={handleApplyPreset}
                  recentAssets={recentAssets}
                  onSelectRecentById={(id) => {
                    void handleSelectAssetById(id);
                  }}
                  onCategoryChange={(c) => {
                    setActivePreset(null);
                    const isFxSector = sectorFilter.startsWith('FX_');
                    if (c === 'FOREX' && !isFxSector) {
                      setSectorFilter('ALL');
                    } else if (c !== 'FOREX' && isFxSector) {
                      setSectorFilter('ALL');
                    }
                    setCategoryFilter(c);
                    setPage(1);
                  }}
                  onSectorChange={(s) => {
                    setActivePreset(null);
                    setSectorFilter(s);
                    setPage(1);
                  }}
                  onSignalChange={(s) => {
                    setActivePreset(null);
                    setSignalFilter(s);
                    setPage(1);
                  }}
                  onLoadMore={() => setPage((p) => p + 1)}
                  onSelectAsset={(a) => selectAssetAndSyncHash(a)}
                  onInspectAssetIdChange={(id) => {
                    inspectedAssetIdRef.current = id;
                  }}
                  onOpenPortfolio={() => setActiveTab('PORTFOLIO')}
                  onToggleWatchlist={handleToggleWatchlist}
                  onQuickCreateAlert={(a) => setAssetAlertModal(a)}
                />
              </motion.div>
            ) : activeTab === 'PORTFOLIO' ? (
              <motion.div
                key="portfolio-view"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18 }}
              >
                <Suspense
                  fallback={
                    <div className="py-20 flex items-center justify-center gap-2 text-xs font-bold text-[#64748B]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#00B843]" />
                      <span>กำลังโหลดหน้าพอร์ตลงทุน...</span>
                    </div>
                  }
                >
                  <PortfolioView
                    trades={trades}
                    liveAssetMap={liveAssetMap}
                    usdThbRate={usdThbRate}
                    watchlist={prefs.watchlist}
                    geminiApiKey={prefs.geminiApiKey}
                    onSaveGeminiKey={(key) =>
                      updatePrefs((p) => ({ ...p, geminiApiKey: key || undefined }))
                    }
                    onAddTrade={handleAddTrade}
                    onDeleteTrade={handleDeleteTrade}
                    onSelectAsset={(a) => selectAssetAndSyncHash(a)}
                  />
                </Suspense>
              </motion.div>
            ) : activeTab === 'TOOLS' ? (
              <motion.div
                key="tools-view"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18 }}
              >
                <Suspense
                  fallback={
                    <div className="py-20 flex items-center justify-center gap-2 text-xs font-bold text-[#64748B]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#00B843]" />
                      <span>กำลังโหลดหน้าเปรียบเทียบและ DCA...</span>
                    </div>
                  }
                >
                  <ToolsView
                    usdThbRate={usdThbRate}
                    onSelectAsset={(a) => selectAssetAndSyncHash(a)}
                  />
                </Suspense>
              </motion.div>
            ) : (
              <motion.div
                key="fx-view"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.18 }}
              >
                <Suspense
                  fallback={
                    <div className="py-20 flex items-center justify-center gap-2 text-xs font-bold text-[#64748B]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#00B843]" />
                      <span>กำลังโหลดหน้าเรทแลกเงิน...</span>
                    </div>
                  }
                >
                  <FXTimingView
                    fxMap={fxMap}
                    selectedCode={selectedFXCode}
                    onSelectCode={setSelectedFXCode}
                    onOpenFXAlert={(fx) => setFxAlertModal(fx)}
                  />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Subtle Copyright & Risk Disclaimer Footer */}
          <footer className="mt-8 pt-4 border-t border-[var(--kairo-border)] space-y-1.5 text-center">
            <div className="flex items-center justify-center gap-2 text-[11px] font-semibold text-[var(--kairo-ink-subtle)] flex-wrap">
              <span>© {new Date().getFullYear()} Mr.KAJORN</span>
              <span>•</span>
              <span>KairoPro — สงวนลิขสิทธิ์</span>
              <span>•</span>
              <button
                type="button"
                onClick={() => setShowUpdateModal(true)}
                className="hover:text-[var(--kairo-ink)] underline decoration-dotted underline-offset-2 transition cursor-pointer tabular-nums"
              >
                v{APP_VERSION} (อัปเดตซอฟต์แวร์)
              </button>
            </div>
            <p className="text-[10px] text-[var(--kairo-ink-subtle)] font-medium leading-relaxed max-w-2xl mx-auto">
              คำเตือน: การลงทุนมีความเสี่ยง ข้อมูล กราฟ และสัญญาณวิเคราะห์ AI ในแอปนี้เป็นเพียงเครื่องมือประกอบการศึกษาและตัดสินใจเท่านั้น โปรดศึกษาข้อมูลและพิจารณาความเสี่ยงด้วยตนเองก่อนตัดสินใจลงทุนทุกครั้ง
            </p>
          </footer>
        </main>
      </div>

      {/* UNIVERSAL FLOATING GLASS BOTTOM NAVIGATION DOCK */}
      <div className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] inset-x-0 z-30 flex justify-center px-3 pointer-events-none">
        <motion.nav
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={KAIRO_SPRING_SNAPPY}
          className="pointer-events-auto w-full max-w-[460px] kairo-dock-shell rounded-3xl sm:rounded-full p-1.5 grid grid-cols-4 gap-1"
        >
          {navItems.map((tab) => {
            const active = !selectedAsset && activeTab === tab.id;
            return (
              <motion.button
                key={tab.id}
                type="button"
                whileHover={{ scale: active ? 1 : 1.03 }}
                whileTap={{ scale: 0.94 }}
                onMouseEnter={() => {
                  if (tab.id === 'PORTFOLIO') void preloadPortfolioView();
                  else if (tab.id === 'TOOLS') void preloadToolsView();
                  else if (tab.id === 'FX') void preloadFXView();
                }}
                onFocus={() => {
                  if (tab.id === 'PORTFOLIO') void preloadPortfolioView();
                  else if (tab.id === 'TOOLS') void preloadToolsView();
                  else if (tab.id === 'FX') void preloadFXView();
                }}
                onClick={() => {
                  triggerSoftHaptic();
                  selectAssetAndSyncHash(null);
                  setActiveTab(tab.id);
                }}
                className={`relative py-2 px-1.5 sm:px-3 rounded-2xl sm:rounded-full flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'text-white'
                    : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="kairo-nav-pill"
                    transition={KAIRO_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-2xl sm:rounded-full kairo-ai-gradient shadow-[0_6px_18px_-4px_rgba(37,99,235,0.5)] -z-10"
                  />
                )}
                <span className="relative z-10 flex items-center justify-center">{tab.icon}</span>
                <span className="relative z-10 text-[10px] sm:text-xs font-extrabold leading-none whitespace-nowrap">
                  {tab.label}
                </span>
                {tab.badge !== undefined && (
                  <span className="z-10 absolute top-1 right-2 sm:static min-w-[16px] h-[16px] px-1 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-black flex items-center justify-center">
                    {tab.badge}
                  </span>
                )}
                {tab.dot && !active && (
                  <span className="z-10 absolute top-1.5 right-2.5 sm:static w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
                )}
              </motion.button>
            );
          })}
        </motion.nav>
      </div>

      {/* Modals & Drawers */}
      {showAlertCenter && (
        <AlertCenterDrawer
          alerts={prefs.alerts}
          notifications={prefs.notifications}
          autoAlertWatchlistEntry={prefs.autoAlertWatchlistEntry}
          soundEnabled={prefs.soundEnabled}
          onClose={() => setShowAlertCenter(false)}
          onMarkAllRead={() =>
            updatePrefs((p) => ({
              ...p,
              notifications: p.notifications.map((n) => ({ ...n, read: true })),
            }))
          }
          onClearNotifications={() =>
            updatePrefs((p) => ({ ...p, notifications: [] }))
          }
          onDeleteAlert={(id) =>
            updatePrefs((p) => ({ ...p, alerts: p.alerts.filter((a) => a.id !== id) }))
          }
          onToggleAlert={(id) =>
            updatePrefs((p) => ({
              ...p,
              alerts: p.alerts.map((a) =>
                a.id === id
                  ? {
                      ...a,
                      enabled: a.triggered ? true : !a.enabled,
                      triggered: false,
                    }
                  : a
              ),
            }))
          }
          onToggleAutoWatchlist={() =>
            updatePrefs((p) => ({
              ...p,
              autoAlertWatchlistEntry: !p.autoAlertWatchlistEntry,
            }))
          }
          onToggleSound={() =>
            updatePrefs((p) => ({ ...p, soundEnabled: !p.soundEnabled }))
          }
          onSendTestAlert={handleSendTestAlert}
          onNavigateTarget={async (type, targetId) => {
            if (type === 'FX') {
              setSelectedAsset(null);
              setActiveTab('FX');
              setSelectedFXCode(targetId as FXCurrencyCode);
            } else {
              try {
                const res = await apiFetch(
                  `/api/universe/detail?id=${encodeURIComponent(targetId)}`
                );
                const json = await res.json();
                if (json?.item) selectAssetAndSyncHash(json.item);
              } catch {
                // ignore
              }
            }
          }}
        />
      )}

      {assetAlertModal && (
        <CreateAssetAlertModal
          asset={assetAlertModal}
          onClose={() => setAssetAlertModal(null)}
          onCreate={(cond, val) => handleCreateAssetAlert(assetAlertModal, cond, val)}
        />
      )}

      {fxAlertModal && (
        <CreateFXAlertModal
          fx={fxAlertModal}
          onClose={() => setFxAlertModal(null)}
          onCreate={handleCreateFXAlert}
        />
      )}

      <AppUpdateModal
        open={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        onUpdateAvailableChange={(avail) => setHasAppUpdate(avail)}
      />

      <Suspense fallback={null}>
        {showSettingsModal && (
          <AppSettingsModal
            open={showSettingsModal}
            initialTab={settingsInitialTab}
            onClose={() => setShowSettingsModal(false)}
            settings={appSettings}
            onUpdateSettings={handleUpdateAppSettings}
            themeMode={themeMode}
            onToggleTheme={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            prefs={prefs}
            onSaveGeminiKey={(key) =>
              updatePrefs((p) => ({ ...p, geminiApiKey: key || undefined }))
            }
            trades={trades}
            onImportSyncedPrefs={(data) => {
              void handleImportSyncedPrefs(data);
            }}
          />
        )}

        {showCommandPalette && (
          <CommandPaletteModal
            open={showCommandPalette}
            onClose={() => setShowCommandPalette(false)}
            recents={recentAssets}
            themeMode={themeMode}
            onSelectAsset={(asset) => selectAssetAndSyncHash(asset)}
            onSelectAssetById={(id) => {
              void handleSelectAssetById(id);
            }}
            onNavigateTab={(tab) => {
              selectAssetAndSyncHash(null);
              setActiveTab(tab);
            }}
            onToggleTheme={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            onOpenSettings={() => {
              setSettingsInitialTab('GENERAL');
              setShowSettingsModal(true);
            }}
            onOpenUpdateModal={() => setShowUpdateModal(true)}
          />
        )}
      </Suspense>

      {/* Floating Scroll-to-Top Button */}
      <AnimatePresence>
        {showBackToTop && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.85, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 12 }}
            transition={{ duration: 0.16 }}
            onClick={() => mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            title="กลับขึ้นด้านบนสุด"
            aria-label="กลับขึ้นด้านบนสุด"
            className="fixed right-4 sm:right-6 bottom-[calc(5.2rem+env(safe-area-inset-bottom))] z-30 w-10 h-10 rounded-full bg-[#111111] hover:bg-[#262626] text-[#5DF591] border border-white/15 shadow-[0_8px_24px_rgba(15,23,42,0.22)] flex items-center justify-center cursor-pointer"
          >
            <ArrowUp className="w-4 h-4" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Initial Startup Readiness Splash Screen */}
      <AnimatePresence>
        {!bootScreenDismissed && (
          <StartupSplashScreen
            checks={startupChecks}
            assetCount={categoryTotals.ALL || items.length}
            allReady={allStartupReady}
            slowNetwork={slowNetworkBoot}
            onEnterAnyway={() => setBootScreenDismissed(true)}
          />
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
};

export default App;
