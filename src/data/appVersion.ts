export const APP_NAME = 'KairoPro';
export const APP_VERSION = '2.1.0';
export const APP_COPYRIGHT = '© Mr.KAJORN';
export const DEFAULT_GITHUB_REPO = 'mrkajorn/kairopro-releases';
export const DEFAULT_RELEASE_FEED_URL = `https://raw.githubusercontent.com/${DEFAULT_GITHUB_REPO}/main/public/version.json`;

export interface ReleaseManifest {
  appName?: string;
  version: string;
  releasedAt?: string;
  copyright?: string;
  downloadUrl?: string;
  winAssetUrl?: string;
  macAssetUrl?: string;
  androidAssetUrl?: string;
  sha256Win?: string;
  sha256Mac?: string;
  sha256Android?: string;
  notesThai?: string[];
}

export interface DesktopUpdateStatus {
  state:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  version?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  releaseNotes?: string[];
  message?: string;
}

export interface KairoDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getVersion: () => Promise<{
    version: string;
    platform: string;
    isPackaged: boolean;
    feedUrl?: string;
  }>;
  checkForUpdates: (customFeedUrl?: string) => Promise<{ ok: boolean; message?: string }>;
  downloadUpdate: () => Promise<{ ok: boolean; message?: string }>;
  installUpdate: () => Promise<void>;
  setFeedUrl: (url: string) => Promise<{ ok: boolean; message?: string }>;
  translateTexts?: (texts: string[]) => Promise<string[]>;
  updateTrayTicker?: (text: string) => Promise<void>;
  setTheme?: (mode: 'light' | 'dark') => Promise<{ ok: boolean }>;
  getDesktopPrefs?: () => Promise<{
    themeMode: 'light' | 'dark';
    closeToTray: boolean;
    openAtLogin: boolean;
  }>;
  setDesktopPrefs?: (patch: {
    closeToTray?: boolean;
    openAtLogin?: boolean;
  }) => Promise<{
    themeMode: 'light' | 'dark';
    closeToTray: boolean;
    openAtLogin: boolean;
  }>;
  setBadgeCount?: (count: number) => Promise<void>;
  invokeAI?: (req: {
    url: string;
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: unknown;
    kind: 'CLOUD' | 'LOCAL';
  }) => Promise<{ ok: boolean; status: number; data: any; error?: string }>;
  ollamaStatus?: () => Promise<{
    installed: boolean;
    running: boolean;
    endpoint: string;
    models: string[];
    platform: string;
    binaryPath?: string | null;
    canAutoInstall: boolean;
  }>;
  ollamaInstall?: () => Promise<{
    ok: boolean;
    message: string;
    manualUrl?: string;
    installed?: boolean;
    running?: boolean;
  }>;
  ollamaStart?: () => Promise<{ ok: boolean; message: string; running?: boolean }>;
  ollamaPull?: (model: string) => Promise<{ ok: boolean; message: string }>;
  ollamaPullStatus?: () => Promise<{
    status: 'IDLE' | 'PULLING' | 'DONE' | 'ERROR';
    model: string;
    progressPct: number;
    detail: string;
    error?: string;
  }>;
  openExternal: (url: string) => Promise<void>;
  onUpdateStatus: (cb: (status: DesktopUpdateStatus) => void) => () => void;
}

declare global {
  interface Window {
    kairoDesktop?: KairoDesktopBridge;
  }
}

/**
 * Compare two semver strings (e.g. "1.2.0" vs "1.1.9").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}
