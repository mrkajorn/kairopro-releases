import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  BellPlus,
  Check,
  Copy,
  Maximize2,
  Pin,
  Star,
  X,
} from 'lucide-react';
import type {
  KairoAIConfig,
  KairoCoreAnalysis,
  RawCandle,
  UniverseAssetItem,
} from '../types';
import type { EconomicCalendarEvent } from '../engine/economicCalendar';
import { apiFetch } from '../engine/apiFetch';
import {
  loadPersistedKairoCorePlan,
  recomputeKairoCoreSizing,
  runKairoCoreAnalysis,
  runQuantFallbackKairoCore,
} from '../engine/kairoCoreEngine';
import { isLeveragedFxInstrument } from '../engine/forexAiEngine';
import { evaluateNewsRiskShield } from '../utils/newsRiskShield';
import { getCryptoDisplayName } from '../utils/cryptoAssets';
import { formatAssetPrice, formatAssetSymbol, formatPercent } from '../utils/format';
import { getCategoryTheme } from '../utils/themeTokens';
import { KAIRO_SPRING_SNAPPY } from '../utils/motion';
import { AssetLogoAvatar, PriceFlashSpan } from './SignalScannerView';
import { MiniPriceTrajectorySVG, TradeRangeTrackSVG } from './VisualWidgets';
import { KairoCorePanel } from './KairoCorePanel';

interface AssetQuickInspectorProps {
  asset: UniverseAssetItem;
  usdThbRate: number;
  kairoAIConfig: KairoAIConfig;
  geminiApiKey?: string;
  economicEvents?: EconomicCalendarEvent[];
  isStarred: boolean;
  isPinned: boolean;
  onToggleStar: () => void;
  onTogglePin: () => void;
  onQuickCreateAlert: () => void;
  onQuickSetPlanAlerts?: (tp1: number, sl: number) => void;
  onOpenAISettings?: () => void;
  onExpandFullscreen: (asset: UniverseAssetItem) => void;
  onClose: () => void;
}

export const AssetQuickInspector: React.FC<AssetQuickInspectorProps> = ({
  asset,
  usdThbRate,
  kairoAIConfig,
  geminiApiKey,
  economicEvents = [],
  isStarred,
  isPinned,
  onToggleStar,
  onTogglePin,
  onQuickCreateAlert,
  onQuickSetPlanAlerts,
  onOpenAISettings,
  onExpandFullscreen,
  onClose,
}) => {
  const [candles, setCandles] = useState<RawCandle[]>([]);
  const [loadingCandles, setLoadingCandles] = useState<boolean>(true);
  const [copiedPrice, setCopiedPrice] = useState<boolean>(false);

  const isFxUnitInit = isLeveragedFxInstrument(asset);
  const [accountBalanceUsd, setAccountBalanceUsd] = useState<number>(
    () => kairoAIConfig.defaultAccountBalanceUsd || 10_000
  );
  const [riskPct, setRiskPct] = useState<number>(
    () => (isFxUnitInit ? kairoAIConfig.defaultForexRiskPct || 1 : kairoAIConfig.defaultStockRiskPct || 2.5)
  );
  const [leverage, setLeverage] = useState<number>(
    () => kairoAIConfig.defaultForexLeverage || 100
  );
  const [livePlan, setLivePlan] = useState<KairoCoreAnalysis | null>(null);
  const [runningAi, setRunningAi] = useState<boolean>(false);

  const activeAssetIdRef = useRef<string>(asset.id);
  activeAssetIdRef.current = asset.id;

  // 150ms debounced, abortable real candle fetch — zero stale races when clicking rapidly
  useEffect(() => {
    setCandles([]);
    setLoadingCandles(true);
    setLivePlan(null);
    setRunningAi(false);

    const ctrl = new AbortController();
    const assetId = asset.id;
    const timer = setTimeout(() => {
      apiFetch(`/api/universe/detail?id=${encodeURIComponent(assetId)}`, {
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (ctrl.signal.aborted || activeAssetIdRef.current !== assetId) return;
          if (Array.isArray(json?.candles)) {
            setCandles(json.candles);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!ctrl.signal.aborted && activeAssetIdRef.current === assetId) {
            setLoadingCandles(false);
          }
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [asset.id]);

  // Synchronous instant plan: persisted LLM plan if present (with live recomputed sizing!), otherwise instant Quant Fallback.
  // Never fires an automatic surprise LLM request while scanning rows!
  const activePlan = useMemo<KairoCoreAnalysis>(() => {
    const base = livePlan || loadPersistedKairoCorePlan(asset.id, '1D');
    if (base) {
      return recomputeKairoCoreSizing(base, {
        asset,
        accountBalanceUsd,
        riskPct,
        leverage,
        usdThbRate,
      });
    }
    return runQuantFallbackKairoCore({
      asset,
      timeframe: '1D',
      candles,
      accountBalanceUsd,
      riskPct,
      leverage,
      usdThbRate,
    });
  }, [livePlan, asset, candles, accountBalanceUsd, riskPct, leverage, usdThbRate]);

  const handleRunLiveAnalysis = async (forceRefresh: boolean) => {
    const reqAssetId = asset.id;
    setRunningAi(true);
    try {
      const result = await runKairoCoreAnalysis(
        {
          asset,
          timeframe: '1D',
          candles,
          accountBalanceUsd,
          riskPct,
          leverage,
          usdThbRate,
          forceRefresh,
        },
        kairoAIConfig,
        geminiApiKey
      );
      if (activeAssetIdRef.current === reqAssetId) {
        setLivePlan(result);
      }
    } finally {
      if (activeAssetIdRef.current === reqAssetId) {
        setRunningAi(false);
      }
    }
  };

  const trajectoryCloses = useMemo(() => {
    if (candles.length < 3) return [];
    const base = candles
      .slice(-44)
      .map((c) => c.close)
      .filter((v) => Number.isFinite(v) && v > 0);
    if (Number.isFinite(asset.price) && asset.price > 0) {
      base.push(asset.price);
    }
    return base;
  }, [candles, asset.price]);

  const newsRiskAlert = useMemo(
    () => evaluateNewsRiskShield(asset, economicEvents),
    [asset, economicEvents]
  );

  const up = asset.changePercent >= 0;
  const sig = asset.signal;
  const catTheme = getCategoryTheme(asset.category);
  const isShortSig =
    Boolean(sig.actionLabel?.includes('SELL') || sig.shortReason?.includes('SELL')) ||
    (sig.stopLoss > sig.idealEntryHigh && sig.takeProfit1 < sig.idealEntryLow);
  const isFxUnit = isLeveragedFxInstrument(asset);

  const handleCopyPrice = () => {
    const str = formatAssetPrice(asset.price, asset);
    navigator.clipboard?.writeText(str).catch(() => {});
    setCopiedPrice(true);
    setTimeout(() => setCopiedPrice(false), 1400);
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 18 }}
      transition={KAIRO_SPRING_SNAPPY}
      aria-label={`แผงวิเคราะห์ด่วน ${asset.symbol}`}
      className="hidden xl:flex xl:flex-col w-[380px] 2xl:w-[420px] shrink-0 sticky top-4 self-start max-h-[calc(100dvh-9.5rem)] rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] overflow-hidden shadow-[0_12px_32px_-16px_rgba(15,23,42,0.16)]"
    >
      {/* Top Sticky Identity & Quick Action Bar */}
      <div className="px-4 py-3.5 border-b border-[var(--kairo-border)] space-y-3 shrink-0 bg-[var(--kairo-surface)]">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <AssetLogoAvatar asset={asset} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-base font-black text-[var(--kairo-ink)] tracking-tight truncate">
                  {formatAssetSymbol(asset.symbol, asset.category)}
                </h3>
                {asset.session === 'OPEN' && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#0F9670] dark:bg-[#30C596] animate-pulse shrink-0"
                    title={asset.sessionLabelThai}
                  />
                )}
                <span
                  className={`inline-flex items-center gap-1 text-[9.5px] font-extrabold px-1.5 py-0.5 rounded-full border ${catTheme.softSurfaceClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${catTheme.dotClass}`} />
                  <span>{catTheme.labelThai}</span>
                </span>
              </div>
              <div className="text-[11px] font-medium text-[var(--kairo-ink-muted)] truncate">
                {asset.category === 'CRYPTO'
                  ? getCryptoDisplayName(asset.symbol, asset.name)
                  : asset.name}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onExpandFullscreen(asset)}
              title="เปิดหน้ากราฟและรายละเอียดเต็มจอ"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--kairo-accent)] hover:opacity-92 text-white text-[10.5px] font-extrabold transition cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              <span>ขยายเต็มจอ</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดแผงวิเคราะห์ด่วน"
              className="w-7 h-7 rounded-lg hover:bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Price + Inline Quick Controls */}
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <PriceFlashSpan
              price={asset.price}
              className="text-2xl font-black text-[var(--kairo-ink)] tabular-nums tracking-tight leading-none"
            >
              {formatAssetPrice(asset.price, asset)}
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

          <div className="inline-flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePin}
              title={isPinned ? 'เลิกปักหมุด' : 'ปักหมุดไว้บนสุด'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                isPinned
                  ? 'bg-[var(--kairo-accent-soft)] text-[var(--kairo-accent)]'
                  : 'text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)]'
              }`}
            >
              <Pin className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleCopyPrice}
              title={copiedPrice ? 'คัดลอกราคาแล้ว' : 'คัดลอกราคาสด'}
              className={`p-1.5 rounded-lg transition cursor-pointer ${
                copiedPrice
                  ? 'text-[#0E7F5F] dark:text-[#4AD1A6]'
                  : 'text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)]'
              }`}
            >
              {copiedPrice ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onQuickCreateAlert}
              title="ตั้งแจ้งเตือนราคา"
              className="p-1.5 rounded-lg text-[var(--kairo-ink-subtle)] hover:text-[var(--kairo-ink)] hover:bg-[var(--kairo-surface-recessed)] transition cursor-pointer"
            >
              <BellPlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleStar}
              title={isStarred ? 'นำออกจากรายการโปรด' : 'เพิ่มในรายการโปรด'}
              className="p-1.5 rounded-lg hover:bg-[var(--kairo-surface-recessed)] transition cursor-pointer"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  isStarred ? 'fill-amber-500 text-amber-500' : 'text-[var(--kairo-ink-subtle)]'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {/* Real Daily Close Trajectory Mini Chart */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--kairo-ink-muted)] tabular-nums">
            <span>แนวโน้มราคาปิดจริง (1D • 45 แท่งล่าสุด)</span>
            <span>
              RSI {Math.round(sig.rsi14)} • R:R {sig.riskReward}x
            </span>
          </div>
          {loadingCandles ? (
            <div className="h-[74px] w-full rounded-xl skeleton-shimmer" />
          ) : trajectoryCloses.length >= 3 ? (
            <div className="pt-1">
              <MiniPriceTrajectorySVG closes={trajectoryCloses} isUp={up} height={74} />
            </div>
          ) : (
            <div className="h-12 flex items-center justify-center text-[11px] font-semibold text-[var(--kairo-ink-subtle)] border border-dashed border-[var(--kairo-border)] rounded-xl">
              กดขยายเต็มจอเพื่อดูกราฟแท่งเทียนเต็มรูปแบบ
            </div>
          )}
        </div>

        {/* Full Interactive Precision Vernier Scale */}
        <div className="pt-3 border-t border-[var(--kairo-border)]">
          <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--kairo-ink-muted)] mb-1">
            <span>สเกลโซนแผนเทรด (SL · โซนเข้า · TP1)</span>
            <span>{isFxUnit ? 'Engine B • FX' : 'Engine A • Spot'}</span>
          </div>
          <TradeRangeTrackSVG
            asset={asset}
            currentPrice={asset.price}
            stopLoss={sig.stopLoss}
            entryLow={sig.idealEntryLow}
            entryHigh={sig.idealEntryHigh}
            tp1={sig.takeProfit1}
            tp2={sig.takeProfit2}
            direction={isShortSig ? 'SHORT' : 'LONG'}
            action={sig.action}
          />
        </div>

        {/* Kairo Core Dual-Engine Analysis Panel (Instant Persisted/Quant + Manual Live LLM Button) */}
        <div className="pt-3 border-t border-[var(--kairo-border)]">
          <KairoCorePanel
            asset={asset}
            livePrice={asset.price}
            timeframe="1D"
            plan={activePlan}
            loading={runningAi}
            config={kairoAIConfig}
            accountBalanceUsd={accountBalanceUsd}
            riskPct={riskPct}
            leverage={leverage}
            onChangeBalanceUsd={setAccountBalanceUsd}
            onChangeRiskPct={setRiskPct}
            onChangeLeverage={setLeverage}
            onRunLiveAnalysis={handleRunLiveAnalysis}
            onOpenAISettings={onOpenAISettings}
            onQuickSetAlerts={onQuickSetPlanAlerts}
            newsRiskAlert={newsRiskAlert}
            hideTrack
          />
        </div>
      </div>
    </motion.aside>
  );
};
