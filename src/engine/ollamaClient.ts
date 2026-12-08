import { apiFetch } from './apiFetch';
import { OLLAMA_OFFICIAL_DOWNLOADS } from '../utils/ollamaUtils';

export interface OllamaHostStatus {
  installed: boolean;
  running: boolean;
  endpoint: string;
  models: string[];
  platform: string;
  binaryPath?: string | null;
  canAutoInstall: boolean;
}

export interface OllamaPullStatus {
  status: 'IDLE' | 'PULLING' | 'DONE' | 'ERROR';
  model: string;
  progressPct: number;
  detail: string;
  error?: string;
}

export interface OllamaActionResult {
  ok: boolean;
  message: string;
  manualUrl?: string;
  installed?: boolean;
  running?: boolean;
}

export async function getOllamaHostStatus(): Promise<OllamaHostStatus> {
  if (typeof window !== 'undefined' && window.kairoDesktop?.ollamaStatus) {
    try {
      return await window.kairoDesktop.ollamaStatus();
    } catch {
      // fall through
    }
  }
  try {
    const res = await apiFetch('/api/ai/ollama/status');
    if (res.ok) {
      const json = await res.json();
      if (json && typeof json.installed === 'boolean') return json as OllamaHostStatus;
    }
  } catch {
    // ignore
  }
  // Browser-only fallback: probe local Ollama directly if CORS allows
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(1500),
    });
    if (r.ok) {
      const j = await r.json();
      const models = Array.isArray(j?.models)
        ? j.models.map((m: any) => String(m?.name || '')).filter(Boolean)
        : [];
      return {
        installed: true,
        running: true,
        endpoint: 'http://127.0.0.1:11434/v1',
        models,
        platform: navigator.platform || 'web',
        canAutoInstall: false,
      };
    }
  } catch {
    // ignore
  }
  return {
    installed: false,
    running: false,
    endpoint: 'http://127.0.0.1:11434/v1',
    models: [],
    platform: typeof navigator !== 'undefined' ? navigator.platform : 'web',
    canAutoInstall: false,
  };
}

export async function triggerOllamaInstall(): Promise<OllamaActionResult> {
  if (typeof window !== 'undefined' && window.kairoDesktop?.ollamaInstall) {
    return window.kairoDesktop.ollamaInstall();
  }
  try {
    const res = await apiFetch('/api/ai/ollama/install', { method: 'POST' });
    if (res.ok) return (await res.json()) as OllamaActionResult;
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined') {
    window.open(OLLAMA_OFFICIAL_DOWNLOADS.page, '_blank', 'noopener,noreferrer');
  }
  return {
    ok: true,
    message: 'เปิดหน้าดาวน์โหลดทางการของ Ollama แล้ว — ติดตั้งเสร็จแล้วกดรีเฟรชสถานะได้เลย',
    manualUrl: OLLAMA_OFFICIAL_DOWNLOADS.page,
  };
}

export async function triggerOllamaStart(): Promise<OllamaActionResult> {
  if (typeof window !== 'undefined' && window.kairoDesktop?.ollamaStart) {
    return window.kairoDesktop.ollamaStart();
  }
  try {
    const res = await apiFetch('/api/ai/ollama/start', { method: 'POST' });
    if (res.ok) return (await res.json()) as OllamaActionResult;
  } catch {
    // ignore
  }
  return {
    ok: false,
    message: 'ไม่สามารถสั่งเปิด Ollama จากเบราว์เซอร์โดยตรง กรุณาเปิดแอป Ollama บนเครื่องของคุณ',
  };
}

export async function triggerOllamaPull(model: string): Promise<OllamaActionResult> {
  if (typeof window !== 'undefined' && window.kairoDesktop?.ollamaPull) {
    return window.kairoDesktop.ollamaPull(model);
  }
  try {
    const res = await apiFetch('/api/ai/ollama/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    if (res.ok) return (await res.json()) as OllamaActionResult;
  } catch {
    // ignore
  }
  return {
    ok: false,
    message: `ไม่สามารถสั่งโหลดโมเดล ${model} ได้ กรุณาตรวจสอบว่า Ollama กำลังทำงาน`,
  };
}

export async function getOllamaPullStatus(): Promise<OllamaPullStatus> {
  if (typeof window !== 'undefined' && window.kairoDesktop?.ollamaPullStatus) {
    try {
      return await window.kairoDesktop.ollamaPullStatus();
    } catch {
      // fall through
    }
  }
  try {
    const res = await apiFetch('/api/ai/ollama/pull-status');
    if (res.ok) return (await res.json()) as OllamaPullStatus;
  } catch {
    // ignore
  }
  return { status: 'IDLE', model: '', progressPct: 0, detail: '' };
}
