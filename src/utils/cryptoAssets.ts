/**
 * Real Cryptocurrency Identity & Official Logo Resolver
 * Ensures every crypto asset displays its genuine project name and real logo
 * from official CDNs (TradingView SVG -> CoinCap -> SpotHQ -> Binance CDN),
 * never falling back to synthetic letter circles unless all CDNs fail.
 */

export const CRYPTO_REAL_NAMES: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  BNB: 'BNB',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  TRX: 'TRON',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  TON: 'Toncoin',
  SUI: 'Sui',
  SHIB: 'Shiba Inu',
  DOT: 'Polkadot',
  BCH: 'Bitcoin Cash',
  LTC: 'Litecoin',
  XLM: 'Stellar',
  HBAR: 'Hedera',
  UNI: 'Uniswap',
  NEAR: 'NEAR Protocol',
  APT: 'Aptos',
  ICP: 'Internet Computer',
  PEPE: 'Pepe',
  AAVE: 'Aave',
  ETC: 'Ethereum Classic',
  TAO: 'Bittensor',
  RENDER: 'Render',
  FIL: 'Filecoin',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  ATOM: 'Cosmos',
  VET: 'VeChain',
  ALGO: 'Algorand',
  POL: 'Polygon',
  MATIC: 'Polygon',
  INJ: 'Injective',
  FET: 'Artificial Superintelligence',
  STX: 'Stacks',
  IMX: 'Immutable',
  MKR: 'Maker',
  GRT: 'The Graph',
  RUNE: 'THORChain',
  SEI: 'Sei',
  TIA: 'Celestia',
  JUP: 'Jupiter',
  BONK: 'Bonk',
  FLOKI: 'FLOKI',
  WIF: 'dogwifhat',
  ENA: 'Ethena',
  ONDO: 'Ondo',
  PENGU: 'Pudgy Penguins',
  HYPE: 'Hyperliquid',
  KAS: 'Kaspa',
  CRV: 'Curve DAO',
  LDO: 'Lido DAO',
  SAND: 'The Sandbox',
  MANA: 'Decentraland',
  GALA: 'Gala',
  AXS: 'Axie Infinity',
  CHZ: 'Chiliz',
  QNT: 'Quant',
  ZEC: 'Zcash',
  XMR: 'Monero',
  EOS: 'EOS',
  XTZ: 'Tezos',
  FLOW: 'Flow',
  THETA: 'Theta Network',
  EGLD: 'MultiversX',
  NEO: 'Neo',
  KAVA: 'Kava',
  CAKE: 'PancakeSwap',
  COMP: 'Compound',
  SNX: 'Synthetix',
  SUSHI: 'SushiSwap',
  YFI: 'yearn.finance',
  ENS: 'Ethereum Name Service',
  WLD: 'Worldcoin',
  PYTH: 'Pyth Network',
  STRK: 'Starknet',
  TRUMP: 'Official Trump',
  VIRTUAL: 'Virtuals Protocol',
  PENDLE: 'Pendle',
  ORDI: 'ORDI',
  NOT: 'Notcoin',
  JASMY: 'JasmyCoin',
  ROSE: 'Oasis',
  CFX: 'Conflux',
  MINA: 'Mina',
  APE: 'ApeCoin',
  GMT: 'STEPN',
  BLUR: 'Blur',
  DYDX: 'dYdX',
  GMX: 'GMX',
  LUNC: 'Terra Classic',
  USTC: 'TerraClassicUSD',
};

/**
 * Extracts the clean uppercase base coin symbol (e.g., "CRYPTO:BTCUSD" -> "BTC",
 * "1000PEPEUSD" -> "PEPE", "SOLUSDT" -> "SOL").
 */
export function getCryptoBaseTicker(symbolOrId: string): string {
  const raw = String(symbolOrId || '').trim().toUpperCase();
  const afterColon = raw.includes(':') ? raw.split(':').pop() || '' : raw;
  const noSlash = afterColon.replace(/\/.*$/, '');
  let base = noSlash;
  if (base.endsWith('USDT') && base.length > 4) {
    base = base.slice(0, -4);
  } else if (base.endsWith('USD') && base.length > 3) {
    base = base.slice(0, -3);
  }
  // Strip multiplier prefixes like 1000PEPE / 1000SHIB / 1000SATS for icon lookup
  base = base.replace(/^1000(?=[A-Z]{2,})/, '');
  return base.replace(/[^A-Z0-9]/g, '');
}

export function getCryptoDisplayName(symbolOrId: string, fallbackName?: string): string {
  const base = getCryptoBaseTicker(symbolOrId);
  if (base && CRYPTO_REAL_NAMES[base]) {
    return `${CRYPTO_REAL_NAMES[base]} (${base})`;
  }
  const cleanFallback = String(fallbackName || '').trim();
  if (cleanFallback && cleanFallback.toUpperCase() !== base && cleanFallback.toUpperCase() !== `${base}USD`) {
    return cleanFallback;
  }
  return base || symbolOrId;
}

/**
 * Builds an ordered list of real official cryptocurrency logo URLs.
 * Every URL points to an authentic project logo (no synthetic text placeholders).
 */
export function getCryptoLogoUrls(
  symbolOrId: string,
  tvLogoid: string | null | undefined,
  resolveTvUrl: (logoid: string, variant?: 'big' | 'std') => string
): string[] {
  const base = getCryptoBaseTicker(symbolOrId);
  const lower = base.toLowerCase();
  const urls: string[] = [];

  const pushUnique = (u: string) => {
    if (u && !urls.includes(u)) urls.push(u);
  };

  // 1. Real high-res full-color official crypto icons (CoinCap -> SpotHQ color 128px)
  if (lower) {
    pushUnique(`https://assets.coincap.io/assets/icons/${encodeURIComponent(lower)}@2x.png`);
    pushUnique(`https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${encodeURIComponent(lower)}.png`);
  }

  // 2. TradingView official SVG logo (supplied logoid or canonical crypto/XTVC<BASE>)
  const tvId = tvLogoid && tvLogoid.trim() ? tvLogoid.trim() : base ? `crypto/XTVC${base}` : '';
  if (tvId) {
    pushUnique(resolveTvUrl(tvId, 'big'));
    pushUnique(resolveTvUrl(tvId, 'std'));
  }

  // 3. Binance official asset logo CDN fallback
  if (base) {
    pushUnique(`https://bin.bnbstatic.com/static/assets/logos/${encodeURIComponent(base)}.png`);
  }

  return urls;
}
