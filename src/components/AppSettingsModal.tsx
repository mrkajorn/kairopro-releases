import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  X,
  Settings,
  Type,
  Sun,
  Moon,
  Zap,
  BatteryCharging,
  EyeOff,
  Eye,
  Volume2,
  VolumeX,
  QrCode,
  Copy,
  Check,
  Download,
  Upload,
  Trash2,
  ShieldCheck,
  AlertCircle,
  Banknote,
  Laptop,
  Sparkles,
  Cpu,
  Cloud,
  Server,
  Loader2,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Play,
  ExternalLink,
} from 'lucide-react';
import type { KairoAIConfig, KairoAIProvider, PortfolioTrade, UserGuidePrefs } from '../types';
import {
  type AppRuntimeSettings,
  type FontScaleOption,
  type SyncedBundleData,
  decodeKairoSyncCode,
  encodeKairoSyncCode,
  parseFullBackupJson,
} from '../engine/appSettingsStore';
import { testKairoAIConnection } from '../engine/kairoCoreEngine';
import {
  clearEmbeddedModelCache,
  EMBEDDED_AI_MODELS,
  getEdgeAiState,
  installAndLoadEmbeddedModel,
  subscribeEdgeAiState,
  type EdgeAiState,
} from '../engine/embeddedEdgeAi';
import {
  getOllamaHostStatus,
  getOllamaPullStatus,
  triggerOllamaInstall,
  triggerOllamaPull,
  triggerOllamaStart,
  type OllamaHostStatus,
  type OllamaPullStatus,
} from '../engine/ollamaClient';
import { OLLAMA_OFFICIAL_DOWNLOADS, OLLAMA_RECOMMENDED_MODELS } from '../utils/ollamaUtils';
import { KAIRO_SPRING_SNAPPY } from '../utils/motion';

export type SettingsModalTab = 'GENERAL' | 'AI' | 'SYNC';

interface AppSettingsModalProps {
  open: boolean;
  initialTab?: SettingsModalTab;
  onClose: () => void;
  settings: AppRuntimeSettings;
  onUpdateSettings: (patch: Partial<AppRuntimeSettings>) => void;
  themeMode: 'light' | 'dark';
  onToggleTheme: () => void;
  prefs: UserGuidePrefs;
  onSaveGeminiKey?: (key: string) => void;
  trades: PortfolioTrade[];
  onImportSyncedPrefs: (data: SyncedBundleData) => void;
}

export const AppSettingsModal: React.FC<AppSettingsModalProps> = ({
  open,
  initialTab = 'GENERAL',
  onClose,
  settings,
  onUpdateSettings,
  themeMode,
  onToggleTheme,
  prefs,
  onSaveGeminiKey,
  trades,
  onImportSyncedPrefs,
}) => {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [geminiDraft, setGeminiDraft] = useState<string>(prefs.geminiApiKey || '');
  const [testingAI, setTestingAI] = useState<boolean>(false);
  const [aiTestResult, setAiTestResult] = useState<{
    ok: boolean;
    message: string;
    models?: string[];
  } | null>(null);
  const [edgeState, setEdgeState] = useState<EdgeAiState>(() => getEdgeAiState());
  const [ollamaStatus, setOllamaStatus] = useState<OllamaHostStatus | null>(null);
  const [probingOllama, setProbingOllama] = useState<boolean>(false);
  const [ollamaActionBusy, setOllamaActionBusy] = useState<'install' | 'start' | null>(null);
  const [ollamaFeedback, setOllamaFeedback] = useState<{ ok: boolean; msg: string; manualUrl?: string } | null>(null);
  const [ollamaPull, setOllamaPull] = useState<OllamaPullStatus>({
    status: 'IDLE',
    model: '',
    progressPct: 0,
    detail: '',
  });

  useEffect(() => {
    return subscribeEdgeAiState(setEdgeState);
  }, []);

  const refreshOllamaStatus = async () => {
    setProbingOllama(true);
    try {
      const st = await getOllamaHostStatus();
      setOllamaStatus(st);
    } finally {
      setProbingOllama(false);
    }
  };

  useEffect(() => {
    if (!open || tab !== 'AI') return;
    let cancelled = false;
    void refreshOllamaStatus();
    void getOllamaPullStatus().then((p) => {
      if (!cancelled && p && p.status !== 'IDLE') setOllamaPull(p);
    });
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'AI' || ollamaPull.status !== 'PULLING') return;
    let cancelled = false;
    const id = setInterval(() => {
      void getOllamaPullStatus().then((st) => {
        if (cancelled) return;
        setOllamaPull(st);
        if (st.status === 'DONE') {
          void refreshOllamaStatus();
          if (st.model) {
            onUpdateSettings({
              kairoAI: {
                ...settings.kairoAI,
                provider: 'LOCAL_LLM',
                localBaseUrl: 'http://127.0.0.1:11434/v1',
                localModel: st.model,
              },
            });
            setOllamaFeedback({
              ok: true,
              msg: `ดาวน์โหลดและสลับใช้โมเดล ${st.model} บน Ollama เรียบร้อยแล้ว`,
            });
          }
        } else if (st.status === 'ERROR') {
          setOllamaFeedback({
            ok: false,
            msg: st.error || st.detail || 'ดาวน์โหลดโมเดลไม่สำเร็จ กรุณาตรวจสอบพื้นที่ดิสก์และอินเทอร์เน็ต',
          });
        }
      });
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [open, tab, ollamaPull.status, settings.kairoAI, onUpdateSettings]);

  const handleInstallOllama = async () => {
    setOllamaActionBusy('install');
    setOllamaFeedback(null);
    try {
      const res = await triggerOllamaInstall();
      setOllamaFeedback({ ok: res.ok, msg: res.message, manualUrl: res.manualUrl });
      await refreshOllamaStatus();
    } catch (err: any) {
      setOllamaFeedback({ ok: false, msg: err?.message || 'ไม่สามารถติดตั้ง Ollama อัตโนมัติได้' });
    } finally {
      setOllamaActionBusy(null);
    }
  };

  const handleStartOllama = async () => {
    setOllamaActionBusy('start');
    setOllamaFeedback(null);
    try {
      const res = await triggerOllamaStart();
      setOllamaFeedback({ ok: res.ok, msg: res.message });
      await refreshOllamaStatus();
    } catch (err: any) {
      setOllamaFeedback({ ok: false, msg: err?.message || 'ไม่สามารถเปิด Ollama ได้' });
    } finally {
      setOllamaActionBusy(null);
    }
  };

  const handlePullOllamaModel = async (modelId: string) => {
    setOllamaFeedback(null);
    setOllamaPull({
      status: 'PULLING',
      model: modelId,
      progressPct: 2,
      detail: `กำลังสั่ง Ollama ดึงโมเดล ${modelId}...`,
    });
    const res = await triggerOllamaPull(modelId);
    if (!res.ok) {
      setOllamaPull({ status: 'ERROR', model: modelId, progressPct: 0, detail: res.message, error: res.message });
      setOllamaFeedback({ ok: false, msg: res.message });
    }
  };
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrTooLarge, setQrTooLarge] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [importInput, setImportInput] = useState<string>('');
  const [importFeedback, setImportFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [cacheClearedMsg, setCacheClearedMsg] = useState<boolean>(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktop = Boolean(window.kairoDesktop?.isDesktop);
  const [desktopPrefs, setDesktopPrefs] = useState<{
    closeToTray: boolean;
    openAtLogin: boolean;
  }>({ closeToTray: true, openAtLogin: false });

  useEffect(() => {
    if (!open || !isDesktop || !window.kairoDesktop?.getDesktopPrefs) return;
    window.kairoDesktop
      .getDesktopPrefs()
      .then((p) => {
        if (p) setDesktopPrefs({ closeToTray: p.closeToTray, openAtLogin: p.openAtLogin });
      })
      .catch(() => {});
  }, [open, isDesktop]);

  const handleToggleDesktopPref = async (key: 'closeToTray' | 'openAtLogin') => {
    if (!window.kairoDesktop?.setDesktopPrefs) return;
    const nextVal = !desktopPrefs[key];
    setDesktopPrefs((prev) => ({ ...prev, [key]: nextVal }));
    try {
      const saved = await window.kairoDesktop.setDesktopPrefs({ [key]: nextVal });
      if (saved) {
        setDesktopPrefs({ closeToTray: saved.closeToTray, openAtLogin: saved.openAtLogin });
      }
    } catch {
      // ignore
    }
  };

  const handleExportFullJson = () => {
    const bundle = {
      appName: 'KairoPro',
      exportedAt: new Date().toISOString(),
      watchlist: prefs.watchlist || [],
      costNotes: prefs.costNotes || {},
      assetMemos: prefs.assetMemos || {},
      alerts: prefs.alerts || [],
      trades: trades || [],
      settings,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KairoPro-Full-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setImportFeedback({
      type: 'ok',
      msg: `บันทึกไฟล์สำรองทั้งแอปแล้ว (${trades.length} เทรด • ${prefs.watchlist.length} รายการโปรด)`,
    });
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = parseFullBackupJson(text);
      if (!res.ok) {
        setImportFeedback({ type: 'err', msg: res.error });
        return;
      }
      onImportSyncedPrefs(res.data);
      setImportFeedback({
        type: 'ok',
        msg: `กู้ข้อมูลจากไฟล์สำเร็จ! พอร์ต ${res.counts.trades} รายการ • รายการโปรด ${res.counts.watchlist} ตัว`,
      });
    } catch {
      setImportFeedback({ type: 'err', msg: 'ไม่สามารถอ่านไฟล์สำรองได้' });
    }
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setGeminiDraft(prefs.geminiApiKey || '');
      setAiTestResult(null);
    }
  }, [open, initialTab, prefs.geminiApiKey]);

  const updateAI = (patch: Partial<KairoAIConfig>) => {
    onUpdateSettings({ kairoAI: { ...settings.kairoAI, ...patch } });
  };

  const handleTestAI = async () => {
    if (onSaveGeminiKey && geminiDraft.trim() !== (prefs.geminiApiKey || '').trim()) {
      onSaveGeminiKey(geminiDraft.trim());
    }
    setTestingAI(true);
    setAiTestResult(null);
    try {
      const res = await testKairoAIConnection(settings.kairoAI, geminiDraft.trim());
      setAiTestResult({ ok: res.ok, message: res.message, models: res.models });
    } catch (err: any) {
      setAiTestResult({ ok: false, message: err?.message || 'ไม่สามารถเชื่อมต่อได้' });
    } finally {
      setTestingAI(false);
    }
  };

  const syncCode = useMemo(
    () => (open ? encodeKairoSyncCode(prefs, trades) : ''),
    [open, prefs, trades]
  );

  useEffect(() => {
    if (!open || tab !== 'SYNC' || !syncCode) return;
    if (syncCode.length > 2400) {
      setQrDataUrl('');
      setQrTooLarge(true);
      return;
    }
    setQrTooLarge(false);
    QRCode.toDataURL(syncCode, {
      width: 210,
      margin: 1,
      color: { dark: '#111111', light: '#FFFFFF' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [open, tab, syncCode]);

  const parsedPreview = useMemo(() => {
    if (!importInput.trim()) return null;
    return decodeKairoSyncCode(importInput);
  }, [importInput]);

  if (!open) return null;

  const handleCopySyncCode = () => {
    navigator.clipboard?.writeText(syncCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleApplyImport = () => {
    const res = decodeKairoSyncCode(importInput);
    if (!res.ok) {
      setImportFeedback({ type: 'err', msg: res.error });
      return;
    }
    onImportSyncedPrefs(res.data);
    setImportFeedback({
      type: 'ok',
      msg: `นำเข้าสำเร็จ! พอร์ต ${res.counts.trades} รายการ • รายการโปรด ${res.counts.watchlist} ตัว • แจ้งเตือน ${res.counts.alerts} จุด`,
    });
    setImportInput('');
  };

  const handleClearTempCache = () => {
    try {
      const keep = new Set([
        'kairo_theme_mode',
        'kairo_app_settings_v1',
        'kairo_recent_assets_v1',
        'kairo_locked_ai_plans_v2',
        'dime_guide_prefs_v2',
        'dime_active_tab_v1',
        'dime_selected_fx_v1',
        'kairopro_update_feed_url_v1',
      ]);
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && !keep.has(k)) localStorage.removeItem(k);
      }
    } catch {
      // ignore
    }
    setCacheClearedMsg(true);
    setTimeout(() => setCacheClearedMsg(false), 2600);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-[#0F172A]/45 backdrop-blur-xs"
        />

        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          transition={{ duration: 0.18 }}
          className="relative z-10 w-full max-w-xl max-h-[min(88dvh,720px)] flex flex-col rounded-3xl kairo-surface overflow-hidden"
        >
          {/* Fixed Header */}
          <div className="shrink-0 px-5 py-4 border-b border-[var(--kairo-border)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl kairo-ai-gradient text-white flex items-center justify-center shrink-0 shadow-[0_8px_20px_-6px_rgba(37,99,235,0.5)]">
                <Settings className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-base font-black text-[var(--kairo-ink)] leading-tight">
                  ตั้งค่าระบบ & Kairo Core AI
                </h2>
                <p className="text-[11px] font-semibold text-[var(--kairo-ink-muted)]">
                  จัดการ AI, การแสดงผล, ความเป็นส่วนตัว และซิงก์พอร์ตข้ามเครื่อง
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่างตั้งค่า"
              className="w-8 h-8 rounded-full kairo-recessed hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)] flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Symmetrical 3-Tab Switcher with Spring Pill */}
          <div className="shrink-0 px-5 pt-3 pb-2">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl kairo-recessed">
              {(
                [
                  { id: 'GENERAL', label: 'ทั่วไป', icon: <Settings className="w-3.5 h-3.5" /> },
                  { id: 'AI', label: 'Kairo Core AI', icon: <Sparkles className="w-3.5 h-3.5" /> },
                  { id: 'SYNC', label: 'ซิงก์ & สำรอง', icon: <QrCode className="w-3.5 h-3.5" /> },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`relative py-2 px-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      active
                        ? 'text-white'
                        : 'text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="kairo-settings-tab-pill"
                        transition={KAIRO_SPRING_SNAPPY}
                        className={`absolute inset-0 rounded-xl -z-0 ${
                          item.id === 'AI' ? 'kairo-ai-gradient shadow-sm' : 'kairo-spring-pill shadow-sm'
                        }`}
                      />
                    )}
                    <span className="relative z-10">{item.icon}</span>
                    <span className="relative z-10 truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-3.5">
            {tab === 'GENERAL' ? (
              <>
                {/* Font Scale */}
                <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-black text-[var(--kairo-ink)]">
                      <Type className="w-4 h-4 text-[#00A83E]" />
                      ขนาดตัวอักษรทั้งแอป
                    </span>
                    <span className="text-[11px] font-bold text-[var(--kairo-ink-muted)]">
                      {settings.fontScale === 'xlarge'
                        ? 'ใหญ่มาก (115%)'
                        : settings.fontScale === 'large'
                        ? 'ใหญ่สบายตา (107%)'
                        : 'มาตรฐาน (100%)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'normal', label: 'ปกติ', sub: '100%' },
                        { id: 'large', label: 'ใหญ่', sub: '107%' },
                        { id: 'xlarge', label: 'ใหญ่มาก', sub: '115%' },
                      ] as { id: FontScaleOption; label: string; sub: string }[]
                    ).map((opt) => {
                      const active = settings.fontScale === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateSettings({ fontScale: opt.id })}
                          className={`rounded-xl py-2.5 px-2 border text-center transition cursor-pointer ${
                            active
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-[var(--kairo-surface)] text-[var(--kairo-ink)] border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)]'
                          }`}
                        >
                          <div className="text-xs font-black">{opt.label}</div>
                          <div
                            className={`text-[10px] font-semibold ${
                              active ? 'text-[#5DF591]' : 'text-[#94A3B8]'
                            }`}
                          >
                            {opt.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Theme & Power Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] hover:border-[#CBD5E1] p-3.5 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {themeMode === 'dark' ? (
                        <Moon className="w-4 h-4 text-[#FBBF24]" />
                      ) : (
                        <Sun className="w-4 h-4 text-[#F59E0B]" />
                      )}
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">ธีมหน้าจอ</div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          {themeMode === 'dark' ? 'โหมดมืดถนอมสายตา' : 'โหมดสว่างสะอาดตา'}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-extrabold px-2 py-1 rounded-full bg-[var(--kairo-accent)] text-white">
                      สลับ
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        powerMode: settings.powerMode === 'realtime' ? 'eco' : 'realtime',
                      })
                    }
                    className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] hover:border-[#CBD5E1] p-3.5 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {settings.powerMode === 'realtime' ? (
                        <Zap className="w-4 h-4 text-[#00A83E]" />
                      ) : (
                        <BatteryCharging className="w-4 h-4 text-[#0284C7]" />
                      )}
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">ความเร็วอัปเดต</div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          {settings.powerMode === 'realtime' ? 'เรียลไทม์สุดขีด' : 'ประหยัดแบต/เน็ต'}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-extrabold px-2 py-1 rounded-full bg-[#0F9670]/14 text-[#0E7F5F] dark:text-[#4AD1A6]">
                      {settings.powerMode === 'realtime' ? 'สด' : 'ประหยัด'}
                    </span>
                  </button>
                </div>

                {/* Privacy Mode & Sound Toggle */}
                <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] divide-y divide-[var(--kairo-border)]">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        displayCurrency: settings.displayCurrency === 'THB' ? 'NATIVE' : 'THB',
                      })
                    }
                    className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <Banknote
                        className={`w-4 h-4 ${
                          settings.displayCurrency === 'THB' ? 'text-[#00A83E]' : 'text-[var(--kairo-ink-muted)]'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">
                          แสดงราคาเป็นเงินบาท (฿ THB) ในหน้าตลาด
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          แปลงราคาหุ้นสหรัฐฯ/ทองคำเป็นบาทไทยทันทีเพื่อให้เปรียบเทียบง่าย
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-black shrink-0 ${
                        settings.displayCurrency === 'THB'
                          ? 'bg-[#0F9670] text-white'
                          : 'bg-[var(--kairo-surface)] text-[var(--kairo-ink-muted)] border border-[var(--kairo-border)]'
                      }`}
                    >
                      {settings.displayCurrency === 'THB' ? '฿ THB' : '$ ต้นทาง'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ privacyHideBalances: !settings.privacyHideBalances })
                    }
                    className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {settings.privacyHideBalances ? (
                        <EyeOff className="w-4 h-4 text-[#00A83E]" />
                      ) : (
                        <Eye className="w-4 h-4 text-[var(--kairo-ink-muted)]" />
                      )}
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">
                          ซ่อนยอดเงินพอร์ต (Privacy Mode)
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          เบลอตัวเลขเงินในพอร์ตเวลาเปิดในที่สาธารณะหรือแชร์หน้าจอ
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-10 h-6 rounded-full p-0.5 transition flex items-center shrink-0 ${
                        settings.privacyHideBalances ? 'bg-[#00C853] justify-end' : 'bg-[#CBD5E1] justify-start'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
                    className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {settings.soundEnabled ? (
                        <Volume2 className="w-4 h-4 text-[#00A83E]" />
                      ) : (
                        <VolumeX className="w-4 h-4 text-[var(--kairo-ink-muted)]" />
                      )}
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">
                          เสียงเตือนเมื่อราคาถึงเป้า TP / SL
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          ส่งเสียงกระดิ่งนุ่มๆ เมื่อราคาถึงจุดที่ตั้งแจ้งเตือนไว้
                        </div>
                      </div>
                    </div>
                    <span
                      className={`w-10 h-6 rounded-full p-0.5 transition flex items-center shrink-0 ${
                        settings.soundEnabled ? 'bg-[#00C853] justify-end' : 'bg-[#CBD5E1] justify-start'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>
                </div>

                {/* Desktop App Lifecycle Settings (only inside Electron Desktop App) */}
                {isDesktop && (
                  <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] divide-y divide-[var(--kairo-border)]">
                    <div className="px-3.5 py-2 flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--kairo-ink-muted)]">
                      <Laptop className="w-3.5 h-3.5 text-[#00A83E]" />
                      <span>ตั้งค่าโปรแกรมบนคอมพิวเตอร์ (Desktop)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleDesktopPref('openAtLogin')}
                      className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">
                          เปิดอัตโนมัติเมื่อเปิดเครื่องคอมพิวเตอร์
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          เตรียมราคาตลาดและเฝ้าแจ้งเตือน TP/SL ตั้งแต่เริ่มใช้งานเครื่อง
                        </div>
                      </div>
                      <span
                        className={`w-10 h-6 rounded-full p-0.5 transition flex items-center shrink-0 ${
                          desktopPrefs.openAtLogin
                            ? 'bg-[#00C853] justify-end'
                            : 'bg-[#CBD5E1] justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleDesktopPref('closeToTray')}
                      className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-black text-[var(--kairo-ink)]">
                          กดปิดหน้าต่าง [X] ให้พับลง Menu Bar / System Tray
                        </div>
                        <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)]">
                          {desktopPrefs.closeToTray
                            ? 'พับทำงานพื้นหลัง (รับแจ้งเตือนราคาต่อเนื่อง)'
                            : 'ออกจากโปรแกรมทันทีเมื่อกดปิดหน้าต่าง'}
                        </div>
                      </div>
                      <span
                        className={`w-10 h-6 rounded-full p-0.5 transition flex items-center shrink-0 ${
                          desktopPrefs.closeToTray
                            ? 'bg-[#00C853] justify-end'
                            : 'bg-[#CBD5E1] justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                  </div>
                )}

                {/* Maintenance */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleClearTempCache}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--kairo-surface-muted)] hover:bg-[var(--kairo-surface-subtle)] text-xs font-bold text-[#475569] transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ล้างแคชชั่วคราว (พอร์ตไม่หาย)</span>
                  </button>
                  {cacheClearedMsg && (
                    <span className="text-[11px] font-extrabold text-[#00A83E]">
                      ล้างแคชเรียบร้อยแล้ว!
                    </span>
                  )}
                </div>
              </>
            ) : tab === 'AI' ? (
              /* TAB 2: Unified 3-Tier Kairo Core AI Hub (Ollama Local • WebGPU Edge • Cloud API) */
              <div className="space-y-4">
                <div className="rounded-xl bg-[var(--kairo-accent-soft)] border border-[var(--kairo-accent)]/25 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-[var(--kairo-accent)] font-semibold leading-relaxed">
                  <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Kairo Core Dual-Engine</strong> แยกตรรกะอัตโนมัติระหว่าง{' '}
                    <strong>Engine A (หุ้น/ETF Spot)</strong> และ{' '}
                    <strong>Engine B (Forex/ทอง/น้ำมัน Lot Size)</strong> พร้อมลำดับ Auto: Ollama Local → Built-in WebGPU → Cloud API → Quant
                  </span>
                </div>

                {/* TIER 1: OLLAMA LOCAL AI (1-CLICK INSTALLER + MODEL MANAGER) */}
                <div className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="inline-flex items-center gap-1.5 text-xs font-black text-[var(--kairo-ink)]">
                        <Laptop className="w-4 h-4 text-[var(--kairo-accent)] shrink-0" />
                        <span>ระดับ 1: Ollama Local AI (พลังวิเคราะห์สูง • ฟรี 100%)</span>
                      </div>
                      <p className="text-[11px] font-medium text-[var(--kairo-ink-muted)] leading-snug">
                        ติดตั้งและรันโมเดล AI ระดับ 7B บนเครื่องของคุณโดยตรง ข้อมูลส่วนตัวไม่ออกนอกเครื่อง ไม่เสียค่าโทเคน
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {ollamaStatus?.running ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0F9670]/12 border border-[#0F9670]/30 text-[10px] font-black text-[#0E7F5F] dark:text-[#4AD1A6]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0F9670] animate-pulse" />
                          <span>ทำงาน ({ollamaStatus.models.length} โมเดล)</span>
                        </span>
                      ) : ollamaStatus?.installed ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#B47415]/12 border border-[#B47415]/30 text-[10px] font-black text-[#965F0E] dark:text-[#E5AF52]">
                          <span>ติดตั้งแล้ว (ยังไม่เปิด)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--kairo-surface-recessed)] border border-[var(--kairo-border)] text-[10px] font-bold text-[var(--kairo-ink-muted)]">
                          <span>ยังไม่ได้ติดตั้ง</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => void refreshOllamaStatus()}
                        disabled={probingOllama}
                        title="ตรวจสอบสถานะ Ollama อีกครั้ง"
                        className="w-7 h-7 rounded-full border border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] flex items-center justify-center text-[var(--kairo-ink-muted)] hover:text-[var(--kairo-ink)] transition cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${probingOllama ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Primary 1-Click Lifecycle CTA (Install / Start / Active) */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {!ollamaStatus?.installed ? (
                      <>
                        <button
                          type="button"
                          disabled={ollamaActionBusy !== null}
                          onClick={() => void handleInstallOllama()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full kairo-ai-gradient text-white text-xs font-extrabold shadow-xs hover:opacity-95 transition cursor-pointer disabled:opacity-55"
                        >
                          {ollamaActionBusy === 'install' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {ollamaActionBusy === 'install'
                              ? 'กำลังดาวน์โหลดและติดตั้ง Ollama...'
                              : 'ติดตั้ง Ollama (1 คลิก)'}
                          </span>
                        </button>
                        <a
                          href={OLLAMA_OFFICIAL_DOWNLOADS.page}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-full border border-[var(--kairo-border)] hover:border-[var(--kairo-border-strong)] text-[11px] font-bold text-[var(--kairo-ink-secondary)] transition"
                        >
                          <span>ดาวน์โหลดเอง (ollama.com)</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </>
                    ) : !ollamaStatus.running ? (
                      <button
                        type="button"
                        disabled={ollamaActionBusy !== null}
                        onClick={() => void handleStartOllama()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0F9670] hover:opacity-92 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-55"
                      >
                        {ollamaActionBusy === 'start' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        <span>{ollamaActionBusy === 'start' ? 'กำลังเปิด Ollama...' : 'เปิด Ollama ทันที'}</span>
                      </button>
                    ) : (
                      <div className="text-[11px] font-semibold text-[#0E7F5F] dark:text-[#4AD1A6] inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Ollama พร้อมทำงานที่ {ollamaStatus.endpoint}</span>
                      </div>
                    )}
                  </div>

                  {/* Action Feedback */}
                  {ollamaFeedback && (
                    <div
                      className={`rounded-xl px-3 py-2 text-[11px] font-bold border ${
                        ollamaFeedback.ok
                          ? 'bg-[#0F9670]/10 border-[#0F9670]/30 text-[#0E7F5F] dark:text-[#4AD1A6]'
                          : 'bg-[#C83E56]/10 border-[#C83E56]/30 text-[#B53149] dark:text-[#F07C8F]'
                      }`}
                    >
                      {ollamaFeedback.msg}
                    </div>
                  )}

                  {/* Live Model Pull Progress Bar */}
                  {ollamaPull.status === 'PULLING' && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] font-extrabold">
                        <span className="text-[var(--kairo-accent)] truncate">
                          กำลังดึง {ollamaPull.model}: {ollamaPull.detail}
                        </span>
                        <span className="text-[var(--kairo-accent)] tabular-nums">
                          {ollamaPull.progressPct}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--kairo-svg-track)] overflow-hidden">
                        <div
                          className="h-full rounded-full kairo-ai-gradient transition-all duration-300"
                          style={{ width: `${Math.max(4, ollamaPull.progressPct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* 1-Click Recommended Ollama Models */}
                  <div className="pt-2 border-t border-[var(--kairo-border)] space-y-2">
                    <div className="text-[10.5px] font-extrabold text-[var(--kairo-ink-muted)]">
                      โมเดลแนะนำสำหรับวิเคราะห์กราฟและภาษาไทย (โหลด 1 คลิก)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {OLLAMA_RECOMMENDED_MODELS.map((m) => {
                        const isInstalledOnHost = Boolean(
                          ollamaStatus?.models.some(
                            (hm) => hm === m.id || hm.startsWith(`${m.id}:`) || hm.split(':')[0] === m.id.split(':')[0] && hm.includes(m.id.split(':')[1] || '')
                          )
                        );
                        const isSelected =
                          settings.kairoAI.provider === 'LOCAL_LLM' &&
                          settings.kairoAI.localModel === m.id;
                        const isPullingThis =
                          ollamaPull.status === 'PULLING' && ollamaPull.model === m.id;
                        return (
                          <div
                            key={m.id}
                            className={`rounded-xl p-2.5 border space-y-2 flex flex-col justify-between transition ${
                              isSelected
                                ? 'bg-[var(--kairo-accent-soft)] border-[var(--kairo-accent)]'
                                : 'bg-[var(--kairo-surface-recessed)]/55 border-[var(--kairo-border)]'
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11px] font-black text-[var(--kairo-ink)] truncate">
                                  {m.label}
                                </span>
                                {m.recommended && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-[#0F9670]/14 text-[#0E7F5F] dark:text-[#4AD1A6] shrink-0">
                                    แนะนำ
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-bold text-[var(--kairo-ink-subtle)] tabular-nums">
                                {m.sizeLabel} • {m.ramHint}
                              </div>
                              <div className="text-[10px] font-medium text-[var(--kairo-ink-muted)] leading-tight">
                                {m.descThai}
                              </div>
                            </div>

                            {isInstalledOnHost ? (
                              <button
                                type="button"
                                onClick={() =>
                                  updateAI({
                                    provider: 'LOCAL_LLM',
                                    localBaseUrl: ollamaStatus?.endpoint || 'http://127.0.0.1:11434/v1',
                                    localModel: m.id,
                                  })
                                }
                                className={`w-full py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-[var(--kairo-accent)] text-white'
                                    : 'bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[var(--kairo-ink)] hover:border-[var(--kairo-accent)]'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{isSelected ? 'กำลังใช้งาน' : 'เลือกใช้โมเดลนี้'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!ollamaStatus?.running || ollamaPull.status === 'PULLING'}
                                onClick={() => void handlePullOllamaModel(m.id)}
                                className="w-full py-1.5 px-2 rounded-lg bg-[var(--kairo-surface)] border border-[var(--kairo-border)] hover:border-[var(--kairo-accent)] disabled:opacity-45 text-[10.5px] font-extrabold text-[var(--kairo-ink)] inline-flex items-center justify-center gap-1 transition cursor-pointer"
                              >
                                {isPullingThis ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3 text-[var(--kairo-accent)]" />
                                )}
                                <span>{isPullingThis ? `${ollamaPull.progressPct}%` : 'โหลด 1 คลิก'}</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* TIER 2: BUILT-IN WEBGPU EDGE AI (ZERO INSTALL) */}
                <div className="rounded-2xl border border-[var(--kairo-border)] bg-[var(--kairo-surface)] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-1.5 text-xs font-black text-[var(--kairo-ink)]">
                        <Cpu className="w-4 h-4 text-[var(--kairo-accent)]" />
                        <span>ระดับ 2: Built-in Edge AI (WebGPU ในแอป • ไม่ต้องลงโปรแกรม)</span>
                      </div>
                      <p className="text-[11px] font-medium text-[var(--kairo-ink-muted)] leading-snug">
                        รันโมเดลขนาดกะทัดรัดบนการ์ดจอ/Apple Silicon ในเบราว์เซอร์โดยตรง โหลดครั้งเดียวใช้ออฟไลน์ได้ทันที
                      </p>
                    </div>
                    {edgeState.status === 'READY' || edgeState.installedModelId ? (
                      <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0F9670]/12 border border-[#0F9670]/30 text-[10px] font-black text-[#0E7F5F] dark:text-[#4AD1A6]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>ติดตั้งแล้ว</span>
                      </span>
                    ) : null}
                  </div>

                  {/* Model Size Picker */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {EMBEDDED_AI_MODELS.map((m) => {
                      const active = settings.kairoAI.embeddedModelId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateAI({ embeddedModelId: m.id })}
                          className={`rounded-xl p-2.5 border text-left transition cursor-pointer space-y-1 ${
                            active
                              ? 'bg-[var(--kairo-surface)] border-blue-500 shadow-xs'
                              : 'bg-[var(--kairo-surface)]/60 border-[var(--kairo-border)] hover:border-blue-400/50'
                          }`}
                        >
                          <div className="text-[11px] font-black text-[var(--kairo-ink)] leading-tight">
                            {m.label}
                          </div>
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-[9.5px] font-extrabold px-1.5 py-0.5 rounded-full bg-blue-500/12 text-blue-600 dark:text-blue-400 tabular-nums">
                              {m.sizeLabel}
                            </span>
                            {m.recommended && (
                              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                                แนะนำ
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)] leading-tight">
                            {m.descThai}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Live Download / Compile Progress Bar */}
                  {edgeState.status === 'DOWNLOADING' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-extrabold">
                        <span className="text-blue-700 dark:text-blue-300 truncate">{edgeState.statusText}</span>
                        <span className="text-blue-600 dark:text-blue-400 tabular-nums">{edgeState.progressPct}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-[var(--kairo-svg-track)] overflow-hidden">
                        <div
                          className="h-full rounded-full kairo-ai-gradient transition-all duration-300"
                          style={{ width: `${edgeState.progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {edgeState.status === 'ERROR' && edgeState.error && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                      {edgeState.statusText}
                    </div>
                  )}

                  {!edgeState.webGpuAvailable && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {edgeState.statusText}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={!edgeState.webGpuAvailable || edgeState.status === 'DOWNLOADING'}
                      onClick={() => {
                        updateAI({ provider: 'EMBEDDED_EDGE' });
                        void installAndLoadEmbeddedModel(settings.kairoAI.embeddedModelId).catch(() => {});
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full kairo-ai-gradient text-white text-xs font-extrabold shadow-sm hover:opacity-95 transition cursor-pointer disabled:opacity-50"
                    >
                      {edgeState.status === 'DOWNLOADING' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {edgeState.status === 'DOWNLOADING'
                          ? `กำลังติดตั้ง (${edgeState.progressPct}%)...`
                          : edgeState.status === 'READY' && edgeState.loadedModelId === settings.kairoAI.embeddedModelId
                          ? 'พร้อมใช้งานแล้วบนเครื่อง (100%)'
                          : edgeState.installedModelId === settings.kairoAI.embeddedModelId
                          ? 'ปลุกโมเดลพร้อมใช้ทันที'
                          : 'ติดตั้งโมเดล Kairo Core AI ลงเครื่อง (1 คลิก)'}
                      </span>
                    </button>

                    {edgeState.installedModelId && edgeState.status !== 'DOWNLOADING' && (
                      <button
                        type="button"
                        onClick={() => void clearEmbeddedModelCache()}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>ลบไฟล์โมเดลออกจากเครื่อง</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Provider Selector Grid */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-[var(--kairo-ink)] block">
                    โหมดเครื่องยนต์ AI (Hybrid)
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'AUTO', label: 'Auto Hybrid', sub: 'Ollama → WebGPU → Cloud', icon: <Sparkles className="w-3.5 h-3.5" /> },
                        { id: 'EMBEDDED_EDGE', label: 'Built-in AI', sub: 'รันในแอปฟรี 1 คลิก', icon: <Cpu className="w-3.5 h-3.5" /> },
                        { id: 'GEMINI', label: 'Google Gemini', sub: 'เร็ว แม่น ทุกอุปกรณ์', icon: <Cloud className="w-3.5 h-3.5" /> },
                        { id: 'OPENAI_COMPAT', label: 'OpenAI / Cloud', sub: 'OpenAI, OpenRouter, Groq', icon: <Server className="w-3.5 h-3.5" /> },
                        { id: 'LOCAL_LLM', label: 'Ollama / LM Studio', sub: 'เซิร์ฟเวอร์ AI บนเครื่อง', icon: <Laptop className="w-3.5 h-3.5" /> },
                        { id: 'QUANT_ONLY', label: 'Quant Offline', sub: 'สูตร Quant ไม่ใช้โทเคน', icon: <Zap className="w-3.5 h-3.5" /> },
                      ] as Array<{ id: KairoAIProvider; label: string; sub: string; icon: React.ReactNode }>
                    ).map((opt) => {
                      const active = settings.kairoAI.provider === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateAI({ provider: opt.id })}
                          className={`rounded-2xl p-2.5 border text-left transition cursor-pointer space-y-1 ${
                            active
                              ? 'bg-blue-600/12 border-blue-500 text-[var(--kairo-ink)] shadow-xs'
                              : 'kairo-recessed hover:border-[var(--kairo-border-strong)] text-[var(--kairo-ink-secondary)]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-black">
                            <span className={active ? 'text-blue-600 dark:text-blue-400' : 'text-[var(--kairo-ink-muted)]'}>
                              {opt.icon}
                            </span>
                            <span className="truncate">{opt.label}</span>
                          </div>
                          <div className="text-[10px] font-semibold text-[var(--kairo-ink-muted)] truncate">
                            {opt.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Gemini Settings */}
                {(settings.kairoAI.provider === 'AUTO' || settings.kairoAI.provider === 'GEMINI') && (
                  <div className="rounded-2xl kairo-recessed p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-[var(--kairo-ink)]">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Google Gemini API
                      </span>
                      <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">
                        ใช้ร่วมกับสแกนสลิปอัตโนมัติ
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="password"
                        value={geminiDraft}
                        onChange={(e) => setGeminiDraft(e.target.value)}
                        onBlur={() => onSaveGeminiKey?.(geminiDraft.trim())}
                        placeholder="AIzaSy... (วาง Gemini API Key)"
                        className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-semibold text-[var(--kairo-ink)]"
                      />
                      <input
                        type="text"
                        value={settings.kairoAI.geminiModel}
                        onChange={(e) => updateAI({ geminiModel: e.target.value })}
                        placeholder="gemini-2.5-flash"
                        className="px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                  </div>
                )}

                {/* OpenAI-Compatible Settings */}
                {(settings.kairoAI.provider === 'AUTO' || settings.kairoAI.provider === 'OPENAI_COMPAT') && (
                  <div className="rounded-2xl kairo-recessed p-3.5 space-y-2.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-[var(--kairo-ink)]">
                      <Server className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      OpenAI-Compatible Cloud API (HTTPS)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="url"
                        value={settings.kairoAI.openaiBaseUrl}
                        onChange={(e) => updateAI({ openaiBaseUrl: e.target.value })}
                        placeholder="https://api.openai.com/v1"
                        className="px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-semibold text-[var(--kairo-ink)]"
                      />
                      <input
                        type="text"
                        value={settings.kairoAI.openaiModel}
                        onChange={(e) => updateAI({ openaiModel: e.target.value })}
                        placeholder="gpt-4o-mini"
                        className="px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                    <input
                      type="password"
                      value={settings.kairoAI.openaiApiKey || ''}
                      onChange={(e) => updateAI({ openaiApiKey: e.target.value })}
                      placeholder="sk-... (API Key ของ OpenAI / OpenRouter / Groq / DeepSeek)"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-semibold text-[var(--kairo-ink)]"
                    />
                  </div>
                )}

                {/* Local On-Edge LLM Settings */}
                {(settings.kairoAI.provider === 'AUTO' || settings.kairoAI.provider === 'LOCAL_LLM') && (
                  <div className="rounded-2xl kairo-recessed p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-black text-[var(--kairo-ink)]">
                        <Cpu className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                        Local On-Edge LLM (Ollama / LM Studio)
                      </span>
                      <span className="text-[10px] font-bold text-violet-600 dark:text-violet-400">
                        Desktop / localhost เท่านั้น
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="url"
                        value={settings.kairoAI.localBaseUrl}
                        onChange={(e) => updateAI({ localBaseUrl: e.target.value })}
                        placeholder="http://127.0.0.1:11434"
                        className="px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-semibold text-[var(--kairo-ink)]"
                      />
                      <input
                        type="text"
                        value={settings.kairoAI.localModel}
                        onChange={(e) => updateAI({ localModel: e.target.value })}
                        placeholder="qwen2.5:14b"
                        className="px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-bold text-[var(--kairo-ink)]"
                      />
                    </div>
                  </div>
                )}

                {/* Connection Test + Discovered Models */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={testingAI}
                      onClick={() => void handleTestAI()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full kairo-ai-gradient text-white text-xs font-extrabold shadow-sm hover:opacity-95 transition cursor-pointer disabled:opacity-60"
                    >
                      {testingAI ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>{testingAI ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ & ดึงโมเดล'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateAI({ autoAnalyzeOnOpen: !settings.kairoAI.autoAnalyzeOnOpen })
                      }
                      className="inline-flex items-center gap-2 text-[11px] font-bold text-[var(--kairo-ink-secondary)] cursor-pointer"
                    >
                      <span>วิเคราะห์อัตโนมัติเมื่อเปิดกราฟ</span>
                      <span
                        className={`w-9 h-5 rounded-full p-0.5 transition flex items-center ${
                          settings.kairoAI.autoAnalyzeOnOpen
                            ? 'bg-blue-600 justify-end'
                            : 'bg-slate-300 dark:bg-slate-600 justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                  </div>

                  {aiTestResult && (
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 text-xs font-bold border space-y-2 ${
                        aiTestResult.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <div>{aiTestResult.message}</div>
                      {aiTestResult.models && aiTestResult.models.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {aiTestResult.models.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => {
                                if (settings.kairoAI.provider === 'LOCAL_LLM') {
                                  updateAI({ localModel: m });
                                } else if (settings.kairoAI.provider === 'OPENAI_COMPAT') {
                                  updateAI({ openaiModel: m });
                                } else {
                                  updateAI({ geminiModel: m });
                                }
                              }}
                              className="px-2 py-0.5 rounded-full bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-[10px] font-extrabold text-[var(--kairo-ink)] hover:border-blue-500 cursor-pointer"
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Symmetrical 2x2 Default Position Sizing Profile */}
                <div className="rounded-2xl kairo-recessed p-3.5 space-y-2.5">
                  <div className="text-xs font-black text-[var(--kairo-ink)]">
                    โปรไฟล์ทุนและความเสี่ยงเริ่มต้น (สำหรับคำนวณ Lot / Shares)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
                        ทุนพอร์ตเริ่มต้น ($ USD)
                      </span>
                      <input
                        type="number"
                        min={50}
                        step={500}
                        value={settings.kairoAI.defaultAccountBalanceUsd}
                        onChange={(e) =>
                          updateAI({ defaultAccountBalanceUsd: Math.max(50, Number(e.target.value) || 1000) })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
                        ความเสี่ยงหุ้น Spot (%)
                      </span>
                      <input
                        type="number"
                        min={0.5}
                        max={10}
                        step={0.5}
                        value={settings.kairoAI.defaultStockRiskPct}
                        onChange={(e) =>
                          updateAI({ defaultStockRiskPct: Math.min(10, Math.max(0.5, Number(e.target.value) || 3)) })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
                        ความเสี่ยง Forex/ทอง (%)
                      </span>
                      <input
                        type="number"
                        min={0.25}
                        max={5}
                        step={0.25}
                        value={settings.kairoAI.defaultForexRiskPct}
                        onChange={(e) =>
                          updateAI({ defaultForexRiskPct: Math.min(5, Math.max(0.25, Number(e.target.value) || 1)) })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10.5px] font-bold text-[var(--kairo-ink-muted)]">
                        Leverage เริ่มต้น (1:X)
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        step={50}
                        value={settings.kairoAI.defaultForexLeverage}
                        onChange={(e) =>
                          updateAI({ defaultForexLeverage: Math.min(1000, Math.max(1, Number(e.target.value) || 100)) })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-black tabular-nums text-[var(--kairo-ink)]"
                      />
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              /* TAB 3: Server-Free Cross-Device QR & Sync Code */
              <div className="space-y-4">
                <div className="rounded-xl bg-[#0F9670]/10 border border-[#0F9670]/28 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-[#0E7F5F] dark:text-[#4AD1A6] font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    ย้ายพอร์ต ({trades.length} รายการ), รายการโปรด ({prefs.watchlist.length} ตัว)
                    และการแจ้งเตือน ({prefs.alerts.length} จุด) ข้ามเครื่องโดยตรงแบบไม่ผ่านเซิร์ฟเวอร์ภายนอก
                    100%
                  </span>
                </div>

                {/* Export QR + Copy Code */}
                <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] p-4 flex flex-col sm:flex-row items-center gap-4">
                  {qrDataUrl && !qrTooLarge ? (
                    <div className="p-2.5 rounded-2xl bg-white border border-[#E2E8F0] shadow-xs shrink-0">
                      <img src={qrDataUrl} alt="KairoPro Sync QR" className="w-36 h-36" />
                    </div>
                  ) : (
                    <div className="w-36 h-36 rounded-2xl bg-[#F4F6FA] border border-[#E2E8F0] flex flex-col items-center justify-center text-center p-3 shrink-0">
                      <QrCode className="w-8 h-8 text-[#94A3B8] mb-1" />
                      <span className="text-[10px] font-bold text-[var(--kairo-ink-muted)]">
                        ข้อมูลพอร์ตมีขนาดใหญ่ ให้ใช้ปุ่มคัดลอกรหัสแทน
                      </span>
                    </div>
                  )}

                  <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                    <div className="text-xs font-black text-[var(--kairo-ink)]">
                      ส่งข้อมูลจากเครื่องนี้ไปอีกเครื่อง
                    </div>
                    <p className="text-[11px] font-medium text-[var(--kairo-ink-muted)] leading-relaxed">
                      สแกน QR Code หรือกดคัดลอกรหัสซิงก์ด้านล่างส่งเข้า LINE/Notes
                      แล้วนำไปวางในช่อง "นำเข้า" บนมือถือหรือคอมเครื่องใหม่
                    </p>
                    <button
                      type="button"
                      onClick={handleCopySyncCode}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition cursor-pointer"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#5DF591]" />
                          <span>คัดลอกรหัสซิงก์แล้ว!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#5DF591]" />
                          <span>คัดลอกรหัสซิงก์ (Sync Code)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Import Sync Code */}
                <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] p-4 space-y-2.5">
                  <div className="text-xs font-black text-[var(--kairo-ink)]">
                    นำเข้าข้อมูลจากเครื่องอื่น (วางรหัส KAIRO1:...)
                  </div>
                  <textarea
                    rows={3}
                    value={importInput}
                    onChange={(e) => {
                      setImportInput(e.target.value);
                      setImportFeedback(null);
                    }}
                    placeholder="วางรหัสที่ขึ้นต้นด้วย KAIRO1:... ที่คัดลอกมาจากเครื่องเดิม"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--kairo-surface)] border border-[var(--kairo-border)] text-xs font-mono text-[var(--kairo-ink)] placeholder:text-[var(--kairo-ink-subtle)] focus:outline-none focus:border-[var(--kairo-accent)]"
                  />

                  {parsedPreview && parsedPreview.ok && (
                    <div className="text-[11px] font-bold text-[#0E7F5F] dark:text-[#4AD1A6] bg-[#0F9670]/10 border border-[#0F9670]/28 px-3 py-1.5 rounded-xl">
                      พร้อมนำเข้า: พอร์ต {parsedPreview.counts.trades} รายการ • รายการโปรด{' '}
                      {parsedPreview.counts.watchlist} ตัว • แจ้งเตือน {parsedPreview.counts.alerts} จุด
                    </div>
                  )}

                  {parsedPreview && !parsedPreview.ok && (
                    <div className="text-[11px] font-bold text-[#B53149] dark:text-[#F07C8F] inline-flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{parsedPreview.error}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!parsedPreview?.ok}
                      onClick={handleApplyImport}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0F9670] hover:opacity-92 disabled:opacity-40 text-white text-xs font-black transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>นำเข้าข้อมูลลงเครื่องนี้</span>
                    </button>

                    {importFeedback && (
                      <span
                        className={`text-[11px] font-extrabold ${
                          importFeedback.type === 'ok' ? 'text-[#00A83E]' : 'text-[#E11D48]'
                        }`}
                      >
                        {importFeedback.msg}
                      </span>
                    )}
                  </div>
                </div>

                {/* Full App Single-File Backup & Restore (.json) */}
                <div className="rounded-2xl bg-[var(--kairo-surface-muted)] border border-[var(--kairo-border)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-black text-[var(--kairo-ink)]">
                      สำรอง & กู้คืนข้อมูลทั้งแอป (ไฟล์เดียว .json)
                    </div>
                    <div className="text-[10.5px] font-medium text-[var(--kairo-ink-muted)]">
                      รวมพอร์ต + รายการโปรด + โน้ต + แจ้งเตือน + ตั้งค่าแอปครบทุกอย่าง
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleExportFullJson}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[var(--kairo-surface)] hover:border-[var(--kairo-border-strong)] border border-[var(--kairo-border)] text-[11px] font-extrabold text-[var(--kairo-ink)] cursor-pointer transition"
                    >
                      <Download className="w-3.5 h-3.5 text-[#0F9670]" />
                      <span>ส่งออก .json</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => backupFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[var(--kairo-accent)] hover:opacity-92 text-white text-[11px] font-extrabold cursor-pointer transition"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>กู้คืน .json</span>
                    </button>
                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept="application/json,.json"
                      onChange={handleBackupFileSelected}
                      className="hidden"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
