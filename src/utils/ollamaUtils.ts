/**
 * Shared Ollama security validation, recommended Kairo Core models,
 * and installer integrity checks (used by server/marketApi.ts, electron/main.cjs, and UI).
 */

export interface OllamaModelPreset {
  id: string;
  label: string;
  sizeLabel: string;
  ramHint: string;
  descThai: string;
  recommended?: boolean;
}

export const OLLAMA_RECOMMENDED_MODELS: OllamaModelPreset[] = [
  {
    id: 'qwen2.5:3b',
    label: 'Qwen 2.5 (3B)',
    sizeLabel: '~1.9 GB',
    ramHint: 'RAM 8GB+',
    descThai: 'ไว ตอบเป็น JSON แม่น เหมาะกับเครื่องทั่วไป',
  },
  {
    id: 'qwen2.5:7b',
    label: 'Qwen 2.5 (7B)',
    sizeLabel: '~4.7 GB',
    ramHint: 'RAM 16GB+',
    descThai: 'แนะนำ — วิเคราะห์ SMC, Wyckoff และแผนเทรดได้ลึกที่สุด',
    recommended: true,
  },
  {
    id: 'llama3.2:3b',
    label: 'Llama 3.2 (3B)',
    sizeLabel: '~2.0 GB',
    ramHint: 'RAM 8GB+',
    descThai: 'โมเดลจาก Meta ลื่นไหล ใช้ทรัพยากรต่ำ',
  },
];

export const OLLAMA_OFFICIAL_DOWNLOADS = {
  darwin: 'https://ollama.com/download/Ollama-darwin.zip',
  win32: 'https://ollama.com/download/OllamaSetup.exe',
  page: 'https://ollama.com/download',
} as const;

const MODEL_NAME_REGEX = /^[a-z0-9][a-z0-9._:/-]{1,63}$/i;

export function isValidOllamaModelName(model: string): boolean {
  if (typeof model !== 'string') return false;
  const trimmed = model.trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 64) return false;
  if (trimmed.includes('..') || trimmed.startsWith('/') || trimmed.startsWith('-')) return false;
  return MODEL_NAME_REGEX.test(trimmed);
}

/**
 * Verifies official binary magic bytes before extracting or launching an installer:
 * - macOS (.zip): PK (0x50 0x4B)
 * - Windows (.exe): MZ (0x4D 0x5A)
 */
export function hasValidInstallerMagicBytes(
  bytes: Uint8Array | Buffer,
  platform: 'darwin' | 'win32'
): boolean {
  if (!bytes || bytes.length < 2) return false;
  if (platform === 'darwin') {
    return bytes[0] === 0x50 && bytes[1] === 0x4b;
  }
  return bytes[0] === 0x4d && bytes[1] === 0x5a;
}
