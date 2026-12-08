import {
  AssetCategory,
  CompanyProfileReport,
  DividendPayoutRow,
  DividendReport,
  FXCurrencyCode,
  HolderRow,
  InstitutionalReport,
  MarketClockStatus,
  MarketDetailSnapshot,
  MarketPulseItem,
  NewsArticleItem,
  QuarterlyEpsRow,
  RawCandle,
  SessionState,
  SignalAction,
  TechnicalSignal,
  UniverseAssetItem,
} from '../types';
import { httpGetJson, httpGetText, httpPostJson } from './httpClient';
import { runOnDeviceAIAnalyst } from './aiAnalystEngine';
import {
  computeFastForexSignalFromTVRow,
  isLeveragedFxInstrument,
} from './forexAiEngine';
import { pickTightestSwissquoteMid } from './quantPrimitives';
import { runOnDevicePortfolioHealth } from './portfolioHealthEngine';
import {
  deleteLocalPortfolioTrade,
  loadLocalPortfolioTrades,
  parseDimeSlipOnDevice,
  upsertLocalPortfolioTrade,
} from './localPortfolioStore';
import { loadLocalPrefsSync, loadPrefsFromIdb, saveLocalPrefsSync, savePrefsToIdb } from './localPrefsStore';
import { getMineralConfig, MINERAL_COMMODITIES } from '../data/commodities';
import { EconomicCalendarEvent, normalizeEconomicEvents } from './economicCalendar';
import { mergeLiveTickIntoCandles, sanitizeCandles } from '../utils/candleSanitizer';
import {
  type BinanceTickerEntry,
  getSafeBinanceUsdtPair,
  isPlausibleLiveTick,
  resolveSafeCryptoTick,
} from '../utils/cryptoPriceGuard';
import {
  CRYPTO_REAL_NAMES,
  getCryptoBaseTicker,
  getCryptoDisplayName,
} from '../utils/cryptoAssets';
import {
  matchesQuantScreenerFilters,
  parseQuantFilterParam,
} from '../utils/quantScreener';

let standaloneBinCache: { expiresAt: number; map: Map<string, BinanceTickerEntry> } | null = null;
let standaloneBinInFlight: Promise<Map<string, BinanceTickerEntry>> | null = null;

async function fetchStandaloneBinanceSnapshot(): Promise<Map<string, BinanceTickerEntry>> {
  const now = Date.now();
  if (standaloneBinCache && standaloneBinCache.expiresAt > now) {
    return standaloneBinCache.map;
  }
  if (standaloneBinInFlight) return standaloneBinInFlight;
  standaloneBinInFlight = (async () => {
    const urls = [
      'https://data-api.binance.vision/api/v3/ticker/24hr',
      'https://api.binance.com/api/v3/ticker/24hr',
    ];
    for (const u of urls) {
      const r = await httpGetJson<any[]>(u, {}, 2600);
      if (r.ok && Array.isArray(r.data) && r.data.length > 0) {
        const map = new Map<string, BinanceTickerEntry>();
        for (const row of r.data) {
          const sym = String(row?.symbol || '');
          if (!sym.endsWith('USDT')) continue;
          const lp = parseFloat(row?.lastPrice);
          if (!Number.isFinite(lp) || lp <= 0) continue;
          const cp = parseFloat(row?.priceChangePercent);
          const hp = parseFloat(row?.highPrice);
          const lwp = parseFloat(row?.lowPrice);
          map.set(sym, {
            price: lp,
            changePercent: Number.isFinite(cp) ? cp : 0,
            high: Number.isFinite(hp) && hp > 0 ? hp : lp,
            low: Number.isFinite(lwp) && lwp > 0 ? lwp : lp,
          });
        }
        if (map.size > 20) {
          standaloneBinCache = { expiresAt: Date.now() + 2000, map };
          return map;
        }
      }
    }
    return standaloneBinCache?.map ?? new Map<string, BinanceTickerEntry>();
  })().finally(() => {
    standaloneBinInFlight = null;
  });
  return standaloneBinInFlight;
}

let econCalCache: { expiresAt: number; events: EconomicCalendarEvent[] } | null = null;
import { getForexGlobalClockSummary } from '../utils/forexZones';

interface MultiFXPayloadItem {
  code: FXCurrencyCode;
  unit: number;
  priceTHB: number;
  changePercent: number;
  session: SessionState;
  candles: RawCandle[];
}

const FX_CODES: FXCurrencyCode[] = [
  'USD',
  'JPY',
  'EUR',
  'GBP',
  'CNY',
  'SGD',
  'AUD',
  'KRW',
  'HKD',
  'CHF',
  'CAD',
  'NZD',
  'MYR',
  'INR',
];
const TV_FX_MAP: Record<FXCurrencyCode, { ticker: string; unit: number }> = {
  USD: { ticker: 'FX_IDC:USDTHB', unit: 1 },
  JPY: { ticker: 'FX_IDC:JPYTHB', unit: 100 },
  EUR: { ticker: 'FX_IDC:EURTHB', unit: 1 },
  GBP: { ticker: 'FX_IDC:GBPTHB', unit: 1 },
  CNY: { ticker: 'FX_IDC:CNYTHB', unit: 1 },
  SGD: { ticker: 'FX_IDC:SGDTHB', unit: 1 },
  AUD: { ticker: 'FX_IDC:AUDTHB', unit: 1 },
  KRW: { ticker: 'FX_IDC:KRWTHB', unit: 1000 },
  HKD: { ticker: 'FX_IDC:HKDTHB', unit: 1 },
  CHF: { ticker: 'FX_IDC:CHFTHB', unit: 1 },
  CAD: { ticker: 'FX_IDC:CADTHB', unit: 1 },
  NZD: { ticker: 'FX_IDC:NZDTHB', unit: 1 },
  MYR: { ticker: 'FX_IDC:MYRTHB', unit: 1 },
  INR: { ticker: 'FX_IDC:INRTHB', unit: 100 },
};

interface ForexPairConfig {
  ticker: string;
  symbol: string;
  base: string;
  quote: string;
  nameThai: string;
  group: 'FX_MAJOR' | 'FX_THB' | 'FX_CROSS' | 'FX_EXOTIC';
  sector: string;
  liquidityScore: number;
}

const CURRENCY_META_THAI: Record<
  string,
  { nameThai: string; countryLogoid: string; centralBank: string }
> = {
  USD: { nameThai: 'ดอลลาร์สหรัฐ', countryLogoid: 'country/US', centralBank: 'Fed (ธนาคารกลางสหรัฐฯ)' },
  EUR: { nameThai: 'ยูโร', countryLogoid: 'country/EU', centralBank: 'ECB (ธนาคารกลางยุโรป)' },
  GBP: { nameThai: 'ปอนด์อังกฤษ', countryLogoid: 'country/GB', centralBank: 'BoE (ธนาคารกลางอังกฤษ)' },
  JPY: { nameThai: 'เยนญี่ปุ่น', countryLogoid: 'country/JP', centralBank: 'BoJ (ธนาคารกลางญี่ปุ่น)' },
  CHF: { nameThai: 'ฟรังก์สวิส', countryLogoid: 'country/CH', centralBank: 'SNB (ธนาคารกลางสวิตเซอร์แลนด์)' },
  AUD: { nameThai: 'ดอลลาร์ออสเตรเลีย', countryLogoid: 'country/AU', centralBank: 'RBA (ธนาคารกลางออสเตรเลีย)' },
  CAD: { nameThai: 'ดอลลาร์แคนาดา', countryLogoid: 'country/CA', centralBank: 'BoC (ธนาคารกลางแคนาดา)' },
  NZD: { nameThai: 'ดอลลาร์นิวซีแลนด์', countryLogoid: 'country/NZ', centralBank: 'RBNZ (ธนาคารกลางนิวซีแลนด์)' },
  THB: { nameThai: 'บาทไทย', countryLogoid: 'country/TH', centralBank: 'BoT (ธนาคารแห่งประเทศไทย)' },
  SGD: { nameThai: 'ดอลลาร์สิงคโปร์', countryLogoid: 'country/SG', centralBank: 'MAS (ธนาคารกลางสิงคโปร์)' },
  CNH: { nameThai: 'หยวนจีน (Offshore)', countryLogoid: 'country/CN', centralBank: 'PBoC (ธนาคารกลางจีน)' },
  CNY: { nameThai: 'หยวนจีน', countryLogoid: 'country/CN', centralBank: 'PBoC (ธนาคารกลางจีน)' },
  HKD: { nameThai: 'ดอลลาร์ฮ่องกง', countryLogoid: 'country/HK', centralBank: 'HKMA (ฮ่องกง)' },
  KRW: { nameThai: 'วอนเกาหลีใต้', countryLogoid: 'country/KR', centralBank: 'BoK (ธนาคารกลางเกาหลีใต้)' },
  TWD: { nameThai: 'ดอลลาร์ไต้หวัน', countryLogoid: 'country/TW', centralBank: 'CBC (ธนาคารกลางไต้หวัน)' },
  INR: { nameThai: 'รูปีอินเดีย', countryLogoid: 'country/IN', centralBank: 'RBI (ธนาคารกลางอินเดีย)' },
  MYR: { nameThai: 'ริงกิตมาเลเซีย', countryLogoid: 'country/MY', centralBank: 'BNM (ธนาคารกลางมาเลเซีย)' },
  IDR: { nameThai: 'รูเปียห์อินโดนีเซีย', countryLogoid: 'country/ID', centralBank: 'BI (ธนาคารกลางอินโดนีเซีย)' },
  PHP: { nameThai: 'เปโซฟิลิปปินส์', countryLogoid: 'country/PH', centralBank: 'BSP (ธนาคารกลางฟิลิปปินส์)' },
  VND: { nameThai: 'ดองเวียดนาม', countryLogoid: 'country/VN', centralBank: 'SBV (ธนาคารกลางเวียดนาม)' },
  MXN: { nameThai: 'เปโซเม็กซิโก', countryLogoid: 'country/MX', centralBank: 'Banxico (ธนาคารกลางเม็กซิโก)' },
  ZAR: { nameThai: 'แรนด์แอฟริกาใต้', countryLogoid: 'country/ZA', centralBank: 'SARB (ธนาคารกลางแอฟริกาใต้)' },
  SEK: { nameThai: 'โครนาสวีเดน', countryLogoid: 'country/SE', centralBank: 'Riksbank (ธนาคารกลางสวีเดน)' },
  NOK: { nameThai: 'โครนนอร์เวย์', countryLogoid: 'country/NO', centralBank: 'Norges Bank (ธนาคารกลางนอร์เวย์)' },
  TRY: { nameThai: 'ลีราตุรกี', countryLogoid: 'country/TR', centralBank: 'CBRT (ธนาคารกลางตุรกี)' },
  PLN: { nameThai: 'ซลอตีโปแลนด์', countryLogoid: 'country/PL', centralBank: 'NBP (ธนาคารกลางโปแลนด์)' },
};

function makeFxConfig(
  ticker: string,
  group: ForexPairConfig['group'],
  liquidityScore: number
): ForexPairConfig {
  const symbol = ticker.split(':')[1] || ticker;
  const base = symbol.slice(0, 3);
  const quote = symbol.slice(3, 6);
  const baseName = CURRENCY_META_THAI[base]?.nameThai || base;
  const quoteName = CURRENCY_META_THAI[quote]?.nameThai || quote;
  const sector =
    group === 'FX_MAJOR'
      ? 'Forex Major'
      : group === 'FX_THB'
      ? 'Forex THB'
      : group === 'FX_CROSS'
      ? 'Forex Cross'
      : 'Forex Asia & Exotic';
  return {
    ticker,
    symbol,
    base,
    quote,
    nameThai: `${baseName} / ${quoteName} (${base}/${quote})`,
    group,
    sector,
    liquidityScore,
  };
}

const FOREX_UNIVERSE: ForexPairConfig[] = [
  makeFxConfig('OANDA:EURUSD', 'FX_MAJOR', 98_000_000_000),
  makeFxConfig('OANDA:USDJPY', 'FX_MAJOR', 95_000_000_000),
  makeFxConfig('OANDA:GBPUSD', 'FX_MAJOR', 92_000_000_000),
  makeFxConfig('OANDA:AUDUSD', 'FX_MAJOR', 85_000_000_000),
  makeFxConfig('OANDA:USDCAD', 'FX_MAJOR', 82_000_000_000),
  makeFxConfig('OANDA:USDCHF', 'FX_MAJOR', 80_000_000_000),
  makeFxConfig('OANDA:NZDUSD', 'FX_MAJOR', 76_000_000_000),
  makeFxConfig('FX_IDC:USDTHB', 'FX_THB', 94_000_000_000),
  makeFxConfig('FX_IDC:EURTHB', 'FX_THB', 72_000_000_000),
  makeFxConfig('FX_IDC:GBPTHB', 'FX_THB', 70_000_000_000),
  makeFxConfig('FX_IDC:JPYTHB', 'FX_THB', 69_000_000_000),
  makeFxConfig('FX_IDC:AUDTHB', 'FX_THB', 66_000_000_000),
  makeFxConfig('FX_IDC:SGDTHB', 'FX_THB', 65_000_000_000),
  makeFxConfig('FX_IDC:CNYTHB', 'FX_THB', 64_000_000_000),
  makeFxConfig('FX_IDC:CHFTHB', 'FX_THB', 60_000_000_000),
  makeFxConfig('FX_IDC:HKDTHB', 'FX_THB', 58_000_000_000),
  makeFxConfig('FX_IDC:KRWTHB', 'FX_THB', 56_000_000_000),
  makeFxConfig('FX_IDC:CADTHB', 'FX_THB', 54_000_000_000),
  makeFxConfig('FX_IDC:NZDTHB', 'FX_THB', 52_000_000_000),
  makeFxConfig('OANDA:EURJPY', 'FX_CROSS', 74_000_000_000),
  makeFxConfig('OANDA:GBPJPY', 'FX_CROSS', 73_000_000_000),
  makeFxConfig('OANDA:EURGBP', 'FX_CROSS', 71_000_000_000),
  makeFxConfig('OANDA:AUDJPY', 'FX_CROSS', 67_000_000_000),
  makeFxConfig('OANDA:EURAUD', 'FX_CROSS', 63_000_000_000),
  makeFxConfig('OANDA:EURCHF', 'FX_CROSS', 62_000_000_000),
  makeFxConfig('OANDA:EURCAD', 'FX_CROSS', 61_000_000_000),
  makeFxConfig('OANDA:EURNZD', 'FX_CROSS', 59_000_000_000),
  makeFxConfig('OANDA:GBPAUD', 'FX_CROSS', 57_000_000_000),
  makeFxConfig('OANDA:GBPCHF', 'FX_CROSS', 55_000_000_000),
  makeFxConfig('OANDA:GBPCAD', 'FX_CROSS', 53_000_000_000),
  makeFxConfig('OANDA:GBPNZD', 'FX_CROSS', 51_000_000_000),
  makeFxConfig('OANDA:CADJPY', 'FX_CROSS', 50_000_000_000),
  makeFxConfig('OANDA:CHFJPY', 'FX_CROSS', 49_000_000_000),
  makeFxConfig('OANDA:NZDJPY', 'FX_CROSS', 48_000_000_000),
  makeFxConfig('OANDA:SGDJPY', 'FX_CROSS', 46_000_000_000),
  makeFxConfig('OANDA:AUDNZD', 'FX_CROSS', 45_000_000_000),
  makeFxConfig('OANDA:AUDCAD', 'FX_CROSS', 44_000_000_000),
  makeFxConfig('OANDA:AUDCHF', 'FX_CROSS', 43_000_000_000),
  makeFxConfig('OANDA:CADCHF', 'FX_CROSS', 42_000_000_000),
  makeFxConfig('OANDA:NZDCAD', 'FX_CROSS', 41_000_000_000),
  makeFxConfig('OANDA:NZDCHF', 'FX_CROSS', 40_000_000_000),
  makeFxConfig('OANDA:USDCNH', 'FX_EXOTIC', 68_000_000_000),
  makeFxConfig('OANDA:USDSGD', 'FX_EXOTIC', 65_500_000_000),
  makeFxConfig('OANDA:USDHKD', 'FX_EXOTIC', 63_500_000_000),
  makeFxConfig('FX_IDC:USDKRW', 'FX_EXOTIC', 61_500_000_000),
  makeFxConfig('FX_IDC:USDTWD', 'FX_EXOTIC', 59_500_000_000),
  makeFxConfig('FX_IDC:USDINR', 'FX_EXOTIC', 57_500_000_000),
  makeFxConfig('FX_IDC:USDMYR', 'FX_EXOTIC', 55_500_000_000),
  makeFxConfig('FX_IDC:USDIDR', 'FX_EXOTIC', 53_500_000_000),
  makeFxConfig('FX_IDC:USDPHP', 'FX_EXOTIC', 51_500_000_000),
  makeFxConfig('FX_IDC:USDVND', 'FX_EXOTIC', 49_500_000_000),
  makeFxConfig('OANDA:USDMXN', 'FX_EXOTIC', 47_500_000_000),
  makeFxConfig('OANDA:USDZAR', 'FX_EXOTIC', 46_500_000_000),
  makeFxConfig('OANDA:USDSEK', 'FX_EXOTIC', 45_500_000_000),
  makeFxConfig('OANDA:USDNOK', 'FX_EXOTIC', 44_500_000_000),
  makeFxConfig('OANDA:USDTRY', 'FX_EXOTIC', 43_500_000_000),
  makeFxConfig('OANDA:USDPLN', 'FX_EXOTIC', 42_500_000_000),
  makeFxConfig('OANDA:EURSGD', 'FX_EXOTIC', 41_500_000_000),
  makeFxConfig('OANDA:GBPSGD', 'FX_EXOTIC', 40_500_000_000),
  makeFxConfig('OANDA:AUDSGD', 'FX_EXOTIC', 39_500_000_000),
  makeFxConfig('OANDA:EURHKD', 'FX_EXOTIC', 38_500_000_000),
];

const FOREX_TICKERS = FOREX_UNIVERSE.map((f) => f.ticker);

function getForexDecimals(symbol: string, price: number): number {
  const s = symbol.toUpperCase();
  if (s.endsWith('JPY')) return 3;
  if (Math.abs(price) >= 20) return 3;
  return 5;
}

function getForexPipSize(symbol: string, price: number): number {
  const s = symbol.toUpperCase();
  const absP = Math.abs(price);
  if (absP >= 500) return 1;
  if (s.endsWith('JPY')) return 0.01;
  if (s.endsWith('THB') && absP < 5) return 0.0001;
  if (absP >= 20) return 0.01;
  return 0.0001;
}

const COLUMNS = [
  'name', // 0
  'description', // 1
  'exchange', // 2
  'type', // 3
  'subtype', // 4
  'close', // 5
  'change', // 6
  'RSI', // 7
  'EMA20', // 8
  'EMA50', // 9
  'SMA200', // 10
  'MACD.macd', // 11
  'MACD.signal', // 12
  'BB.upper', // 13
  'BB.lower', // 14
  'ATR', // 15
  'price_52_week_high', // 16
  'price_52_week_low', // 17
  'High.1M', // 18
  'Low.1M', // 19
  'High.3M', // 20
  'Low.3M', // 21
  'current_session', // 22
  'premarket_close', // 23
  'premarket_change', // 24
  'postmarket_close', // 25
  'postmarket_change', // 26
  'Value.Traded', // 27
  'logoid', // 28
  'sector', // 29
  'price_earnings_ttm', // 30
  'dividends_yield_current', // 31
  'market_cap_basic', // 32
  'return_on_equity', // 33
  'float_shares_percent_current', // 34
  'Recommend.All', // 35
  'price_target_1y', // 36
  'earnings_release_next_date', // 37
  'ex_dividend_date_upcoming', // 38
  'ex_dividend_date_recent', // 39
  'total_revenue_yoy_growth_ttm', // 40
  'net_margin_ttm', // 41
  'debt_to_equity', // 42
  'industry', // 43
  'country', // 44
  'open', // 45
  'high', // 46
  'low', // 47
  'volume', // 48
  'average_volume_30d_calc', // 49
  'earnings_per_share_basic_ttm', // 50
  'earnings_per_share_diluted_ttm', // 51
  'price_book_ratio', // 52
  'beta_1_year', // 53
];

// ── IndexedDB Snapshot Cache (Instant Offline-Ready Mobile Startup!) ──
const IDB_NAME = 'dime_wealth_standalone_db';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'universe_v3';

function openSnapshotDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCachedSnapshot(): Promise<any | null> {
  const db = await openSnapshotDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeCachedSnapshot(data: any): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ── Timezone Clocks ──
function getTimeParts(timeZone: string) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return { weekday, minutesOfDay: hour * 60 + minute };
}

function computeMarketClocks(
  sampleUSSession?: string,
  sampleTHSession?: string,
  goldSession?: string
): MarketClockStatus[] {
  const bkk = getTimeParts('Asia/Bangkok');
  const ny = getTimeParts('America/New_York');
  const isNYWeekend = ny.weekday === 'Sat' || ny.weekday === 'Sun';
  const isBKKWeekend = bkk.weekday === 'Sat' || bkk.weekday === 'Sun';

  let usState: SessionState = 'CLOSED';
  let usLabel = 'ตลาดปิดทำการ';
  if (sampleUSSession === 'market') {
    usState = 'OPEN';
    usLabel = 'ตลาดเปิดทำการสด';
  } else if (sampleUSSession === 'pre_market') {
    usState = 'PRE_MARKET';
    usLabel = 'ช่วง Pre-Market';
  } else if (sampleUSSession === 'post_market') {
    usState = 'POST_MARKET';
    usLabel = 'ช่วง After-Hours';
  } else if (!isNYWeekend) {
    if (ny.minutesOfDay >= 4 * 60 && ny.minutesOfDay < 9 * 60 + 30) {
      usState = 'PRE_MARKET';
      usLabel = 'ช่วง Pre-Market';
    } else if (ny.minutesOfDay >= 9 * 60 + 30 && ny.minutesOfDay < 16 * 60) {
      usState = 'OPEN';
      usLabel = 'ตลาดเปิดทำการสด';
    } else if (ny.minutesOfDay >= 16 * 60 && ny.minutesOfDay < 20 * 60) {
      usState = 'POST_MARKET';
      usLabel = 'ช่วง After-Hours';
    }
  }

  let thState: SessionState = 'CLOSED';
  let thLabel = 'ตลาดปิดทำการ';
  if (sampleTHSession === 'market') {
    if (!isBKKWeekend && bkk.minutesOfDay >= 12 * 60 + 30 && bkk.minutesOfDay < 14 * 60 + 30) {
      thState = 'LUNCH_BREAK';
      thLabel = 'พักเที่ยง (เปิดบ่าย 14:30)';
    } else {
      thState = 'OPEN';
      thLabel = 'ตลาดเปิดทำการสด';
    }
  } else if (!isBKKWeekend) {
    if (bkk.minutesOfDay >= 9 * 60 + 30 && bkk.minutesOfDay < 10 * 60) {
      thState = 'PRE_MARKET';
      thLabel = 'ช่วง Pre-Open เช้า';
    } else if (bkk.minutesOfDay >= 12 * 60 + 30 && bkk.minutesOfDay < 14 * 60 + 30) {
      thState = 'LUNCH_BREAK';
      thLabel = 'พักเที่ยง (เปิดบ่าย 14:30)';
    }
  }

  const goldOpen = goldSession === 'market' || getForexGlobalClockSummary().isMarketOpen;
  const fxSummary = getForexGlobalClockSummary();
  const fxOpen = goldSession === 'market' || fxSummary.isMarketOpen;
  return [
    {
      market: 'TH',
      nameThai: 'หุ้นไทย & DR (SET)',
      flag: '🇹🇭',
      state: thState,
      labelThai: thLabel,
      detailThai: 'เช้า 10:00–12:30 น. • บ่าย 14:30–16:30 น.',
    },
    {
      market: 'US',
      nameThai: 'หุ้นสหรัฐฯ (NYSE/NASDAQ)',
      flag: '🇺🇸',
      state: usState,
      labelThai: usLabel,
      detailThai: 'เปิดปกติ 21:30 – 04:00 น. (Pre-market 16:00 น.)',
    },
    {
      market: 'GOLD',
      nameThai: 'ทองคำโลก 99.99%',
      flag: '🪙',
      state: goldOpen ? 'OPEN' : 'CLOSED',
      labelThai: goldOpen ? 'ตลาดเปิดสด 24 ชม.' : 'ตลาดปิดสุดสัปดาห์',
      detailThai: 'อ้างอิง Gold Spot XAU/USD เรียลไทม์',
    },
    {
      market: 'FX',
      nameThai: 'ตลาดฟอเร็กซ์ (Forex)',
      flag: '💱',
      state: fxOpen ? 'OPEN' : 'CLOSED',
      labelThai: fxSummary.activeZonesLabelThai,
      detailThai: fxSummary.detailThai,
    },
  ];
}

function mapRawSession(
  rawSession: string | null | undefined,
  category: AssetCategory,
  clocks: MarketClockStatus[]
): { session: SessionState; labelThai: string } {
  if (category === 'TH_STOCK' || category === 'TH_DR') {
    const thClock = clocks.find((c) => c.market === 'TH');
    if (thClock?.state === 'LUNCH_BREAK') return { session: 'LUNCH_BREAK', labelThai: 'พักเที่ยง' };
    if (rawSession === 'market' || thClock?.state === 'OPEN') return { session: 'OPEN', labelThai: 'ตลาดเปิดสด' };
    if (rawSession === 'pre_market' || thClock?.state === 'PRE_MARKET') return { session: 'PRE_MARKET', labelThai: 'Pre-Open' };
    return { session: 'CLOSED', labelThai: 'ตลาดปิด' };
  }
  if (category === 'GOLD') {
    const gClock = clocks.find((c) => c.market === 'GOLD');
    return gClock?.state === 'OPEN'
      ? { session: 'OPEN', labelThai: 'เปิดสด 24 ชม.' }
      : { session: 'CLOSED', labelThai: 'ตลาดปิด' };
  }
  if (category === 'CRYPTO') {
    return { session: 'OPEN', labelThai: 'เปิดสด 24 ชม.' };
  }
  if (category === 'FOREX') {
    const fxClock = clocks.find((c) => c.market === 'FX');
    return rawSession === 'market' || fxClock?.state === 'OPEN'
      ? { session: 'OPEN', labelThai: 'เปิดสด 24 ชม.' }
      : { session: 'CLOSED', labelThai: 'ตลาดปิด' };
  }
  if (rawSession === 'market') return { session: 'OPEN', labelThai: 'ตลาดเปิดสด' };
  if (rawSession === 'pre_market') return { session: 'PRE_MARKET', labelThai: 'Pre-Market' };
  if (rawSession === 'post_market') return { session: 'POST_MARKET', labelThai: 'After-Hours' };
  const usClock = clocks.find((c) => c.market === 'US');
  if (usClock?.state === 'PRE_MARKET') return { session: 'PRE_MARKET', labelThai: 'Pre-Market' };
  if (usClock?.state === 'POST_MARKET') return { session: 'POST_MARKET', labelThai: 'After-Hours' };
  if (usClock?.state === 'OPEN') return { session: 'OPEN', labelThai: 'ตลาดเปิดสด' };
  return { session: 'CLOSED', labelThai: 'ตลาดปิด' };
}

function computeFastSignalFromTVRow(d: any[], decimals = 2, isLeveragedFx = false): TechnicalSignal {
  if (isLeveragedFx) {
    return computeFastForexSignalFromTVRow(d, decimals);
  }
  const price = Number(d[5] ?? 0);
  const effDec = price > 0 && price < 0.0005 ? Math.max(decimals, 8) : price > 0 && price < 0.02 ? Math.max(decimals, 6) : decimals;
  const round = (v: number) => Number(v.toFixed(effDec));
  const unitTick = Math.pow(10, -effDec);
  const minFloor = price > 0 ? Math.max(unitTick, Math.min(effDec >= 4 ? unitTick : 0.05, price * 0.05)) : unitTick;
  const minRisk = Math.max(unitTick, price > 0 ? Math.min(0.01, price * 0.001) : unitTick);
  const isFineFX = effDec >= 3;
  const rsi14 = Number((d[7] ?? 50).toFixed(1));
  const ema20 = round(Number(d[8] ?? price));
  const ema50 = round(Number(d[9] ?? price));
  const sma200 = round(Number(d[10] ?? price));
  const macdLine = Number(d[11] ?? 0);
  const macdSig = Number(d[12] ?? 0);
  const histogram = macdLine - macdSig;
  const bbUpper = Number(d[13] ?? price * (isFineFX ? 1.015 : 1.05));
  const bbLower = Number(d[14] ?? price * (isFineFX ? 0.985 : 0.95));
  const atr14 = Math.max(
    price * (isFineFX ? 0.0025 : 0.008),
    Number(d[15] ?? price * (isFineFX ? 0.006 : 0.022))
  );
  const high52w = Number(d[16] ?? price * (isFineFX ? 1.06 : 1.15));
  const low52w = Number(d[17] ?? price * (isFineFX ? 0.94 : 0.85));
  const high1m = Number(d[18] ?? bbUpper);
  const low1m = Number(d[19] ?? bbLower);
  const high3m = Number(d[20] ?? high52w);
  const low3m = Number(d[21] ?? low52w);

  const bbSpan = Math.max(0.00001, bbUpper - bbLower);
  const bbPercentB = Math.max(0, Math.min(100, Math.round(((price - bbLower) / bbSpan) * 100)));

  const supportCandidates = [low1m, bbLower, ema50, sma200].filter(
    (v) => v > 0 && v < price * (isFineFX ? 0.998 : 0.995)
  );
  const support1 = round(
    Math.max(minFloor, supportCandidates.length ? Math.max(...supportCandidates) : price - atr14 * 1.4)
  );
  const support2 = round(Math.max(minFloor, Math.min(low3m || support1 * 0.98, support1 - atr14 * 1.3)));

  const resistanceCandidates = [high1m, bbUpper].filter((v) => v > price * (isFineFX ? 1.002 : 1.005));
  const resistance1 = round(
    Math.max(
      price * (isFineFX ? 1.003 : 1.01),
      resistanceCandidates.length ? Math.min(...resistanceCandidates) : price + atr14 * 2.0
    )
  );
  const resistance2 = round(Math.max(resistance1 + atr14 * 1.5, high3m || high52w));

  let trendStatus: TechnicalSignal['trendStatus'] = 'SIDEWAYS';
  let trendThai = 'แกว่งตัวออกข้าง (Sideways)';
  if (price > ema20 && ema20 >= ema50 && price >= sma200) {
    trendStatus = 'UPTREND';
    trendThai = 'ขาขึ้นแข็งแกร่ง (Uptrend)';
  } else if (price >= sma200 && price < ema20) {
    trendStatus = 'PULLBACK';
    trendThai = 'ย่อตัวในขาขึ้นใหญ่ (Pullback)';
  } else if (price < ema50 && price < sma200) {
    trendStatus = 'DOWNTREND';
    trendThai = 'แนวโน้มขาลง (Downtrend)';
  }

  let score = 50;
  const reasons: string[] = [];
  if (price >= sma200) {
    score += 12;
    reasons.push(`ราคายืนเหนือเส้นค่าเฉลี่ยระยะยาว SMA 200 (${sma200}) โครงสร้างใหญ่เป็นขาขึ้น`);
  } else {
    score -= 12;
    reasons.push(`ราคาอยู่ต่ำกว่าเส้น SMA 200 (${sma200}) โครงสร้างระยะยาวยังอ่อนแอ`);
  }

  if (rsi14 <= 34) {
    score += 24;
    reasons.push(`RSI(14) อยู่ที่ ${rsi14} เข้าเขตขายมากเกินไป (Oversold) มีโอกาสเด้งกลับ`);
  } else if (rsi14 <= 46) {
    score += 15;
    reasons.push(`RSI(14) อยู่ที่ ${rsi14} ราคาย่อพักตัวลงมาในโซนไม่แพง น่าทยอยสะสม`);
  } else if (rsi14 <= 61) {
    score += 6;
    reasons.push(`RSI(14) อยู่ที่ ${rsi14} โมเมนตัมปกติ ยังไม่ตึงตัว`);
  } else if (rsi14 <= 69) {
    score -= 10;
    reasons.push(`RSI(14) เริ่มสูงที่ ${rsi14} ระวังการไล่ราคา`);
  } else {
    score -= 26;
    reasons.push(`RSI(14) พุ่งถึง ${rsi14} เข้าเขตซื้อมากเกินไป (Overbought) เสี่ยงย่อตัว`);
  }

  if (histogram > 0) {
    score += 9;
    reasons.push('MACD อยู่เหนือเส้น Signal โมเมนตัมฝั่งซื้อหนุน');
  } else {
    score -= 7;
    reasons.push('MACD อยู่ใต้เส้น Signal แรงขายระยะสั้นยังชะลอราคา');
  }

  const distEma20 = ema20 > 0 ? ((price - ema20) / ema20) * 100 : 0;
  if (distEma20 > 6.5 || bbPercentB > 92) {
    score -= 14;
    reasons.push(`ราคาพุ่งห่างเส้น EMA 20 ถึง +${distEma20.toFixed(1)}% เสี่ยงพักฐานระยะสั้น`);
  } else if (distEma20 >= -3.5 && distEma20 <= 2.5 && price >= sma200) {
    score += 12;
    reasons.push('ราคาทดสอบใกล้เส้นแนวรับ EMA 20 ในขาขึ้น ได้เปรียบต้นทุน');
  } else if (bbPercentB < 12) {
    score += 12;
    reasons.push('ราคาลงมาใกล้กรอบล่าง Bollinger Band ลุ้นรีบาวด์');
  }

  score = Math.max(5, Math.min(96, Math.round(score)));

  let action: SignalAction = 'WAIT';
  let headline = '';
  let shortReason = 'รอดักแนวรับ';
  if (rsi14 >= 70 || (rsi14 >= 66 && bbPercentB >= 92)) {
    action = 'EXIT';
    shortReason = `RSI ${rsi14} ตึงตัว Overbought`;
    headline = 'ราคาขึ้นแรงจนเข้าโซนตึงตัว (Overbought) คนมีของแบ่งล็อกกำไรได้ คนไม่มีของยังไม่ควรไล่ราคา';
  } else if (trendStatus === 'DOWNTREND' && histogram < 0 && rsi14 > 35 && score < 40) {
    action = 'EXIT';
    shortReason = 'กราฟหลุดเส้นค่าเฉลี่ย (ขาลง)';
    headline = 'แนวโน้มยังเป็นขาลงใต้เส้นค่าเฉลี่ยหลัก แนะนำชะลอการรับมีด รอสร้างฐานกลับตัวให้ชัดก่อน';
  } else if (score >= 64 && price >= resistance1 - atr14 * 0.45 && rsi14 >= 58) {
    action = 'WAIT';
    shortReason = `ชนแนวต้าน ${resistance1} — รอย่อ`;
    headline = `ราคาขึ้นชนโซนแนวต้าน ${resistance1} แล้ว ไม่ควรไล่ซื้อ รอย่อพักฐานเข้าโซนรับ ${support1}`;
    reasons.push(`ราคาชิดแนวต้าน ${resistance1} (RSI ${rsi14}) — รอย่อเข้าโซนรับเพื่อ R:R ที่ดีกว่า`);
  } else if (score >= 64) {
    action = 'ENTRY';
    shortReason =
      trendStatus === 'PULLBACK' || rsi14 < 45
        ? 'ย่อตัวใกล้แนวรับสำคัญ'
        : 'ขาขึ้นโมเมนตัมดี (ยังไม่แพง)';
    headline =
      trendStatus === 'PULLBACK' || rsi14 < 45
        ? 'ราคาย่อพักตัวใกล้แนวรับสำคัญในโครงสร้างที่ดี ความเสี่ยงต่ำ ทยอยแบ่งไม้เข้าสะสมได้'
        : 'โครงสร้างขาขึ้นแข็งแกร่งและราคายังไม่ตึงตัว สามารถแบ่งไม้เข้าซื้อตามแนวโน้มได้';
  } else {
    action = 'WAIT';
    shortReason = price > ema20 ? `รอย่อใกล้แนวรับ ${support1}` : `รอสร้างฐานเหนือ ${support1}`;
    headline =
      price > ema20
        ? `ราคาลอยอยู่กลางกรอบ แนะนำตั้งรอรับเมื่อย่อลงมาใกล้โซน ${support1} – ${ema20} จะปลอดภัยกว่า`
        : `โมเมนตัมยังก้ำกึ่ง รอดูการยืนเหนือแนวรับ ${support1} ให้มั่นคงก่อนค่อยเข้าซื้อ`;
  }

  const idealEntryLow = action === 'ENTRY' ? round(Math.max(support1, price - atr14 * 0.6)) : support1;
  const idealEntryHigh =
    action === 'ENTRY'
      ? round(price * (isFineFX ? 1.0015 : 1.005))
      : round(Math.min(price * (isFineFX ? 0.998 : 0.99), Math.max(support1 * (isFineFX ? 1.003 : 1.015), ema20)));

  const refEntry = action === 'ENTRY' ? price : (idealEntryLow + idealEntryHigh) / 2;
  const stopLoss = round(Math.max(minFloor, Math.min(support1, refEntry) - atr14 * 1.15));
  const takeProfit1 = round(Math.max(refEntry + atr14 * 1.8, resistance1));
  const takeProfit2 = round(Math.max(takeProfit1 + atr14 * 1.6, resistance2));
  const risk = Math.max(minRisk, refEntry - stopLoss);
  const reward = Math.max(minRisk, takeProfit1 - refEntry);
  const riskReward = Number((reward / risk).toFixed(2));

  return {
    action,
    score,
    rsi14,
    ema20,
    ema50,
    sma200,
    macdHistogram: Number(histogram.toFixed(decimals >= 4 ? 5 : 3)),
    bbPercentB,
    atr14: round(atr14),
    trendStatus,
    trendThai,
    support1,
    support2,
    resistance1,
    resistance2,
    idealEntryLow: Math.min(idealEntryLow, idealEntryHigh),
    idealEntryHigh: Math.max(idealEntryLow, idealEntryHigh),
    stopLoss,
    takeProfit1,
    takeProfit2,
    riskReward,
    headline,
    shortReason,
    reasons,
  };
}

// ── In-Memory Standalone Store ──
let hydratedFromIdb = false;
let universeList: UniverseAssetItem[] = [];
let universeById = new Map<string, UniverseAssetItem>();
let universeBySymbol = new Map<string, UniverseAssetItem>();
let marketClocks: MarketClockStatus[] = computeMarketClocks();
let fxHistoryBase: Record<FXCurrencyCode, RawCandle[]> | null = null;
let fxHistoryExpiresAt = 0;
let liveFXMap: Record<FXCurrencyCode, MultiFXPayloadItem> | null = null;
let liveDxy: { price: number; changePercent: number } | null = null;
let liveMarketPulse: MarketPulseItem[] = [];
let lastFullSyncMs = 0;
let lastTickSyncMs = 0;
let tvCooldownUntilMs = 0;
const livePrevCloseMap = new Map<string, number>();
let syncPromise: Promise<void> | null = null;

const FULL_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const TICK_SYNC_INTERVAL_MS = 10 * 1000;

const chartCache = new Map<string, { expiresAt: number; candles: RawCandle[] }>();
const tfChartCache = new Map<string, { expiresAt: number; candles: RawCandle[] }>();
const newsTranslationCache = new Map<string, string>();
const newsCache = new Map<string, { expiresAt: number; news: NewsArticleItem[] }>();
const holdersCache = new Map<string, { expiresAt: number; report: InstitutionalReport }>();
const profileCache = new Map<string, { expiresAt: number; profile: CompanyProfileReport }>();
const marketSnapshotCache = new Map<string, { expiresAt: number; data: MarketDetailSnapshot }>();
const dividendCache = new Map<string, { expiresAt: number; data: DividendReport }>();
const detailResponseCache = new Map<string, { expiresAt: number; payload: any }>();

function indexUniverse(list: UniverseAssetItem[]) {
  universeList = list;
  universeById = new Map();
  universeBySymbol = new Map();
  for (const item of list) {
    universeById.set(item.id, item);
    if (!universeBySymbol.has(item.symbol)) universeBySymbol.set(item.symbol, item);
  }
}

async function hydrateFromIdbOnce() {
  if (hydratedFromIdb) return;
  hydratedFromIdb = true;
  const cached = await readCachedSnapshot();
  if (cached && Array.isArray(cached.universeList) && cached.universeList.length > 50) {
    indexUniverse(cached.universeList);
    if (Array.isArray(cached.marketPulse)) liveMarketPulse = cached.marketPulse;
    if (cached.fxCurrencies) liveFXMap = cached.fxCurrencies;
    if (cached.dxy) liveDxy = cached.dxy;
    lastFullSyncMs = cached.savedAt || Date.now() - FULL_SYNC_INTERVAL_MS + 60_000;
  }
}

function resolveAsset(assetId?: string, symbol?: string): UniverseAssetItem | null {
  if (assetId && universeById.has(assetId)) return universeById.get(assetId)!;
  if (symbol) {
    const up = symbol.toUpperCase();
    if (universeBySymbol.has(up)) return universeBySymbol.get(up)!;
    if (universeById.has(up)) return universeById.get(up)!;
  }
  return null;
}

async function ensureFXBaseHistory(): Promise<Record<FXCurrencyCode, RawCandle[]>> {
  if (fxHistoryBase && fxHistoryExpiresAt > Date.now()) return fxHistoryBase;
  const start = new Date();
  start.setFullYear(start.getFullYear() - 1);
  const startStr = start.toISOString().slice(0, 10);

  const res = await httpGetJson<any>(
    `https://api.frankfurter.dev/v1/${startStr}..?base=THB&symbols=${FX_CODES.join(',')}`,
    {},
    8000
  );
  if (!res.ok || !res.data) {
    if (fxHistoryBase) return fxHistoryBase;
    const empty = {} as Record<FXCurrencyCode, RawCandle[]>;
    for (const c of FX_CODES) empty[c] = [];
    return empty;
  }

  const ratesByDate = res.data?.rates || {};
  const dates = Object.keys(ratesByDate).sort();
  const base = {} as Record<FXCurrencyCode, RawCandle[]>;
  for (const code of FX_CODES) {
    const unit = TV_FX_MAP[code].unit;
    const arr: RawCandle[] = [];
    for (const dt of dates) {
      const f = Number(ratesByDate[dt]?.[code]);
      if (!f || f <= 0) continue;
      const thbVal = Number((unit / f).toFixed(4));
      arr.push({
        time: Math.floor(new Date(dt).getTime() / 1000),
        dateStr: dt,
        open: thbVal,
        high: thbVal,
        low: thbVal,
        close: thbVal,
        volume: 0,
      });
    }
    base[code] = arr;
  }
  fxHistoryBase = base;
  fxHistoryExpiresAt = Date.now() + 30 * 60 * 1000;
  return base;
}

async function syncUniverseNow(force = false): Promise<void> {
  await hydrateFromIdbOnce();
  const now = Date.now();
  const hasForex = universeList.some((u) => u.category === 'FOREX');
  const needFull =
    universeList.length < 100 ||
    !hasForex ||
    (force && now > tvCooldownUntilMs && now - lastFullSyncMs > 30_000) ||
    (now - lastFullSyncMs >= FULL_SYNC_INTERVAL_MS && now > tvCooldownUntilMs);

  const needTick =
    !needFull &&
    (force || now - lastTickSyncMs >= TICK_SYNC_INTERVAL_MS) &&
    now > tvCooldownUntilMs;

  if (!needFull && !needTick) return;
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const fxTickers = FX_CODES.map((c) => TV_FX_MAP[c].ticker);

      if (!needFull && needTick) {
        const topIds = universeList.slice(0, 20).map((u) => u.id);
        const majorFxTickers = FOREX_TICKERS.slice(0, 12);
        const tickSymbols = Array.from(
          new Set([
            'OANDA:XAUUSD',
            'TVC:DXY',
            'SET:SET',
            'AMEX:SPY',
            'NASDAQ:QQQ',
            ...fxTickers,
            ...majorFxTickers,
            ...topIds,
          ])
        );
        const [globalRes, fxBase] = await Promise.all([
          httpPostJson<any>('https://scanner.tradingview.com/global/scan', {
            symbols: { tickers: tickSymbols },
            columns: COLUMNS,
          }),
          ensureFXBaseHistory(),
        ]);

        if (globalRes.status === 429) {
          tvCooldownUntilMs = Date.now() + 65_000;
          return;
        }
        if (!globalRes.ok || !globalRes.data) return;

        const globalMap = new Map<string, any[]>();
        for (const r of globalRes.data?.data || []) globalMap.set(r.s, r.d);

        const goldRow = globalMap.get('OANDA:XAUUSD');
        const setRow = globalMap.get('SET:SET');
        const spyRow = globalMap.get('AMEX:SPY');
        const clocks = computeMarketClocks(spyRow?.[22], setRow?.[22], goldRow?.[22]);
        marketClocks = clocks;

        const todayStr = new Date().toISOString().slice(0, 10);
        const fxState = clocks.find((c) => c.market === 'FX')?.state ?? 'OPEN';
        const nextFx = {} as Record<FXCurrencyCode, MultiFXPayloadItem>;
        for (const code of FX_CODES) {
          const cfg = TV_FX_MAP[code];
          const row = globalMap.get(cfg.ticker);
          const historyCopy = (fxBase[code] || []).map((c) => ({ ...c }));
          const liveSpot =
            row && row[5]
              ? Number((Number(row[5]) * cfg.unit).toFixed(4))
              : historyCopy[historyCopy.length - 1]?.close ?? 0;
          if (liveSpot > 0) {
            if (historyCopy.length > 0 && historyCopy[historyCopy.length - 1].dateStr === todayStr) {
              historyCopy[historyCopy.length - 1].close = liveSpot;
            } else {
              historyCopy.push({
                time: Math.floor(Date.now() / 1000),
                dateStr: todayStr,
                open: historyCopy[historyCopy.length - 1]?.close ?? liveSpot,
                high: liveSpot,
                low: liveSpot,
                close: liveSpot,
                volume: 0,
              });
            }
          }
          nextFx[code] = {
            code,
            unit: cfg.unit,
            priceTHB: liveSpot,
            changePercent: Number(Number(row?.[6] ?? 0).toFixed(2)),
            session: fxState,
            candles: historyCopy,
          };
        }
        liveFXMap = nextFx;

        for (const [id, d] of globalMap.entries()) {
          const existing = universeById.get(id);
          if (existing && d[5] > 0) {
            const dec = existing.priceDecimals ?? 2;
            existing.price = Number(Number(d[5]).toFixed(dec));
            existing.changePercent = Number(Number(d[6] ?? 0).toFixed(2));
            const sess = mapRawSession(d[22], existing.category, clocks);
            existing.session = sess.session;
            existing.sessionLabelThai = sess.labelThai;
            existing.signal = computeFastSignalFromTVRow(d, dec, isLeveragedFxInstrument(existing));
          }
        }
        lastTickSyncMs = Date.now();
        return;
      }

      // Full standalone universe sync (US Stocks+ADRs+ETFs + Thai SET/DR + 18 Commodities + 250 Crypto + 61 Forex + 14 FX Timing)
      const mineralTickers = MINERAL_COMMODITIES.map((m) => m.id);
      const globalTickers = Array.from(
        new Set([...mineralTickers, 'TVC:DXY', 'SET:SET', ...fxTickers, ...FOREX_TICKERS])
      );

      const CRYPTO_SCAN_COLUMNS = [
        'name',
        'description',
        'exchange',
        'type',
        'subtype',
        'close',
        'change',
        'RSI',
        'EMA20',
        'EMA50',
        'SMA200',
        'MACD.macd',
        'MACD.signal',
        'BB.upper',
        'BB.lower',
        'ATR',
        'price_52_week_high',
        'price_52_week_low',
        'High.1M',
        'Low.1M',
        'High.3M',
        'Low.3M',
        'base_currency_logoid',
        'market_cap_calc',
        '24h_vol_cmc',
        'Recommend.All',
        'open',
        'high',
        'low',
        'volume',
      ];

      const [usRes, thRes, globalRes, cryptoRes, fxBase] = await Promise.all([
        httpPostJson<any>(
          'https://scanner.tradingview.com/america/scan',
          {
            filter: [
              { left: 'exchange', operation: 'in_range', right: ['NASDAQ', 'NYSE', 'AMEX'] },
              { left: 'type', operation: 'in_range', right: ['stock', 'dr', 'fund'] },
            ],
            columns: COLUMNS,
            sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
            range: [0, 13000],
          },
          {},
          18000
        ),
        httpPostJson<any>(
          'https://scanner.tradingview.com/thailand/scan',
          {
            filter: [{ left: 'type', operation: 'in_range', right: ['stock', 'dr', 'fund'] }],
            columns: COLUMNS,
            sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
            range: [0, 4000],
          },
          {},
          14000
        ),
        httpPostJson<any>(
          'https://scanner.tradingview.com/global/scan',
          {
            symbols: { tickers: globalTickers },
            columns: COLUMNS,
          },
          {},
          10000
        ),
        httpPostJson<any>(
          'https://scanner.tradingview.com/coin/scan',
          {
            columns: CRYPTO_SCAN_COLUMNS,
            sort: { sortBy: 'market_cap_calc', sortOrder: 'desc' },
            range: [0, 260],
          },
          {},
          12000
        ),
        ensureFXBaseHistory(),
      ]);

      if (
        usRes.status === 429 ||
        thRes.status === 429 ||
        usRes.status === 403 ||
        thRes.status === 403 ||
        globalRes.status === 403 ||
        globalRes.status === 429
      ) {
        tvCooldownUntilMs = Date.now() + 90_000;
      }

      const usRows: any[] = usRes.data?.data || [];
      const thRows: any[] = thRes.data?.data || [];
      const globalRows: any[] = globalRes.data?.data || [];
      const cryptoRows: any[] = cryptoRes.data?.data || [];
      const globalMap = new Map<string, any[]>();
      for (const r of globalRows) globalMap.set(r.s, r.d);

      if (globalMap.size === 0) {
        const yToTicker = new Map<string, { ticker: string; sym: string; name: string }>();
        for (const m of MINERAL_COMMODITIES) {
          yToTicker.set(m.yahooSym, { ticker: m.id, sym: m.symbol, name: m.nameThai });
        }
        for (const fx of FOREX_UNIVERSE) {
          yToTicker.set(`${fx.symbol}=X`, { ticker: fx.ticker, sym: fx.symbol, name: fx.nameThai });
        }
        for (const code of FX_CODES) {
          const cfg = TV_FX_MAP[code];
          yToTicker.set(`${code}THB=X`, { ticker: cfg.ticker, sym: `${code}THB`, name: `${code}/THB` });
        }
        yToTicker.set('DX-Y.NYB', { ticker: 'TVC:DXY', sym: 'DXY', name: 'Dollar Index' });
        yToTicker.set('^SET.BK', { ticker: 'SET:SET', sym: 'SET', name: 'SET Index' });

        const ySymsAll = Array.from(yToTicker.keys());
        const sparkChunks: string[][] = [];
        for (let i = 0; i < ySymsAll.length; i += 15) {
          sparkChunks.push(ySymsAll.slice(i, i + 15));
        }
        await Promise.all(
          sparkChunks.map(async (chunk) => {
            const sr = await httpGetJson<any>(
              `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(
                chunk.join(',')
              )}&range=5d&interval=1d&_ts=${Date.now()}`,
              {},
              4500
            );
            if (!sr.ok || !Array.isArray(sr.data?.spark?.result)) return;
            for (const row of sr.data.spark.result) {
              const yS = String(row?.symbol || '');
              const meta = row?.response?.[0]?.meta;
              const px = typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : 0;
              const info = yToTicker.get(yS);
              if (!info || px <= 0) continue;
              const prev =
                typeof meta?.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
                  ? meta.chartPreviousClose
                  : typeof meta?.previousClose === 'number' && meta.previousClose > 0
                  ? meta.previousClose
                  : px;
              const chgPct = prev > 0 ? ((px - prev) / prev) * 100 : 0;
              const hi = typeof meta?.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0 ? meta.regularMarketDayHigh : px;
              const lo = typeof meta?.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0 ? meta.regularMarketDayLow : px;
              const hi52 = typeof meta?.fiftyTwoWeekHigh === 'number' && meta.fiftyTwoWeekHigh > 0 ? meta.fiftyTwoWeekHigh : hi;
              const lo52 = typeof meta?.fiftyTwoWeekLow === 'number' && meta.fiftyTwoWeekLow > 0 ? meta.fiftyTwoWeekLow : lo;
              const tvArr = new Array(54).fill(null);
              tvArr[0] = info.sym;
              tvArr[1] = info.name;
              tvArr[2] = 'FOREX';
              tvArr[5] = px;
              tvArr[6] = chgPct;
              tvArr[7] = 50;
              tvArr[8] = px;
              tvArr[9] = px;
              tvArr[10] = px;
              tvArr[13] = hi;
              tvArr[14] = lo;
              tvArr[15] = px * 0.008;
              tvArr[16] = hi52;
              tvArr[17] = lo52;
              tvArr[22] = 'market';
              tvArr[45] = prev;
              tvArr[46] = hi;
              tvArr[47] = lo;
              globalMap.set(info.ticker, tvArr);
            }
          })
        );
      }

      if (cryptoRows.length === 0) {
        const br = await httpGetJson<any[]>('https://api.binance.com/api/v3/ticker/24hr', {}, 4500);
        if (br.ok && Array.isArray(br.data)) {
          const topUsdt = br.data
            .filter(
              (x) =>
                typeof x?.symbol === 'string' &&
                x.symbol.endsWith('USDT') &&
                parseFloat(x.lastPrice) > 0 &&
                parseFloat(x.quoteVolume) > 5_000_000
            )
            .sort((a, b) => parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume))
            .slice(0, 120);
          for (const x of topUsdt) {
            const coin = x.symbol.replace(/USDT$/, '');
            const lp = parseFloat(x.lastPrice);
            const cp = parseFloat(x.priceChangePercent) || 0;
            const hp = parseFloat(x.highPrice) || lp;
            const lwp = parseFloat(x.lowPrice) || lp;
            const qv = parseFloat(x.quoteVolume) || 0;
            const tvArr = new Array(30).fill(null);
            tvArr[0] = `${coin}USD`;
            tvArr[1] = CRYPTO_REAL_NAMES[coin] || coin;
            tvArr[2] = 'BINANCE';
            tvArr[5] = lp;
            tvArr[6] = cp;
            tvArr[7] = 50;
            tvArr[8] = lp;
            tvArr[9] = lp;
            tvArr[10] = lp;
            tvArr[13] = hp;
            tvArr[14] = lwp;
            tvArr[15] = Math.max(lp * 0.015, (hp - lwp) * 0.4);
            tvArr[16] = hp;
            tvArr[17] = lwp;
            tvArr[22] = `crypto/XTVC${getCryptoBaseTicker(coin)}`;
            tvArr[24] = qv;
            tvArr[26] = parseFloat(x.openPrice) || lp;
            tvArr[27] = hp;
            tvArr[28] = lwp;
            tvArr[29] = parseFloat(x.volume) || 0;
            cryptoRows.push({ s: `CRYPTO:${coin}USD`, d: tvArr });
          }
        }
      }

      const goldRow = globalMap.get('OANDA:XAUUSD');
      const clocks = computeMarketClocks(usRows[0]?.d?.[22], thRows[0]?.d?.[22], goldRow?.[22]);
      marketClocks = clocks;

      const dxyRow = globalMap.get('TVC:DXY');
      if (dxyRow && dxyRow[5]) {
        liveDxy = {
          price: Number(Number(dxyRow[5]).toFixed(2)),
          changePercent: Number(Number(dxyRow[6] ?? 0).toFixed(2)),
        };
      }

      const todayStr = new Date().toISOString().slice(0, 10);
      const fxState = clocks.find((c) => c.market === 'FX')?.state ?? 'OPEN';
      const nextFx = {} as Record<FXCurrencyCode, MultiFXPayloadItem>;
      for (const code of FX_CODES) {
        const cfg = TV_FX_MAP[code];
        const row = globalMap.get(cfg.ticker);
        const historyCopy = (fxBase[code] || []).map((c) => ({ ...c }));
        const liveSpot =
          row && row[5]
            ? Number((Number(row[5]) * cfg.unit).toFixed(4))
            : historyCopy[historyCopy.length - 1]?.close ?? 0;
        if (liveSpot > 0) {
          if (historyCopy.length > 0 && historyCopy[historyCopy.length - 1].dateStr === todayStr) {
            historyCopy[historyCopy.length - 1].close = liveSpot;
          } else {
            historyCopy.push({
              time: Math.floor(Date.now() / 1000),
              dateStr: todayStr,
              open: historyCopy[historyCopy.length - 1]?.close ?? liveSpot,
              high: liveSpot,
              low: liveSpot,
              close: liveSpot,
              volume: 0,
            });
          }
        }
        nextFx[code] = {
          code,
          unit: cfg.unit,
          priceTHB: liveSpot,
          changePercent: Number(Number(row?.[6] ?? 0).toFixed(2)),
          session: fxState,
          candles: historyCopy,
        };
      }
      liveFXMap = nextFx;

      const nextList: UniverseAssetItem[] = [];
      const nextById = new Map<string, UniverseAssetItem>();
      const nextBySym = new Map<string, UniverseAssetItem>();

      const buildItem = (
        id: string,
        d: any[],
        category: AssetCategory,
        currency: 'USD' | 'THB',
        overrideName?: string,
        overrideExchange?: string,
        valMult = 1
      ): UniverseAssetItem => {
        const close = Number(d[5] ?? 0);
        const sym = String(d[0] || '').trim();
        const sess = mapRawSession(d[22], category, clocks);
        let extPrice: number | null = null;
        let extChangePercent: number | null = null;
        let extLabel: string | null = null;

        if (category === 'US_STOCK' || category === 'US_ETF') {
          if (sess.session === 'PRE_MARKET' && d[23]) {
            extPrice = Number(Number(d[23]).toFixed(2));
            extChangePercent = Number(Number(d[24] ?? 0).toFixed(2));
            extLabel = 'Pre-Market';
          } else if ((sess.session === 'POST_MARKET' || sess.session === 'CLOSED') && d[25]) {
            extPrice = Number(Number(d[25]).toFixed(2));
            extChangePercent = Number(Number(d[26] ?? 0).toFixed(2));
            extLabel = 'After-Hours';
          }
        }

        return {
          id,
          symbol: sym,
          name: overrideName || String(d[1] || sym),
          exchange: overrideExchange || String(d[2] || ''),
          category,
          currency,
          logoid: d[28] ? String(d[28]) : null,
          sector: d[29] ? String(d[29]) : null,
          industry: d[43] ? String(d[43]) : null,
          country: d[44] ? String(d[44]) : null,
          peRatio: typeof d[30] === 'number' ? Number(d[30].toFixed(2)) : null,
          divYield: typeof d[31] === 'number' ? Number(d[31].toFixed(2)) : null,
          marketCap: typeof d[32] === 'number' ? Number(d[32]) : null,
          roe: typeof d[33] === 'number' ? Number(d[33].toFixed(2)) : null,
          floatPct: typeof d[34] === 'number' ? Number(d[34].toFixed(1)) : null,
          tvRecommend: typeof d[35] === 'number' ? Number(d[35].toFixed(2)) : null,
          targetPrice1Y: typeof d[36] === 'number' && d[36] > 0 ? Number(d[36].toFixed(2)) : null,
          nextEarningsTs: typeof d[37] === 'number' && d[37] > 0 ? Number(d[37]) : null,
          upcomingExDivTs: typeof d[38] === 'number' && d[38] > 0 ? Number(d[38]) : null,
          recentExDivTs: typeof d[39] === 'number' && d[39] > 0 ? Number(d[39]) : null,
          revenueGrowthYoY: typeof d[40] === 'number' ? Number(d[40].toFixed(1)) : null,
          netMargin: typeof d[41] === 'number' ? Number(d[41].toFixed(1)) : null,
          debtToEquity: typeof d[42] === 'number' ? Number(d[42].toFixed(2)) : null,
          openPrice: typeof d[45] === 'number' && d[45] > 0 ? Number(d[45].toFixed(2)) : null,
          dayHigh: typeof d[46] === 'number' && d[46] > 0 ? Number(d[46].toFixed(2)) : null,
          dayLow: typeof d[47] === 'number' && d[47] > 0 ? Number(d[47].toFixed(2)) : null,
          volume: typeof d[48] === 'number' && d[48] >= 0 ? Number(d[48]) : null,
          avgVolume30d: typeof d[49] === 'number' && d[49] >= 0 ? Number(d[49]) : null,
          epsBasicTTM: typeof d[50] === 'number' ? Number(d[50].toFixed(2)) : null,
          epsDilutedTTM: typeof d[51] === 'number' ? Number(d[51].toFixed(2)) : null,
          priceToBook: typeof d[52] === 'number' ? Number(d[52].toFixed(2)) : null,
          beta1Y: typeof d[53] === 'number' ? Number(d[53].toFixed(2)) : null,
          price: Number(close.toFixed(2)),
          changePercent: Number(Number(d[6] ?? 0).toFixed(2)),
          high52w: Number(Number(d[16] ?? close).toFixed(2)),
          low52w: Number(Number(d[17] ?? close).toFixed(2)),
          session: sess.session,
          sessionLabelThai: sess.labelThai,
          extPrice,
          extChangePercent,
          extLabel,
          valueTraded: Number(d[27] ?? 0) * valMult,
          signal: computeFastSignalFromTVRow(d, 2, isLeveragedFxInstrument({ category, symbol: sym })),
        };
      };

      for (const mCfg of MINERAL_COMMODITIES) {
        const mRow = globalMap.get(mCfg.id);
        if (!mRow || !mRow[5] || Number(mRow[5]) <= 0) continue;
        const mItem = buildItem(
          mCfg.id,
          mRow,
          'GOLD',
          'USD',
          mCfg.nameThai,
          mCfg.exchange,
          1
        );
        mItem.symbol = mCfg.symbol;
        mItem.logoid = mCfg.logoid;
        mItem.sector = mCfg.sector;
        mItem.valueTraded = mCfg.popularityRank;
        nextList.push(mItem);
        nextById.set(mItem.id, mItem);
        nextBySym.set(mItem.symbol, mItem);
      }

      for (const fxCfg of FOREX_UNIVERSE) {
        const d = globalMap.get(fxCfg.ticker);
        const close = Number(d?.[5] ?? 0);
        if (!d || !close || close <= 0) continue;
        const dec = getForexDecimals(fxCfg.symbol, close);
        const pipSize = getForexPipSize(fxCfg.symbol, close);
        const sess = mapRawSession(d[22], 'FOREX', clocks);
        const baseMeta = CURRENCY_META_THAI[fxCfg.base];
        const quoteMeta = CURRENCY_META_THAI[fxCfg.quote];
        const fxItem: UniverseAssetItem = {
          id: fxCfg.ticker,
          symbol: fxCfg.symbol,
          name: fxCfg.nameThai,
          exchange: 'FOREX',
          category: 'FOREX',
          currency: fxCfg.quote === 'THB' ? 'THB' : 'USD',
          quoteCurrency: fxCfg.quote,
          priceDecimals: dec,
          pipSize,
          logoid: baseMeta?.countryLogoid || null,
          baseLogoid: baseMeta?.countryLogoid || null,
          quoteLogoid: quoteMeta?.countryLogoid || null,
          sector: fxCfg.sector,
          industry: fxCfg.group,
          country: 'Global FX',
          peRatio: null,
          divYield: null,
          marketCap: null,
          roe: null,
          floatPct: null,
          tvRecommend: typeof d[35] === 'number' ? Number(d[35].toFixed(2)) : null,
          targetPrice1Y: null,
          nextEarningsTs: null,
          upcomingExDivTs: null,
          recentExDivTs: null,
          revenueGrowthYoY: null,
          netMargin: null,
          debtToEquity: null,
          openPrice: typeof d[45] === 'number' && d[45] > 0 ? Number(d[45].toFixed(dec)) : null,
          dayHigh: typeof d[46] === 'number' && d[46] > 0 ? Number(d[46].toFixed(dec)) : null,
          dayLow: typeof d[47] === 'number' && d[47] > 0 ? Number(d[47].toFixed(dec)) : null,
          volume: null,
          avgVolume30d: null,
          epsBasicTTM: null,
          epsDilutedTTM: null,
          priceToBook: null,
          beta1Y: null,
          price: Number(close.toFixed(dec)),
          changePercent: Number(Number(d[6] ?? 0).toFixed(2)),
          high52w: Number(Number(d[16] ?? close).toFixed(dec)),
          low52w: Number(Number(d[17] ?? close).toFixed(dec)),
          session: sess.session,
          sessionLabelThai: sess.labelThai,
          extPrice: null,
          extChangePercent: null,
          extLabel: null,
          valueTraded: fxCfg.liquidityScore,
          signal: computeFastSignalFromTVRow(d, dec, true),
        };
        nextList.push(fxItem);
        nextById.set(fxItem.id, fxItem);
        if (!nextBySym.has(fxItem.symbol)) nextBySym.set(fxItem.symbol, fxItem);
      }

      const STABLE_SKIP = new Set([
        'USDTUSD',
        'USDCUSD',
        'DAIUSD',
        'FDUSDUSD',
        'TUSDUSD',
        'USDEUSD',
        'PYUSDUSD',
        'USDDUSD',
        'BUSDUSD',
        'FRAXUSD',
        'USDPUSD',
        'RLUSDUSD',
        'USD1USD',
        'RWUSDUSD',
        'USDSUSD',
        'BFUSDUSD',
        'GHOUSD',
        'CRVUSDUSD',
      ]);
      // Anchor Crypto rows to the live Binance USDT snapshot during 30s sync
      // so prices never bounce between TradingView USD index and 1-sec Binance ticks.
      const binanceSyncSnap =
        cryptoRows.length > 0
          ? await fetchStandaloneBinanceSnapshot().catch(
              () => new Map<string, BinanceTickerEntry>()
            )
          : new Map<string, BinanceTickerEntry>();

      for (const r of cryptoRows) {
        const d = r.d;
        const tvClose = Number(d?.[5] ?? 0);
        const sym = String(d?.[0] || '').trim().toUpperCase();
        if (!tvClose || tvClose <= 0 || !sym || STABLE_SKIP.has(sym)) continue;
        const safeTick = resolveSafeCryptoTick(r.s, tvClose, binanceSyncSnap);
        const close = safeTick ? safeTick.price : tvClose;
        const chgPct = safeTick ? safeTick.changePercent : Number(d[6] ?? 0);
        const dec = close >= 100 ? 2 : close >= 1 ? 3 : close >= 0.01 ? 4 : 6;
        const mcap = typeof d[23] === 'number' && d[23] > 0 ? Number(d[23]) : null;
        const vol24 = typeof d[24] === 'number' && d[24] > 0 ? Number(d[24]) : Number(d[29] ?? 0) * close;
        const cItem: UniverseAssetItem = {
          id: r.s,
          symbol: sym,
          name: getCryptoDisplayName(sym, String(d[1] || '')),
          exchange: 'CRYPTO 24/7',
          category: 'CRYPTO',
          currency: 'USD',
          priceDecimals: dec,
          logoid: d[22] ? String(d[22]) : `crypto/XTVC${getCryptoBaseTicker(sym)}`,
          sector: 'Cryptocurrency',
          industry: 'Digital Assets',
          country: 'Global 24/7',
          peRatio: null,
          divYield: null,
          marketCap: mcap,
          roe: null,
          floatPct: null,
          tvRecommend: typeof d[25] === 'number' ? Number(d[25].toFixed(2)) : null,
          targetPrice1Y: null,
          nextEarningsTs: null,
          upcomingExDivTs: null,
          recentExDivTs: null,
          revenueGrowthYoY: null,
          netMargin: null,
          debtToEquity: null,
          openPrice: typeof d[26] === 'number' && d[26] > 0 ? Number(d[26].toFixed(dec)) : null,
          dayHigh:
            safeTick?.high && safeTick.high > 0
              ? Number(safeTick.high.toFixed(dec))
              : typeof d[27] === 'number' && d[27] > 0
              ? Number(d[27].toFixed(dec))
              : null,
          dayLow:
            safeTick?.low && safeTick.low > 0
              ? Number(safeTick.low.toFixed(dec))
              : typeof d[28] === 'number' && d[28] > 0
              ? Number(d[28].toFixed(dec))
              : null,
          volume: typeof d[29] === 'number' && d[29] >= 0 ? Number(d[29]) : null,
          avgVolume30d: null,
          epsBasicTTM: null,
          epsDilutedTTM: null,
          priceToBook: null,
          beta1Y: null,
          price: Number(close.toFixed(dec)),
          changePercent: Number(chgPct.toFixed(2)),
          high52w: Number(Number(d[16] ?? close).toFixed(dec)),
          low52w: Number(Number(d[17] ?? close).toFixed(dec)),
          session: 'OPEN',
          sessionLabelThai: 'เปิดสด 24 ชม.',
          extPrice: null,
          extChangePercent: null,
          extLabel: null,
          valueTraded: Math.max(vol24, (mcap || 0) * 0.02),
          signal: computeFastSignalFromTVRow(d, dec),
        };
        nextList.push(cItem);
        nextById.set(cItem.id, cItem);
        if (!nextBySym.has(cItem.symbol)) nextBySym.set(cItem.symbol, cItem);
      }

      for (const r of thRows) {
        const d = r.d;
        const close = Number(d?.[5] ?? 0);
        if (!close || close <= 0) continue;
        const sym = String(d[0] || '').trim();
        if (/\.[FRPQ]$/i.test(sym)) continue;
        const rawType = String(d[3] || '');
        const category: AssetCategory = rawType === 'dr' || rawType === 'fund' ? 'TH_DR' : 'TH_STOCK';
        const thbPerUsd = Math.max(25, liveFXMap?.USD?.priceTHB || 34);
        const item = buildItem(r.s, d, category, 'THB', undefined, undefined, 1 / thbPerUsd);
        nextList.push(item);
        nextById.set(item.id, item);
        if (!nextBySym.has(item.symbol)) nextBySym.set(item.symbol, item);
      }

      if (thRows.length === 0 && universeList.length > 0) {
        for (const prev of universeList) {
          if ((prev.category === 'TH_STOCK' || prev.category === 'TH_DR') && !nextById.has(prev.id)) {
            nextList.push(prev);
            nextById.set(prev.id, prev);
            if (!nextBySym.has(prev.symbol)) nextBySym.set(prev.symbol, prev);
          }
        }
      }

      for (const r of usRows) {
        const d = r.d;
        const close = Number(d?.[5] ?? 0);
        if (!close || close <= 0) continue;
        const rawType = String(d[3] || '');
        const category: AssetCategory = rawType === 'fund' ? 'US_ETF' : 'US_STOCK';
        const item = buildItem(r.s, d, category, 'USD');
        nextList.push(item);
        nextById.set(item.id, item);
        if (!nextBySym.has(item.symbol)) nextBySym.set(item.symbol, item);
      }

      if (usRows.length === 0 && universeList.length > 0) {
        for (const prev of universeList) {
          if ((prev.category === 'US_STOCK' || prev.category === 'US_ETF') && !nextById.has(prev.id)) {
            nextList.push(prev);
            nextById.set(prev.id, prev);
            if (!nextBySym.has(prev.symbol)) nextBySym.set(prev.symbol, prev);
          }
        }
      }

      nextList.sort((a, b) => b.valueTraded - a.valueTraded);

      if (nextList.length > 50 || universeList.length === 0) {
        if (nextList.length > 0) {
          indexUniverse(nextList);
          lastFullSyncMs = Date.now();
          lastTickSyncMs = Date.now();
        }
      }

      if (nextList.length > 50) {
        const pulseList: MarketPulseItem[] = [];
        const setRow = globalMap.get('SET:SET');
        if (setRow && setRow[5]) {
          pulseList.push({
            symbol: 'SET',
            label: 'SET ไทย',
            price: Number(setRow[5]).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }),
            changePercent: Number(Number(setRow[6] ?? 0).toFixed(2)),
          });
        }
        const spy = nextById.get('AMEX:SPY');
        if (spy) pulseList.push({ symbol: 'SPY', label: 'S&P 500 (SPY)', price: `$${spy.price.toFixed(2)}`, changePercent: spy.changePercent });
        const qqq = nextById.get('NASDAQ:QQQ');
        if (qqq) pulseList.push({ symbol: 'QQQ', label: 'Nasdaq (QQQ)', price: `$${qqq.price.toFixed(2)}`, changePercent: qqq.changePercent });
        const gold = nextById.get('OANDA:XAUUSD');
        if (gold) pulseList.push({ symbol: 'XAU', label: 'ทองโลก', price: `$${gold.price.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, changePercent: gold.changePercent });
        const eurusd = nextById.get('OANDA:EURUSD');
        if (eurusd) pulseList.push({ symbol: 'EURUSD', label: 'EUR/USD', price: eurusd.price.toFixed(4), changePercent: eurusd.changePercent });
        if (nextFx.USD) pulseList.push({ symbol: 'USD', label: 'USD/THB', price: `฿${nextFx.USD.priceTHB.toFixed(2)}`, changePercent: nextFx.USD.changePercent });
        liveMarketPulse = pulseList;

        void writeCachedSnapshot({
          savedAt: Date.now(),
          universeList: nextList,
          marketPulse: liveMarketPulse,
          fxCurrencies: liveFXMap,
          dxy: liveDxy,
        });
      }
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

function formatIntradayLabel(tsSec: number, includeDate: boolean): string {
  try {
    const d = new Date(tsSec * 1000);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(d);
    const day = parts.find((p) => p.type === 'day')?.value || '';
    const month = parts.find((p) => p.type === 'month')?.value || '';
    const hour = parts.find((p) => p.type === 'hour')?.value || '00';
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    return includeDate ? `${day} ${month} ${hour}:${minute}` : `${hour}:${minute} น.`;
  } catch {
    return new Date(tsSec * 1000).toISOString().slice(11, 16);
  }
}

async function fetchBinanceKlinesStandalone(
  symbol: string,
  interval: string,
  limit: number,
  dec: number,
  intraday: boolean,
  withDate: boolean,
  isLongTerm: boolean,
  endTimeMs?: number
): Promise<RawCandle[]> {
  const base = symbol.replace(/USD$/i, '').toUpperCase();
  const bSym = `${base}USDT`;
  const endParam = endTimeMs && endTimeMs > 0 ? `&endTime=${Math.floor(endTimeMs)}` : '';
  const endpoints = [
    `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(bSym)}&interval=${interval}&limit=${limit}${endParam}`,
    `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(bSym)}&interval=${interval}&limit=${limit}${endParam}`,
  ];
  for (const url of endpoints) {
    const bRes = await httpGetJson<any[]>(url, {}, 4500);
    if (!bRes.ok || !Array.isArray(bRes.data) || bRes.data.length < 1) continue;
    const rawCandles: RawCandle[] = bRes.data.map((r) => {
      const tSec = Math.floor(Number(r[0]) / 1000);
      return {
        time: tSec,
        dateStr: intraday
          ? formatIntradayLabel(tSec, withDate)
          : new Date(tSec * 1000).toISOString().slice(0, 10),
        open: parseFloat(r[1]),
        high: parseFloat(r[2]),
        low: parseFloat(r[3]),
        close: parseFloat(r[4]),
        volume: parseFloat(r[5]) || 0,
      };
    });
    const cleaned = sanitizeCandles(rawCandles, dec, intraday, isLongTerm, false);
    if (cleaned.length >= 1) return cleaned;
  }
  return [];
}

async function fetchYahooChartStandalone(
  ySym: string,
  range: string,
  interval: string,
  dec: number,
  intraday: boolean,
  withDate: boolean,
  isLongTerm: boolean,
  isForex: boolean,
  periodWindow?: { period1: number; period2: number }
): Promise<RawCandle[]> {
  const query = periodWindow
    ? `period1=${Math.max(0, Math.floor(periodWindow.period1))}&period2=${Math.max(1, Math.floor(periodWindow.period2))}&interval=${interval}`
    : `range=${range}&interval=${interval}`;
  const yRes = await httpGetJson<any>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?${query}`,
    {},
    6500
  );
  if (!yRes.ok || !yRes.data) return [];
  const r0 = yRes.data?.chart?.result?.[0];
  const tsArr: number[] = r0?.timestamp || [];
  const q = r0?.indicators?.quote?.[0] || {};
  const opens: (number | null)[] = q.open || [];
  const highs: (number | null)[] = q.high || [];
  const lows: (number | null)[] = q.low || [];
  const closes: (number | null)[] = q.close || [];
  const vols: (number | null)[] = q.volume || [];
  const rawCandles: RawCandle[] = [];
  for (let i = 0; i < tsArr.length; i++) {
    const c = closes[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const o = typeof opens[i] === 'number' && opens[i]! > 0 ? opens[i]! : c;
    const h =
      typeof highs[i] === 'number' && highs[i]! > 0
        ? Math.max(highs[i]!, o, c)
        : Math.max(o, c);
    const l =
      typeof lows[i] === 'number' && lows[i]! > 0
        ? Math.min(lows[i]!, o, c)
        : Math.min(o, c);
    rawCandles.push({
      time: tsArr[i],
      dateStr: intraday
        ? formatIntradayLabel(tsArr[i], withDate)
        : new Date(tsArr[i] * 1000).toISOString().slice(0, 10),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number(vols[i]) || 0,
    });
  }
  return sanitizeCandles(rawCandles, dec, intraday, isLongTerm, isForex);
}

async function fetchForexCrossYahooStandalone(
  symbol: string,
  range: string,
  interval: string,
  dec: number,
  intraday: boolean,
  withDate: boolean,
  isLongTerm: boolean,
  periodWindow?: { period1: number; period2: number }
): Promise<RawCandle[]> {
  const sym = symbol.toUpperCase();
  if (sym === 'USDCNH') {
    return fetchYahooChartStandalone(
      'CNY=X',
      range,
      interval,
      dec,
      intraday,
      withDate,
      isLongTerm,
      true,
      periodWindow
    );
  }
  if (sym === 'CNYTHB') {
    const [usdThb, usdCny] = await Promise.all([
      fetchYahooChartStandalone('USDTHB=X', range, interval, 5, intraday, withDate, isLongTerm, true, periodWindow),
      fetchYahooChartStandalone('CNY=X', range, interval, 5, intraday, withDate, isLongTerm, true, periodWindow),
    ]);
    if (usdThb.length >= 1 && usdCny.length >= 1) {
      const cnyByKey = new Map<string, RawCandle>();
      for (const c of usdCny) cnyByKey.set(c.dateStr || String(c.time), c);
      const cross: RawCandle[] = [];
      for (const t of usdThb) {
        const c = cnyByKey.get(t.dateStr || String(t.time));
        if (!c || c.close <= 0 || c.open <= 0 || c.high <= 0 || c.low <= 0) continue;
        const open = t.open / c.open;
        const close = t.close / c.close;
        const high = Math.max(open, close, t.high / c.low);
        const low = Math.min(open, close, t.low / c.high);
        cross.push({
          time: t.time,
          dateStr: t.dateStr,
          open,
          high,
          low,
          close,
          volume: 0,
        });
      }
      return sanitizeCandles(cross, dec, intraday, isLongTerm, true);
    }
  }
  return [];
}

function aggregateTo4hCandlesStandalone(hourly: RawCandle[], dec: number): RawCandle[] {
  if (hourly.length === 0) return [];
  const buckets = new Map<number, RawCandle[]>();
  for (const c of hourly) {
    const bucketTs = Math.floor(c.time / 14400) * 14400;
    const arr = buckets.get(bucketTs);
    if (arr) arr.push(c);
    else buckets.set(bucketTs, [c]);
  }
  const out: RawCandle[] = [];
  for (const [ts, arr] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
    const open = arr[0].open;
    const close = arr[arr.length - 1].close;
    let high = arr[0].high;
    let low = arr[0].low;
    let vol = 0;
    for (const c of arr) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      vol += c.volume || 0;
    }
    const d = new Date(ts * 1000);
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
    out.push({
      time: ts,
      dateStr,
      open: Number(open.toFixed(dec)),
      high: Number(high.toFixed(dec)),
      low: Number(low.toFixed(dec)),
      close: Number(close.toFixed(dec)),
      volume: Math.round(vol),
    });
  }
  return out;
}

async function fetchOlderCandlesBeforeStandalone(
  item: UniverseAssetItem,
  tfRaw: string,
  beforeSec: number
): Promise<{ candles: RawCandle[]; hasMore: boolean }> {
  const tf = tfRaw.toUpperCase();
  const isFx = item.category === 'FOREX';
  const isCrypto = item.category === 'CRYPTO';
  const dec = getChartDecimalsStandalone(item);
  const nowSec = Math.floor(Date.now() / 1000);
  const ySym = getYahooSymbolStandalone(item);

  const isIntraday = tf === '1D' || tf === '5D' || tf === 'M15' || tf === 'H1' || tf === 'H4';
  const isWeekly = tf === '3Y' || tf === '5Y' || tf === 'W1';
  const isMonthly = tf === '10Y' || tf === 'MAX' || tf === 'MN';
  const isLongTerm = isWeekly || isMonthly;
  const withDate = tf === '5D' || tf === 'M15' || tf === 'H1' || tf === 'H4';

  const yInterval =
    tf === 'M15'
      ? '15m'
      : tf === 'H1' || tf === 'H4'
      ? '1h'
      : tf === '1D'
      ? isFx
        ? '15m'
        : '5m'
      : tf === '5D'
      ? isFx
        ? '1h'
        : '15m'
      : isWeekly
      ? '1wk'
      : isMonthly
      ? '1mo'
      : '1d';

  const binanceInterval =
    tf === 'M15'
      ? '15m'
      : tf === 'H1'
      ? '1h'
      : tf === 'H4'
      ? '4h'
      : tf === '1D'
      ? '5m'
      : tf === '5D'
      ? '30m'
      : isWeekly
      ? '1w'
      : isMonthly
      ? '1M'
      : '1d';

  if (isCrypto) {
    const endTimeMs = Math.max(1, (beforeSec - 1) * 1000);
    const bOlder = await fetchBinanceKlinesStandalone(
      item.symbol,
      binanceInterval,
      500,
      dec,
      isIntraday,
      withDate,
      isLongTerm,
      endTimeMs
    );
    const filtered = bOlder.filter((c) => c.time < beforeSec);
    if (filtered.length > 0) {
      return { candles: filtered, hasMore: filtered.length >= 20 };
    }
  }

  const maxYahooLookbackSec =
    yInterval === '5m' || yInterval === '15m'
      ? 58 * 86400
      : yInterval === '1h'
      ? 720 * 86400
      : null;

  const earliestAllowed = maxYahooLookbackSec !== null ? nowSec - maxYahooLookbackSec : 0;
  const period2 = beforeSec - 1;
  if (period2 <= earliestAllowed + 60) {
    return { candles: [], hasMore: false };
  }

  const chunkSpanSec =
    yInterval === '5m'
      ? 7 * 86400
      : yInterval === '15m'
      ? 14 * 86400
      : yInterval === '1h'
      ? 60 * 86400
      : yInterval === '1d'
      ? 2 * 365 * 86400
      : yInterval === '1wk'
      ? 5 * 365 * 86400
      : 15 * 365 * 86400;

  const period1 = Math.max(earliestAllowed, period2 - chunkSpanSec);
  let older = await fetchYahooChartStandalone(
    ySym,
    '',
    yInterval,
    dec,
    isIntraday,
    withDate,
    isLongTerm,
    isFx,
    { period1, period2 }
  );

  if (isFx && older.length < 3) {
    const fxOlder = await fetchForexCrossYahooStandalone(
      item.symbol,
      '',
      yInterval,
      dec,
      isIntraday,
      withDate,
      isLongTerm,
      { period1, period2 }
    );
    if (fxOlder.length > older.length) older = fxOlder;
  }

  if (tf === 'H4' && older.length > 0) {
    older = aggregateTo4hCandlesStandalone(older, dec);
  }

  const filtered = older.filter((c) => c.time < beforeSec);
  if (filtered.length === 0) {
    return { candles: [], hasMore: false };
  }

  const reachedEarliestLimit = period1 <= earliestAllowed;
  const hitListingStart =
    !isIntraday && filtered[0].time > period1 + 45 * 86400 && filtered.length < 30;
  return {
    candles: filtered,
    hasMore: !reachedEarliestLimit && !hitListingStart,
  };
}

function getYahooSymbolStandalone(item: UniverseAssetItem): string {
  if (item.category === 'FOREX') return `${item.symbol}=X`;
  if (item.category === 'CRYPTO') return `${item.symbol.replace(/USD$/i, '')}-USD`;
  if (item.category === 'GOLD') return getMineralConfig(item.id)?.yahooSym || 'GC=F';
  if (item.category === 'TH_STOCK' || item.category === 'TH_DR') return `${item.symbol}.BK`;
  return item.symbol.replace(/\./g, '-');
}

function getChartDecimalsStandalone(item: UniverseAssetItem): number {
  if (item.category === 'FOREX') return Math.max(5, item.priceDecimals ?? 5);
  if (item.category === 'CRYPTO') return Math.max(2, item.priceDecimals ?? 2);
  if (item.price > 0 && item.price < 1) return 4;
  if (item.category === 'GOLD' && item.price > 0 && item.price < 15) return 3;
  return 4;
}

async function fetchAssetCandlesForTimeframe(
  item: UniverseAssetItem,
  tfRaw: string
): Promise<RawCandle[]> {
  const tf = tfRaw.toUpperCase();
  if (tf === '1M' || tf === '3M' || tf === '6M' || tf === 'YTD' || tf === '1Y' || tf === 'D1') {
    const daily = await fetchAssetDailyCandles(item);
    if (tf === 'D1') return daily;
    if (tf === 'YTD') {
      const yearPrefix = `${new Date().getFullYear()}-`;
      const ytd = daily.filter((c) => c.dateStr.startsWith(yearPrefix));
      return ytd.length >= 2 ? ytd : daily.slice(-22);
    }
    const isCrypto = item.category === 'CRYPTO';
    const barsMap: Record<string, number> = isCrypto
      ? { '1M': 30, '3M': 90, '6M': 180, '1Y': 365 }
      : { '1M': 22, '3M': 65, '6M': 130, '1Y': 260 };
    return daily.slice(-(barsMap[tf] || 65));
  }

  const cacheKey = `${item.id}::${tf}`;
  const hit = tfChartCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.candles;

  const ySym = getYahooSymbolStandalone(item);
  const isFx = item.category === 'FOREX';
  const cfg: Record<
    string,
    {
      range: string;
      interval: string;
      ttlMs: number;
      intraday: boolean;
      withDate: boolean;
      tfKind: 'intraday' | 'daily' | 'weekly' | 'monthly';
      binanceInterval: string;
      binanceLimit: number;
    }
  > = {
    M15: {
      range: '5d',
      interval: '15m',
      ttlMs: 30_000,
      intraday: true,
      withDate: true,
      tfKind: 'intraday',
      binanceInterval: '15m',
      binanceLimit: 240,
    },
    H1: {
      range: '1mo',
      interval: '1h',
      ttlMs: 60_000,
      intraday: true,
      withDate: true,
      tfKind: 'intraday',
      binanceInterval: '1h',
      binanceLimit: 240,
    },
    H4: {
      range: '3mo',
      interval: '1h',
      ttlMs: 90_000,
      intraday: true,
      withDate: true,
      tfKind: 'intraday',
      binanceInterval: '4h',
      binanceLimit: 240,
    },
    W1: {
      range: '3y',
      interval: '1wk',
      ttlMs: 15 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'weekly',
      binanceInterval: '1w',
      binanceLimit: 156,
    },
    MN: {
      range: '10y',
      interval: '1mo',
      ttlMs: 30 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'monthly',
      binanceInterval: '1M',
      binanceLimit: 120,
    },
    '1D': {
      range: '1d',
      interval: isFx ? '15m' : '5m',
      ttlMs: 30_000,
      intraday: true,
      withDate: false,
      tfKind: 'intraday',
      binanceInterval: '5m',
      binanceLimit: 144,
    },
    '5D': {
      range: '5d',
      interval: isFx ? '1h' : '15m',
      ttlMs: 60_000,
      intraday: true,
      withDate: true,
      tfKind: 'intraday',
      binanceInterval: '30m',
      binanceLimit: 240,
    },
    '3Y': {
      range: '3y',
      interval: '1wk',
      ttlMs: 15 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'weekly',
      binanceInterval: '1w',
      binanceLimit: 156,
    },
    '5Y': {
      range: '5y',
      interval: '1wk',
      ttlMs: 15 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'weekly',
      binanceInterval: '1w',
      binanceLimit: 260,
    },
    '10Y': {
      range: '10y',
      interval: '1mo',
      ttlMs: 30 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'monthly',
      binanceInterval: '1M',
      binanceLimit: 120,
    },
    MAX: {
      range: 'max',
      interval: '1mo',
      ttlMs: 30 * 60_000,
      intraday: false,
      withDate: false,
      tfKind: 'monthly',
      binanceInterval: '1M',
      binanceLimit: 180,
    },
  };
  const spec = cfg[tf] || cfg['3Y'];
  const dec = getChartDecimalsStandalone(item);
  const isLongTf = tf === '3Y' || tf === '5Y' || tf === '10Y' || tf === 'MAX' || tf === 'W1' || tf === 'MN';
  const maxJumpPct = item.category === 'GOLD' ? 0.025 : 0.12;

  // 1) Crypto: Binance Klines first
  if (item.category === 'CRYPTO') {
    const bCandles = await fetchBinanceKlinesStandalone(
      item.symbol,
      spec.binanceInterval,
      spec.binanceLimit,
      dec,
      spec.intraday,
      spec.withDate,
      isLongTf
    );
    if (bCandles.length >= 2) {
      const merged = mergeLiveTickIntoCandles(bCandles, item.price, dec, null, null, null, {
        timeframeKind: spec.tfKind,
        maxJumpPct,
      });
      tfChartCache.set(cacheKey, { expiresAt: Date.now() + spec.ttlMs, candles: merged });
      return merged;
    }
  }

  // 2) Primary Yahoo Finance OHLCV
  let candles = await fetchYahooChartStandalone(
    ySym,
    spec.range,
    spec.interval,
    dec,
    spec.intraday,
    spec.withDate,
    isLongTf,
    isFx
  );

  // 2a) Weekend/holiday 1D recovery
  if (tf === '1D' && candles.length < 4) {
    const fiveD = await fetchYahooChartStandalone(
      ySym,
      '5d',
      isFx ? '15m' : '5m',
      dec,
      true,
      false,
      false,
      isFx
    );
    if (fiveD.length >= 2) {
      const lastDay = new Date(fiveD[fiveD.length - 1].time * 1000).toISOString().slice(0, 10);
      const lastSession = fiveD.filter(
        (c) => new Date(c.time * 1000).toISOString().slice(0, 10) === lastDay
      );
      candles = lastSession.length >= 16 ? lastSession : fiveD.slice(-78);
    }
  }

  // 2b) Young IPO / newly listed DR recovery on 10Y/MAX/MN
  if ((tf === '10Y' || tf === 'MAX' || tf === 'MN') && candles.length < 6) {
    const wk = await fetchYahooChartStandalone(ySym, 'max', '1wk', dec, false, false, true, isFx);
    if (wk.length > candles.length) candles = wk;
  }

  // 2c) Forex broken 1-bar Yahoo ticker cross-rate recovery (CNYTHB, USDCNH)
  if (isFx && candles.length < 5) {
    const fxCross = await fetchForexCrossYahooStandalone(
      item.symbol,
      spec.range,
      spec.interval,
      dec,
      spec.intraday,
      spec.withDate,
      isLongTf
    );
    if (fxCross.length > candles.length) candles = fxCross;
  }

  if (tf === 'H4' && candles.length > 0) {
    candles = aggregateTo4hCandlesStandalone(candles, dec);
  }

  if (candles.length >= 2) {
    const merged = mergeLiveTickIntoCandles(candles, item.price, dec, null, null, null, {
      timeframeKind: spec.tfKind,
      maxJumpPct,
    });
    tfChartCache.set(cacheKey, { expiresAt: Date.now() + spec.ttlMs, candles: merged });
    return merged;
  }

  return [];
}

// ── Detail Fetchers (Candles, News, Holders, Profile, Snapshot, Dividends) ──
function formatYYYYMMDDHHMMSS(d: Date): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}000000`;
}

async function fetchAssetDailyCandles(item: UniverseAssetItem): Promise<RawCandle[]> {
  const hit = chartCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.candles;

  const isFx = item.category === 'FOREX';
  const dec = getChartDecimalsStandalone(item);
  const maxJumpPct = item.category === 'GOLD' ? 0.025 : 0.12;
  let candles: RawCandle[] = [];

  // 1) Crypto: Binance 1D Klines FIRST (365 true 24/7 daily candles!)
  if (item.category === 'CRYPTO') {
    candles = await fetchBinanceKlinesStandalone(item.symbol, '1d', 365, dec, false, false, false);
  }

  // 2) Primary Yahoo Finance 1Y Daily OHLCV (ALL asset classes including all 18 Commodities!)
  if (candles.length < 5) {
    const ySym = getYahooSymbolStandalone(item);
    const yCandles = await fetchYahooChartStandalone(ySym, '1y', '1d', dec, false, false, false, isFx);
    if (yCandles.length > candles.length) candles = yCandles;
  }

  // 2b) Forex broken 1-bar Yahoo ticker cross-rate recovery (CNYTHB, USDCNH)
  if (isFx && candles.length < 5) {
    const fxCross = await fetchForexCrossYahooStandalone(item.symbol, '1y', '1d', dec, false, false, false);
    if (fxCross.length > candles.length) candles = fxCross;
  }

  // 3) Secondary CNBC fallback ONLY for Stocks / ETFs / TH / DR (NEVER Commodities/Crypto/Forex!)
  if (candles.length < 5 && item.category !== 'GOLD' && item.category !== 'CRYPTO' && item.category !== 'FOREX') {
    const cnbcSym =
      item.category === 'TH_STOCK' || item.category === 'TH_DR'
        ? `${item.symbol}-TH`
        : item.symbol.replace(/\./g, "'");
    const end = new Date();
    end.setDate(end.getDate() + 2);
    const start = new Date();
    start.setFullYear(start.getFullYear() - 1);
    const url = `https://ts-api.cnbc.com/harmony/app/bars/${encodeURIComponent(
      cnbcSym
    )}/1D/${formatYYYYMMDDHHMMSS(start)}/${formatYYYYMMDDHHMMSS(end)}/adjusted/EST5EDT.json`;

    const cnbcRes = await httpGetJson<any>(url, {}, 6000);
    if (cnbcRes.ok && cnbcRes.data) {
      const bars: any[] = cnbcRes.data?.barData?.priceBars || [];
      const rawCnbc: RawCandle[] = [];
      for (const b of bars) {
        const c = parseFloat(b.close);
        if (Number.isNaN(c) || c <= 0) continue;
        const ms = Number(b.tradeTimeinMills) || Date.now();
        const rawDate = String(b.tradeTime || '');
        const dateStr =
          rawDate.length >= 8
            ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
            : new Date(ms).toISOString().slice(0, 10);
        rawCnbc.push({
          time: Math.floor(ms / 1000),
          dateStr,
          open: parseFloat(b.open) || c,
          high: parseFloat(b.high) || c,
          low: parseFloat(b.low) || c,
          close: c,
          volume: Number(b.volume) || 0,
        });
      }
      const cleanedCnbc = sanitizeCandles(rawCnbc, dec, false, false, false);
      if (cleanedCnbc.length > candles.length) candles = cleanedCnbc;
    }
  }

  if (candles.length > 0) {
    const merged = mergeLiveTickIntoCandles(
      candles,
      item.price,
      dec,
      item.openPrice,
      item.dayHigh,
      item.dayLow,
      { timeframeKind: 'daily', maxJumpPct }
    );
    chartCache.set(item.id, { expiresAt: Date.now() + 5 * 60 * 1000, candles: merged });
    return merged;
  }

  return [];
}

function classifyHeadlineSentiment(title: string): 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' {
  const lower = title.toLowerCase();
  if (/surge|jump|soar|beat|upgrade|buy|record high|rally|growth|profit|expand|พุ่ง|บวก|กำไร|โต|เชียร์ซื้อ|เด่น|หนุน|ทะลุ/.test(lower)) {
    return 'POSITIVE';
  }
  if (/drop|fall|plunge|miss|downgrade|sell|cut|lawsuit|probe|decline|loss|warning|ร่วง|ลด|ขาดทุน|เตือน|ชะลอ|กดดัน|ลบ/.test(lower)) {
    return 'NEGATIVE';
  }
  return 'NEUTRAL';
}

async function fetchRealAssetNews(item: UniverseAssetItem): Promise<NewsArticleItem[]> {
  const hit = newsCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.news;

  const fxSlash =
    item.category === 'FOREX' && item.symbol.length === 6
      ? `${item.symbol.slice(0, 3)}/${item.symbol.slice(3)}`
      : item.symbol;
  const isForexTHB = item.category === 'FOREX' && item.symbol.endsWith('THB');

  const bingQuery =
    item.category === 'FOREX'
      ? isForexTHB
        ? `ค่าเงินบาท ${fxSlash} อัตราแลกเปลี่ยน`
        : `${fxSlash} forex currency news`
      : item.category === 'CRYPTO'
      ? `${item.symbol.replace(/USD$/i, '')} ${item.name.split('(')[0].trim()} crypto news`
      : item.category === 'GOLD'
      ? getMineralConfig(item.id)?.newsQuery || 'ราคาทองคำ ทองโลก XAUUSD'
      : item.category === 'TH_STOCK' || item.category === 'TH_DR'
      ? `${item.symbol} หุ้น`
      : `${item.symbol} stock news`;

  const bingUrl =
    item.category === 'TH_STOCK' || item.category === 'TH_DR' || item.category === 'GOLD' || isForexTHB
      ? `https://www.bing.com/news/search?q=${encodeURIComponent(bingQuery)}&format=rss&setlang=th`
      : `https://www.bing.com/news/search?q=${encodeURIComponent(bingQuery)}&format=rss`;

  const [tvRes, bingRes] = await Promise.all([
    httpGetJson<any>(
      `https://news-headlines.tradingview.com/v2/view/headlines/symbol?client=web&lang=en&symbol=${encodeURIComponent(
        item.id
      )}`
    ),
    httpGetText(bingUrl),
  ]);

  const results: NewsArticleItem[] = [];
  for (const n of (tvRes.data?.items || []).slice(0, 20)) {
    const ms = (Number(n.published) || 0) * 1000;
    if (!n.title || !ms) continue;
    const url = n.storyPath
      ? `https://www.tradingview.com${n.storyPath}`
      : `https://www.tradingview.com/symbols/${item.id.replace(':', '-')}/news/`;
    results.push({
      id: String(n.id || url),
      title: String(n.title),
      source: String(n.source || n.provider || 'Market Wire'),
      publishedMs: ms,
      publishedIso: new Date(ms).toISOString(),
      url,
      lang: 'EN',
      sentiment: classifyHeadlineSentiment(String(n.title)),
    });
  }

  const bingXml = bingRes.data || '';
  if (bingXml && bingXml.includes('<item>')) {
    const matches = [...bingXml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 12);
    for (const m of matches) {
      const block = m[1];
      const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '')
        .replace(/<!\[CDATA\[|\]\]>/g, '')
        .trim();
      const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
      const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '').trim();
      const rawSource = (
        block.match(/<news:Source>([\s\S]*?)<\/news:Source>/i)?.[1] ||
        block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ||
        'News Wire'
      )
        .replace(/<!\[CDATA\[|\]\]>/g, '')
        .trim();

      const ms = Date.parse(rawDate) || Date.now();
      if (!rawTitle || !rawLink) continue;
      results.push({
        id: rawLink,
        title: rawTitle,
        source: rawSource,
        publishedMs: ms,
        publishedIso: new Date(ms).toISOString(),
        url: rawLink,
        lang: /[\u0E00-\u0E7F]/.test(rawTitle) ? 'TH' : 'EN',
        sentiment: classifyHeadlineSentiment(rawTitle),
      });
    }
  }

  const seen = new Set<string>();
  const deduped = results
    .filter((r) => {
      const key = r.title.toLowerCase().slice(0, 48);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.publishedMs - a.publishedMs)
    .slice(0, 18);

  newsCache.set(item.id, { expiresAt: Date.now() + 2 * 60 * 1000, news: deduped });
  return deduped;
}

const GURU_PATTERNS: Array<{ pattern: RegExp; alias: string }> = [
  { pattern: /berkshire hathaway/i, alias: '🏆 Warren Buffett (Berkshire)' },
  { pattern: /pershing square/i, alias: '🏆 Bill Ackman (Pershing Square)' },
  { pattern: /\bark investment/i, alias: '🏆 Cathie Wood (ARK Invest)' },
  { pattern: /bridgewater associates/i, alias: '🏆 Ray Dalio (Bridgewater)' },
  { pattern: /duquesne/i, alias: '🏆 Stanley Druckenmiller' },
  { pattern: /scion asset/i, alias: '🏆 Michael Burry (Scion)' },
  { pattern: /appaloosa/i, alias: '🏆 David Tepper (Appaloosa)' },
  { pattern: /citadel advisors/i, alias: '🏆 Ken Griffin (Citadel)' },
  { pattern: /renaissance technologies/i, alias: '🏆 Jim Simons (RenTech)' },
  { pattern: /tiger global/i, alias: '🏆 Chase Coleman (Tiger Global)' },
  { pattern: /coatue management/i, alias: '🏆 Philippe Laffont (Coatue)' },
  { pattern: /baillie gifford/i, alias: '🏆 Baillie Gifford (Growth Guru)' },
  { pattern: /soros fund/i, alias: '🏆 George Soros (Soros Fund)' },
  { pattern: /viking global/i, alias: '🏆 Viking Global Investors' },
  { pattern: /third point/i, alias: '🏆 Dan Loeb (Third Point)' },
  { pattern: /point72/i, alias: '🏆 Steve Cohen (Point72)' },
  { pattern: /norges bank/i, alias: '🏛️ กองทุนความมั่งคั่งนอร์เวย์ (NBIM)' },
];

const DR_UNDERLYING_US: Record<string, string> = {
  NVDA80: 'NVDA',
  AAPL80: 'AAPL',
  MSFT80: 'MSFT',
  TSLA80: 'TSLA',
  GOOG80: 'GOOGL',
  AMZN80: 'AMZN',
  META80: 'META',
  NFLX80: 'NFLX',
  BABA80: 'BABA',
  JD80: 'JD',
  BIDU80: 'BIDU',
  SBUX80: 'SBUX',
  KO80: 'KO',
  JNJ80: 'JNJ',
  V80: 'V',
  MA80: 'MA',
  DIS80: 'DIS',
  AMD80: 'AMD',
  AVGO80: 'AVGO',
};

async function fetchRealHolders(item: UniverseAssetItem): Promise<InstitutionalReport> {
  const hit = holdersCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.report;

  let querySymbol: string | null = null;
  let isDRUnderlying = false;
  if (item.category === 'US_STOCK') {
    querySymbol = item.symbol;
  } else if (item.category === 'TH_DR') {
    const clean = item.symbol.replace(/0[1-9]|80|19$/g, '');
    if (DR_UNDERLYING_US[item.symbol]) {
      querySymbol = DR_UNDERLYING_US[item.symbol];
      isDRUnderlying = true;
    } else if (/80$/.test(item.symbol) && clean.length >= 1) {
      querySymbol = clean;
      isDRUnderlying = true;
    }
  }

  if (querySymbol) {
    const res = await httpGetJson<any>(
      `https://api.nasdaq.com/api/company/${encodeURIComponent(
        querySymbol
      )}/institutional-holdings?limit=60&type=TOTAL&sortColumn=marketValue&sortOrder=DESC`
    );
    const data = res.data?.data;
    const rows: any[] = data?.holdingsTransactions?.table?.rows || [];
    const summary = data?.ownershipSummary || {};
    if (rows.length > 0) {
      const parsedRows: HolderRow[] = rows.map((r) => {
        const ownerName = String(r.ownerName || '');
        const guruAlias = GURU_PATTERNS.find((g) => g.pattern.test(ownerName))?.alias || null;
        const chgNum = parseFloat(String(r.sharesChange || '0').replace(/,/g, '')) || 0;
        return {
          ownerName,
          guruAlias,
          isGuru: Boolean(guruAlias),
          date: String(r.date || ''),
          sharesHeld: String(r.sharesHeld || '-'),
          sharesChange: String(r.sharesChange || '0'),
          sharesChangePct: String(r.sharesChangePCT || '0%'),
          changeDirection: chgNum > 0 ? 'UP' : chgNum < 0 ? 'DOWN' : 'FLAT',
          marketValue: String(r.marketValue || '-'),
        };
      });
      const report: InstitutionalReport = {
        sourceLabel: isDRUnderlying
          ? `SEC 13F ล่าสุดของหุ้นแม่ (${querySymbol})`
          : 'SEC Form 13F ล่าสุด (Nasdaq Institutional)',
        institutionalPct: summary?.SharesOutstandingPCT?.value || null,
        totalHoldingsValue: summary?.TotalHoldingsValue?.value || null,
        totalSharesOut: summary?.ShareoutstandingTotal?.value || null,
        gurus: parsedRows.filter((r) => r.isGuru).slice(0, 8),
        topInstitutions: parsedRows.slice(0, 10),
        note: isDRUnderlying
          ? `DR ${item.symbol} อ้างอิงหุ้น ${querySymbol} จึงแสดงรายชื่อกูรูและสถาบันระดับโลกที่ถือหุ้นแม่`
          : 'อัปเดตจากรายงานการถือครองหุ้นจริง SEC 13F ล่าสุดของกองทุนและนักลงทุนระดับโลก',
      };
      holdersCache.set(item.id, { expiresAt: Date.now() + 10 * 60 * 1000, report });
      return report;
    }
  }

  const fallbackReport: InstitutionalReport = {
    sourceLabel:
      item.category === 'FOREX'
        ? 'โครงสร้างตลาดฟอเร็กซ์โลก (Interbank FX)'
        : item.category === 'CRYPTO'
        ? 'โครงสร้างตลาดคริปโตโลก (24/7 Spot & On-Chain)'
        : item.category === 'US_ETF'
        ? 'โครงสร้างกองทุน ETF'
        : item.category === 'GOLD'
        ? 'สินทรัพย์ทองคำโลก 99.99%'
        : 'โครงสร้างผู้ถือหุ้นตลาดหลักทรัพย์ฯ (SET)',
    institutionalPct:
      item.category === 'FOREX'
        ? 'ตลาด 24 ชม. (จ.–ศ.)'
        : item.category === 'CRYPTO'
        ? 'ตลาด 24/7 (Global Exchanges)'
        : item.floatPct !== null
        ? `Free Float ${item.floatPct}%`
        : null,
    totalHoldingsValue:
      item.category === 'FOREX'
        ? '$7.5T / วัน (ตลาดโลก)'
        : item.marketCap
        ? `${item.currency === 'THB' ? '฿' : '$'}${(item.marketCap / 1e9).toFixed(2)}B`
        : null,
    totalSharesOut: null,
    gurus: [],
    topInstitutions: [],
    note:
      item.category === 'FOREX'
        ? `คู่เงิน ${item.symbol.slice(0, 3)}/${item.symbol.slice(3)} ซื้อขายในตลาด Interbank ระดับโลกผ่านธนาคารกลาง กองทุนเฮดจ์ฟันด์ และธนาคารพาณิชย์ชั้นนำ (สภาพคล่องสูงสุดช่วง London–New York Overlap 19:00–23:00 น. เวลาไทย)`
        : item.category === 'CRYPTO'
        ? `${item.symbol.replace(/USD$/i, '')}/USD ซื้อขายตลอด 24 ชม. บนตลาดคริปโตระดับโลก (Binance, Coinbase, OKX) รวมถึง Spot ETF สถาบันและผู้ถือครอง On-Chain ทั่วโลก`
        : item.category === 'US_ETF'
        ? `${item.symbol} เป็นกองทุน ETF ที่มีสถาบันและนักลงทุนรายย่อยทั่วโลกถือครองผ่านตลาดสหรัฐฯ`
        : item.category === 'GOLD'
        ? 'ทองคำ Spot XAU/USD ถือครองและซื้อขายโดยธนาคารกลาง กองทุน ETF ทองคำ และนักลงทุนสถาบันทั่วโลก'
        : `หุ้นไทยในตลาดหลักทรัพย์ฯ (${item.symbol}) มีสัดส่วนผู้ถือหุ้นรายย่อย (Free Float) ${
            item.floatPct ?? '-'
          }% สามารถดูรายชื่อผู้ถือหุ้นใหญ่ล่าสุดบนเว็บไซต์ SET.or.th ได้โดยตรง`,
  };
  holdersCache.set(item.id, { expiresAt: Date.now() + 5 * 60 * 1000, report: fallbackReport });
  return fallbackReport;
}

const SECTOR_THAI_MAP: Record<string, string> = {
  'Electronic Technology': 'เทคโนโลยีอิเล็กทรอนิกส์และฮาร์ดแวร์',
  'Technology Services': 'ซอฟต์แวร์และบริการเทคโนโลยี',
  Technology: 'เทคโนโลยี',
  Finance: 'การเงินและธนาคาร',
  'Retail Trade': 'ค้าปลีกและอีคอมเมิร์ซ',
  'Consumer Non-Durables': 'สินค้าอุปโภคบริโภค',
  'Consumer Durables': 'สินค้าคงทนและยานยนต์',
  'Consumer Services': 'บริการผู้บริโภคและท่องเที่ยว',
  'Health Technology': 'เทคโนโลยีสุขภาพและยา',
  'Health Services': 'การแพทย์และโรงพยาบาล',
  Communications: 'สื่อสารและโทรคมนาคม',
  'Energy Minerals': 'พลังงานและน้ำมัน',
  Utilities: 'สาธารณูปโภคและพลังงานไฟฟ้า',
  'Industrial Services': 'บริการอุตสาหกรรมและโครงสร้างพื้นฐาน',
  'Producer Manufacturing': 'การผลิตอุตสาหกรรม',
  Transportation: 'ขนส่งและโลจิสติกส์',
  'Process Industries': 'อุตสาหกรรมแปรรูปและเคมีภัณฑ์',
  'Non-Energy Minerals': 'เหมืองแร่และวัสดุ',
  Miscellaneous: 'กองทุนรวม ETF และดัชนี',
};

async function translateToThai(text: string): Promise<string> {
  const clean = String(text || '').trim();
  if (!clean || /[\u0E00-\u0E7F]/.test(clean.slice(0, 80))) return clean;
  if (typeof window !== 'undefined' && window.kairoDesktop?.translateTexts) {
    try {
      const res = await window.kairoDesktop.translateTexts([clean]);
      if (Array.isArray(res) && res[0] && /[\u0E00-\u0E7F]/.test(res[0])) return res[0];
    } catch {
      // fall through
    }
  }
  const r = await httpGetJson<any>(
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q=${encodeURIComponent(
      clean.slice(0, 1200)
    )}`
  );
  if (r.ok && Array.isArray(r.data?.[0])) {
    const out = r.data[0].map((seg: any) => seg?.[0] || '').join('').trim();
    if (out) return out;
  }
  const r2 = await httpGetJson<any>(
    `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=th&q=${encodeURIComponent(
      clean.slice(0, 1200)
    )}`
  );
  if (r2.ok && r2.data) {
    const out2 = Array.isArray(r2.data?.[0])
      ? r2.data[0].map((s: any) => (Array.isArray(s) ? s[0] : s)).join('')
      : Array.isArray(r2.data)
      ? String(r2.data[0] || '')
      : '';
    if (out2) return out2.trim();
  }
  return clean;
}

async function translateBatchToThai(texts: string[]): Promise<string[]> {
  const cleaned = texts.map((t) => String(t || '').trim());
  if (typeof window !== 'undefined' && window.kairoDesktop?.translateTexts) {
    try {
      const ipcOut = await window.kairoDesktop.translateTexts(cleaned);
      if (Array.isArray(ipcOut) && ipcOut.length === cleaned.length) {
        return ipcOut;
      }
    } catch {
      // fall through to direct batched HTTP
    }
  }

  const out = [...cleaned];
  let idx = 0;
  while (idx < cleaned.length) {
    const chunkIndices: number[] = [];
    const chunkTexts: string[] = [];
    let charBudget = 0;
    while (idx < cleaned.length) {
      const t = cleaned[idx];
      if (!t || /[\u0E00-\u0E7F]/.test(t.slice(0, 80))) {
        idx++;
        continue;
      }
      const cached = newsTranslationCache.get(t);
      if (cached) {
        out[idx] = cached;
        idx++;
        continue;
      }
      if (chunkTexts.length > 0 && charBudget + t.length > 1050) break;
      chunkIndices.push(idx);
      chunkTexts.push(t);
      charBudget += t.length + 6;
      idx++;
      if (chunkTexts.length >= 6) break;
    }

    if (chunkTexts.length === 0) continue;

    let batchOk = false;
    if (chunkTexts.length > 1) {
      const joined = chunkTexts.join('\n|||\n');
      const translated = await translateToThai(joined);
      const parts = translated.split(/\s*\|\|\|\s*/);
      if (parts.length === chunkTexts.length && parts.every((p) => p.trim().length > 0)) {
        chunkIndices.forEach((origIdx, k) => {
          const val = parts[k].trim();
          out[origIdx] = val;
          newsTranslationCache.set(chunkTexts[k], val);
        });
        batchOk = true;
      }
    }

    if (!batchOk) {
      for (let k = 0; k < chunkIndices.length; k++) {
        const val = await translateToThai(chunkTexts[k]);
        out[chunkIndices[k]] = val;
        if (val && val !== chunkTexts[k]) newsTranslationCache.set(chunkTexts[k], val);
      }
    }
  }
  return out;
}

async function fetchRealCompanyProfile(
  item: UniverseAssetItem,
  holders: InstitutionalReport,
  news: NewsArticleItem[]
): Promise<CompanyProfileReport> {
  const hit = profileCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.profile;

  if (item.category === 'FOREX') {
    const base = item.symbol.slice(0, 3);
    const quote = item.symbol.slice(3, 6);
    const baseInfo = CURRENCY_META_THAI[base] || { nameThai: base, centralBank: `ธนาคารกลาง ${base}` };
    const quoteInfo = CURRENCY_META_THAI[quote] || { nameThai: quote, centralBank: `ธนาคารกลาง ${quote}` };
    const pipSize = item.pipSize || getForexPipSize(item.symbol, item.price);
    const atrPips = Math.round((item.signal.atr14 || 0) / Math.max(0.00001, pipSize));
    const dec = item.priceDecimals ?? 4;
    const tierLabel =
      item.industry === 'FX_MAJOR'
        ? 'คู่เงินหลักระดับโลก (Major Pair) สภาพคล่องสูงสุด สเปรดต่ำมาก'
        : item.industry === 'FX_THB'
        ? 'คู่เงินเทียบเงินบาทไทย (THB Pair) สะท้อนกระแสเงินทุนและดุลการค้าไทย'
        : item.industry === 'FX_CROSS'
        ? 'คู่เงินรองยอดนิยม (Major Cross) ไม่ผ่านสกุลเงินดอลลาร์สหรัฐโดยตรง'
        : 'คู่เงินเอเชียและเศรษฐกิจสำคัญ (Asia / Emerging FX)';

    const profile: CompanyProfileReport = {
      sourceLabel: 'ข้อมูลตลาดฟอเร็กซ์ & ธนาคารกลาง (Macro FX)',
      companyName: item.name,
      sectorThai: item.sector || 'Forex',
      industry: tierLabel,
      country: `${base} / ${quote}`,
      website: null,
      aboutThai: `คู่สกุลเงิน ${base}/${quote} แสดงมูลค่าของ 1 ${baseInfo.nameThai} (${base}) ในรูปของ${quoteInfo.nameThai} (${quote}) ณ เรทปัจจุบัน ${item.price.toFixed(
        dec
      )} ${quote} จัดอยู่ในกลุ่ม${tierLabel}`,
      productsThai: `ขับเคลื่อนหลักโดยนโยบายดอกเบี้ยของ ${baseInfo.centralBank} เทียบกับ ${quoteInfo.centralBank} รวมถึงตัวเลขเงินเฟ้อ (CPI), การจ้างงาน (NFP), GDP และกระแสเงินทุนไหลเข้า-ออก (Risk-On / Risk-Off)`,
      strengthsThai: [
        `1 Pip = ${pipSize} • ความผันผวนเฉลี่ย (ATR 14 วัน) ≈ ${atrPips.toLocaleString()} pips/วัน`,
        `เปิดซื้อขายต่อเนื่อง 24 ชม. วันจันทร์–ศุกร์ (ช่วงที่วิ่งแรงสุดคือ London/NY Overlap 19:00–23:00 น. เวลาไทย)`,
        `กรอบราคา 52 สัปดาห์อยู่ที่ ${item.low52w.toFixed(dec)} – ${item.high52w.toFixed(dec)} ${quote}`,
        `โครงสร้างเทคนิคปัจจุบัน: ${item.signal.trendThai} (RSI ${item.signal.rsi14})`,
      ],
      strategyThai:
        news.length > 0
          ? `จับตาทิศทางส่วนต่างดอกเบี้ย ${base} vs ${quote} • ประเด็นข่าวล่าสุด: "${news[0].title}"`
          : `ติดตามประกาศอัตราดอกเบี้ยและถ้อยแถลงของ ${baseInfo.centralBank} และ ${quoteInfo.centralBank} เพื่อวางแผนเข้า-ออกตามแนวรับ ${item.signal.support1.toFixed(
              dec
            )} / แนวต้าน ${item.signal.resistance1.toFixed(dec)}`,
    };
    profileCache.set(item.id, { expiresAt: Date.now() + 2 * 60 * 60 * 1000, profile });
    return profile;
  }

  let rawDescription = '';
  let sourceLabel = 'ข้อมูลตลาดหลักทรัพย์ & TradingView';
  let website: string | null = null;
  let industry = item.industry || item.sector || '-';
  const country = item.country || (item.currency === 'THB' ? 'Thailand' : 'United States');

  let nasdaqSym: string | null = null;
  if (item.category === 'US_STOCK') nasdaqSym = item.symbol;
  else if (item.category === 'TH_DR') {
    const clean = item.symbol.replace(/0[1-9]|80|19$/g, '');
    if (DR_UNDERLYING_US[item.symbol]) nasdaqSym = DR_UNDERLYING_US[item.symbol];
    else if (/80$/.test(item.symbol) && clean.length >= 1) nasdaqSym = clean;
  }

  if (item.category === 'CRYPTO') {
    const baseCoin = item.symbol.replace(/USD$/i, '');
    const rep: CompanyProfileReport = {
      sourceLabel: 'ข้อมูลตลาดสินทรัพย์ดิจิทัลโลก (Crypto 24/7)',
      companyName: item.name,
      sectorThai: 'สินทรัพย์ดิจิทัล / คริปโตเคอร์เรนซี',
      industry: 'Blockchain & Digital Assets',
      country: 'Global Network (24/7)',
      website: null,
      aboutThai: `${item.name} (${baseCoin}/USD) เป็นสินทรัพย์ดิจิทัลที่ซื้อขายบนเครือข่ายบล็อกเชนทั่วโลกตลอด 24 ชั่วโมง 7 วัน มีความผันผวนสูงกว่าหุ้นและตอบสนองรวดเร็วต่อสภาพคล่องดอลลาร์ กระแสเงินทุน ETF และความเชื่อมั่นตลาดคริปโต`,
      productsThai:
        'ปัจจัยขับเคลื่อนหลัก: สภาพคล่องโลก (Global Liquidity), ทิศทาง Bitcoin Dominance, กระแสเงินไหลเข้า-ออก Spot ETF และกิจกรรมบนเครือข่าย (On-Chain Activity)',
      strengthsThai: [
        'ซื้อขายได้ตลอด 24 ชั่วโมงทุกวัน ไม่มีวันหยุดตลาด',
        'มีสภาพคล่องสูงในตลาดแลกเปลี่ยนชั้นนำทั่วโลก',
        'สร้างรอบโมเมนตัมที่ชัดเจนเมื่อเกิดเทรนด์ขาขึ้นของตลาดดิจิทัล',
      ],
      strategyThai:
        'ความผันผวนสูง ควรแบ่งไม้เข้าตามโซนแนวรับหลักและวางจุด Stop-Loss เชิงโครงสร้างเสมอ',
    };
    profileCache.set(item.id, { expiresAt: Date.now() + 30 * 60 * 1000, profile: rep });
    return rep;
  } else if (item.category === 'GOLD') {
    const mCfg = getMineralConfig(item.id);
    if (mCfg) {
      const rep: CompanyProfileReport = {
        sourceLabel: `ข้อมูลตลาดแร่ธาตุ & โภคภัณฑ์โลก (${mCfg.exchange})`,
        companyName: mCfg.nameThai,
        sectorThai: mCfg.sector,
        industry: mCfg.exchange,
        country: 'Global Market (24H)',
        website: null,
        aboutThai: mCfg.aboutThai,
        productsThai: mCfg.productsThai,
        strengthsThai: mCfg.strengthsThai,
        strategyThai: mCfg.strategyThai,
      };
      profileCache.set(item.id, { expiresAt: Date.now() + 30 * 60 * 1000, profile: rep });
      return rep;
    }
    rawDescription =
      'ทองคำแท่งบริสุทธิ์ 99.99% (Gold Spot XAU/USD) เป็นสินทรัพย์ปลอดภัย (Safe Haven) ที่ซื้อขายตลอด 24 ชั่วโมงทั่วโลก นิยมใช้ป้องกันความเสี่ยงจากเงินเฟ้อ ความผันผวนของค่าเงินดอลลาร์ และวิกฤตภูมิรัฐศาสตร์';
    sourceLabel = 'ข้อมูลตลาดทองคำโลก (Gold Spot)';
  } else if (nasdaqSym) {
    const r = await httpGetJson<any>(
      `https://api.nasdaq.com/api/company/${encodeURIComponent(nasdaqSym)}/company-profile`
    );
    const d = r.data?.data;
    const desc = d?.CompanyDescription?.value;
    if (desc && String(desc).trim().length > 30) {
      rawDescription = String(desc).trim();
      sourceLabel =
        item.category === 'TH_DR'
          ? `Nasdaq Official Profile (หุ้นแม่ ${nasdaqSym})`
          : 'Nasdaq Official Profile';
    }
    if (d?.Industry?.value) industry = String(d.Industry.value);
    if (d?.CompanyUrl?.value) website = String(d.CompanyUrl.value);
  }

  const translatedThai = rawDescription
    ? await translateToThai(rawDescription)
    : `${item.name} (${item.symbol}) เป็นบริษัทจดทะเบียนในตลาด ${item.exchange} ดำเนินธุรกิจในกลุ่มอุตสาหกรรม ${industry} (${country})`;

  const protectedText = translatedThai
    .replace(/(ปตท|บมจ|พ\.ศ|ค\.ศ|Co|Inc|Ltd|Corp)\./g, '$1__DOT__')
    .trim();
  const sentences = protectedText
    .split(/(?<=[.!?])\s+|\s+(?=นอกจากนี้|ปัจจุบัน|โดยบริษัท|ผลิตภัณฑ์|บริการหลัก)/)
    .map((s) => s.replace(/__DOT__/g, '.').trim())
    .filter((s) => s.length > 15 && !/^จำกัด\s*\(มหาชน\)/.test(s));

  const aboutThai = sentences.slice(0, 2).join(' ') || translatedThai;
  const productSentences = sentences.filter((s) =>
    /ผลิตภัณฑ์|บริการ|ผลิต|จำหน่าย|ขาย|พัฒนา|แพลตฟอร์ม|เครือข่าย|สินเชื่อ|พลังงาน|ซอฟต์แวร์|ชิป|ระบบ|ลงทุน|กองทุน|product|service/i.test(s)
  );
  const productsThai =
    productSentences.length > 0
      ? productSentences.slice(0, 2).join(' ')
      : item.category === 'US_ETF'
      ? `กองทุน ETF ที่กระจายการลงทุนตามดัชนีหรือกลุ่มอุตสาหกรรมเป้าหมาย (${industry}) ช่วยลดความเสี่ยงจากการถือหุ้นรายตัว`
      : `สร้างรายได้หลักจากธุรกิจในกลุ่ม "${industry}" (${SECTOR_THAI_MAP[item.sector || ''] || item.sector || '-'})`;

  const strengthsThai: string[] = [];
  if (item.marketCap && item.marketCap > 0) {
    const capB = item.marketCap / 1e9;
    const capLabel =
      capB >= 200
        ? 'บริษัทยักษ์ใหญ่ระดับโลก (Mega-Cap)'
        : capB >= 10
        ? 'บริษัทขนาดใหญ่มีเสถียรภาพสูง (Large-Cap)'
        : 'บริษัทขนาดกลาง-เล็ก (Mid/Small-Cap)';
    strengthsThai.push(`${capLabel} มูลค่าตลาด ${item.currency === 'THB' ? '฿' : '$'}${capB.toFixed(1)}B`);
  }
  if (item.netMargin !== null && item.netMargin > 0) {
    strengthsThai.push(`ความสามารถทำกำไรสุทธิ (Net Margin) ${item.netMargin}%`);
  }
  if (item.revenueGrowthYoY !== null) {
    strengthsThai.push(`การเติบโตของรายได้ล่าสุด (YoY) อยู่ที่ ${item.revenueGrowthYoY >= 0 ? '+' : ''}${item.revenueGrowthYoY}%`);
  }
  if (item.divYield !== null && item.divYield >= 2) {
    strengthsThai.push(`จ่ายเงินปันผลสม่ำเสมอ อัตราปันผล (Yield) ${item.divYield}% ต่อปี`);
  }
  if (holders.institutionalPct && item.category === 'US_STOCK') {
    strengthsThai.push(`มีกองทุนสถาบันและกูรูระดับโลกถือครองรวม ${holders.institutionalPct}`);
  }
  if (strengthsThai.length === 0) {
    strengthsThai.push(`จดทะเบียนซื้อขายในตลาดหลัก ${item.exchange} กลุ่ม ${industry}`);
  }

  const strategyParts: string[] = [];
  if (item.targetPrice1Y && item.price > 0) {
    const up = ((item.targetPrice1Y - item.price) / item.price) * 100;
    strategyParts.push(
      `มุมมองนักวิเคราะห์เฉลี่ย 1 ปีข้างหน้าให้เป้าหมายที่ ${item.currency === 'THB' ? '฿' : '$'}${
        item.targetPrice1Y
      } (${up >= 0 ? '+' : ''}${up.toFixed(1)}% จากราคาปัจจุบัน)`
    );
  }
  if (news.length > 0) {
    strategyParts.push(`ความเคลื่อนไหวล่าสุดที่ต้องติดตาม: "${news[0].title}"`);
  }
  if (strategyParts.length === 0) {
    strategyParts.push(`ดำเนินธุรกิจขยายฐานลูกค้าและรักษาส่วนแบ่งตลาดในกลุ่ม ${industry} อย่างต่อเนื่อง`);
  }

  const profile: CompanyProfileReport = {
    sourceLabel,
    companyName: item.name,
    sectorThai: SECTOR_THAI_MAP[item.sector || ''] || item.sector || '-',
    industry,
    country,
    website,
    aboutThai,
    productsThai,
    strengthsThai: strengthsThai.slice(0, 4),
    strategyThai: strategyParts.join(' • '),
  };
  profileCache.set(item.id, { expiresAt: Date.now() + 24 * 60 * 60 * 1000, profile });
  return profile;
}

async function fetchRealMarketSnapshot(
  item: UniverseAssetItem,
  candles: RawCandle[]
): Promise<MarketDetailSnapshot> {
  const hit = marketSnapshotCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const yahooSym =
    item.category === 'FOREX'
      ? `${item.symbol}=X`
      : item.category === 'CRYPTO'
      ? `${item.symbol.replace(/USD$/i, '')}-USD`
      : item.category === 'GOLD'
      ? getMineralConfig(item.id)?.yahooSym || 'GC=F'
      : item.category === 'TH_STOCK' || item.category === 'TH_DR'
      ? `${item.symbol}.BK`
      : item.symbol.replace(/\./g, '-');
  const pxDec = item.priceDecimals ?? 2;
  const isUS = item.category === 'US_STOCK' || item.category === 'US_ETF';
  const nasdaqAssetClass = item.category === 'US_ETF' ? 'etf' : 'stocks';

  const [yahooRes, yahooExtRes, nasdaqSumRes, nasdaqEpsRes] = await Promise.all([
    httpGetJson<any>(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?range=2mo&interval=1d`
    ),
    isUS
      ? httpGetJson<any>(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            yahooSym
          )}?range=5d&interval=15m&includePrePost=true`
        )
      : Promise.resolve({ ok: false, status: 0, data: null }),
    isUS
      ? httpGetJson<any>(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(item.symbol)}/summary?assetclass=${nasdaqAssetClass}`
        )
      : Promise.resolve({ ok: false, status: 0, data: null }),
    item.category === 'US_STOCK'
      ? httpGetJson<any>(`https://api.nasdaq.com/api/quote/${encodeURIComponent(item.symbol)}/eps`)
      : Promise.resolve({ ok: false, status: 0, data: null }),
  ]);

  let open: number | null = item.openPrice ?? null;
  let close: number | null = item.price || null;
  let prevClose: number | null = null;
  let dayLow: number | null = item.dayLow ?? null;
  let dayHigh: number | null = item.dayHigh ?? null;
  let week52Low: number | null = item.low52w || null;
  let week52High: number | null = item.high52w || null;
  let volume: number | null = item.volume ?? null;
  let avgVolume30d: number | null = item.avgVolume30d ?? null;
  let marketCap: number | null = item.marketCap ?? null;
  let peRatio: number | null = item.peRatio ?? null;
  let epsTTM: number | null = item.epsDilutedTTM ?? item.epsBasicTTM ?? null;
  let epsForward: number | null = null;
  let preMarketPrice: number | null = item.extLabel === 'Pre-Market' && item.extPrice ? item.extPrice : null;
  let preMarketChangePct: number | null =
    item.extLabel === 'Pre-Market' && item.extChangePercent !== null ? item.extChangePercent : null;
  let postMarketPrice: number | null = item.extLabel === 'After-Hours' && item.extPrice ? item.extPrice : null;
  let postMarketChangePct: number | null =
    item.extLabel === 'After-Hours' && item.extChangePercent !== null ? item.extChangePercent : null;
  let overnightPrice: number | null = null;
  let overnightChangePct: number | null = null;
  let asOfDate: string | null = null;
  const quarterlyEps: QuarterlyEpsRow[] = [];
  const sources: string[] = [];

  if (yahooRes.ok && yahooRes.data) {
    const result = yahooRes.data?.chart?.result?.[0];
    const meta = result?.meta;
    const quote = result?.indicators?.quote?.[0];
    if (meta) {
      sources.push('Yahoo Finance');
      if (item.category !== 'GOLD' && item.category !== 'FOREX' && typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0) {
        close = Number(meta.regularMarketPrice.toFixed(pxDec));
      }
      if (typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0) dayHigh = Number(meta.regularMarketDayHigh.toFixed(pxDec));
      if (typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0) dayLow = Number(meta.regularMarketDayLow.toFixed(pxDec));
      if (typeof meta.fiftyTwoWeekHigh === 'number' && meta.fiftyTwoWeekHigh > 0) week52High = Number(meta.fiftyTwoWeekHigh.toFixed(pxDec));
      if (typeof meta.fiftyTwoWeekLow === 'number' && meta.fiftyTwoWeekLow > 0) week52Low = Number(meta.fiftyTwoWeekLow.toFixed(pxDec));
      if (typeof meta.regularMarketVolume === 'number' && meta.regularMarketVolume > 0) volume = Math.round(meta.regularMarketVolume);
      if (typeof meta.previousClose === 'number' && meta.previousClose > 0) {
        prevClose = Number(meta.previousClose.toFixed(pxDec));
      } else if (item.price > 0) {
        const derivedPrev = item.price / (1 + (item.changePercent || 0) / 100);
        if (Number.isFinite(derivedPrev) && derivedPrev > 0) prevClose = Number(derivedPrev.toFixed(pxDec));
      }
      if (typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0) {
        asOfDate = new Date(meta.regularMarketTime * 1000).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
      }
    }
    if (quote) {
      const opens = (quote.open || []).filter((v: any) => typeof v === 'number' && v > 0) as number[];
      if (opens.length > 0 && open === null) open = Number(opens[opens.length - 1].toFixed(pxDec));
      const vols = (quote.volume || []).filter((v: any) => typeof v === 'number' && v > 0) as number[];
      if (vols.length > 0 && avgVolume30d === null) {
        const last30 = vols.slice(-30);
        avgVolume30d = Math.round(last30.reduce((s, v) => s + v, 0) / last30.length);
      }
    }
  }

  if (yahooExtRes.ok && yahooExtRes.data) {
    const extMeta = yahooExtRes.data?.chart?.result?.[0]?.meta;
    const baseRef =
      typeof extMeta?.regularMarketPrice === 'number' && extMeta.regularMarketPrice > 0
        ? extMeta.regularMarketPrice
        : close || item.price;
    if (typeof extMeta?.preMarketPrice === 'number' && extMeta.preMarketPrice > 0) {
      preMarketPrice = Number(extMeta.preMarketPrice.toFixed(2));
      preMarketChangePct =
        typeof extMeta.preMarketChangePercent === 'number'
          ? Number(extMeta.preMarketChangePercent.toFixed(2))
          : baseRef > 0
          ? Number((((preMarketPrice - baseRef) / baseRef) * 100).toFixed(2))
          : null;
    }
    if (typeof extMeta?.postMarketPrice === 'number' && extMeta.postMarketPrice > 0) {
      postMarketPrice = Number(extMeta.postMarketPrice.toFixed(2));
      postMarketChangePct =
        typeof extMeta.postMarketChangePercent === 'number'
          ? Number(extMeta.postMarketChangePercent.toFixed(2))
          : baseRef > 0
          ? Number((((postMarketPrice - baseRef) / baseRef) * 100).toFixed(2))
          : null;
    }
    if (typeof extMeta?.fulldayPrice === 'number' && extMeta.fulldayPrice > 0 && Math.abs(extMeta.fulldayPrice - baseRef) > 0.005) {
      overnightPrice = Number(extMeta.fulldayPrice.toFixed(2));
      overnightChangePct =
        typeof extMeta.fulldayChangePercent === 'number'
          ? Number(extMeta.fulldayChangePercent.toFixed(2))
          : baseRef > 0
          ? Number((((overnightPrice - baseRef) / baseRef) * 100).toFixed(2))
          : null;
    }
  }

  if (nasdaqSumRes.ok && nasdaqSumRes.data?.data?.summaryData) {
    const sd = nasdaqSumRes.data.data.summaryData;
    sources.push('Nasdaq');
    const parseNum = (raw: any): number | null => {
      if (typeof raw !== 'string') return null;
      const n = Number(raw.replace(/[$,%]/g, '').replace(/,/g, '').trim());
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    if (marketCap === null) marketCap = parseNum(sd?.MarketCap?.value);
    if (prevClose === null) prevClose = parseNum(sd?.PreviousClose?.value);
    if (peRatio === null) peRatio = parseNum(sd?.PERatio?.value);
  }

  if (nasdaqEpsRes.ok && Array.isArray(nasdaqEpsRes.data?.data?.earningsPerShare)) {
    for (const r of nasdaqEpsRes.data.data.earningsPerShare) {
      if (!r?.period) continue;
      const type = r.type === 'UpcomingQuarter' ? 'UpcomingQuarter' : 'PreviousQuarter';
      quarterlyEps.push({
        period: String(r.period),
        type,
        consensus: typeof r.consensus === 'number' ? Number(r.consensus.toFixed(2)) : null,
        earnings: type === 'PreviousQuarter' && typeof r.earnings === 'number' ? Number(r.earnings.toFixed(2)) : null,
      });
    }
    const prevQs = quarterlyEps.filter((q) => q.type === 'PreviousQuarter' && q.earnings !== null);
    if (epsTTM === null && prevQs.length >= 4) {
      epsTTM = Number(prevQs.slice(-4).reduce((s, q) => s + (q.earnings || 0), 0).toFixed(2));
    }
    const nextQs = quarterlyEps.filter((q) => q.type === 'UpcomingQuarter' && q.consensus !== null);
    if (nextQs.length >= 4) {
      epsForward = Number(nextQs.slice(0, 4).reduce((s, q) => s + (q.consensus || 0), 0).toFixed(2));
    }
  }

  if (candles.length > 0) {
    const lastC = candles[candles.length - 1];
    if (open === null && lastC.open > 0) open = Number(lastC.open.toFixed(pxDec));
    if (dayHigh === null && lastC.high > 0) dayHigh = Number(lastC.high.toFixed(pxDec));
    if (dayLow === null && lastC.low > 0) dayLow = Number(lastC.low.toFixed(pxDec));
    if (prevClose === null && candles.length >= 2 && candles[candles.length - 2].close > 0) {
      prevClose = Number(candles[candles.length - 2].close.toFixed(pxDec));
    }
  }

  if (epsTTM === null && peRatio && peRatio > 0 && close && close > 0) {
    epsTTM = Number((close / peRatio).toFixed(2));
  }
  if (!asOfDate) {
    asOfDate = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const snapshot: MarketDetailSnapshot = {
    asOfDate,
    open,
    close,
    prevClose,
    dayLow,
    dayHigh,
    week52Low,
    week52High,
    marketCap,
    avgVolume30d,
    volume,
    epsTTM,
    epsForward,
    peRatio,
    priceToBook: item.priceToBook ?? null,
    beta1Y: item.beta1Y ?? null,
    preMarketPrice,
    preMarketChangePct,
    postMarketPrice,
    postMarketChangePct,
    overnightPrice,
    overnightChangePct,
    quarterlyEps,
    sourceLabel: sources.length > 0 ? sources.join(' + ') : 'Live Market Feed',
  };
  marketSnapshotCache.set(item.id, { expiresAt: Date.now() + 2 * 60 * 1000, data: snapshot });
  return snapshot;
}

function parseUSDateToISO(raw: string | null | undefined): { iso: string; ts: number } | null {
  if (!raw || raw === 'N/A') return null;
  const parts = raw.trim().split('/');
  if (parts.length === 3) {
    const [mm, dd, yyyy] = parts;
    const d = new Date(`${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) return { iso: d.toISOString().slice(0, 10), ts: Math.floor(d.getTime() / 1000) };
  }
  const d2 = new Date(raw);
  if (!Number.isNaN(d2.getTime())) return { iso: d2.toISOString().slice(0, 10), ts: Math.floor(d2.getTime() / 1000) };
  return null;
}

async function fetchRealDividendReport(item: UniverseAssetItem): Promise<DividendReport> {
  const hit = dividendCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  if (
    item.category === 'GOLD' ||
    item.category === 'TH_DR' ||
    item.category === 'FOREX' ||
    item.category === 'CRYPTO'
  ) {
    const empty: DividendReport = {
      paysDividend: false,
      annualDividendPerShare: null,
      divYieldPct: null,
      payoutRatioPct: null,
      frequencyThai:
        item.category === 'FOREX'
          ? 'ตลาด Forex (ไม่มีปันผล)'
          : item.category === 'CRYPTO'
          ? 'คริปโตเคอร์เรนซี (ไม่มีปันผล)'
          : 'ไม่มีปันผล',
      payoutsPerYear: 0,
      nextExDate: null,
      lastExDate: null,
      lastPayDate: null,
      lastAmount: null,
      history: [],
      sourceLabel: 'Market Feed',
    };
    dividendCache.set(item.id, { expiresAt: Date.now() + 10 * 60 * 1000, data: empty });
    return empty;
  }

  const yahooSym = item.category === 'TH_STOCK' ? `${item.symbol}.BK` : item.symbol.replace(/\./g, '-');
  const isUS = item.category === 'US_STOCK' || item.category === 'US_ETF';
  const nasdaqAssetClass = item.category === 'US_ETF' ? 'etf' : 'stocks';

  const [yahooDivRes, nasdaqDivRes] = await Promise.all([
    httpGetJson<any>(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooSym
      )}?range=10y&interval=1mo&events=div`
    ),
    isUS
      ? httpGetJson<any>(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(
            item.symbol
          )}/dividends?assetclass=${nasdaqAssetClass}`
        )
      : Promise.resolve({ ok: false, status: 0, data: null }),
  ]);

  const byDateMap = new Map<string, DividendPayoutRow>();
  const sources: string[] = [];
  let nasdaqAnnualized: number | null = null;
  let nasdaqYield: number | null = null;
  let payoutRatioPct: number | null = null;
  let nextExDate: string | null = null;

  if (nasdaqDivRes.ok && nasdaqDivRes.data?.data) {
    const d = nasdaqDivRes.data.data;
    sources.push('Nasdaq');
    const parseClean = (v: any) => {
      if (typeof v !== 'string' && typeof v !== 'number') return null;
      const n = Number(String(v).replace(/[$,%]/g, '').replace(/,/g, '').trim());
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    nasdaqAnnualized = parseClean(d.annualizedDividend);
    nasdaqYield = parseClean(d.yield);
    payoutRatioPct = parseClean(d.payoutRatio);
    const exParsed = parseUSDateToISO(d.exDividendDate);
    if (exParsed && exParsed.ts * 1000 >= Date.now() - 86400000) nextExDate = exParsed.iso;
    for (const r of d?.dividends?.rows || []) {
      const ex = parseUSDateToISO(r.exOrEffDate);
      const amt = parseClean(r.amount);
      if (!ex || amt === null) continue;
      const pay = parseUSDateToISO(r.paymentDate);
      byDateMap.set(ex.iso, {
        exDate: ex.iso,
        exDateTs: ex.ts,
        payDate: pay ? pay.iso : null,
        amount: Number(amt.toFixed(4)),
        type: r.type === 'Cash' ? 'เงินสด' : String(r.type || 'เงินสด'),
      });
    }
  }

  if (yahooDivRes.ok && yahooDivRes.data) {
    const divsObj = yahooDivRes.data?.chart?.result?.[0]?.events?.dividends || {};
    const entries = Object.values(divsObj) as any[];
    if (entries.length > 0) sources.push('Yahoo Finance');
    for (const ev of entries) {
      if (typeof ev?.date !== 'number' || typeof ev?.amount !== 'number' || ev.amount <= 0) continue;
      const iso = new Date(ev.date * 1000).toISOString().slice(0, 10);
      if (!byDateMap.has(iso)) {
        byDateMap.set(iso, {
          exDate: iso,
          exDateTs: ev.date,
          payDate: null,
          amount: Number(ev.amount.toFixed(4)),
          type: 'เงินสด',
        });
      }
    }
  }

  if (!nextExDate && item.upcomingExDivTs && item.upcomingExDivTs * 1000 >= Date.now() - 86400000) {
    nextExDate = new Date(item.upcomingExDivTs * 1000).toISOString().slice(0, 10);
  }

  const history = Array.from(byDateMap.values()).sort((a, b) => b.exDateTs - a.exDateTs);
  const nowSec = Math.floor(Date.now() / 1000);
  const last1Y = history.filter((h) => h.exDateTs >= nowSec - 365 * 86400);
  const last2Y = history.filter((h) => h.exDateTs >= nowSec - 730 * 86400);

  let payoutsPerYear = last1Y.length;
  if (payoutsPerYear === 0 && last2Y.length > 0) payoutsPerYear = Math.max(1, Math.round(last2Y.length / 2));
  if (payoutsPerYear === 0 && history.length > 0) payoutsPerYear = 1;

  let frequencyThai = 'ไม่สม่ำเสมอ';
  if (payoutsPerYear >= 10) {
    frequencyThai = 'รายเดือน (12 ครั้ง/ปี)';
    payoutsPerYear = 12;
  } else if (payoutsPerYear >= 3) {
    frequencyThai = 'รายไตรมาส (4 ครั้ง/ปี)';
    payoutsPerYear = 4;
  } else if (payoutsPerYear === 2) {
    frequencyThai = 'รายครึ่งปี (2 ครั้ง/ปี)';
  } else if (payoutsPerYear === 1) {
    frequencyThai = 'รายปี (1 ครั้ง/ปี)';
  }

  const ttmSum = last1Y.length > 0 ? Number(last1Y.reduce((s, h) => s + h.amount, 0).toFixed(4)) : null;
  const annualDividendPerShare =
    nasdaqAnnualized ??
    ttmSum ??
    (item.divYield && item.price > 0 ? Number(((item.divYield / 100) * item.price).toFixed(4)) : null);
  const divYieldPct =
    item.divYield ??
    nasdaqYield ??
    (annualDividendPerShare && item.price > 0
      ? Number(((annualDividendPerShare / item.price) * 100).toFixed(2))
      : null);
  const paysDividend = history.length > 0 || (annualDividendPerShare !== null && annualDividendPerShare > 0);
  const latest = history[0] || null;

  const report: DividendReport = {
    paysDividend,
    annualDividendPerShare,
    divYieldPct,
    payoutRatioPct,
    frequencyThai: paysDividend ? frequencyThai : 'ไม่มีปันผล',
    payoutsPerYear,
    nextExDate,
    lastExDate: latest ? latest.exDate : null,
    lastPayDate: latest ? latest.payDate : null,
    lastAmount: latest ? latest.amount : null,
    history,
    sourceLabel: sources.length > 0 ? sources.join(' + ') : 'Market Feed',
  };
  dividendCache.set(item.id, { expiresAt: Date.now() + 10 * 60 * 1000, data: report });
  return report;
}

// ── Unified Standalone API Router (100% On-Device, Zero Mac Server!) ──
function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getHeader(headers: HeadersInit | undefined, key: string): string {
  if (!headers) return '';
  if (headers instanceof Headers) return headers.get(key) || '';
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === key.toLowerCase());
    return found ? found[1] : '';
  }
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v ?? '');
  }
  return '';
}

export async function handleStandaloneApi(
  inputUrl: string,
  init?: RequestInit
): Promise<Response> {
  try {
    const parsed = new URL(inputUrl, 'http://localhost');
    const pathname = parsed.pathname;
    const method = (init?.method || 'GET').toUpperCase();

    // 0. Local On-Device User Preferences (Watchlist, Alerts, Notifications, Cost Notes)
    if (pathname === '/api/user/prefs') {
      if (method === 'GET') {
        const idbPrefs = await loadPrefsFromIdb();
        return jsonResponse({ prefs: idbPrefs || loadLocalPrefsSync() });
      }
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const nextPrefs = body?.prefs || body;
        if (nextPrefs && typeof nextPrefs === 'object') {
          saveLocalPrefsSync(nextPrefs);
          await savePrefsToIdb(nextPrefs);
        }
        return jsonResponse({ ok: true });
      }
    }

    // 1. Local On-Device Portfolio Database
    if (pathname === '/api/portfolio/trades') {
      if (method === 'GET') {
        return jsonResponse({ trades: loadLocalPortfolioTrades() });
      }
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const result = upsertLocalPortfolioTrade(body, resolveAsset);
        if (!result.ok) return jsonResponse(result, 400);
        return jsonResponse(result);
      }
      if (method === 'DELETE') {
        const id = (parsed.searchParams.get('id') || '').trim();
        return jsonResponse({ ok: true, trades: deleteLocalPortfolioTrade(id) });
      }
    }

    if (pathname === '/api/portfolio/parse-slip' && method === 'POST') {
      const geminiKey = getHeader(init?.headers, 'x-gemini-key').trim();
      if (!geminiKey) {
        return jsonResponse({
          ok: false,
          needsGeminiKey: true,
          error: 'กรุณาใส่ Gemini API Key เพื่อเปิดระบบอ่านสลิปอัตโนมัติ หรือกรอกข้อมูลจากรูปสลิปด้านซ้ายได้เลย',
        });
      }
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const parsedSlip = await parseDimeSlipOnDevice(
        String(body.imageBase64 || ''),
        String(body.mimeType || 'image/jpeg'),
        geminiKey,
        resolveAsset
      );
      return jsonResponse({ ok: true, parsed: parsedSlip });
    }

    // 2. Ensure Universe is hydrated/synced
    const force = parsed.searchParams.get('force') === '1';
    await hydrateFromIdbOnce();
    if (universeList.length < 50 || force) {
      await syncUniverseNow(force);
    } else {
      void syncUniverseNow(false);
    }

    if (pathname === '/api/universe/query') {
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase();
      const category = (parsed.searchParams.get('category') || 'ALL').toUpperCase();
      const trending = (parsed.searchParams.get('trending') || 'NONE').toUpperCase();
      const sector = (parsed.searchParams.get('sector') || 'ALL').toUpperCase();
      const signal = (parsed.searchParams.get('signal') || 'ALL').toUpperCase();
      const openOnly = parsed.searchParams.get('openOnly') === '1';
      const quantFilters = parseQuantFilterParam(parsed.searchParams.get('quantFilters'));
      const sortBy = (parsed.searchParams.get('sort') || 'POPULAR').toUpperCase();
      const watchlistIds = (parsed.searchParams.get('watchlist') || '').split(',').map((s) => s.trim()).filter(Boolean);
      const alertIds = (parsed.searchParams.get('alertIds') || '').split(',').map((s) => s.trim()).filter(Boolean);
      const portfolioIds = (parsed.searchParams.get('portfolioIds') || '').split(',').map((s) => s.trim()).filter(Boolean);
      const selectedId = (parsed.searchParams.get('selectedId') || '').trim();
      const page = Math.max(1, Number(parsed.searchParams.get('page') || 1));
      const limit = Math.min(120, Math.max(12, Number(parsed.searchParams.get('limit') || 48)));
      const watchSet = new Set(watchlistIds);
      const nowSec = Math.floor(Date.now() / 1000);

      const matchesSector = (item: UniverseAssetItem): boolean => {
        if (sector === 'ALL') return true;
        if (sector === 'FX_MAJOR' || sector === 'FX_THB' || sector === 'FX_CROSS' || sector === 'FX_EXOTIC') {
          return item.category === 'FOREX' && item.industry === sector;
        }
        const s = (item.sector || '').toLowerCase();
        const ind = (item.industry || '').toLowerCase();
        if (sector === 'TECH') return s.includes('technology') || s === 'electronic technology' || s === 'technology services';
        if (sector === 'COMM') return s.includes('communication');
        if (sector === 'CONSUMER') return s === 'retail trade' || s === 'consumer services' || s === 'consumer durables' || s.includes('cyclical') || s.includes('discretionary');
        if (sector === 'CONSUMER_DEF') return s === 'consumer non-durables' || s.includes('defensive') || s.includes('staples');
        if (sector === 'HEALTHCARE') return s.includes('health');
        if (sector === 'INDUSTRIALS') return s === 'producer manufacturing' || s === 'industrial services' || s === 'transportation' || s === 'commercial services' || s === 'distribution services' || s.includes('industrial');
        if (sector === 'MATERIALS') return s === 'non-energy minerals' || s === 'process industries' || s === 'energy minerals' || s.includes('material') || s === 'energy';
        if (sector === 'REAL_ESTATE') return s.includes('real estate') || ind.includes('reit') || ind.includes('real estate') || ind.includes('property');
        if (sector === 'UTILITIES') return s.includes('utilit');
        if (sector === 'FINANCE') return (s === 'finance' || s.includes('financial')) && !ind.includes('real estate') && !ind.includes('reit') && !ind.includes('property');
        return true;
      };

      const matchesTrending = (item: UniverseAssetItem): boolean => {
        if (trending === 'NONE') return true;
        if (trending === 'SMALL_CAP_ROCKET') {
          return item.category !== 'US_ETF' && item.category !== 'GOLD' && item.category !== 'FOREX' && item.marketCap !== null && item.marketCap > 0 && item.marketCap < 2_000_000_000 && item.changePercent > 0;
        }
        if (trending === 'WHALE_RACE') {
          return item.category !== 'US_ETF' && item.category !== 'GOLD' && item.category !== 'FOREX' && item.marketCap !== null && item.marketCap >= 10_000_000_000 && item.changePercent > 0;
        }
        if (trending === 'NEAR_XD') return item.upcomingExDivTs !== null && item.upcomingExDivTs >= nowSec - 86400;
        if (trending === 'TOP_GAINERS') return item.changePercent > 0;
        if (trending === 'TOP_LOSERS') return item.changePercent < 0;
        if (trending === 'ETF_HIGH_DIV') return item.category === 'US_ETF' && (item.divYield ?? 0) >= 10;
        if (trending === 'MOST_ACTIVE') return item.valueTraded > 0;
        return true;
      };

      const baseMatched = universeList.filter((item) => {
        if (category === 'WATCHLIST') {
          if (!watchSet.has(item.id) && !watchSet.has(item.symbol)) return false;
        } else if (category !== 'ALL' && item.category !== category) {
          return false;
        }
        if (!matchesSector(item) || !matchesTrending(item)) return false;
        if (openOnly && item.session !== 'OPEN') return false;
        if (quantFilters.length > 0 && !matchesQuantScreenerFilters(item, quantFilters)) return false;
        if (q) {
          const qNoSlash = q.replace(/\//g, '');
          return (
            item.symbol.toLowerCase().includes(q) ||
            item.symbol.toLowerCase().includes(qNoSlash) ||
            item.name.toLowerCase().includes(q) ||
            item.id.toLowerCase().includes(q)
          );
        }
        return true;
      });

      let entryCount = 0;
      let waitCount = 0;
      let exitCount = 0;
      for (const item of baseMatched) {
        if (item.signal.action === 'ENTRY') entryCount++;
        else if (item.signal.action === 'WAIT') waitCount++;
        else exitCount++;
      }

      const sorted = [
        ...(signal === 'ALL' ? baseMatched : baseMatched.filter((item) => item.signal.action === signal)),
      ];
      if (sortBy === 'SCORE_DESC') sorted.sort((a, b) => b.signal.score - a.signal.score || b.valueTraded - a.valueTraded);
      else if (sortBy === 'CHANGE_DESC' || trending === 'SMALL_CAP_ROCKET' || trending === 'TOP_GAINERS') sorted.sort((a, b) => b.changePercent - a.changePercent);
      else if (sortBy === 'CHANGE_ASC' || trending === 'TOP_LOSERS') sorted.sort((a, b) => a.changePercent - b.changePercent);
      else if (trending === 'WHALE_RACE') sorted.sort((a, b) => b.changePercent * Math.log10(Math.max(10, b.valueTraded)) - a.changePercent * Math.log10(Math.max(10, a.valueTraded)));
      else if (trending === 'NEAR_XD') sorted.sort((a, b) => (a.upcomingExDivTs ?? 9e12) - (b.upcomingExDivTs ?? 9e12));
      else if (trending === 'ETF_HIGH_DIV') sorted.sort((a, b) => (b.divYield ?? 0) - (a.divYield ?? 0));
      else if (trending === 'MOST_ACTIVE') sorted.sort((a, b) => b.valueTraded - a.valueTraded);

      const endIdx = page * limit;
      const sliced = sorted.slice(0, endIdx);

      const trackedItems: Record<string, UniverseAssetItem> = {};
      const trackKeys = [...watchlistIds, ...alertIds, ...portfolioIds];
      if (selectedId) trackKeys.push(selectedId);
      for (const key of trackKeys) {
        const found = universeById.get(key) || universeBySymbol.get(key);
        if (found) {
          trackedItems[found.id] = found;
          trackedItems[found.symbol] = found;
        }
      }

      const categoryTotals: Record<string, number> = {
        ALL: universeList.length,
        US_STOCK: 0,
        US_ETF: 0,
        TH_STOCK: 0,
        TH_DR: 0,
        GOLD: 0,
        FOREX: 0,
        CRYPTO: 0,
      };
      for (const u of universeList) categoryTotals[u.category] = (categoryTotals[u.category] || 0) + 1;

      const includeFx = parsed.searchParams.get('includeFx') !== '0';
      return jsonResponse({
        syncedAt: new Date(lastFullSyncMs || Date.now()).toISOString(),
        totalUniverseCount: universeList.length,
        categoryTotals,
        filteredTotal: sorted.length,
        hasMore: endIdx < sorted.length,
        counts: { entry: entryCount, wait: waitCount, exit: exitCount },
        clocks: marketClocks,
        marketPulse: liveMarketPulse,
        ...(includeFx ? { fxCurrencies: liveFXMap } : {}),
        dxy: liveDxy,
        items: sliced,
        trackedItems,
      });
    }

    if (pathname === '/api/universe/live-batch') {
      const rawIds = (parsed.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
      const pulseTickers = ['OANDA:XAUUSD', 'OANDA:EURUSD', 'SET:SET', 'AMEX:SPY', 'NASDAQ:QQQ', 'FX_IDC:USDTHB'];
      const fxPairTickers = Object.values(TV_FX_MAP).map((v) => v.ticker);
      const allTickers = Array.from(new Set([...rawIds, ...pulseTickers, ...fxPairTickers]));
      const quotes: Record<string, any> = {};
      const fxUpdates: Record<string, { priceTHB: number; changePercent: number }> = {};

      // Fast 1-second feeds in parallel: Cached Binance Snapshot (zero 400 batch failures) + Swissquote + Yahoo + TradingView
      const cryptoIds = rawIds.filter((id) => id.startsWith('CRYPTO:') && id.endsWith('USD'));
      const binancePromise =
        cryptoIds.length > 0
          ? fetchStandaloneBinanceSnapshot()
          : Promise.resolve(new Map<string, BinanceTickerEntry>());

      const nonCryptoMap = new Map<string, string>();
      for (const id of rawIds) {
        const it = universeById.get(id);
        if (!it || it.category === 'CRYPTO') continue;
        const yS =
          it.category === 'FOREX'
            ? `${it.symbol}=X`
            : it.category === 'GOLD'
            ? getMineralConfig(it.id)?.yahooSym || 'GC=F'
            : it.category === 'TH_STOCK' || it.category === 'TH_DR'
            ? `${it.symbol.replace('.BK', '')}.BK`
            : it.symbol.replace('.', '-');
        if (yS) nonCryptoMap.set(id, yS);
      }
      const uniqueYSyms = Array.from(new Set([...nonCryptoMap.values(), 'THB=X'])).slice(0, 20);
      const yahooSparkPromise =
        uniqueYSyms.length > 0
          ? httpGetJson<any>(
              `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(
                uniqueYSyms.join(',')
              )}&range=1d&interval=1m&_ts=${Date.now()}`,
              {},
              1600
            )
          : Promise.resolve({ ok: false, status: 0, data: null });

      const sqSpotIds = rawIds.filter((id) => {
        const it = universeById.get(id);
        return (
          id === 'OANDA:XAUUSD' ||
          id === 'OANDA:XAGUSD' ||
          id === 'TVC:SILVER' ||
          it?.symbol === 'XAGUSD' ||
          it?.category === 'FOREX' ||
          id.startsWith('FX:') ||
          id.startsWith('FX_IDC:') ||
          id.startsWith('OANDA:')
        );
      }).slice(0, 14);
      const sqPromises = Promise.all(
        sqSpotIds.map(async (id) => {
          const it = universeById.get(id);
          const pairRaw = it?.symbol || id.split(':')[1] || '';
          if (!/^[A-Z]{6}$/.test(pairRaw)) return null;
          const b = pairRaw.slice(0, 3);
          const q = pairRaw.slice(3, 6);
          const r = await httpGetJson<any[]>(
            `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${b}/${q}?_ts=${Date.now()}`,
            {},
            1200
          );
          const best = r.ok ? pickTightestSwissquoteMid(r.data) : null;
          if (best && best.mid > 0) return { id, mid: best.mid };
          return null;
        })
      );

      const tvPromise =
        Date.now() > tvCooldownUntilMs && allTickers.length > 0
          ? httpPostJson<any>(
              'https://scanner.tradingview.com/global/scan',
              {
                symbols: { tickers: allTickers },
                columns: ['close', 'change', 'premarket_close', 'premarket_change', 'postmarket_close', 'postmarket_change', 'high', 'low'],
              },
              {},
              1600
            )
          : Promise.resolve({ ok: false, status: 0, data: null });

      const [tvRes, binanceMap, ySparkRes, sqList] = await Promise.all([
        tvPromise,
        binancePromise,
        yahooSparkPromise,
        sqPromises,
      ]);

      const sqMap = new Map<string, number>();
      for (const s of sqList || []) {
        if (s && s.mid > 0) sqMap.set(s.id, s.mid);
      }

      const ySparkMap = new Map<
        string,
        {
          price: number;
          changePercent: number;
          prePrice: number | null;
          postPrice: number | null;
          high: number | null;
          low: number | null;
        }
      >();
      if (ySparkRes.ok && Array.isArray(ySparkRes.data?.spark?.result)) {
        for (const r of ySparkRes.data.spark.result) {
          const sym = String(r?.symbol || '');
          const meta = r?.response?.[0]?.meta;
          const px = typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : null;
          if (!sym || !px) continue;
          const prev =
            typeof meta?.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
              ? meta.chartPreviousClose
              : typeof meta?.previousClose === 'number' && meta.previousClose > 0
              ? meta.previousClose
              : px;
          const chg = prev > 0 ? ((px - prev) / prev) * 100 : 0;
          ySparkMap.set(sym, {
            price: px,
            changePercent: chg,
            prePrice: typeof meta?.preMarketPrice === 'number' && meta.preMarketPrice > 0 ? meta.preMarketPrice : null,
            postPrice: typeof meta?.postMarketPrice === 'number' && meta.postMarketPrice > 0 ? meta.postMarketPrice : null,
            high: typeof meta?.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0 ? meta.regularMarketDayHigh : null,
            low: typeof meta?.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0 ? meta.regularMarketDayLow : null,
          });
        }
      }

      if (tvRes.status === 429) {
        tvCooldownUntilMs = Date.now() + 30_000;
      }

      const tvMap = new Map<string, any[]>();
      if (tvRes.ok && tvRes.data) {
        for (const row of tvRes.data?.data || []) {
          if (row?.s && Array.isArray(row.d)) tvMap.set(row.s, row.d);
        }
      }

      for (const id of rawIds) {
        const item = universeById.get(id);
        if (!item) continue;
        const dec = item.priceDecimals ?? 2;
        const bTick =
          item.category === 'CRYPTO'
            ? resolveSafeCryptoTick(item.symbol, item.price, binanceMap)
            : null;
        const d = tvMap.get(id);

        if (bTick) {
          item.price = bTick.price;
          item.changePercent = bTick.changePercent;
          item.dayHigh = bTick.high;
          item.dayLow = bTick.low;
          quotes[id] = {
            price: item.price,
            changePercent: item.changePercent,
            extPrice: null,
            extChangePercent: null,
            extLabel: null,
            dayHigh: item.dayHigh,
            dayLow: item.dayLow,
          };
          continue;
        }

        if (!d) {
          const sqMid = sqMap.get(id);
          const ySym = nonCryptoMap.get(id);
          const yTick = ySym ? ySparkMap.get(ySym) : undefined;
          if (sqMid && sqMid > 0) {
            const p = Number(sqMid.toFixed(dec));
            const prevPx = item.price / (1 + (item.changePercent || 0) / 100);
            const chg = prevPx > 0 ? Number((((p - prevPx) / prevPx) * 100).toFixed(2)) : item.changePercent;
            item.price = p;
            item.changePercent = chg;
            quotes[id] = { price: p, changePercent: chg, extPrice: item.extPrice, extChangePercent: item.extChangePercent, extLabel: item.extLabel, dayHigh: item.dayHigh ?? null, dayLow: item.dayLow ?? null };
          } else if (yTick) {
            const p = Number(yTick.price.toFixed(dec));
            const chg = Number(yTick.changePercent.toFixed(2));
            item.price = p;
            item.changePercent = chg;
            if (yTick.high !== null) item.dayHigh = Number(yTick.high.toFixed(dec));
            if (yTick.low !== null) item.dayLow = Number(yTick.low.toFixed(dec));
            quotes[id] = { price: p, changePercent: chg, extPrice: item.extPrice, extChangePercent: item.extChangePercent, extLabel: item.extLabel, dayHigh: item.dayHigh ?? null, dayLow: item.dayLow ?? null };
          }
          continue;
        }
        const sqMid = sqMap.get(id);
        const ySym = nonCryptoMap.get(id);
        const yTick = ySym ? ySparkMap.get(ySym) : undefined;
        const tvC = typeof d[0] === 'number' && d[0] > 0 ? Number(d[0].toFixed(dec)) : item.price;
        const c = sqMid && sqMid > 0 ? Number(sqMid.toFixed(dec)) : (yTick && yTick.price > 0 && item.category !== 'GOLD' ? Number(yTick.price.toFixed(dec)) : tvC);
        const chg = typeof d[1] === 'number' ? Number(d[1].toFixed(2)) : (yTick ? Number(yTick.changePercent.toFixed(2)) : item.changePercent);
        const preP = typeof d[2] === 'number' && d[2] > 0 ? Number(d[2].toFixed(dec)) : null;
        const preC = typeof d[3] === 'number' ? Number(d[3].toFixed(2)) : null;
        const postP = typeof d[4] === 'number' && d[4] > 0 ? Number(d[4].toFixed(dec)) : null;
        const postC = typeof d[5] === 'number' ? Number(d[5].toFixed(2)) : null;
        const hi = typeof d[6] === 'number' && d[6] > 0 ? Number(d[6].toFixed(dec)) : item.dayHigh ?? null;
        const lo = typeof d[7] === 'number' && d[7] > 0 ? Number(d[7].toFixed(dec)) : item.dayLow ?? null;

        let extPrice = item.extPrice;
        let extChangePercent = item.extChangePercent;
        let extLabel = item.extLabel;
        if (item.category === 'US_STOCK' || item.category === 'US_ETF') {
          if (item.session === 'PRE_MARKET' && preP !== null) {
            extPrice = preP; extChangePercent = preC; extLabel = 'Pre-Market';
          } else if (postP !== null) {
            extPrice = postP; extChangePercent = postC; extLabel = 'After-Hours';
          } else if (preP !== null) {
            extPrice = preP; extChangePercent = preC; extLabel = 'Pre-Market';
          }
        }

        item.price = c;
        item.changePercent = chg;
        item.extPrice = extPrice;
        item.extChangePercent = extChangePercent;
        item.extLabel = extLabel;
        if (hi !== null) item.dayHigh = hi;
        if (lo !== null) item.dayLow = lo;
        quotes[id] = { price: c, changePercent: chg, extPrice, extChangePercent, extLabel, dayHigh: hi, dayLow: lo };
      }

      if (tvMap.size > 0) {
        for (const code of FX_CODES) {
          const cfg = TV_FX_MAP[code];
          const fxD = tvMap.get(cfg.ticker);
          if (fxD && typeof fxD[0] === 'number' && fxD[0] > 0) {
            const rate = Number((fxD[0] * cfg.unit).toFixed(4));
            const chg = Number((fxD[1] ?? 0).toFixed(2));
            fxUpdates[code] = { priceTHB: rate, changePercent: chg };
            if (liveFXMap?.[code]) {
              liveFXMap[code].priceTHB = rate;
              liveFXMap[code].changePercent = chg;
            }
          }
        }

        const nextPulse: MarketPulseItem[] = [];
        const setD = tvMap.get('SET:SET');
        const spyD = tvMap.get('AMEX:SPY');
        const qqqD = tvMap.get('NASDAQ:QQQ');
        const goldD = tvMap.get('OANDA:XAUUSD');
        const eurD = tvMap.get('OANDA:EURUSD');
        const usdD = tvMap.get('FX_IDC:USDTHB');
        if (setD && setD[0] > 0) nextPulse.push({ symbol: 'SET', label: 'SET Index', price: setD[0].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), changePercent: Number((setD[1] ?? 0).toFixed(2)) });
        if (spyD && spyD[0] > 0) nextPulse.push({ symbol: 'SPY', label: 'S&P 500', price: `$${spyD[0].toFixed(2)}`, changePercent: Number((spyD[1] ?? 0).toFixed(2)) });
        if (qqqD && qqqD[0] > 0) nextPulse.push({ symbol: 'QQQ', label: 'Nasdaq 100', price: `$${qqqD[0].toFixed(2)}`, changePercent: Number((qqqD[1] ?? 0).toFixed(2)) });
        if (goldD && goldD[0] > 0) nextPulse.push({ symbol: 'XAU', label: 'ทองโลก', price: `$${goldD[0].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, changePercent: Number((goldD[1] ?? 0).toFixed(2)) });
        if (eurD && eurD[0] > 0) nextPulse.push({ symbol: 'EURUSD', label: 'EUR/USD', price: eurD[0].toFixed(4), changePercent: Number((eurD[1] ?? 0).toFixed(2)) });
        if (usdD && usdD[0] > 0) nextPulse.push({ symbol: 'USD', label: 'USD/THB', price: `฿${usdD[0].toFixed(2)}`, changePercent: Number((usdD[1] ?? 0).toFixed(2)) });
        if (nextPulse.length > 0) liveMarketPulse = nextPulse;
      }

      for (const id of rawIds) {
        if (!quotes[id]) {
          const item = universeById.get(id);
          if (item) {
            quotes[id] = {
              price: item.price,
              changePercent: item.changePercent,
              extPrice: item.extPrice,
              extChangePercent: item.extChangePercent,
              extLabel: item.extLabel,
              dayHigh: item.dayHigh ?? null,
              dayLow: item.dayLow ?? null,
            };
          }
        }
      }

      marketClocks = computeMarketClocks();
      return jsonResponse({ quotes, fxUpdates, clocks: marketClocks, marketPulse: liveMarketPulse, updatedAt: new Date().toISOString() });
    }

    if (pathname === '/api/universe/live-quote') {
      const id = (parsed.searchParams.get('id') || '').trim();
      const item = universeById.get(id) || universeBySymbol.get(id);
      if (!item) return jsonResponse({ error: `Not found: ${id}` }, 404);
      const pxDec = item.priceDecimals ?? 2;

      let livePrice = item.price;
      let liveChangePct = item.changePercent;
      let preMarketPrice: number | null = null;
      let preMarketChangePct: number | null = null;
      let postMarketPrice: number | null = null;
      let postMarketChangePct: number | null = null;
      let dayHigh: number | null = item.dayHigh ?? null;
      let dayLow: number | null = item.dayLow ?? null;
      let gotFresh = false;

      const fastMode = parsed.searchParams.get('fast') === '1';

      // Anchor true daily previous close once per asset to prevent cumulative rounding drift
      let anchoredPrevClose = livePrevCloseMap.get(item.id) || 0;
      if (!anchoredPrevClose && item.price > 0) {
        anchoredPrevClose = item.price / (1 + (item.changePercent || 0) / 100);
        if (Number.isFinite(anchoredPrevClose) && anchoredPrevClose > 0) {
          livePrevCloseMap.set(item.id, anchoredPrevClose);
        }
      }

      // FAST-PATH 1: Crypto -> Cached Binance snapshot + sanity guard (zero cross-exchange jumping)
      if (item.category === 'CRYPTO') {
        const binSnap = await fetchStandaloneBinanceSnapshot();
        const safeTick = resolveSafeCryptoTick(item.symbol, item.price, binSnap);
        if (safeTick) {
          livePrice = safeTick.price;
          liveChangePct = safeTick.changePercent;
          dayHigh = safeTick.high;
          dayLow = safeTick.low;
          gotFresh = true;
        } else {
          const bSym = getSafeBinanceUsdtPair(item.symbol);
          if (bSym) {
            const bRes = await httpGetJson<any>(
              `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(bSym)}`,
              {},
              1200
            );
            if (bRes.ok && bRes.data?.lastPrice) {
              const lp = parseFloat(bRes.data.lastPrice);
              const cp = parseFloat(bRes.data.priceChangePercent);
              const hp = parseFloat(bRes.data.highPrice);
              const lwp = parseFloat(bRes.data.lowPrice);
              if (isPlausibleLiveTick(lp, item.price)) {
                livePrice = Number(lp.toFixed(pxDec));
                if (Number.isFinite(cp)) liveChangePct = Number(cp.toFixed(2));
                if (Number.isFinite(hp)) dayHigh = Number(hp.toFixed(pxDec));
                if (Number.isFinite(lwp)) dayLow = Number(lwp.toFixed(pxDec));
                gotFresh = true;
              }
            }
          }
        }
      }

      const pairRaw = item.symbol || item.id.split(':')[1] || '';
      const isSqSpot =
        (item.id === 'OANDA:XAUUSD' ||
          item.id === 'OANDA:XAGUSD' ||
          item.id === 'TVC:SILVER' ||
          item.symbol === 'XAGUSD' ||
          item.category === 'FOREX') &&
        /^[A-Z]{6}$/.test(pairRaw);

      // FAST-PATH 2: Forex & Spot Gold/Silver -> Swissquote BBO direct (~90-180ms, no waiting for Yahoo/TV!)
      if (!gotFresh && isSqSpot) {
        const sqRes = await httpGetJson<any[]>(
          `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${pairRaw.slice(
            0,
            3
          )}/${pairRaw.slice(3, 6)}?_ts=${Date.now()}`,
          {},
          950
        );
        const best = sqRes.ok ? pickTightestSwissquoteMid(sqRes.data) : null;
        if (best && best.mid > 0) {
          const mid = Number(best.mid.toFixed(pxDec));
          livePrice = mid;
          if (anchoredPrevClose > 0) {
            liveChangePct = Number((((mid - anchoredPrevClose) / anchoredPrevClose) * 100).toFixed(2));
          }
          if (dayHigh !== null && mid > dayHigh) dayHigh = mid;
          if (dayLow !== null && mid < dayLow) dayLow = mid;
          gotFresh = true;
        }
      }

      const ySym =
        item.category === 'FOREX'
          ? `${item.symbol}=X`
          : item.category === 'CRYPTO'
          ? `${item.symbol.replace(/USD$/i, '')}-USD`
          : item.category === 'GOLD'
          ? getMineralConfig(item.id)?.yahooSym || 'GC=F'
          : item.category === 'TH_STOCK' || item.category === 'TH_DR'
          ? `${item.symbol.replace('.BK', '')}.BK`
          : item.symbol.replace('.', '-');
      const yahooHost = Date.now() % 2 === 0 ? 'query1.finance.yahoo.com' : 'query2.finance.yahoo.com';

      // FAST-PATH 3 (fast=1 for Stocks/ETFs/Minerals): Race Yahoo vs TradingView — fastest wins!
      if (!gotFresh && fastMode) {
        const yFast = httpGetJson<any>(
          `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(
            ySym
          )}?range=1d&interval=1m&includePrePost=true&_ts=${Date.now()}`,
          {},
          1100
        ).then((r) => {
          const meta = r.data?.chart?.result?.[0]?.meta;
          if (!r.ok || !(meta?.regularMarketPrice > 0)) throw new Error('yahoo-empty');
          const yPx = Number(Number(meta.regularMarketPrice).toFixed(pxDec));
          const prev = Number(meta.chartPreviousClose || meta.previousClose || anchoredPrevClose || yPx);
          if (prev > 0) livePrevCloseMap.set(item.id, prev);
          return {
            price: yPx,
            changePercent: prev > 0 ? Number((((yPx - prev) / prev) * 100).toFixed(2)) : liveChangePct,
            preMarketPrice: meta?.preMarketPrice > 0 ? Number(Number(meta.preMarketPrice).toFixed(2)) : null,
            preMarketChangePct: typeof meta?.preMarketChangePercent === 'number' ? Number(meta.preMarketChangePercent.toFixed(2)) : null,
            postMarketPrice: meta?.postMarketPrice > 0 ? Number(Number(meta.postMarketPrice).toFixed(2)) : null,
            postMarketChangePct: typeof meta?.postMarketChangePercent === 'number' ? Number(meta.postMarketChangePercent.toFixed(2)) : null,
            dayHigh: meta?.regularMarketDayHigh > 0 ? Number(Number(meta.regularMarketDayHigh).toFixed(pxDec)) : dayHigh,
            dayLow: meta?.regularMarketDayLow > 0 ? Number(Number(meta.regularMarketDayLow).toFixed(pxDec)) : dayLow,
          };
        });

        const tvFast =
          Date.now() > tvCooldownUntilMs
            ? httpPostJson<any>(
                'https://scanner.tradingview.com/global/scan',
                {
                  symbols: { tickers: [item.id] },
                  columns: ['close', 'change', 'premarket_close', 'premarket_change', 'postmarket_close', 'postmarket_change', 'high', 'low'],
                },
                {},
                1000
              ).then((r) => {
                if (r.status === 429) {
                  tvCooldownUntilMs = Date.now() + 30_000;
                  throw new Error('tv-429');
                }
                const d = r.data?.data?.[0]?.d;
                if (!r.ok || !Array.isArray(d) || typeof d[0] !== 'number' || d[0] <= 0) throw new Error('tv-empty');
                return {
                  price: Number(d[0].toFixed(pxDec)),
                  changePercent: typeof d[1] === 'number' ? Number(d[1].toFixed(2)) : liveChangePct,
                  preMarketPrice: typeof d[2] === 'number' && d[2] > 0 ? Number(d[2].toFixed(pxDec)) : null,
                  preMarketChangePct: typeof d[3] === 'number' ? Number(d[3].toFixed(2)) : null,
                  postMarketPrice: typeof d[4] === 'number' && d[4] > 0 ? Number(d[4].toFixed(pxDec)) : null,
                  postMarketChangePct: typeof d[5] === 'number' ? Number(d[5].toFixed(2)) : null,
                  dayHigh: typeof d[6] === 'number' && d[6] > 0 ? Number(d[6].toFixed(pxDec)) : dayHigh,
                  dayLow: typeof d[7] === 'number' && d[7] > 0 ? Number(d[7].toFixed(pxDec)) : dayLow,
                };
              })
            : Promise.reject(new Error('tv-cooldown'));

        try {
          const winner = await new Promise<Awaited<typeof yFast>>((resolve, reject) => {
            let failures = 0;
            const racers = [yFast, tvFast];
            for (const p of racers) {
              p.then(resolve).catch(() => {
                failures += 1;
                if (failures >= racers.length) reject(new Error('all-failed'));
              });
            }
          });
          livePrice = winner.price;
          liveChangePct = winner.changePercent;
          if (winner.preMarketPrice !== null) preMarketPrice = winner.preMarketPrice;
          if (winner.preMarketChangePct !== null) preMarketChangePct = winner.preMarketChangePct;
          if (winner.postMarketPrice !== null) postMarketPrice = winner.postMarketPrice;
          if (winner.postMarketChangePct !== null) postMarketChangePct = winner.postMarketChangePct;
          if (winner.dayHigh !== null) dayHigh = winner.dayHigh;
          if (winner.dayLow !== null) dayLow = winner.dayLow;
          gotFresh = true;
        } catch {
          // fallback below
        }
      }

      if (!gotFresh) {
        const tvPromise =
          Date.now() > tvCooldownUntilMs
            ? httpPostJson<any>(
                'https://scanner.tradingview.com/global/scan',
                {
                  symbols: { tickers: [item.id] },
                  columns: ['close', 'change', 'premarket_close', 'premarket_change', 'postmarket_close', 'postmarket_change', 'high', 'low'],
                },
                {},
                1500
              )
            : Promise.resolve({ ok: false, status: 0, data: null });

        const yPromise = httpGetJson<any>(
          `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(
            ySym
          )}?range=1d&interval=1m&includePrePost=true&_ts=${Date.now()}`,
          {},
          1600
        );

        const [tvRes, yRes] = await Promise.all([tvPromise, yPromise]);

        if (tvRes.status === 429) {
          tvCooldownUntilMs = Date.now() + 30_000;
        } else if (tvRes.ok && tvRes.data) {
          const d = tvRes.data?.data?.[0]?.d;
          if (Array.isArray(d) && typeof d[0] === 'number' && d[0] > 0) {
            livePrice = Number(d[0].toFixed(pxDec));
            if (typeof d[1] === 'number') liveChangePct = Number(d[1].toFixed(2));
            if (typeof d[2] === 'number' && d[2] > 0) preMarketPrice = Number(d[2].toFixed(pxDec));
            if (typeof d[3] === 'number') preMarketChangePct = Number(d[3].toFixed(2));
            if (typeof d[4] === 'number' && d[4] > 0) postMarketPrice = Number(d[4].toFixed(pxDec));
            if (typeof d[5] === 'number') postMarketChangePct = Number(d[5].toFixed(2));
            if (typeof d[6] === 'number' && d[6] > 0) dayHigh = Number(d[6].toFixed(pxDec));
            if (typeof d[7] === 'number' && d[7] > 0) dayLow = Number(d[7].toFixed(pxDec));
            gotFresh = true;
          }
        }

        const meta = yRes.data?.chart?.result?.[0]?.meta;
        if (meta?.regularMarketPrice > 0) {
          const yPx = Number(Number(meta.regularMarketPrice).toFixed(pxDec));
          const prev = Number(meta.chartPreviousClose || meta.previousClose || anchoredPrevClose || yPx);
          if (prev > 0) livePrevCloseMap.set(item.id, prev);
          if (!gotFresh || item.category !== 'GOLD') {
            livePrice = yPx;
            if (prev > 0) liveChangePct = Number((((yPx - prev) / prev) * 100).toFixed(2));
            gotFresh = true;
          }
          if (dayHigh === null && meta?.regularMarketDayHigh > 0) dayHigh = Number(Number(meta.regularMarketDayHigh).toFixed(pxDec));
          if (dayLow === null && meta?.regularMarketDayLow > 0) dayLow = Number(Number(meta.regularMarketDayLow).toFixed(pxDec));
          if (preMarketPrice === null && meta?.preMarketPrice > 0) preMarketPrice = Number(Number(meta.preMarketPrice).toFixed(2));
          if (postMarketPrice === null && meta?.postMarketPrice > 0) postMarketPrice = Number(Number(meta.postMarketPrice).toFixed(2));
        }
      }

      item.price = livePrice;
      item.changePercent = liveChangePct;
      if (dayHigh !== null) item.dayHigh = dayHigh;
      if (dayLow !== null) item.dayLow = dayLow;

      return jsonResponse({
        price: livePrice,
        changePercent: liveChangePct,
        preMarketPrice,
        preMarketChangePct,
        postMarketPrice,
        postMarketChangePct,
        overnightPrice: null,
        overnightChangePct: null,
        dayHigh,
        dayLow,
        updatedAt: new Date().toISOString(),
      });
    }

    if (pathname === '/api/universe/detail') {
      const id = (parsed.searchParams.get('id') || '').trim();
      const item = universeById.get(id) || universeBySymbol.get(id);
      if (!item) return jsonResponse({ error: `ไม่พบสินทรัพย์ ${id}` }, 404);

      const cachedDetail = detailResponseCache.get(item.id);
      if (!force && cachedDetail && cachedDetail.expiresAt > Date.now()) {
        return jsonResponse({ ...cachedDetail.payload, item: { ...item } });
      }

      const [candles, news, holders] = await Promise.all([
        fetchAssetDailyCandles(item),
        fetchRealAssetNews(item),
        fetchRealHolders(item),
      ]);

      const [companyProfile, marketSnapshot, dividendReport] = await Promise.all([
        fetchRealCompanyProfile(item, holders, news),
        fetchRealMarketSnapshot(item, candles),
        fetchRealDividendReport(item),
      ]);

      const aiReport = runOnDeviceAIAnalyst({ item, candles, news, holders, marketSnapshot });
      const detailPayload = {
        item,
        candles,
        news,
        holders,
        companyProfile,
        aiReport,
        marketSnapshot,
        dividendReport,
      };
      detailResponseCache.set(item.id, { expiresAt: Date.now() + 45_000, payload: detailPayload });
      return jsonResponse(detailPayload);
    }

    if (pathname === '/api/universe/chart') {
      const id = (parsed.searchParams.get('id') || '').trim();
      const tf = (parsed.searchParams.get('tf') || '3M').trim().toUpperCase();
      const beforeRaw = Number(parsed.searchParams.get('before') || '0');
      const item = universeById.get(id) || universeBySymbol.get(id.toUpperCase());
      if (!item) return jsonResponse({ error: `ไม่พบสินทรัพย์ ${id}` }, 404);
      if (Number.isFinite(beforeRaw) && beforeRaw > 0) {
        const older = await fetchOlderCandlesBeforeStandalone(item, tf, Math.floor(beforeRaw));
        return jsonResponse({
          tf,
          before: Math.floor(beforeRaw),
          candles: older.candles,
          hasMore: older.hasMore,
        });
      }
      const candles = await fetchAssetCandlesForTimeframe(item, tf);
      const firstClose = candles[0]?.close || item.price || 1;
      const lastClose = candles[candles.length - 1]?.close || item.price || firstClose;
      const periodChangePct =
        firstClose > 0 ? Number((((lastClose - firstClose) / firstClose) * 100).toFixed(2)) : 0;
      const periodHigh = candles.length ? Math.max(...candles.map((c) => c.high || c.close)) : item.price;
      const periodLow = candles.length ? Math.min(...candles.map((c) => c.low || c.close)) : item.price;
      return jsonResponse({ tf, candles, periodChangePct, periodHigh, periodLow });
    }

    if (pathname === '/api/universe/translate' && method === 'POST') {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const texts: string[] = Array.isArray(body?.texts)
        ? body.texts.slice(0, 24).map((t: any) => String(t || ''))
        : [];
      const translations = await translateBatchToThai(texts);
      return jsonResponse({ translations });
    }

    if (pathname === '/api/universe/compare') {
      const rawIds = (parsed.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
      const fullHistory = parsed.searchParams.get('full') === '1';
      const resolvedItems = rawIds
        .map((id) => universeById.get(id) || universeBySymbol.get(id.toUpperCase()))
        .filter((x): x is UniverseAssetItem => Boolean(x));

      const compared = await Promise.all(
        resolvedItems.map(async (item) => {
          const cached = !fullHistory ? detailResponseCache.get(item.id) : null;
          if (cached && cached.expiresAt > Date.now()) {
            return { item: { ...item }, candles: cached.payload.candles || [], aiReport: cached.payload.aiReport || null };
          }
          const candles = fullHistory
            ? await fetchAssetCandlesForTimeframe(item, '5Y')
            : await fetchAssetDailyCandles(item);
          const aiReport = runOnDeviceAIAnalyst({
            item,
            candles,
            news: [],
            holders: {
              sourceLabel: 'Market Data',
              institutionalPct: null,
              totalHoldingsValue: null,
              totalSharesOut: null,
              gurus: [],
              topInstitutions: [],
              note: '',
            },
          });
          return { item, candles, aiReport };
        })
      );
      return jsonResponse({ items: compared });
    }

    if (pathname === '/api/universe/dca') {
      const id = (parsed.searchParams.get('id') || '').trim();
      const years = Math.min(5, Math.max(1, Number(parsed.searchParams.get('years') || 3)));
      const monthlyThb = Math.min(10_000_000, Math.max(500, Number(parsed.searchParams.get('monthlyThb') || 5000)));
      const item = universeById.get(id) || universeBySymbol.get(id.toUpperCase());
      if (!item) return jsonResponse({ error: `ไม่พบสินทรัพย์ ${id}` }, 404);

      const ySym =
        item.category === 'FOREX'
          ? `${item.symbol}=X`
          : item.category === 'CRYPTO'
          ? `${item.symbol.replace(/USD$/i, '')}-USD`
          : item.category === 'GOLD'
          ? getMineralConfig(item.id)?.yahooSym || 'GC=F'
          : item.category === 'TH_STOCK' || item.category === 'TH_DR'
          ? `${item.symbol.replace('.BK', '')}.BK`
          : item.symbol.replace('.', '-');
      const pxDec = item.priceDecimals ?? 2;
      const usdRate = liveFXMap?.USD?.priceTHB && liveFXMap.USD.priceTHB > 20 ? liveFXMap.USD.priceTHB : 34.0;
      const quoteCur = item.category === 'FOREX' ? (item.quoteCurrency || item.symbol.slice(3, 6)) : item.currency;
      const fxRate =
        quoteCur === 'THB'
          ? 1
          : quoteCur === 'USD'
          ? usdRate
          : (liveFXMap as any)?.[quoteCur]?.priceTHB || usdRate;
      const isUSD = quoteCur !== 'THB';
      const monthlyPoints: Array<{ dateStr: string; close: number }> = [];

      const yRes = await httpGetJson<any>(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?range=${years}y&interval=1mo`
      );
      if (yRes.ok && yRes.data) {
        const r0 = yRes.data?.chart?.result?.[0];
        const tsArr: number[] = r0?.timestamp || [];
        const closes: (number | null)[] = r0?.indicators?.quote?.[0]?.close || [];
        for (let i = 0; i < tsArr.length; i++) {
          const c = closes[i];
          if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
          const dt = new Date(tsArr[i] * 1000);
          const dateStr = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
          if (monthlyPoints.length > 0 && monthlyPoints[monthlyPoints.length - 1].dateStr === dateStr) {
            monthlyPoints[monthlyPoints.length - 1].close = Number(c.toFixed(pxDec));
          } else {
            monthlyPoints.push({ dateStr, close: Number(c.toFixed(pxDec)) });
          }
        }
      }

      if (monthlyPoints.length < 3) {
        const daily = await fetchAssetDailyCandles(item);
        const byMonth = new Map<string, number>();
        for (const c of daily) {
          const ym = (c.dateStr || '').slice(0, 7);
          if (ym && c.close > 0) byMonth.set(ym, c.close);
        }
        for (const [dateStr, close] of byMonth.entries()) monthlyPoints.push({ dateStr, close });
      }

      let totalInvestedTHB = 0;
      let totalShares = 0;
      let peakVal = 0;
      let maxDrawdownPct = 0;
      const series: Array<{ dateStr: string; price: number; investedTHB: number; valueTHB: number; shares: number; pnlPct: number }> = [];
      for (const pt of monthlyPoints) {
        const priceInTHB = isUSD ? pt.close * fxRate : pt.close;
        if (priceInTHB <= 0) continue;
        totalShares += monthlyThb / priceInTHB;
        totalInvestedTHB += monthlyThb;
        const valTHB = totalShares * priceInTHB;
        if (valTHB > peakVal) peakVal = valTHB;
        if (peakVal > 0) {
          const dd = ((valTHB - peakVal) / peakVal) * 100;
          if (dd < maxDrawdownPct) maxDrawdownPct = dd;
        }
        series.push({
          dateStr: pt.dateStr,
          price: pt.close,
          investedTHB: Math.round(totalInvestedTHB),
          valueTHB: Math.round(valTHB),
          shares: Number(totalShares.toFixed(6)),
          pnlPct: Number((((valTHB - totalInvestedTHB) / totalInvestedTHB) * 100).toFixed(2)),
        });
      }

      const latestPrice = item.price > 0 ? item.price : monthlyPoints[monthlyPoints.length - 1]?.close || 0;
      const latestPriceTHB = isUSD ? latestPrice * fxRate : latestPrice;
      const finalValueTHB = totalShares * latestPriceTHB;
      const totalProfitTHB = finalValueTHB - totalInvestedTHB;
      const totalReturnPct = totalInvestedTHB > 0 ? (totalProfitTHB / totalInvestedTHB) * 100 : 0;
      const avgCostNative = totalShares > 0 ? (isUSD ? totalInvestedTHB / fxRate : totalInvestedTHB) / totalShares : 0;
      const actualYears = Math.max(0.25, series.length / 12);
      const cagrPct =
        totalInvestedTHB > 0 && finalValueTHB > 0
          ? (Math.pow(finalValueTHB / totalInvestedTHB, 1 / actualYears) - 1) * 100
          : 0;

      return jsonResponse({
        item,
        years,
        monthsCount: series.length,
        monthlyThb,
        fxRate,
        totalInvestedTHB: Math.round(totalInvestedTHB),
        finalValueTHB: Math.round(finalValueTHB),
        totalProfitTHB: Math.round(totalProfitTHB),
        totalReturnPct: Number(totalReturnPct.toFixed(2)),
        cagrPct: Number(cagrPct.toFixed(2)),
        maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
        totalShares: Number(totalShares.toFixed(6)),
        avgCostNative: Number(avgCostNative.toFixed(pxDec)),
        currentPrice: latestPrice,
        series,
      });
    }

    if (pathname === '/api/universe/portfolio-health' && method === 'POST') {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const inputHoldings = Array.isArray(body.holdings) ? body.holdings : [];
      const watchlistIds: string[] = Array.isArray(body.watchlistIds) ? body.watchlistIds : [];
      const usdRate = Number(body.usdThbRate) || liveFXMap?.USD?.priceTHB || 34.0;

      const enrichedHoldings = inputHoldings.map((h: any) => {
        const u = resolveAsset(h.assetId, h.symbol);
        return {
          assetId: u?.id || h.assetId || h.symbol,
          symbol: u?.symbol || h.symbol,
          name: u?.name || h.name || h.symbol,
          currency: u?.currency || h.currency || 'USD',
          category: u?.category || 'US_STOCK',
          sector: u?.sector || null,
          valueTHB: Number(h.valueTHB) || 0,
          pnlPct: Number(h.pnlPct) || 0,
          price: u?.price ?? Number(h.price) ?? 0,
          divYield: u?.divYield ?? 0,
          rsi14: u?.signal?.rsi14 ?? 50,
          stopLoss: u?.signal?.stopLoss ?? 0,
          signalAction: u?.signal?.action ?? 'WAIT',
          nextEarningsTs: u?.nextEarningsTs ?? null,
          upcomingExDivTs: u?.upcomingExDivTs ?? null,
        };
      });

      const enrichedWatchlist = watchlistIds
        .map((wid) => resolveAsset(wid, wid))
        .filter((x): x is UniverseAssetItem => Boolean(x))
        .map((u) => ({
          id: u.id,
          symbol: u.symbol,
          name: u.name,
          divYield: u.divYield ?? 0,
          nextEarningsTs: u.nextEarningsTs ?? null,
          upcomingExDivTs: u.upcomingExDivTs ?? null,
        }));

      const report = runOnDevicePortfolioHealth({
        holdings: enrichedHoldings,
        watchlist: enrichedWatchlist,
        usdThbRate: usdRate,
      });
      return jsonResponse(report);
    }

    if (pathname === '/api/universe/economic-calendar') {
      if (econCalCache && econCalCache.expiresAt > Date.now()) {
        return jsonResponse({ events: econCalCache.events, updatedAt: new Date().toISOString() });
      }
      const [thisWk, nextWk] = await Promise.all([
        httpGetJson<any[]>('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {}, 4500),
        httpGetJson<any[]>('https://nfs.faireconomy.media/ff_calendar_nextweek.json', {}, 4500),
      ]);
      const raw = [
        ...(thisWk.ok && Array.isArray(thisWk.data) ? thisWk.data : []),
        ...(nextWk.ok && Array.isArray(nextWk.data) ? nextWk.data : []),
      ];
      const events = normalizeEconomicEvents(raw);
      if (events.length > 0) {
        econCalCache = { expiresAt: Date.now() + 15 * 60 * 1000, events };
      }
      return jsonResponse({
        events: events.length > 0 ? events : econCalCache?.events || [],
        updatedAt: new Date().toISOString(),
      });
    }

    return jsonResponse({ error: `Unknown endpoint: ${pathname}` }, 404);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Standalone engine error' }, 500);
  }
}
