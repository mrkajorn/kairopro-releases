/**
 * KairoPro Built-in On-Device Edge AI Engine (Powered by WebLLM + WebGPU).
 * Zero Ollama, zero CLI, zero API key: downloads quantized Qwen2.5 weights once into
 * persistent browser/Electron Cache Storage and executes Kairo Core 100% locally.
 */

export interface EmbeddedModelPreset {
  id: string;
  label: string;
  sizeLabel: string;
  descThai: string;
  recommended?: boolean;
}

export const EMBEDDED_AI_MODELS: EmbeddedModelPreset[] = [
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 0.5B Lite',
    sizeLabel: '~390 MB',
    descThai: 'โหลดไวสุด เหมาะกับเครื่อง RAM 8GB ขึ้นไป',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 1.5B Standard',
    sizeLabel: '~950 MB',
    descThai: 'แนะนำ — สมดุลทั้งความเร็วและวิเคราะห์แผนเทรดได้แม่นยำ',
    recommended: true,
  },
  {
    id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 3B Pro',
    sizeLabel: '~1.9 GB',
    descThai: 'ฉลาดและละเอียดสูงสุด เหมาะกับ Apple Silicon M1–M4 / การ์ดจอแยก',
  },
];

export const DEFAULT_EMBEDDED_MODEL_ID = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
const INSTALLED_MODEL_KEY = 'kairo_edge_ai_installed_model_v1';

export type EdgeAiStatus = 'IDLE' | 'DOWNLOADING' | 'READY' | 'ERROR' | 'UNSUPPORTED';

export interface EdgeAiState {
  status: EdgeAiStatus;
  progressPct: number;
  statusText: string;
  loadedModelId: string | null;
  installedModelId: string | null;
  error: string | null;
  webGpuAvailable: boolean;
}

export function isWebGpuSupported(): boolean {
  try {
    return typeof navigator !== 'undefined' && Boolean((navigator as any).gpu);
  } catch {
    return false;
  }
}

export function getInstalledEmbeddedModelId(): string | null {
  try {
    const saved = localStorage.getItem(INSTALLED_MODEL_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

function setInstalledEmbeddedModelId(modelId: string | null): void {
  try {
    if (modelId) localStorage.setItem(INSTALLED_MODEL_KEY, modelId);
    else localStorage.removeItem(INSTALLED_MODEL_KEY);
  } catch {
    // ignore storage quota
  }
}

let activeEngine: any = null;
let loadPromise: Promise<any> | null = null;

let currentState: EdgeAiState = {
  status: isWebGpuSupported() ? 'IDLE' : 'UNSUPPORTED',
  progressPct: 0,
  statusText: isWebGpuSupported()
    ? getInstalledEmbeddedModelId()
      ? 'โมเดลติดตั้งบนเครื่องแล้ว พร้อมปลุกใช้งานทันที'
      : 'พร้อมติดตั้งโมเดล AI ลงเครื่องใน 1 คลิก'
    : 'เบราว์เซอร์/อุปกรณ์นี้ยังไม่รองรับ WebGPU — ใช้ Gemini / Cloud AI แทนได้ทันที',
  loadedModelId: null,
  installedModelId: getInstalledEmbeddedModelId(),
  error: null,
  webGpuAvailable: isWebGpuSupported(),
};

const listeners = new Set<(st: EdgeAiState) => void>();

function emitState(patch: Partial<EdgeAiState>) {
  currentState = { ...currentState, ...patch };
  for (const cb of listeners) {
    try {
      cb(currentState);
    } catch {
      // ignore subscriber error
    }
  }
}

export function getEdgeAiState(): EdgeAiState {
  return currentState;
}

export function subscribeEdgeAiState(listener: (st: EdgeAiState) => void): () => void {
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Downloads (first time only, cached persistently in IndexedDB/Cache API) and initializes
 * the quantized Qwen2.5 LLM right inside KairoPro via WebGPU.
 */
export async function installAndLoadEmbeddedModel(
  modelId: string = DEFAULT_EMBEDDED_MODEL_ID
): Promise<any> {
  if (!isWebGpuSupported()) {
    const err = 'อุปกรณ์นี้ไม่รองรับ WebGPU (รองรับ Chrome / Edge / Electron Desktop / macOS Safari 18+)';
    emitState({ status: 'UNSUPPORTED', error: err, statusText: err });
    throw new Error(err);
  }

  const targetId = modelId.trim() || DEFAULT_EMBEDDED_MODEL_ID;
  if (activeEngine && currentState.loadedModelId === targetId && currentState.status === 'READY') {
    return activeEngine;
  }

  if (loadPromise && currentState.loadedModelId === targetId) {
    return loadPromise;
  }

  // Unload previous engine if switching model size
  if (activeEngine && currentState.loadedModelId !== targetId) {
    try {
      await activeEngine.unload?.();
    } catch {}
    activeEngine = null;
  }

  emitState({
    status: 'DOWNLOADING',
    progressPct: 2,
    loadedModelId: targetId,
    error: null,
    statusText: 'กำลังเตรียมตัวรัน AI บนเครื่อง (WebGPU)...',
  });

  loadPromise = (async () => {
    try {
      const webllm = await import('@mlc-ai/web-llm');
      const engine = await webllm.CreateMLCEngine(targetId, {
        initProgressCallback: (report: { progress?: number; text?: string }) => {
          const pct = Math.max(2, Math.min(99, Math.round((report?.progress ?? 0) * 100)));
          const rawTxt = String(report?.text || '');
          let thaiTxt = rawTxt;
          if (/fetching param cache/i.test(rawTxt)) {
            thaiTxt = `กำลังดาวน์โหลดโมเดล AI ลงเครื่อง (${pct}%) — โหลดครั้งเดียวใช้ออฟไลน์ได้ตลอดไป`;
          } else if (/loading model from cache/i.test(rawTxt)) {
            thaiTxt = `กำลังโหลดโมเดลจากแคชในเครื่อง (${pct}%)...`;
          } else if (/finish loading/i.test(rawTxt)) {
            thaiTxt = 'กำลังเปิดใช้งาน Kairo Core AI บน GPU...';
          }
          emitState({
            status: 'DOWNLOADING',
            progressPct: pct,
            statusText: thaiTxt || `กำลังเตรียมโมเดล (${pct}%)...`,
          });
        },
      });

      activeEngine = engine;
      setInstalledEmbeddedModelId(targetId);
      emitState({
        status: 'READY',
        progressPct: 100,
        loadedModelId: targetId,
        installedModelId: targetId,
        error: null,
        statusText: 'Kairo Core AI พร้อมใช้งานบนเครื่อง 100% (ออฟไลน์)',
      });
      return engine;
    } catch (err: any) {
      const msg = err?.message || 'ไม่สามารถโหลดโมเดล AI ลงเครื่องได้';
      emitState({
        status: 'ERROR',
        progressPct: 0,
        loadedModelId: null,
        error: msg,
        statusText: `โหลดไม่สำเร็จ: ${msg.slice(0, 120)}`,
      });
      throw err;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

export async function runEmbeddedEdgeCompletion(
  systemPrompt: string,
  userPrompt: string,
  modelId: string = DEFAULT_EMBEDDED_MODEL_ID
): Promise<{ rawText: string; model: string }> {
  const engine = await installAndLoadEmbeddedModel(modelId);
  const reply = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.15,
    max_tokens: 720,
    response_format: { type: 'json_object' },
  });
  const rawText = String(reply?.choices?.[0]?.message?.content || '').trim();
  if (!rawText) {
    throw new Error('Embedded Edge AI returned empty response');
  }
  return { rawText, model: modelId };
}

export async function clearEmbeddedModelCache(): Promise<void> {
  if (activeEngine) {
    try {
      await activeEngine.unload?.();
    } catch {}
    activeEngine = null;
  }
  setInstalledEmbeddedModelId(null);
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => /webllm|mlc/i.test(n)).map((n) => caches.delete(n))
      );
    }
  } catch {
    // ignore
  }
  emitState({
    status: isWebGpuSupported() ? 'IDLE' : 'UNSUPPORTED',
    progressPct: 0,
    loadedModelId: null,
    installedModelId: null,
    error: null,
    statusText: 'ล้างแคชโมเดลเรียบร้อย — กดติดตั้งใหม่ได้ทุกเมื่อ',
  });
}
