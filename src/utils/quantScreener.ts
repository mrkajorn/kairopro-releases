import type { UniverseAssetItem } from '../types';

export type QuantScreenerFilterId =
  | 'inEntry'
  | 'rsiOversold'
  | 'volSurge'
  | 'highRR'
  | 'nearLow52';

const VALID_IDS = new Set<QuantScreenerFilterId>([
  'inEntry',
  'rsiOversold',
  'volSurge',
  'highRR',
  'nearLow52',
]);

export const QUANT_SCREENER_FILTERS: Array<{
  id: QuantScreenerFilterId;
  labelThai: string;
  shortDescThai: string;
}> = [
  { id: 'inEntry', labelThai: 'อยู่ในโซนเข้า', shortDescThai: 'ราคาสดอยู่ในกรอบโซนเข้าซื้อ/ขาย' },
  { id: 'rsiOversold', labelThai: 'RSI < 30', shortDescThai: 'โซนขายมากเกินไป (Oversold)' },
  { id: 'volSurge', labelThai: 'วอลุ่มพุ่ง', shortDescThai: 'ปริมาณซื้อขายสูงกว่าค่าเฉลี่ย 30 วัน ≥ 1.4x' },
  { id: 'highRR', labelThai: 'R:R ≥ 2x', shortDescThai: 'คุ้มความเสี่ยงตั้งแต่ 2 เท่าขึ้นไป' },
  { id: 'nearLow52', labelThai: 'ใกล้ฐาน 52W', shortDescThai: 'ราคาอยู่ใน 20% ล่างของกรอบรอบปี' },
];

export function parseQuantFilterParam(raw: string | null | undefined): QuantScreenerFilterId[] {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set<QuantScreenerFilterId>();
  const out: QuantScreenerFilterId[] = [];
  for (const part of raw.split(',')) {
    const clean = part.trim() as QuantScreenerFilterId;
    if (VALID_IDS.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function matchesQuantScreenerFilters(
  asset: Pick<
    UniverseAssetItem,
    'price' | 'high52w' | 'low52w' | 'volume' | 'avgVolume30d' | 'signal'
  >,
  filters: QuantScreenerFilterId[]
): boolean {
  if (!filters || filters.length === 0) return true;
  const sig = asset.signal;
  if (!sig || !Number.isFinite(asset.price) || asset.price <= 0) return false;

  for (const f of filters) {
    if (f === 'inEntry') {
      const lo = Math.min(sig.idealEntryLow, sig.idealEntryHigh);
      const hi = Math.max(sig.idealEntryLow, sig.idealEntryHigh);
      if (!(lo > 0 && hi >= lo && asset.price >= lo && asset.price <= hi)) return false;
    } else if (f === 'rsiOversold') {
      if (!(Number.isFinite(sig.rsi14) && sig.rsi14 > 0 && sig.rsi14 < 30)) return false;
    } else if (f === 'volSurge') {
      if (
        !(
          typeof asset.volume === 'number' &&
          typeof asset.avgVolume30d === 'number' &&
          asset.volume > 0 &&
          asset.avgVolume30d > 0 &&
          asset.volume >= asset.avgVolume30d * 1.4
        )
      ) {
        return false;
      }
    } else if (f === 'highRR') {
      if (!(Number.isFinite(sig.riskReward) && sig.riskReward >= 2)) return false;
    } else if (f === 'nearLow52') {
      if (!(asset.high52w > asset.low52w && asset.low52w > 0)) return false;
      const pct52 = ((asset.price - asset.low52w) / (asset.high52w - asset.low52w)) * 100;
      if (!(pct52 >= 0 && pct52 <= 20)) return false;
    }
  }
  return true;
}
