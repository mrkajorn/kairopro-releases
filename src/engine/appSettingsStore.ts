import type {
  AssetCategory,
  KairoAIConfig,
  KairoAIProvider,
  PortfolioTrade,
  UniverseAssetItem,
  UserGuidePrefs,
} from '../types';

export type FontScaleOption = 'normal' | 'large' | 'xlarge';
export type PowerModeOption = 'realtime' | 'eco';
export type DisplayCurrencyOption = 'NATIVE' | 'THB';

export interface AppRuntimeSettings {
  fontScale: FontScaleOption;
  powerMode: PowerModeOption;
  privacyHideBalances: boolean;
  soundEnabled: boolean;
  displayCurrency: DisplayCurrencyOption;
  kairoAI: KairoAIConfig;
}

export interface RecentAssetEntry {
  id: string;
  symbol: string;
  name: string;
  category: AssetCategory;
  price: number;
  changePercent: number;
  currency: 'THB' | 'USD';
  viewedAt: number;
}

const SETTINGS_KEY = 'kairo_app_settings_v1';
const RECENTS_KEY = 'kairo_recent_assets_v1';

export const DEFAULT_KAIRO_AI_CONFIG: KairoAIConfig = {
  provider: 'AUTO',
  embeddedModelId: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  geminiModel: 'gemini-2.5-flash',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  localBaseUrl: 'http://127.0.0.1:11434/v1',
  localModel: 'qwen2.5:7b',
  autoAnalyzeOnOpen: false,
  defaultAccountBalanceUsd: 10000,
  defaultStockRiskPct: 3,
  defaultForexRiskPct: 1,
  defaultForexLeverage: 100,
};

export const DEFAULT_APP_SETTINGS: AppRuntimeSettings = {
  fontScale: 'normal',
  powerMode: 'realtime',
  privacyHideBalances: false,
  soundEnabled: true,
  displayCurrency: 'NATIVE',
  kairoAI: { ...DEFAULT_KAIRO_AI_CONFIG },
};

const VALID_PROVIDERS = new Set<KairoAIProvider>([
  'AUTO',
  'EMBEDDED_EDGE',
  'GEMINI',
  'OPENAI_COMPAT',
  'LOCAL_LLM',
  'QUANT_ONLY',
]);

function sanitizeKairoAIConfig(raw: any): KairoAIConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_KAIRO_AI_CONFIG };
  const provider: KairoAIProvider = VALID_PROVIDERS.has(raw.provider) ? raw.provider : 'AUTO';
  const clampNum = (v: unknown, lo: number, hi: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  return {
    provider,
    embeddedModelId:
      typeof raw.embeddedModelId === 'string' && raw.embeddedModelId.trim()
        ? raw.embeddedModelId.trim()
        : DEFAULT_KAIRO_AI_CONFIG.embeddedModelId,
    geminiModel:
      typeof raw.geminiModel === 'string' && raw.geminiModel.trim()
        ? raw.geminiModel.trim()
        : DEFAULT_KAIRO_AI_CONFIG.geminiModel,
    openaiBaseUrl:
      typeof raw.openaiBaseUrl === 'string' && raw.openaiBaseUrl.trim()
        ? raw.openaiBaseUrl.trim()
        : DEFAULT_KAIRO_AI_CONFIG.openaiBaseUrl,
    openaiApiKey: typeof raw.openaiApiKey === 'string' ? raw.openaiApiKey.trim() : '',
    openaiModel:
      typeof raw.openaiModel === 'string' && raw.openaiModel.trim()
        ? raw.openaiModel.trim()
        : DEFAULT_KAIRO_AI_CONFIG.openaiModel,
    localBaseUrl:
      typeof raw.localBaseUrl === 'string' && raw.localBaseUrl.trim()
        ? raw.localBaseUrl.trim()
        : DEFAULT_KAIRO_AI_CONFIG.localBaseUrl,
    localModel:
      typeof raw.localModel === 'string' && raw.localModel.trim()
        ? raw.localModel.trim()
        : DEFAULT_KAIRO_AI_CONFIG.localModel,
    autoAnalyzeOnOpen: Boolean(raw.autoAnalyzeOnOpen),
    defaultAccountBalanceUsd: clampNum(raw.defaultAccountBalanceUsd, 50, 100_000_000, 10000),
    defaultStockRiskPct: clampNum(raw.defaultStockRiskPct, 0.5, 10, 3),
    defaultForexRiskPct: clampNum(raw.defaultForexRiskPct, 0.25, 5, 1),
    defaultForexLeverage: clampNum(raw.defaultForexLeverage, 1, 1000, 100),
  };
}

export function loadAppSettings(): AppRuntimeSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS, kairoAI: { ...DEFAULT_KAIRO_AI_CONFIG } };
    const parsed = JSON.parse(raw);
    return {
      fontScale:
        parsed?.fontScale === 'large' || parsed?.fontScale === 'xlarge'
          ? parsed.fontScale
          : 'normal',
      powerMode: parsed?.powerMode === 'eco' ? 'eco' : 'realtime',
      privacyHideBalances: Boolean(parsed?.privacyHideBalances),
      soundEnabled: parsed?.soundEnabled !== false,
      displayCurrency: parsed?.displayCurrency === 'THB' ? 'THB' : 'NATIVE',
      kairoAI: sanitizeKairoAIConfig(parsed?.kairoAI),
    };
  } catch {
    return { ...DEFAULT_APP_SETTINGS, kairoAI: { ...DEFAULT_KAIRO_AI_CONFIG } };
  }
}

export function saveAppSettings(next: AppRuntimeSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
}

export function applyAppSettingsToDocument(settings: AppRuntimeSettings): void {
  if (typeof document === 'undefined') return;
  const pct =
    settings.fontScale === 'xlarge' ? '115%' : settings.fontScale === 'large' ? '107%' : '100%';
  document.documentElement.style.fontSize = pct;
  document.documentElement.classList.toggle('kairo-privacy-mode', settings.privacyHideBalances);
}

// ── Recent Assets History (Up to 6 most recently viewed) ──

export function loadRecentAssets(): RecentAssetEntry[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && typeof x.id === 'string' && typeof x.symbol === 'string')
      .slice(0, 6);
  } catch {
    return [];
  }
}

export function recordRecentAsset(asset: UniverseAssetItem): RecentAssetEntry[] {
  const prev = loadRecentAssets().filter((x) => x.id !== asset.id);
  const next: RecentAssetEntry[] = [
    {
      id: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      category: asset.category,
      price: asset.price,
      changePercent: asset.changePercent,
      currency: asset.currency,
      viewedAt: Date.now(),
    },
    ...prev,
  ].slice(0, 6);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

// ── Server-Free Cross-Device Sync Code (QR / Text Transfer) ──

interface CompactSyncPayload {
  v: 1;
  ts: number;
  wl: string[];
  cn: Record<string, number>;
  am?: Record<string, string>;
  tr: PortfolioTrade[];
  al: UserGuidePrefs['alerts'];
}

export interface SyncedBundleData {
  watchlist: string[];
  costNotes: Record<string, number>;
  assetMemos?: Record<string, string>;
  trades: PortfolioTrade[];
  alerts: UserGuidePrefs['alerts'];
  settings?: Partial<AppRuntimeSettings>;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToUtf8(b64: string): string {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeKairoSyncCode(prefs: UserGuidePrefs, trades: PortfolioTrade[] = []): string {
  const compactTrades = (Array.isArray(trades) ? trades : []).slice(0, 200).map((t) => {
    const { slipThumbnail: _omit, ...rest } = t;
    return rest;
  });
  const payload: CompactSyncPayload = {
    v: 1,
    ts: Date.now(),
    wl: Array.isArray(prefs.watchlist) ? prefs.watchlist.slice(0, 120) : [],
    cn: prefs.costNotes && typeof prefs.costNotes === 'object' ? prefs.costNotes : {},
    am: prefs.assetMemos && typeof prefs.assetMemos === 'object' ? prefs.assetMemos : undefined,
    tr: compactTrades,
    al: Array.isArray(prefs.alerts) ? prefs.alerts.slice(0, 80) : [],
  };
  return `KAIRO1:${utf8ToBase64(JSON.stringify(payload))}`;
}

export function decodeKairoSyncCode(rawInput: string):
  | {
      ok: true;
      data: SyncedBundleData;
      counts: { trades: number; watchlist: number; alerts: number };
    }
  | {
      ok: false;
      error: string;
    } {
  const clean = String(rawInput || '').trim();
  if (!clean.startsWith('KAIRO1:')) {
    return { ok: false, error: 'รหัสซิงก์ไม่ถูกต้อง (ต้องขึ้นต้นด้วย KAIRO1:)' };
  }
  try {
    const jsonStr = base64ToUtf8(clean.slice('KAIRO1:'.length));
    const parsed = JSON.parse(jsonStr) as Partial<CompactSyncPayload>;
    if (!parsed || parsed.v !== 1) {
      return { ok: false, error: 'เวอร์ชันของรหัสซิงก์ไม่รองรับ' };
    }
    const watchlist = Array.isArray(parsed.wl)
      ? parsed.wl.filter((x): x is string => typeof x === 'string')
      : [];
    const costNotes =
      parsed.cn && typeof parsed.cn === 'object' && !Array.isArray(parsed.cn) ? parsed.cn : {};
    const assetMemos =
      parsed.am && typeof parsed.am === 'object' && !Array.isArray(parsed.am) ? parsed.am : {};
    const trades = Array.isArray(parsed.tr) ? parsed.tr : [];
    const alerts = Array.isArray(parsed.al) ? parsed.al : [];
    return {
      ok: true,
      data: { watchlist, costNotes, assetMemos, trades, alerts },
      counts: {
        trades: trades.length,
        watchlist: watchlist.length,
        alerts: alerts.length,
      },
    };
  } catch {
    return { ok: false, error: 'ไม่สามารถอ่านรหัสซิงก์ได้ กรุณาคัดลอกให้ครบทุกตัวอักษร' };
  }
}

export function parseFullBackupJson(rawJson: string):
  | {
      ok: true;
      data: SyncedBundleData;
      counts: { trades: number; watchlist: number; alerts: number };
    }
  | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'รูปแบบไฟล์ JSON ไม่ถูกต้อง' };
    }
    const watchlist = Array.isArray(parsed.watchlist)
      ? parsed.watchlist.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    const costNotes =
      parsed.costNotes && typeof parsed.costNotes === 'object' ? parsed.costNotes : {};
    const assetMemos =
      parsed.assetMemos && typeof parsed.assetMemos === 'object' ? parsed.assetMemos : {};
    const trades = Array.isArray(parsed.trades) ? parsed.trades : [];
    const alerts = Array.isArray(parsed.alerts) ? parsed.alerts : [];
    const settings =
      parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : undefined;
    if (watchlist.length === 0 && trades.length === 0 && alerts.length === 0) {
      return { ok: false, error: 'ไม่พบข้อมูลพอร์ตหรือรายการโปรดในไฟล์สำรองนี้' };
    }
    return {
      ok: true,
      data: { watchlist, costNotes, assetMemos, trades, alerts, settings },
      counts: {
        trades: trades.length,
        watchlist: watchlist.length,
        alerts: alerts.length,
      },
    };
  } catch {
    return { ok: false, error: 'ไม่สามารถอ่านไฟล์สำรอง .json ได้' };
  }
}
