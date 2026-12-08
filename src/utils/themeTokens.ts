import type { AssetCategory, KairoAIConfig, KairoCoreSignal } from '../types';

export interface CategoryTheme {
  id: string;
  labelThai: string;
  accentHex: string;
  darkAccentHex: string;
  dotClass: string;
  pillIdleClass: string;
  pillActiveClass: string;
  softSurfaceClass: string;
  textClass: string;
  ringColor: string;
}

const UNIFIED_PILL_IDLE =
  'bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-secondary)] border-[var(--kairo-border)] hover:bg-[var(--kairo-surface)] hover:border-[var(--kairo-border-strong)] hover:text-[var(--kairo-ink)]';
const UNIFIED_PILL_ACTIVE =
  'bg-[var(--kairo-accent)] text-white border-[var(--kairo-accent)] shadow-[0_6px_16px_-6px_rgba(39,84,166,0.45)]';
const UNIFIED_SOFT_SURFACE =
  'bg-[var(--kairo-surface-recessed)] text-[var(--kairo-ink-secondary)] border-[var(--kairo-border)]';

const CATEGORY_THEMES: Record<AssetCategory | 'ALL' | 'WATCHLIST', CategoryTheme> = {
  ALL: {
    id: 'ALL',
    labelThai: 'ทั้งหมด',
    accentHex: '#2754A6',
    darkAccentHex: '#4E82E5',
    dotClass: 'bg-[#2754A6] dark:bg-[#5B8FF9]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#2754A6] dark:text-[#78A6FF]',
    ringColor: '#2754A6',
  },
  WATCHLIST: {
    id: 'WATCHLIST',
    labelThai: 'รายการโปรด',
    accentHex: '#B47415',
    darkAccentHex: '#E5AF52',
    dotClass: 'bg-[#B47415] dark:bg-[#E5AF52]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#B47415] dark:text-[#E5AF52]',
    ringColor: '#B47415',
  },
  US_STOCK: {
    id: 'US_STOCK',
    labelThai: 'หุ้นสหรัฐฯ',
    accentHex: '#2C5AA8',
    darkAccentHex: '#5B8FF9',
    dotClass: 'bg-[#2C5AA8] dark:bg-[#5B8FF9]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#2C5AA8] dark:text-[#7AA8FF]',
    ringColor: '#2C5AA8',
  },
  US_ETF: {
    id: 'US_ETF',
    labelThai: 'ETF',
    accentHex: '#277B9B',
    darkAccentHex: '#52A8C9',
    dotClass: 'bg-[#277B9B] dark:bg-[#52A8C9]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#277B9B] dark:text-[#66BCDD]',
    ringColor: '#277B9B',
  },
  TH_STOCK: {
    id: 'TH_STOCK',
    labelThai: 'หุ้นไทย',
    accentHex: '#1F7A74',
    darkAccentHex: '#46B8AE',
    dotClass: 'bg-[#1F7A74] dark:bg-[#46B8AE]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#1F7A74] dark:text-[#5AC8BE]',
    ringColor: '#1F7A74',
  },
  TH_DR: {
    id: 'TH_DR',
    labelThai: 'DR ไทย',
    accentHex: '#3B5C9B',
    darkAccentHex: '#7294D4',
    dotClass: 'bg-[#3B5C9B] dark:bg-[#7294D4]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#3B5C9B] dark:text-[#88A9E6]',
    ringColor: '#3B5C9B',
  },
  GOLD: {
    id: 'GOLD',
    labelThai: 'ทอง & แร่',
    accentHex: '#A67A2E',
    darkAccentHex: '#D8B064',
    dotClass: 'bg-[#A67A2E] dark:bg-[#D8B064]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#966C24] dark:text-[#DFB970]',
    ringColor: '#A67A2E',
  },
  FOREX: {
    id: 'FOREX',
    labelThai: 'Forex',
    accentHex: '#386A8F',
    darkAccentHex: '#6CA2C9',
    dotClass: 'bg-[#386A8F] dark:bg-[#6CA2C9]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#386A8F] dark:text-[#7BB0D6]',
    ringColor: '#386A8F',
  },
  CRYPTO: {
    id: 'CRYPTO',
    labelThai: 'คริปโต',
    accentHex: '#46628A',
    darkAccentHex: '#7A99C4',
    dotClass: 'bg-[#46628A] dark:bg-[#7A99C4]',
    pillIdleClass: UNIFIED_PILL_IDLE,
    pillActiveClass: UNIFIED_PILL_ACTIVE,
    softSurfaceClass: UNIFIED_SOFT_SURFACE,
    textClass: 'text-[#46628A] dark:text-[#8CA9D4]',
    ringColor: '#46628A',
  },
};

export function getCategoryTheme(category: AssetCategory | 'ALL' | 'WATCHLIST'): CategoryTheme {
  return CATEGORY_THEMES[category] ?? CATEGORY_THEMES.ALL;
}

export interface KairoSignalTheme {
  labelThai: string;
  pillClass: string;
  surfaceClass: string;
  meterColor: string;
  textClass: string;
}

export function getKairoSignalTheme(signal: KairoCoreSignal): KairoSignalTheme {
  switch (signal) {
    case 'STRONG BUY':
      return {
        labelThai: 'ซื้อชัดเจน',
        pillClass:
          'bg-[#0F9670] text-white border-[#0F9670] shadow-[0_4px_12px_-4px_rgba(15,150,112,0.45)]',
        surfaceClass: 'bg-[#0F9670]/[0.07] dark:bg-[#30C596]/[0.08] border-[#0F9670]/25 dark:border-[#30C596]/25',
        meterColor: '#0F9670',
        textClass: 'text-[#0E7F5F] dark:text-[#4AD1A6]',
      };
    case 'BUY':
      return {
        labelThai: 'น่าเข้าซื้อ',
        pillClass:
          'bg-[#0F9670]/12 dark:bg-[#30C596]/14 text-[#0E7F5F] dark:text-[#4AD1A6] border-[#0F9670]/28 dark:border-[#30C596]/30',
        surfaceClass: 'bg-[#0F9670]/[0.05] dark:bg-[#30C596]/[0.06] border-[#0F9670]/20 dark:border-[#30C596]/22',
        meterColor: '#16A87E',
        textClass: 'text-[#0E7F5F] dark:text-[#4AD1A6]',
      };
    case 'STRONG SELL':
      return {
        labelThai: 'ขาย/หลีกเลี่ยง',
        pillClass:
          'bg-[#C83E56] text-white border-[#C83E56] shadow-[0_4px_12px_-4px_rgba(200,62,86,0.42)]',
        surfaceClass: 'bg-[#C83E56]/[0.07] dark:bg-[#EB6B80]/[0.08] border-[#C83E56]/25 dark:border-[#EB6B80]/25',
        meterColor: '#C83E56',
        textClass: 'text-[#B53149] dark:text-[#F07C8F]',
      };
    case 'SELL':
      return {
        labelThai: 'ระวังแรงขาย',
        pillClass:
          'bg-[#C83E56]/12 dark:bg-[#EB6B80]/14 text-[#B53149] dark:text-[#F07C8F] border-[#C83E56]/28 dark:border-[#EB6B80]/30',
        surfaceClass: 'bg-[#C83E56]/[0.05] dark:bg-[#EB6B80]/[0.06] border-[#C83E56]/20 dark:border-[#EB6B80]/22',
        meterColor: '#D64C64',
        textClass: 'text-[#B53149] dark:text-[#F07C8F]',
      };
    default:
      return {
        labelThai: 'รอจังหวะ',
        pillClass:
          'bg-[#B47415]/12 dark:bg-[#E5AF52]/14 text-[#965F0E] dark:text-[#EBB962] border-[#B47415]/28 dark:border-[#E5AF52]/30',
        surfaceClass: 'bg-[#B47415]/[0.05] dark:bg-[#E5AF52]/[0.06] border-[#B47415]/20 dark:border-[#E5AF52]/22',
        meterColor: '#B47415',
        textClass: 'text-[#965F0E] dark:text-[#EBB962]',
      };
  }
}

export function getAIProviderDisplay(
  config: KairoAIConfig,
  geminiKey?: string,
  embeddedInstalled?: boolean
): { label: string; isLiveLlm: boolean; dotClass: string } {
  const hasGemini = Boolean(geminiKey?.trim());
  const hasOpenAI = Boolean(config.openaiApiKey?.trim());

  if (config.provider === 'QUANT_ONLY') {
    return { label: 'Quant', isLiveLlm: false, dotClass: 'bg-amber-500' };
  }
  if (config.provider === 'EMBEDDED_EDGE' || (config.provider === 'AUTO' && embeddedInstalled)) {
    return embeddedInstalled
      ? { label: 'Built-in AI', isLiveLlm: true, dotClass: 'bg-emerald-500' }
      : { label: 'ติดตั้ง AI (1 คลิก)', isLiveLlm: false, dotClass: 'bg-blue-500 animate-pulse' };
  }
  if (config.provider === 'GEMINI' || (config.provider === 'AUTO' && hasGemini)) {
    return hasGemini
      ? { label: 'Gemini AI', isLiveLlm: true, dotClass: 'bg-emerald-500' }
      : { label: 'Gemini (ยังไม่ใส่คีย์)', isLiveLlm: false, dotClass: 'bg-amber-500' };
  }
  if (config.provider === 'OPENAI_COMPAT' || (config.provider === 'AUTO' && hasOpenAI)) {
    return hasOpenAI
      ? { label: 'Cloud AI', isLiveLlm: true, dotClass: 'bg-blue-500' }
      : { label: 'Cloud AI (ยังไม่ใส่คีย์)', isLiveLlm: false, dotClass: 'bg-amber-500' };
  }
  if (config.provider === 'LOCAL_LLM') {
    return { label: 'Local AI', isLiveLlm: true, dotClass: 'bg-violet-500' };
  }
  return { label: 'Kairo Core AI', isLiveLlm: false, dotClass: 'bg-cyan-500' };
}
