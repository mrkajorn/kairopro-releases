import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Sparkles,
  ShieldAlert,
  Target,
  TrendingUp,
  BellPlus,
  Copy,
  Check,
  Settings,
  AlertTriangle,
  Cpu,
  BookOpen,
  ChevronDown,
  Loader2,
  CheckCircle2,
  Sliders,
  Download,
  Cpu as CpuIcon,
  ShieldCheck,
} from 'lucide-react';
import type { NewsRiskAlert } from '../utils/newsRiskShield';
import type {
  KairoAIConfig,
  KairoCoreAnalysis,
  KairoCorePlanStatus,
  UniverseAssetItem,
} from '../types';
import { evaluateKairoCorePlanStatus, extractKairoCoreLevels } from '../engine/kairoCoreEngine';
import {
  DEFAULT_EMBEDDED_MODEL_ID,
  getEdgeAiState,
  installAndLoadEmbeddedModel,
  subscribeEdgeAiState,
  type EdgeAiState,
} from '../engine/embeddedEdgeAi';
import { getKairoSignalTheme } from '../utils/themeTokens';
import { KAIRO_SPRING_SNAPPY } from '../utils/motion';
import { MiniScoreRing, TradeRangeTrackSVG } from './VisualWidgets';

interface KairoCorePanelProps {
  asset: UniverseAssetItem;
  livePrice: number;
  timeframe: string;
  plan: KairoCoreAnalysis | null;
  loading: boolean;
  config: KairoAIConfig;
  accountBalanceUsd: number;
  riskPct: number;
  leverage: number;
  onChangeBalanceUsd: (val: number) => void;
  onChangeRiskPct: (val: number) => void;
  onChangeLeverage: (val: number) => void;
  onRunLiveAnalysis: (forceRefresh: boolean) => void;
  onOpenAISettings?: () => void;
  onQuickSetAlerts?: (tp1: number, sl: number) => void;
  newsRiskAlert?: NewsRiskAlert | null;
  hideTrack?: boolean;
}

const PROVIDER_LABELS: Record<string, { label: string; className: string }> = {
  EMBEDDED_EDGE: {
    label: 'Built-in Edge AI',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  },
  GEMINI: {
    label: 'Gemini Live',
    className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  OPENAI_COMPAT: {
    label: 'Cloud LLM',
    className: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30',
  },
  LOCAL_LLM: {
    label: 'Local Edge AI',
    className: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
  },
  QUANT_FALLBACK: {
    label: 'Quant Fallback',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
};

export const KairoCorePanel: React.FC<KairoCorePanelProps> = ({
  asset,
  livePrice,
  timeframe,
  plan,
  loading,
  accountBalanceUsd,
  riskPct,
  leverage,
  onChangeBalanceUsd,
  onChangeRiskPct,
  onChangeLeverage,
  onRunLiveAnalysis,
  onOpenAISettings,
  onQuickSetAlerts,
  newsRiskAlert = null,
  hideTrack = false,
}) => {
  const [showProContext, setShowProContext] = useState<boolean>(true);
  const [showSizingInputs, setShowSizingInputs] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [alertSet, setAlertSet] = useState<boolean>(false);
  const [edgeState, setEdgeState] = useState<EdgeAiState>(() => getEdgeAiState());

  useEffect(() => {
    return subscribeEdgeAiState(setEdgeState);
  }, []);

  const planStatus: KairoCorePlanStatus = useMemo(
    () => (plan ? evaluateKairoCorePlanStatus(plan, livePrice) : 'ACTIVE'),
    [plan, livePrice]
  );

  const numericLevels = useMemo(
    () => (plan ? plan._meta?.levels || extractKairoCoreLevels(plan) : null),
    [plan]
  );

  const signalTheme = plan ? getKairoSignalTheme(plan.signal) : null;
  const isForexEngine = plan?.analysis_engine === 'Forex';
  const providerMeta =
    PROVIDER_LABELS[plan?._meta?.provider || 'QUANT_FALLBACK'] || PROVIDER_LABELS.QUANT_FALLBACK;

  const handleCopy = () => {
    if (!plan) return;
    const summary = [
      `Kairo Core [${plan.analysis_engine}] — ${asset.symbol} (${timeframe})`,
      `Signal: ${plan.signal} (${plan.conviction_score}/100)`,
      `Entry: ${plan.execution_plan.entry_zone}`,
      `SL: ${plan.execution_plan.stop_loss}`,
      `TP1: ${plan.execution_plan.take_profit_levels[0] || '-'} | TP2: ${plan.execution_plan.take_profit_levels[1] || '-'}`,
      `Risk: ${plan.execution_plan.position_sizing.risk_amount_usd} | Size: ${plan.execution_plan.position_sizing.recommended_size}`,
      `Summary: ${plan.beginner_translation}`,
    ].join('\n');
    navigator.clipboard?.writeText(summary).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleQuickAlert = () => {
    if (!onQuickSetAlerts || !numericLevels?.tp1 || !numericLevels?.stopLoss) return;
    onQuickSetAlerts(numericLevels.tp1, numericLevels.stopLoss);
    setAlertSet(true);
    setTimeout(() => setAlertSet(false), 2400);
  };

  if (!plan && loading) {
    return (
      <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
        <div className="w-11 h-11 rounded-2xl kairo-ai-gradient text-white flex items-center justify-center shadow-md">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-black text-[var(--kairo-ink)]">
            Kairo Core กำลังวิเคราะห์ข้อมูลตลาด...
          </div>
          <div className="text-xs font-semibold text-[var(--kairo-ink-muted)]">
            กำลังประมวลผล OHLCV, SMC, Order Block และคำนวณขนาดไม้ ({timeframe})
          </div>
        </div>
      </div>
    );
  }

  if (!plan || !signalTheme) return null;

  return (
    <div className="space-y-3.5">
      {/* Header Strip: Engine Badge + Provider Pill + Live Run Trigger */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black tracking-wide border ${
              isForexEngine
                ? 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30'
                : 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/30'
            }`}
          >
            <Cpu className="w-3 h-3 shrink-0" />
            <span>{isForexEngine ? 'ENGINE B • LEVERAGED FX' : 'ENGINE A • SPOT STOCK'}</span>
          </span>

          <button
            type="button"
            onClick={onOpenAISettings}
            title="ตั้งค่าผู้ให้บริการ Kairo Core AI"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-extrabold border transition cursor-pointer hover:opacity-85 ${providerMeta.className}`}
          >
            <span>{providerMeta.label}</span>
          </button>
        </div>

        <motion.button
          type="button"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.95 }}
          transition={KAIRO_SPRING_SNAPPY}
          disabled={loading}
          onClick={() => onRunLiveAnalysis(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full kairo-ai-gradient text-white text-[11px] font-extrabold shadow-[0_6px_16px_-4px_rgba(37,99,235,0.5)] hover:opacity-95 transition cursor-pointer disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>{loading ? 'กำลังวิเคราะห์...' : 'วิเคราะห์ด้วย Kairo Core'}</span>
        </motion.button>
      </div>

      {/* News Risk Shield Banner (Real Macro Calendar Event within 2h) */}
      {newsRiskAlert && (
        <div
          className={`rounded-xl px-3 py-2 border flex items-start gap-2 text-[11px] font-bold ${
            newsRiskAlert.severity === 'IMMINENT'
              ? 'bg-[#C83E56]/10 dark:bg-[#EB6B80]/12 border-[#C83E56]/30 text-[#B53149] dark:text-[#F07C8F]'
              : 'bg-[#B47415]/10 dark:bg-[#E5AF52]/12 border-[#B47415]/30 text-[#965F0E] dark:text-[#E5AF52]'
          }`}
        >
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="min-w-0 leading-snug">
            <span className="font-black">
              News Risk Shield ({newsRiskAlert.country} • {newsRiskAlert.timeThai} น.)
            </span>
            <span className="mx-1">•</span>
            <span>{newsRiskAlert.titleThai}</span>
            <span className="ml-1.5 opacity-85 tabular-nums">
              {newsRiskAlert.minutesUntil <= 0
                ? '(กำลังประกาศ — ความผันผวนสูง)'
                : `(อีก ${newsRiskAlert.minutesUntil} นาที — ระวังสเปรดถ่าง)`}
            </span>
          </div>
        </div>
      )}

      {/* Live Price Invalidation / Target Hit Alert Banner */}
      {planStatus !== 'ACTIVE' && (
        <div
          className={`rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-2 text-xs font-bold ${
            planStatus === 'SL_BREACHED'
              ? 'bg-rose-500/12 border-rose-500/35 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {planStatus === 'SL_BREACHED' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">
              {planStatus === 'SL_BREACHED'
                ? 'ราคาทะลุจุด Stop Loss แล้ว — แผนเดิมหมดอายุ กดวิเคราะห์ใหม่'
                : planStatus === 'TP2_HIT'
                ? 'ราคาถึงเป้าหมาย TP2 แล้ว — ควรวางแผนรอบใหม่'
                : 'ราคาถึงเป้าหมาย TP1 แล้ว — พิจารณาแบ่งทำกำไร/เลื่อน SL'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onRunLiveAnalysis(true)}
            className="shrink-0 px-2.5 py-1 rounded-full bg-[var(--kairo-surface)] text-[var(--kairo-ink)] border border-[var(--kairo-border)] text-[10.5px] font-black cursor-pointer"
          >
            อัปเดตแผน
          </button>
        </div>
      )}

      {/* Verdict Hero: Signal Pill + Animated Conviction Ring */}
      <div className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 ${signalTheme.surfaceClass}`}>
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-black tracking-wide border ${signalTheme.pillClass}`}
            >
              {plan.signal}
            </span>
            <span className={`text-xs font-extrabold ${signalTheme.textClass}`}>
              {signalTheme.labelThai}
            </span>
          </div>
          <div className="text-[11px] font-semibold text-[var(--kairo-ink-muted)] truncate">
            กรอบเวลา {timeframe} • โมเดล {plan._meta?.model || 'Kairo Core'}
          </div>
        </div>

        <div className="flex flex-col items-center gap-0.5 shrink-0">
          <MiniScoreRing score={plan.conviction_score} size={50} strokeWidth={4.2} />
          <span className="text-[9.5px] font-extrabold text-[var(--kairo-ink-muted)]">
            ความเชื่อมั่น
          </span>
        </div>
      </div>

      {/* Prominent Beginner Translation Callout */}
      <div className="rounded-2xl kairo-recessed p-3.5 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-black text-blue-600 dark:text-blue-400">
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>สรุปเข้าใจง่ายสำหรับมือใหม่</span>
        </div>
        <p className="text-xs font-semibold text-[var(--kairo-ink)] leading-relaxed">
          {plan.beginner_translation}
        </p>
      </div>

      {/* Precision Vernier Interactive SL <-> Entry <-> TP1 Telemetry Track */}
      {!hideTrack &&
        numericLevels &&
        typeof numericLevels.stopLoss === 'number' &&
        typeof numericLevels.entryLow === 'number' &&
        typeof numericLevels.entryHigh === 'number' &&
        typeof numericLevels.tp1 === 'number' &&
        numericLevels.stopLoss > 0 &&
        numericLevels.entryLow > 0 &&
        numericLevels.entryHigh > 0 &&
        numericLevels.tp1 > 0 && (
          <div className="py-2.5 border-y border-[var(--kairo-border)]">
            <TradeRangeTrackSVG
              asset={asset}
              currentPrice={livePrice}
              stopLoss={numericLevels.stopLoss}
              entryLow={numericLevels.entryLow}
              entryHigh={numericLevels.entryHigh}
              tp1={numericLevels.tp1}
              tp2={typeof numericLevels.tp2 === 'number' && numericLevels.tp2 > 0 ? numericLevels.tp2 : undefined}
              direction={
                plan.signal === 'SELL' || plan.signal === 'STRONG SELL'
                  ? 'SHORT'
                  : 'LONG'
              }
              action={plan.signal === 'WAIT' ? 'WAIT' : 'ENTRY'}
            />
          </div>
        )}

      {/* Open Hairline 2x2 Execution Plan Coordinates */}
      <div className="grid grid-cols-2 border border-[var(--kairo-border)] rounded-xl overflow-hidden divide-x divide-y divide-[var(--kairo-border)] bg-[var(--kairo-surface)] tabular-nums">
        <div className="p-2.5 space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-[#965F0E] dark:text-[#E5AF52]">
            <Target className="w-3 h-3 shrink-0" />
            <span>โซนเข้า (Entry)</span>
          </div>
          <div className="text-xs sm:text-[13px] font-black text-[var(--kairo-ink)] break-words leading-snug">
            {plan.execution_plan.entry_zone}
          </div>
        </div>

        <div className="p-2.5 space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-[#B53149] dark:text-[#EB6B80]">
            <ShieldAlert className="w-3 h-3 shrink-0" />
            <span>ตัดขาดทุน (SL)</span>
          </div>
          <div className="text-xs sm:text-[13px] font-black text-[#B53149] dark:text-[#F07C8F] break-words leading-snug">
            {plan.execution_plan.stop_loss}
          </div>
        </div>

        <div className="p-2.5 space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-[#0E7F5F] dark:text-[#30C596]">
            <TrendingUp className="w-3 h-3 shrink-0" />
            <span>เป้าหมายที่ 1 (TP1)</span>
          </div>
          <div className="text-xs sm:text-[13px] font-black text-[#0E7F5F] dark:text-[#4AD1A6] break-words leading-snug">
            {plan.execution_plan.take_profit_levels[0] || '—'}
          </div>
        </div>

        <div className="p-2.5 space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-[#236B87] dark:text-[#66BCDD]">
            <TrendingUp className="w-3 h-3 shrink-0" />
            <span>เป้าหมายที่ 2 (TP2)</span>
          </div>
          <div className="text-xs sm:text-[13px] font-black text-[#236B87] dark:text-[#66BCDD] break-words leading-snug">
            {plan.execution_plan.take_profit_levels[1] || '—'}
          </div>
        </div>
      </div>

      {/* Position Sizing Output + Interactive Capital/Risk Controls */}
      <div className="rounded-2xl kairo-recessed p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
              ขนาดไม้แนะนำ ({isForexEngine ? `ทุน $${accountBalanceUsd.toLocaleString()} • เสี่ยง ${riskPct}% • 1:${leverage}` : `ทุน $${accountBalanceUsd.toLocaleString()} • เสี่ยง ${riskPct}%`})
            </div>
            <div className="text-sm font-black text-[var(--kairo-ink)] tabular-nums mt-0.5">
              {plan.execution_plan.position_sizing.recommended_size}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">เงินเสี่ยงสูงสุด</div>
            <div className="text-sm font-black text-rose-600 dark:text-rose-400 tabular-nums">
              {plan.execution_plan.position_sizing.risk_amount_usd}
            </div>
          </div>
        </div>

        <div className="pt-1.5 border-t border-[var(--kairo-border)] space-y-1">
          <button
            type="button"
            onClick={() => setShowSizingInputs((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <Sliders className="w-3 h-3" />
            <span>{showSizingInputs ? 'ซ่อนตัวปรับทุน/ความเสี่ยง' : 'ปรับทุนและ % ความเสี่ยง'}</span>
          </button>

          {plan._meta?.verifiedMathNote && (
            <div className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 leading-snug">
              {plan._meta.verifiedMathNote}
            </div>
          )}
        </div>

        {showSizingInputs && (
          <div className={`grid gap-2 pt-1 ${isForexEngine ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">ทุน ($ USD)</span>
              <input
                type="number"
                min={50}
                step={500}
                value={accountBalanceUsd}
                onChange={(e) => onChangeBalanceUsd(Math.max(50, Number(e.target.value) || 1000))}
                className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">ความเสี่ยง (%)</span>
              <input
                type="number"
                min={0.25}
                max={10}
                step={0.25}
                value={riskPct}
                onChange={(e) => onChangeRiskPct(Math.min(10, Math.max(0.25, Number(e.target.value) || 1)))}
                className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
              />
            </label>
            {isForexEngine && (
              <label className="space-y-1">
                <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">Leverage</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={50}
                  value={leverage}
                  onChange={(e) => onChangeLeverage(Math.min(1000, Math.max(1, Number(e.target.value) || 100)))}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
                />
              </label>
            )}
          </div>
        )}
      </div>

      {/* Pro Technical Context (Expandable SMC / TA / Liquidity Breakdown) */}
      <div className="rounded-2xl kairo-recessed overflow-hidden">
        <button
          type="button"
          onClick={() => setShowProContext((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="text-[11px] font-black text-[var(--kairo-ink-secondary)]">
            มุมมองเทคนิคเชิงลึก (SMC / TA / Market Context)
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[var(--kairo-ink-muted)] transition-transform ${
              showProContext ? 'rotate-180' : ''
            }`}
          />
        </button>
        {showProContext && (
          <div className="px-3.5 pb-3 pt-0.5 text-[11.5px] font-medium text-[var(--kairo-ink-secondary)] leading-relaxed border-t border-[var(--kairo-border)]">
            {plan.market_context}
          </div>
        )}
      </div>

      {/* Action Footer: 1-Click Alert + Copy + AI Settings */}
      <div className="grid grid-cols-3 gap-2 pt-0.5">
        <button
          type="button"
          onClick={handleQuickAlert}
          disabled={!onQuickSetAlerts || !numericLevels?.tp1 || !numericLevels?.stopLoss}
          className={`py-2 px-2 rounded-xl border text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-45 ${
            alertSet
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'kairo-recessed hover:border-emerald-500/45 text-[var(--kairo-ink)]'
          }`}
        >
          {alertSet ? <Check className="w-3.5 h-3.5" /> : <BellPlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
          <span className="truncate">{alertSet ? 'ตั้งเตือนแล้ว' : 'ตั้งเตือนแผน'}</span>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className={`py-2 px-2 rounded-xl border text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            copied
              ? 'bg-blue-500/15 border-blue-500/35 text-blue-700 dark:text-blue-300'
              : 'kairo-recessed hover:border-blue-500/45 text-[var(--kairo-ink)]'
          }`}
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />}
          <span className="truncate">{copied ? 'คัดลอกแล้ว' : 'คัดลอกแผน'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAISettings}
          className="py-2 px-2 rounded-xl border kairo-recessed hover:border-violet-500/45 text-[11px] font-extrabold text-[var(--kairo-ink)] inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          <span className="truncate">ตั้งค่า AI</span>
        </button>
      </div>

      {/* 1-Click Ollama + Built-in WebGPU Upgrade Banner when running Quant Fallback */}
      {plan._meta?.provider === 'QUANT_FALLBACK' && (
        <div className="rounded-xl bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] p-3 space-y-2">
          {edgeState.status === 'DOWNLOADING' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-extrabold">
                <span className="text-[var(--kairo-accent)] truncate">{edgeState.statusText}</span>
                <span className="text-[var(--kairo-accent)] tabular-nums">{edgeState.progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--kairo-svg-track)] overflow-hidden">
                <div
                  className="h-full rounded-full kairo-ai-gradient transition-all duration-300"
                  style={{ width: `${edgeState.progressPct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--kairo-ink-secondary)]">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--kairo-accent)] shrink-0" />
                <span>อัปเกรดเป็น LLM จริงบนเครื่อง (Ollama หรือ WebGPU ฟรี 100%)</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {onOpenAISettings && (
                  <button
                    type="button"
                    onClick={onOpenAISettings}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full kairo-ai-gradient text-white text-[10.5px] font-extrabold shadow-xs hover:opacity-95 cursor-pointer"
                  >
                    <CpuIcon className="w-3 h-3" />
                    <span>ติดตั้ง Ollama</span>
                  </button>
                )}
                {edgeState.webGpuAvailable && (
                  <button
                    type="button"
                    onClick={() => {
                      void installAndLoadEmbeddedModel(DEFAULT_EMBEDDED_MODEL_ID)
                        .then(() => onRunLiveAnalysis(true))
                        .catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--kairo-surface)] border border-[var(--kairo-border)] hover:border-[var(--kairo-accent)] text-[var(--kairo-ink)] text-[10.5px] font-extrabold cursor-pointer transition"
                  >
                    <Download className="w-3 h-3 text-[var(--kairo-accent)]" />
                    <span>WebGPU 1 คลิก</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
