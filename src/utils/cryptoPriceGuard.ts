/**
 * Guards Crypto real-time price updates against:
 * 1. Stablecoin / ticker-collision bugs (e.g. TUSD -> TUSDT Threshold $0.02, SUSD -> SUSDT Sonic $0.50).
 * 2. Cross-exchange / mismatched token jumps (>15% instant deviation vs established market price).
 * 3. Inconsistent decimal rounding across live-batch, live-quote, and WebSocket streams.
 */

export interface BinanceTickerEntry {
  price: number;
  changePercent: number;
  high: number;
  low: number;
}

const BLOCKED_STABLECOIN_BASES = new Set([
  'USD',
  'USDT',
  'USDC',
  'TUSD',
  'SUSD',
  'FDUSD',
  'USDD',
  'DAI',
  'BUSD',
  'PYUSD',
  'USDE',
  'USDP',
  'GUSD',
  'LUSD',
  'FRAX',
  'CRVUSD',
  'EURC',
  'EURT',
  'USD1',
  'RLUSD',
]);

/**
 * Safely maps a KairoPro crypto symbol (e.g. "BTCUSD", "SOLUSD", "CRYPTO:ETHUSD")
 * to its Binance Spot USDT pair ("BTCUSDT").
 * Returns null for stablecoins or colliding symbols (like "TUSD", "SUSD", "USDTUSD").
 */
export function getSafeBinanceUsdtPair(rawSymbolOrId: string): string | null {
  const cleaned = String(rawSymbolOrId || '')
    .trim()
    .toUpperCase()
    .replace(/^CRYPTO:/, '')
    .replace(/[^A-Z0-9]/g, '');

  if (!cleaned) return null;
  if (BLOCKED_STABLECOIN_BASES.has(cleaned)) return null;

  // Must explicitly end with USD (e.g. BTCUSD) and have a real base symbol (not TUSD/SUSD/FDUSD)
  if (!cleaned.endsWith('USD') || cleaned.length <= 4) return null;
  const base = cleaned.slice(0, -3);
  if (!base || base.length < 2 || BLOCKED_STABLECOIN_BASES.has(base)) return null;
  if (!/^[A-Z0-9]{2,12}$/.test(base)) return null;

  return `${base}USDT`;
}

export function getCryptoPriceDecimals(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2;
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  if (price >= 0.01) return 4;
  return 6;
}

/**
 * Rejects implausible instantaneous jumps (> maxRelDeviation, default 15%) when a valid
 * reference price exists — prevents cross-token collisions and corrupted exchange glitches.
 */
export function isPlausibleLiveTick(
  candidatePrice: number,
  referencePrice: number,
  maxRelDeviation = 0.15
): boolean {
  if (!Number.isFinite(candidatePrice) || candidatePrice <= 0) return false;
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) return true;
  const relDiff = Math.abs(candidatePrice - referencePrice) / referencePrice;
  return relDiff <= maxRelDeviation;
}

export function resolveSafeCryptoTick(
  rawSymbolOrId: string,
  referencePrice: number,
  binanceMap: Map<string, BinanceTickerEntry>
): BinanceTickerEntry | null {
  const pair = getSafeBinanceUsdtPair(rawSymbolOrId);
  if (!pair) return null;
  const raw = binanceMap.get(pair);
  if (!raw || !isPlausibleLiveTick(raw.price, referencePrice)) return null;
  const dec = getCryptoPriceDecimals(raw.price);
  return {
    price: Number(raw.price.toFixed(dec)),
    changePercent: Number((Number.isFinite(raw.changePercent) ? raw.changePercent : 0).toFixed(2)),
    high: Number((Number.isFinite(raw.high) && raw.high > 0 ? raw.high : raw.price).toFixed(dec)),
    low: Number((Number.isFinite(raw.low) && raw.low > 0 ? raw.low : raw.price).toFixed(dec)),
  };
}
