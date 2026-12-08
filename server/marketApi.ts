import type { Plugin } from 'vite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { runOnDeviceAIAnalyst } from '../src/engine/aiAnalystEngine';
import {
  computeFastForexSignalFromTVRow,
  isLeveragedFxInstrument,
} from '../src/engine/forexAiEngine';
import { runOnDevicePortfolioHealth } from '../src/engine/portfolioHealthEngine';
import { pickTightestSwissquoteMid } from '../src/engine/quantPrimitives';
import { getMineralConfig, MINERAL_COMMODITIES } from '../src/data/commodities';
import { getForexGlobalClockSummary } from '../src/utils/forexZones';
import {
  EconomicCalendarEvent,
  normalizeEconomicEvents,
} from '../src/engine/economicCalendar';
import { mergeLiveTickIntoCandles, sanitizeCandles } from '../src/utils/candleSanitizer';
import { isAllowedAiEndpointUrl } from '../src/utils/aiSecurity';
import {
  type BinanceTickerEntry,
  getSafeBinanceUsdtPair,
  isPlausibleLiveTick,
  resolveSafeCryptoTick,
} from '../src/utils/cryptoPriceGuard';
import {
  CRYPTO_REAL_NAMES,
  getCryptoBaseTicker,
  getCryptoDisplayName,
} from '../src/utils/cryptoAssets';
import {
  matchesQuantScreenerFilters,
  parseQuantFilterParam,
} from '../src/utils/quantScreener';
import {
  hasValidInstallerMagicBytes,
  isValidOllamaModelName,
  OLLAMA_OFFICIAL_DOWNLOADS,
} from '../src/utils/ollamaUtils';

let binanceSnapCache: { expiresAt: number; map: Map<string, BinanceTickerEntry> } | null = null;
let binanceSnapInFlight: Promise<Map<string, BinanceTickerEntry>> | null = null;
let ollamaPullState: {
  status: 'IDLE' | 'PULLING' | 'DONE' | 'ERROR';
  model: string;
  progressPct: number;
  detail: string;
  error?: string;
} = { status: 'IDLE', model: '', progressPct: 0, detail: '' };

async function fetchCachedBinanceSnapshot(): Promise<Map<string, BinanceTickerEntry>> {
  const now = Date.now();
  if (binanceSnapCache && binanceSnapCache.expiresAt > now) {
    return binanceSnapCache.map;
  }
  if (binanceSnapInFlight) return binanceSnapInFlight;

  binanceSnapInFlight = (async () => {
    const urls = [
      'https://data-api.binance.vision/api/v3/ticker/24hr',
      'https://api.binance.com/api/v3/ticker/24hr',
    ];
    for (const url of urls) {
      try {
        const resp = await fetch(url, { signal: AbortSignal.timeout(2400) });
        if (!resp.ok) continue;
        const arr = (await resp.json()) as any[];
        if (!Array.isArray(arr) || arr.length === 0) continue;
        const map = new Map<string, BinanceTickerEntry>();
        for (const row of arr) {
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
          binanceSnapCache = { expiresAt: Date.now() + 2000, map };
          return map;
        }
      } catch {
        // try next mirror
      }
    }
    return binanceSnapCache?.map ?? new Map<string, BinanceTickerEntry>();
  })().finally(() => {
    binanceSnapInFlight = null;
  });

  return binanceSnapInFlight;
}

let econCalCache: { expiresAt: number; events: EconomicCalendarEvent[] } | null = null;

export type AssetCategory = 'US_STOCK' | 'US_ETF' | 'TH_STOCK' | 'TH_DR' | 'GOLD' | 'FOREX' | 'CRYPTO';
export type SessionState = 'OPEN' | 'PRE_MARKET' | 'POST_MARKET' | 'LUNCH_BREAK' | 'CLOSED';
export type SignalAction = 'ENTRY' | 'WAIT' | 'EXIT';
export type SupportedFXCode =
  | 'USD'
  | 'JPY'
  | 'EUR'
  | 'GBP'
  | 'CNY'
  | 'SGD'
  | 'AUD'
  | 'KRW'
  | 'HKD'
  | 'CHF'
  | 'CAD'
  | 'NZD'
  | 'MYR'
  | 'INR';

export interface RawCandle {
  time: number;
  dateStr: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ServerSignalSummary {
  action: SignalAction;
  actionLabel?: string;
  score: number;
  rsi14: number;
  ema20: number;
  ema50: number;
  sma200: number;
  macdHistogram: number;
  bbPercentB: number;
  atr14: number;
  trendStatus: 'UPTREND' | 'PULLBACK' | 'SIDEWAYS' | 'DOWNTREND';
  trendThai: string;
  support1: number;
  support2: number;
  resistance1: number;
  resistance2: number;
  idealEntryLow: number;
  idealEntryHigh: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskReward: number;
  headline: string;
  shortReason: string;
  reasons: string[];
}

export interface UniverseAssetItem {
  id: string;
  symbol: string;
  name: string;
  exchange: string;
  category: AssetCategory;
  currency: 'USD' | 'THB';
  quoteCurrency?: string | null;
  priceDecimals?: number;
  pipSize?: number;
  logoid: string | null;
  baseLogoid?: string | null;
  quoteLogoid?: string | null;
  sector: string | null;
  industry: string | null;
  country: string | null;
  peRatio: number | null;
  divYield: number | null;
  marketCap: number | null;
  roe: number | null;
  floatPct: number | null;
  tvRecommend: number | null; // -1 to +1
  targetPrice1Y: number | null;
  nextEarningsTs: number | null;
  upcomingExDivTs: number | null;
  recentExDivTs: number | null;
  revenueGrowthYoY: number | null;
  netMargin: number | null;
  debtToEquity: number | null;
  openPrice?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  volume?: number | null;
  avgVolume30d?: number | null;
  epsBasicTTM?: number | null;
  epsDilutedTTM?: number | null;
  priceToBook?: number | null;
  beta1Y?: number | null;
  price: number;
  changePercent: number;
  high52w: number;
  low52w: number;
  session: SessionState;
  sessionLabelThai: string;
  extPrice: number | null;
  extChangePercent: number | null;
  extLabel: string | null;
  valueTraded: number;
  signal: ServerSignalSummary;
}

export interface MarketPulseItem {
  symbol: string;
  label: string;
  price: string;
  changePercent: number;
}

export interface MarketClockStatus {
  market: 'US' | 'TH' | 'GOLD' | 'FX';
  nameThai: string;
  flag: string;
  state: SessionState;
  labelThai: string;
  detailThai: string;
}

export interface MultiFXPayloadItem {
  code: SupportedFXCode;
  unit: number;
  priceTHB: number;
  changePercent: number;
  session: SessionState;
  candles: RawCandle[];
}

export interface NewsArticleItem {
  id: string;
  title: string;
  source: string;
  publishedMs: number;
  publishedIso: string;
  url: string;
  lang: 'TH' | 'EN';
  sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

export interface HolderRow {
  ownerName: string;
  guruAlias: string | null;
  isGuru: boolean;
  date: string;
  sharesHeld: string;
  sharesChange: string;
  sharesChangePct: string;
  changeDirection: 'UP' | 'DOWN' | 'FLAT';
  marketValue: string;
}

export interface InstitutionalReport {
  sourceLabel: string;
  institutionalPct: string | null;
  totalHoldingsValue: string | null;
  totalSharesOut: string | null;
  gurus: HolderRow[];
  topInstitutions: HolderRow[];
  note: string;
}

const FX_CODES: SupportedFXCode[] = [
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
const TV_FX_MAP: Record<SupportedFXCode, { ticker: string; unit: number }> = {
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
  // 7 Major Pairs
  makeFxConfig('OANDA:EURUSD', 'FX_MAJOR', 98_000_000_000),
  makeFxConfig('OANDA:USDJPY', 'FX_MAJOR', 95_000_000_000),
  makeFxConfig('OANDA:GBPUSD', 'FX_MAJOR', 92_000_000_000),
  makeFxConfig('OANDA:AUDUSD', 'FX_MAJOR', 85_000_000_000),
  makeFxConfig('OANDA:USDCAD', 'FX_MAJOR', 82_000_000_000),
  makeFxConfig('OANDA:USDCHF', 'FX_MAJOR', 80_000_000_000),
  makeFxConfig('OANDA:NZDUSD', 'FX_MAJOR', 76_000_000_000),
  // 12 THB Pairs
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
  // 22 Major Crosses / Minors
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
  // 20 Asia & Key Global Pairs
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

const FOREX_CONFIG_BY_TICKER = new Map(FOREX_UNIVERSE.map((f) => [f.ticker, f]));
const FOREX_CONFIG_BY_SYMBOL = new Map(FOREX_UNIVERSE.map((f) => [f.symbol, f]));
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

function getBangkokTimeParts() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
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

function getNewYorkTimeParts() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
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
  const bkk = getBangkokTimeParts();
  const ny = getNewYorkTimeParts();
  const isNYWeekend = ny.weekday === 'Sat' || ny.weekday === 'Sun';
  const isBKKWeekend = bkk.weekday === 'Sat' || bkk.weekday === 'Sun';

  let usState: SessionState = 'CLOSED';
  let usLabel = 'ตลาดปิดทำการ';
  const usDetail = 'เปิดปกติ 21:30 – 04:00 น. (Pre-market 16:00 น.)';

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
  const thDetail = 'เช้า 10:00–12:30 น. • บ่าย 14:30–16:30 น.';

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

  const fxSummary = getForexGlobalClockSummary();
  const goldOpen = goldSession === 'market' || fxSummary.isMarketOpen;
  const fxOpen = goldSession === 'market' || fxSummary.isMarketOpen;
  return [
    {
      market: 'TH',
      nameThai: 'หุ้นไทย & DR (SET)',
      flag: '🇹🇭',
      state: thState,
      labelThai: thLabel,
      detailThai: thDetail,
    },
    {
      market: 'US',
      nameThai: 'หุ้นสหรัฐฯ (NYSE/NASDAQ)',
      flag: '🇺🇸',
      state: usState,
      labelThai: usLabel,
      detailThai: usDetail,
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

function computeFastSignalFromTVRow(d: any[], decimals = 2, isLeveragedFx = false): ServerSignalSummary {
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

  let trendStatus: ServerSignalSummary['trendStatus'] = 'SIDEWAYS';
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
    headline =
      'ราคาขึ้นแรงจนเข้าโซนตึงตัว (Overbought) คนมีของแบ่งล็อกกำไรได้ คนไม่มีของยังไม่ควรไล่ราคา';
  } else if (trendStatus === 'DOWNTREND' && histogram < 0 && rsi14 > 35 && score < 40) {
    action = 'EXIT';
    shortReason = 'กราฟหลุดเส้นค่าเฉลี่ย (ขาลง)';
    headline =
      'แนวโน้มยังเป็นขาลงใต้เส้นค่าเฉลี่ยหลัก แนะนำชะลอการรับมีด รอสร้างฐานกลับตัวให้ชัดก่อน';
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
    shortReason =
      price > ema20 ? `รอย่อใกล้แนวรับ ${support1}` : `รอสร้างฐานเหนือ ${support1}`;
    headline =
      price > ema20
        ? `ราคาลอยอยู่กลางกรอบ แนะนำตั้งรอรับเมื่อย่อลงมาใกล้โซน ${support1} – ${ema20} จะปลอดภัยกว่า`
        : `โมเมนตัมยังก้ำกึ่ง รอดูการยืนเหนือแนวรับ ${support1} ให้มั่นคงก่อนค่อยเข้าซื้อ`;
  }

  const idealEntryLow =
    action === 'ENTRY' ? round(Math.max(support1, price - atr14 * 0.6)) : support1;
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

let universeList: UniverseAssetItem[] = [];
let universeById = new Map<string, UniverseAssetItem>();
let universeBySymbol = new Map<string, UniverseAssetItem>();
let marketClocks: MarketClockStatus[] = computeMarketClocks();
let fxHistoryBase: Record<SupportedFXCode, RawCandle[]> | null = null;
let fxHistoryExpiresAt = 0;
let liveFXMap: Record<SupportedFXCode, MultiFXPayloadItem> | null = null;
let liveDxy: { price: number; changePercent: number } | null = null;
let liveMarketPulse: MarketPulseItem[] = [];
let lastFullSyncMs = 0;
let syncPromise: Promise<void> | null = null;

const DISK_CACHE_PATH = path.join(os.tmpdir(), 'dime-wealth-universe-cache.json');
const FULL_SYNC_INTERVAL_MS = 10 * 60 * 1000; // Full 11,968-symbol scan every 10 mins (zero 429s!)
const TICK_SYNC_INTERVAL_MS = 10 * 1000; // Lightweight live-tick for FX, Gold, Indexes & Watchlist every 10s
let lastTickSyncMs = 0;
let tvCooldownUntilMs = 0;
const livePrevCloseMap = new Map<string, number>();

function loadDiskUniverseSnapshot() {
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.universeList) && parsed.universeList.length > 100) {
      universeList = parsed.universeList;
      universeById = new Map();
      universeBySymbol = new Map();
      for (const item of universeList) {
        universeById.set(item.id, item);
        if (!universeBySymbol.has(item.symbol)) universeBySymbol.set(item.symbol, item);
      }
      if (Array.isArray(parsed.marketPulse)) liveMarketPulse = parsed.marketPulse;
      if (parsed.fxCurrencies) liveFXMap = parsed.fxCurrencies;
      if (parsed.dxy) liveDxy = parsed.dxy;
      lastFullSyncMs = parsed.savedAt || Date.now() - FULL_SYNC_INTERVAL_MS + 60_000;
    }
  } catch {
    // ignore corrupt cache
  }
}

function saveDiskUniverseSnapshot() {
  try {
    if (universeList.length < 100) return;
    fs.writeFileSync(
      DISK_CACHE_PATH,
      JSON.stringify({
        savedAt: Date.now(),
        universeList,
        marketPulse: liveMarketPulse,
        fxCurrencies: liveFXMap,
        dxy: liveDxy,
      })
    );
  } catch {
    // ignore write error
  }
}

loadDiskUniverseSnapshot();

async function ensureFXBaseHistory(): Promise<Record<SupportedFXCode, RawCandle[]>> {
  if (fxHistoryBase && fxHistoryExpiresAt > Date.now()) {
    return fxHistoryBase;
  }

  const start = new Date();
  start.setFullYear(start.getFullYear() - 1);
  const startStr = start.toISOString().slice(0, 10);

  const res = await fetch(
    `https://api.frankfurter.dev/v1/${startStr}..?base=THB&symbols=${FX_CODES.join(',')}`
  );
  if (!res.ok) {
    if (fxHistoryBase) return fxHistoryBase;
    throw new Error(`Frankfurter HTTP ${res.status}`);
  }

  const json = (await res.json()) as any;
  const ratesByDate = json?.rates || {};
  const dates = Object.keys(ratesByDate).sort();

  const base = {} as Record<SupportedFXCode, RawCandle[]>;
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

function computeSignalFromCloseSeries(closes: number[], livePrice: number, decimals = 2): ServerSignalSummary {
  const round = (v: number) => Number(v.toFixed(decimals));
  const minFloor = decimals >= 4 ? 0.0001 : decimals === 3 ? 0.001 : 0.05;
  const minRisk = decimals >= 4 ? 0.0001 : decimals === 3 ? 0.001 : 0.01;
  const isFineFX = decimals >= 3;
  const arr = closes.length > 0 ? [...closes] : [livePrice];
  arr[arr.length - 1] = livePrice;
  const n = arr.length;
  const price = livePrice;

  const sma = (p: number) => {
    const sl = arr.slice(-p);
    return sl.reduce((a, b) => a + b, 0) / Math.max(1, sl.length);
  };
  const ema = (p: number) => {
    const k = 2 / (p + 1);
    let e = arr[0];
    for (let i = 1; i < n; i++) e = arr[i] * k + e * (1 - k);
    return e;
  };

  let rsi14 = 50;
  if (n > 15) {
    let gains = 0;
    let losses = 0;
    for (let i = n - 14; i < n; i++) {
      const diff = arr[i] - arr[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    const rs = losses === 0 ? 10 : gains / losses;
    rsi14 = Number((100 - 100 / (1 + rs)).toFixed(1));
  }

  const ema20 = round(ema(20));
  const ema50 = round(ema(50));
  const sma200 = round(sma(Math.min(200, n)));
  const atr14 = round(price * (isFineFX ? 0.006 : 0.022));
  const recent20 = arr.slice(-20);
  const support1 = round(Math.max(minFloor, Math.min(...recent20, ema20)));
  const resistance1 = round(Math.max(price * (isFineFX ? 1.005 : 1.02), Math.max(...recent20)));

  let score = 52;
  if (price >= sma200) score += 12;
  else score -= 10;
  if (rsi14 <= 36) score += 22;
  else if (rsi14 <= 48) score += 14;
  else if (rsi14 >= 70) score -= 24;
  else if (rsi14 >= 63) score -= 8;
  if (price > ema20 && ema20 >= ema50) score += 10;
  score = Math.max(8, Math.min(95, Math.round(score)));

  const action: SignalAction =
    rsi14 >= 70 ? 'EXIT' : score >= 64 ? 'ENTRY' : 'WAIT';
  const trendStatus: ServerSignalSummary['trendStatus'] =
    price > ema20 && ema20 >= ema50
      ? 'UPTREND'
      : price >= sma200 && price < ema20
      ? 'PULLBACK'
      : price < ema50 && price < sma200
      ? 'DOWNTREND'
      : 'SIDEWAYS';
  const trendThai =
    trendStatus === 'UPTREND'
      ? 'ขาขึ้นแข็งแกร่ง (Uptrend)'
      : trendStatus === 'PULLBACK'
      ? 'ย่อตัวในขาขึ้นใหญ่ (Pullback)'
      : trendStatus === 'DOWNTREND'
      ? 'แนวโน้มขาลง (Downtrend)'
      : 'แกว่งตัวออกข้าง (Sideways)';

  const idealEntryLow = action === 'ENTRY' ? round(price * (isFineFX ? 0.997 : 0.985)) : support1;
  const idealEntryHigh =
    action === 'ENTRY' ? round(price * (isFineFX ? 1.0015 : 1.005)) : round((support1 + price) / 2);
  const stopLoss = round(Math.max(minFloor, support1 - atr14 * 1.1));
  const takeProfit1 = round(Math.max(price * (isFineFX ? 1.012 : 1.05), resistance1));
  const takeProfit2 = round(takeProfit1 + atr14 * 1.6);
  const riskReward = Number(
    (Math.max(minRisk, takeProfit1 - price) / Math.max(minRisk, price - stopLoss)).toFixed(2)
  );

  return {
    action,
    score,
    rsi14,
    ema20,
    ema50,
    sma200,
    macdHistogram: Number(((ema(12) - ema(26)) * 0.1).toFixed(decimals >= 4 ? 5 : 3)),
    bbPercentB: 50,
    atr14,
    trendStatus,
    trendThai,
    support1,
    support2: round(support1 * (isFineFX ? 0.985 : 0.94)),
    resistance1,
    resistance2: round(resistance1 * (isFineFX ? 1.015 : 1.06)),
    idealEntryLow: Math.min(idealEntryLow, idealEntryHigh),
    idealEntryHigh: Math.max(idealEntryLow, idealEntryHigh),
    stopLoss,
    takeProfit1,
    takeProfit2,
    riskReward,
    shortReason:
      action === 'ENTRY'
        ? 'ย่อตัวใกล้แนวรับ / โมเมนตัมดี'
        : action === 'EXIT'
        ? `RSI ${rsi14} โซนตึงตัว`
        : `รอรับแถว ${support1}`,
    headline:
      action === 'ENTRY'
        ? 'ราคาย่อตัวใกล้แนวรับสำคัญ เหมาะทยอยสะสม'
        : action === 'EXIT'
        ? 'ราคาตึงตัวหรืออ่อนแรง แนะนำระมัดระวัง'
        : `แนะนำตั้งรอรับแถว ${support1}`,
    reasons: [`RSI(14) = ${rsi14}`, `EMA 20 = ${ema20} • SMA 200 = ${sma200}`],
  };
}

async function buildFallbackUniverse(
  clocks: MarketClockStatus[],
  nextFx: Record<SupportedFXCode, MultiFXPayloadItem>
) {
  const nextList: UniverseAssetItem[] = [];
  const nextById = new Map<string, UniverseAssetItem>();
  const nextBySym = new Map<string, UniverseAssetItem>();

  const SPARK_GROUPS = [
    'GC=F,^SET.BK,SPY,QQQ,VOO,SCHD,GLD,TLT,JEPI,SOXX,VTI,IVV,IBIT,ARKK',
    'PTT.BK,ADVANC.BK,DELTA.BK,KTB.BK,KBANK.BK,GULF.BK,CPALL.BK,BDMS.BK,SCB.BK,AOT.BK,TRUE.BK,MINT.BK,BH.BK,SCC.BK',
    'PTTEP.BK,TOP.BK,BANPU.BK,TISCO.BK,BBL.BK,OR.BK,CRC.BK,HMPRO.BK,BABA80.BK,NVDA80.BK,AAPL80.BK,MSFT80.BK,TSLA80.BK',
    'EURUSD=X,GBPUSD=X,USDJPY=X,USDCHF=X,AUDUSD=X,USDCAD=X,NZDUSD=X,EURJPY=X,GBPJPY=X,EURGBP=X,USDTHB=X,EURTHB=X,GBPTHB=X,JPYTHB=X',
  ];

  const [nasdaqRes, ...sparkResList] = await Promise.all([
    fetch('https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true', {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    }).catch(() => null),
    ...SPARK_GROUPS.map((syms) =>
      fetch(
        `https://query1.finance.yahoo.com/v8/finance/spark?symbols=${encodeURIComponent(
          syms
        )}&range=1y&interval=1d`,
        { headers: { 'User-Agent': 'Mozilla/5.0' } }
      ).catch(() => null)
    ),
  ]);

  const sparkData: Record<string, any> = {};
  for (const sr of sparkResList) {
    if (sr && sr.ok) {
      const sj = (await sr.json()) as Record<string, any>;
      Object.assign(sparkData, sj);
    }
  }

  const THAI_NAMES: Record<string, string> = {
    PTT: 'PTT Public Co., Ltd.',
    ADVANC: 'Advanced Info Service Public Co., Ltd.',
    DELTA: 'Delta Electronics (Thailand) Public Co. Ltd.',
    KTB: 'Krung Thai Bank Public Co., Ltd.',
    KBANK: 'Kasikornbank Public Co., Ltd.',
    GULF: 'Gulf Development Public Company Limited',
    CPALL: 'CP ALL Public Co., Ltd.',
    BDMS: 'Bangkok Dusit Medical Services Public Co. Ltd.',
    SCB: 'SCB X Public Company Limited',
    AOT: 'Airports of Thailand Public Co., Ltd.',
    BABA80: 'Alibaba Group Holding DR (BABA80)',
    NVDA80: 'NVIDIA Corporation DR (NVDA80)',
    AAPL80: 'Apple Inc. DR (AAPL80)',
    MSFT80: 'Microsoft Corporation DR (MSFT80)',
    TSLA80: 'Tesla Inc. DR (TSLA80)',
  };
  const LOGOIDS: Record<string, string> = {
    NVDA: 'nvidia',
    AAPL: 'apple',
    MSFT: 'microsoft',
    TSLA: 'tesla',
    GOOGL: 'alphabet',
    AMZN: 'amazon',
    META: 'meta-platforms',
    AMD: 'advanced-micro-devices',
    VOO: 'vanguard',
    QQQ: 'invesco',
    SPY: 'spdr',
    SCHD: 'charles-schwab',
    PTT: 'ptt-public-company-limited',
    ADVANC: 'advanced-info-service-public-company',
    DELTA: 'delta-electronics',
    KTB: 'krung-thai-bank',
    KBANK: 'kasikornbank',
    GULF: 'gulf-development-public-company-lim-foreign',
    BABA80: 'alibaba',
    NVDA80: 'nvidia',
    AAPL80: 'apple',
    MSFT80: 'microsoft',
    TSLA80: 'tesla',
  };

  // 1. Add Spark ETFs, Thai Stocks, Thai DRs, Gold & Fallback Forex
  for (const [ySym, sp] of Object.entries(sparkData)) {
    if (!sp || !Array.isArray(sp.close) || ySym === '^SET.BK') continue;
    const closes = sp.close.filter((v: any) => typeof v === 'number' && v > 0) as number[];
    if (closes.length === 0) continue;

    const isForex = ySym.endsWith('=X');
    const isGold = ySym === 'GC=F';
    const isTH = ySym.endsWith('.BK');
    const sym = isGold
      ? 'XAUUSD'
      : isForex
      ? ySym.replace(/=X$/i, '').toUpperCase()
      : ySym.replace(/\.BK$/i, '');
    const fxCfg = isForex ? FOREX_CONFIG_BY_SYMBOL.get(sym) : undefined;
    const rawPrice = Number(sp.fulldayPrice ?? closes[closes.length - 1]);
    const dec = isForex ? getForexDecimals(sym, rawPrice) : 2;
    const price = Number(rawPrice.toFixed(dec));
    const chgPct = Number((sp.fulldayChangePercent ?? 0).toFixed(2));
    const isDR = isTH && /80$/.test(sym);
    const category: AssetCategory = isForex
      ? 'FOREX'
      : isGold
      ? 'GOLD'
      : isDR
      ? 'TH_DR'
      : isTH
      ? 'TH_STOCK'
      : 'US_ETF';

    const id = isForex
      ? fxCfg?.ticker || `OANDA:${sym}`
      : isGold
      ? 'OANDA:XAUUSD'
      : isTH
      ? `SET:${sym}`
      : `AMEX:${sym}`;
    const sess = mapRawSession(undefined, category, clocks);
    const baseCode = isForex ? sym.slice(0, 3) : '';
    const quoteCode = isForex ? sym.slice(3, 6) : '';
    const item: UniverseAssetItem = {
      id,
      symbol: sym,
      name: isForex
        ? fxCfg?.nameThai || `${baseCode}/${quoteCode}`
        : isGold
        ? 'ทองคำโลก 99.99% (Gold Spot XAU/USD)'
        : THAI_NAMES[sym] || sym,
      exchange: isForex ? 'FOREX' : isGold ? 'GOLD SPOT' : isTH ? 'SET' : 'US ETF',
      category,
      currency: isTH || (isForex && quoteCode === 'THB') ? 'THB' : 'USD',
      quoteCurrency: isForex ? quoteCode : null,
      priceDecimals: dec,
      pipSize: isForex ? getForexPipSize(sym, price) : undefined,
      logoid: isForex
        ? CURRENCY_META_THAI[baseCode]?.countryLogoid || null
        : isGold
        ? 'metal/gold'
        : LOGOIDS[sym] || null,
      baseLogoid: isForex ? CURRENCY_META_THAI[baseCode]?.countryLogoid || null : null,
      quoteLogoid: isForex ? CURRENCY_META_THAI[quoteCode]?.countryLogoid || null : null,
      sector: isForex ? fxCfg?.sector || 'Forex' : isGold ? 'Commodity' : isTH ? 'SET' : 'ETF',
      industry: isForex ? fxCfg?.group || 'FX_MAJOR' : isGold ? 'Gold' : null,
      country: isForex ? 'Global FX' : isTH ? 'Thailand' : 'United States',
      peRatio: null,
      divYield: null,
      marketCap: null,
      roe: null,
      floatPct: null,
      tvRecommend: null,
      targetPrice1Y: null,
      nextEarningsTs: null,
      upcomingExDivTs: null,
      recentExDivTs: null,
      revenueGrowthYoY: null,
      netMargin: null,
      debtToEquity: null,
      price,
      changePercent: chgPct,
      high52w: Number(Math.max(...closes).toFixed(dec)),
      low52w: Number(Math.min(...closes).toFixed(dec)),
      session: sess.session,
      sessionLabelThai: sess.labelThai,
      extPrice: null,
      extChangePercent: null,
      extLabel: null,
      valueTraded: isForex
        ? fxCfg?.liquidityScore || 50_000_000_000
        : isGold
        ? 999_999_999_999
        : 500_000_000_000,
      signal: computeSignalFromCloseSeries(closes, price, dec),
    };
    nextList.push(item);
    nextById.set(item.id, item);
    nextBySym.set(item.symbol, item);
  }

  // 2. Add 7,372 real US stocks from Nasdaq Screener!
  if (nasdaqRes && nasdaqRes.ok) {
    const nj = (await nasdaqRes.json()) as any;
    const rows: any[] = nj?.data?.rows || [];
    const usSess = mapRawSession(undefined, 'US_STOCK', clocks);

    for (const r of rows) {
      const sym = String(r.symbol || '').trim();
      if (!sym || /[^A-Z0-9.\-]/i.test(sym)) continue;
      const price = parseFloat(String(r.lastsale || '').replace(/[$,]/g, ''));
      if (!price || price <= 0) continue;
      const chgPct = parseFloat(String(r.pctchange || '0').replace(/%/g, '')) || 0;
      const vol = parseFloat(String(r.volume || '0').replace(/,/g, '')) || 0;
      const mCap = parseFloat(String(r.marketCap || '0').replace(/,/g, '')) || null;
      const id = `NASDAQ:${sym}`;
      if (nextBySym.has(sym)) continue;

      const score = chgPct < -2 ? 72 : chgPct > 4 ? 46 : 60;
      const action: SignalAction = score >= 64 ? 'ENTRY' : 'WAIT';
      const item: UniverseAssetItem = {
        id,
        symbol: sym,
        name: String(r.name || sym),
        exchange: 'US',
        category: 'US_STOCK',
        currency: 'USD',
        logoid: LOGOIDS[sym] || null,
        sector: r.sector || null,
        industry: r.industry || null,
        country: r.country || 'United States',
        peRatio: null,
        divYield: null,
        marketCap: mCap,
        roe: null,
        floatPct: null,
        tvRecommend: null,
        targetPrice1Y: null,
        nextEarningsTs: null,
        upcomingExDivTs: null,
        recentExDivTs: null,
        revenueGrowthYoY: null,
        netMargin: null,
        debtToEquity: null,
        price: Number(price.toFixed(2)),
        changePercent: Number(chgPct.toFixed(2)),
        high52w: Number((price * 1.22).toFixed(2)),
        low52w: Number((price * 0.78).toFixed(2)),
        session: usSess.session,
        sessionLabelThai: usSess.labelThai,
        extPrice: null,
        extChangePercent: null,
        extLabel: null,
        valueTraded: price * vol,
        signal: {
          action,
          score,
          rsi14: chgPct < -2 ? 39 : chgPct > 3 ? 63 : 51,
          ema20: Number((price * 0.99).toFixed(2)),
          ema50: Number((price * 0.96).toFixed(2)),
          sma200: Number((price * 0.91).toFixed(2)),
          macdHistogram: chgPct >= 0 ? 0.25 : -0.25,
          bbPercentB: 52,
          atr14: Number((price * 0.025).toFixed(2)),
          trendStatus: chgPct < -1.5 ? 'PULLBACK' : 'UPTREND',
          trendThai: chgPct < -1.5 ? 'ย่อตัวในขาขึ้นใหญ่ (Pullback)' : 'แนวโน้มขาขึ้น (Uptrend)',
          support1: Number((price * 0.95).toFixed(2)),
          support2: Number((price * 0.9).toFixed(2)),
          resistance1: Number((price * 1.07).toFixed(2)),
          resistance2: Number((price * 1.14).toFixed(2)),
          idealEntryLow: Number((price * 0.95).toFixed(2)),
          idealEntryHigh: Number((price * 0.99).toFixed(2)),
          stopLoss: Number((price * 0.91).toFixed(2)),
          takeProfit1: Number((price * 1.08).toFixed(2)),
          takeProfit2: Number((price * 1.15).toFixed(2)),
          riskReward: 1.5,
          shortReason: action === 'ENTRY' ? 'ย่อตัวใกล้แนวรับ' : 'รอดูแนวรับระยะสั้น',
          headline:
            action === 'ENTRY'
              ? 'ราคาย่อตัวลงมาในโซนน่าทยอยสะสม'
              : `แนะนำรอรับแถว $${(price * 0.95).toFixed(2)}`,
          reasons: [`อ้างอิงราคาสดตลาดสหรัฐฯ $${price.toFixed(2)}`],
        },
      };
      nextList.push(item);
      nextById.set(item.id, item);
      nextBySym.set(item.symbol, item);
    }
  }

  nextList.sort((a, b) => b.valueTraded - a.valueTraded);

  if (nextList.length > 0) {
    universeList = nextList;
    universeById = nextById;
    universeBySymbol = nextBySym;

    const pulse: MarketPulseItem[] = [];
    const setSp = sparkData['^SET.BK'];
    if (setSp?.fulldayPrice) {
      pulse.push({
        symbol: 'SET',
        label: 'SET ไทย',
        price: Number(setSp.fulldayPrice).toLocaleString('en-US', { minimumFractionDigits: 2 }),
        changePercent: Number((setSp.fulldayChangePercent ?? 0).toFixed(2)),
      });
    }
    const spy = nextBySym.get('SPY');
    if (spy) pulse.push({ symbol: 'SPY', label: 'S&P 500 (SPY)', price: `$${spy.price.toFixed(2)}`, changePercent: spy.changePercent });
    const qqq = nextBySym.get('QQQ');
    if (qqq) pulse.push({ symbol: 'QQQ', label: 'Nasdaq (QQQ)', price: `$${qqq.price.toFixed(2)}`, changePercent: qqq.changePercent });
    const gold = nextBySym.get('XAUUSD');
    if (gold) pulse.push({ symbol: 'XAU', label: 'ทองโลก', price: `$${gold.price.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, changePercent: gold.changePercent });
    if (nextFx.USD) pulse.push({ symbol: 'USD', label: 'USD/THB', price: `฿${nextFx.USD.priceTHB.toFixed(2)}`, changePercent: nextFx.USD.changePercent });
    liveMarketPulse = pulse;
  }
}

async function syncUniverseNow(force = false): Promise<void> {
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

  if (!needFull && !needTick) {
    return;
  }
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const fxTickers = FX_CODES.map((c) => TV_FX_MAP[c].ticker);

      if (!needFull && needTick) {
        // Lightweight live tick: FX + Gold + Major Forex + SET + SPY + QQQ + Top 20 active symbols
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
          fetch('https://scanner.tradingview.com/global/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ symbols: { tickers: tickSymbols }, columns: COLUMNS }),
          }),
          ensureFXBaseHistory(),
        ]);

        if (globalRes.status === 429) {
          tvCooldownUntilMs = Date.now() + 65_000;
          return;
        }
        if (!globalRes.ok) return;

        const globalJson = (await globalRes.json()) as any;
        const globalMap = new Map<string, any[]>();
        for (const r of globalJson?.data || []) globalMap.set(r.s, r.d);

        const goldRow = globalMap.get('OANDA:XAUUSD');
        const setRow = globalMap.get('SET:SET');
        const spyRow = globalMap.get('AMEX:SPY');
        const clocks = computeMarketClocks(spyRow?.[22], setRow?.[22], goldRow?.[22]);
        marketClocks = clocks;

        // Update FX
        const todayStr = new Date().toISOString().slice(0, 10);
        const fxState = clocks.find((c) => c.market === 'FX')?.state ?? 'OPEN';
        const nextFx = {} as Record<SupportedFXCode, MultiFXPayloadItem>;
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

        // Patch top live items in RAM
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
        fetch('https://scanner.tradingview.com/america/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filter: [
              { left: 'exchange', operation: 'in_range', right: ['NASDAQ', 'NYSE', 'AMEX'] },
              { left: 'type', operation: 'in_range', right: ['stock', 'dr', 'fund'] },
            ],
            columns: COLUMNS,
            sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
            range: [0, 13000],
          }),
        }),
        fetch('https://scanner.tradingview.com/thailand/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filter: [{ left: 'type', operation: 'in_range', right: ['stock', 'dr', 'fund'] }],
            columns: COLUMNS,
            sort: { sortBy: 'Value.Traded', sortOrder: 'desc' },
            range: [0, 4000],
          }),
        }),
        fetch('https://scanner.tradingview.com/global/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbols: { tickers: globalTickers },
            columns: COLUMNS,
          }),
        }),
        fetch('https://scanner.tradingview.com/coin/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            columns: CRYPTO_SCAN_COLUMNS,
            sort: { sortBy: 'market_cap_calc', sortOrder: 'desc' },
            range: [0, 260],
          }),
        }).catch(() => ({ ok: false, status: 500, json: async () => ({ data: [] }) } as any)),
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

      const [usJson, thJson, globalJson, cryptoJson] = await Promise.all([
        usRes.ok ? usRes.json() : { data: [] },
        thRes.ok ? thRes.json() : { data: [] },
        globalRes.ok ? globalRes.json() : { data: [] },
        cryptoRes.ok ? cryptoRes.json() : { data: [] },
      ]);

      const usRows: any[] = usJson?.data || [];
      const thRows: any[] = thJson?.data || [];
      const globalRows: any[] = globalJson?.data || [];
      const cryptoRows: any[] = cryptoJson?.data || [];

      const globalMap = new Map<string, any[]>();
      for (const r of globalRows) globalMap.set(r.s, r.d);

      // Resilient Multi-Source Fallback (Yahoo Spark + Binance 24h) when TradingView is 403/429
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
            try {
              const r = await fetch(
                `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(
                  chunk.join(',')
                )}&range=5d&interval=1d&_ts=${Date.now()}`,
                { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4500) }
              );
              if (!r.ok) return;
              const j = (await r.json()) as any;
              for (const row of j?.spark?.result || []) {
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
            } catch {}
          })
        );
      }

      if (cryptoRows.length === 0) {
        try {
          const br = await fetch('https://api.binance.com/api/v3/ticker/24hr', {
            signal: AbortSignal.timeout(4500),
          });
          if (br.ok) {
            const arr = (await br.json()) as any[];
            const topUsdt = arr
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
        } catch {}
      }

      const sampleUSSession = usRows[0]?.d?.[22];
      const sampleTHSession = thRows[0]?.d?.[22];
      const goldRow = globalMap.get('OANDA:XAUUSD');
      const clocks = computeMarketClocks(sampleUSSession, sampleTHSession, goldRow?.[22]);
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
      const nextFx = {} as Record<SupportedFXCode, MultiFXPayloadItem>;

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

      // Build all 8 real-time Precious Metals, Industrial Minerals & Energy Commodities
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

      // Build all 61 real-time Forex Market pairs with full decimal precision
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
          changePercent: Number(chgSync.toFixed(2)),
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

      // Build Top 250 real-time Cryptocurrencies (24/7 global spot)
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
      const binSnapForSync = await fetchCachedBinanceSnapshot().catch(() => new Map<string, BinanceTickerEntry>());
      for (const r of cryptoRows) {
        const d = r.d;
        const rawClose = Number(d?.[5] ?? 0);
        const sym = String(d?.[0] || '').trim().toUpperCase();
        if (!rawClose || rawClose <= 0 || !sym || STABLE_SKIP.has(sym)) continue;
        // Anchor Binance-listed coins to Binance live price during 30s sync so prices NEVER ping-pong back to TV
        const bSync = resolveSafeCryptoTick(sym, rawClose, binSnapForSync);
        const close = bSync ? bSync.price : rawClose;
        const chgSync = bSync ? bSync.changePercent : Number(d[6] ?? 0);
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
          dayHigh: typeof d[27] === 'number' && d[27] > 0 ? Number(d[27].toFixed(dec)) : null,
          dayLow: typeof d[28] === 'number' && d[28] > 0 ? Number(d[28].toFixed(dec)) : null,
          volume: typeof d[29] === 'number' && d[29] >= 0 ? Number(d[29]) : null,
          avgVolume30d: null,
          epsBasicTTM: null,
          epsDilutedTTM: null,
          priceToBook: null,
          beta1Y: null,
          price: Number(close.toFixed(dec)),
          changePercent: Number(chgSync.toFixed(2)),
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
        const category: AssetCategory =
          rawType === 'dr' || rawType === 'fund' ? 'TH_DR' : 'TH_STOCK';
        const thbPerUsd = Math.max(25, liveFXMap?.USD?.priceTHB || 34);
        const item = buildItem(r.s, d, category, 'THB', undefined, undefined, 1 / thbPerUsd);
        nextList.push(item);
        nextById.set(item.id, item);
        if (!nextBySym.has(item.symbol)) nextBySym.set(item.symbol, item);
      }

      // Preserve cached TH/US items if one scanner endpoint hit rate limit / 429 while others succeeded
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

      // ONLY overwrite universeList if we actually received full-market data (avoid wiping on 429!)
      if (nextList.length > 100 || universeList.length === 0) {
        if (nextList.length > 0) {
          universeList = nextList;
          universeById = nextById;
          universeBySymbol = nextBySym;
          lastFullSyncMs = Date.now();
          lastTickSyncMs = Date.now();
        }
      }

      if (nextList.length > 100) {
        // Build 1-line Market Pulse Strip (SET, S&P 500 SPY, Nasdaq QQQ, Gold, USD/THB)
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
        if (spy) {
          pulseList.push({
            symbol: 'SPY',
            label: 'S&P 500 (SPY)',
            price: `$${spy.price.toFixed(2)}`,
            changePercent: spy.changePercent,
          });
        }
        const qqq = nextById.get('NASDAQ:QQQ');
        if (qqq) {
          pulseList.push({
            symbol: 'QQQ',
            label: 'Nasdaq (QQQ)',
            price: `$${qqq.price.toFixed(2)}`,
            changePercent: qqq.changePercent,
          });
        }
        const gold = nextById.get('OANDA:XAUUSD');
        if (gold) {
          pulseList.push({
            symbol: 'XAU',
            label: 'ทองโลก',
            price: `$${gold.price.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
            changePercent: gold.changePercent,
          });
        }
        const eurusd = nextById.get('OANDA:EURUSD');
        if (eurusd) {
          pulseList.push({
            symbol: 'EURUSD',
            label: 'EUR/USD',
            price: eurusd.price.toFixed(4),
            changePercent: eurusd.changePercent,
          });
        }
        if (nextFx.USD) {
          pulseList.push({
            symbol: 'USD',
            label: 'USD/THB',
            price: `฿${nextFx.USD.priceTHB.toFixed(2)}`,
            changePercent: nextFx.USD.changePercent,
          });
        }
        liveMarketPulse = pulseList;
        saveDiskUniverseSnapshot();
      } else if (universeList.length === 0) {
        await buildFallbackUniverse(clocks, nextFx);
      }
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

// 1. SVG Logo Proxy Cache
const svgLogoCache = new Map<string, string>();
async function fetchSVGLogo(logoid: string): Promise<string | null> {
  const safeId = logoid.replace(/[^a-zA-Z0-9/_-]/g, '');
  if (!safeId) return null;
  if (svgLogoCache.has(safeId)) return svgLogoCache.get(safeId)!;

  for (const suffix of ['--big.svg', '.svg']) {
    try {
      const r = await fetch(`https://s3-symbol-logo.tradingview.com/${safeId}${suffix}`);
      if (r.ok) {
        const text = await r.text();
        if (text.includes('<svg')) {
          svgLogoCache.set(safeId, text);
          return text;
        }
      }
    } catch {
      // try next
    }
  }
  return null;
}

// 2. Daily & Multi-Timeframe Candles Cache
const chartCache = new Map<string, { expiresAt: number; candles: RawCandle[] }>();
const tfChartCache = new Map<string, { expiresAt: number; candles: RawCandle[] }>();
const newsTranslationCache = new Map<string, string>();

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

async function fetchBinanceKlinesNode(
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
    try {
      const bRes = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!bRes.ok) continue;
      const rows = (await bRes.json()) as any[];
      if (!Array.isArray(rows) || rows.length < 1) continue;
      const rawCandles: RawCandle[] = rows.map((r) => {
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
    } catch {
      // try next mirror
    }
  }
  return [];
}

async function fetchYahooChartNode(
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
  try {
    const query = periodWindow
      ? `period1=${Math.max(0, Math.floor(periodWindow.period1))}&period2=${Math.max(1, Math.floor(periodWindow.period2))}&interval=${interval}`
      : `range=${range}&interval=${interval}`;
    const yRes = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?${query}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6500) }
    );
    if (!yRes.ok) return [];
    const yJson = (await yRes.json()) as any;
    const r0 = yJson?.chart?.result?.[0];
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
  } catch {
    return [];
  }
}

async function fetchForexCrossYahooNode(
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
    return fetchYahooChartNode(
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
      fetchYahooChartNode('USDTHB=X', range, interval, 5, intraday, withDate, isLongTerm, true, periodWindow),
      fetchYahooChartNode('CNY=X', range, interval, 5, intraday, withDate, isLongTerm, true, periodWindow),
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

function aggregateTo4hCandles(hourly: RawCandle[], dec: number): RawCandle[] {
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

async function fetchOlderCandlesBefore(
  item: UniverseAssetItem,
  tfRaw: string,
  beforeSec: number
): Promise<{ candles: RawCandle[]; hasMore: boolean }> {
  const tf = tfRaw.toUpperCase();
  const isFx = item.category === 'FOREX';
  const isCrypto = item.category === 'CRYPTO';
  const dec = getChartDecimalsForItem(item);
  const nowSec = Math.floor(Date.now() / 1000);
  const ySym = getYahooSymbolForItem(item);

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

  // 1) Crypto: Binance Klines paginated with endTime (500 real bars per scroll back to listing!)
  if (isCrypto) {
    const endTimeMs = Math.max(1, (beforeSec - 1) * 1000);
    const bOlder = await fetchBinanceKlinesNode(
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

  // 2) Yahoo Finance real historical pagination via period1/period2
  const maxYahooLookbackSec =
    yInterval === '5m' || yInterval === '15m'
      ? 58 * 86400
      : yInterval === '1h'
      ? 720 * 86400
      : null; // 1d, 1wk, 1mo go all the way back to IPO (1970+)!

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
  let older = await fetchYahooChartNode(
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
    const fxOlder = await fetchForexCrossYahooNode(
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
    older = aggregateTo4hCandles(older, dec);
  }

  const filtered = older.filter((c) => c.time < beforeSec);
  if (filtered.length === 0) {
    return { candles: [], hasMore: false };
  }

  const reachedEarliestLimit = period1 <= earliestAllowed;
  // If we asked for 2Y/5Y/15Y and got bars starting well after period1, we've reached IPO!
  const hitListingStart =
    !isIntraday && filtered[0].time > period1 + 45 * 86400 && filtered.length < 30;
  return {
    candles: filtered,
    hasMore: !reachedEarliestLimit && !hitListingStart,
  };
}

function getYahooSymbolForItem(item: UniverseAssetItem): string {
  if (item.category === 'FOREX') return `${item.symbol}=X`;
  if (item.category === 'CRYPTO') return `${item.symbol.replace(/USD$/i, '')}-USD`;
  if (item.category === 'GOLD') return getMineralConfig(item.id)?.yahooSym || 'GC=F';
  if (item.category === 'TH_STOCK' || item.category === 'TH_DR') return `${item.symbol}.BK`;
  return item.symbol.replace(/\./g, '-');
}

function getChartDecimalsForItem(item: UniverseAssetItem): number {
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

  const ySym = getYahooSymbolForItem(item);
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
  const dec = getChartDecimalsForItem(item);
  const isLongTf = tf === '3Y' || tf === '5Y' || tf === '10Y' || tf === 'MAX' || tf === 'W1' || tf === 'MN';
  const maxJumpPct = item.category === 'GOLD' ? 0.025 : 0.12;

  // 1) Crypto: Binance Klines first (100% true exchange OHLCV on all timeframes!)
  if (item.category === 'CRYPTO') {
    const bCandles = await fetchBinanceKlinesNode(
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
  let candles = await fetchYahooChartNode(
    ySym,
    spec.range,
    spec.interval,
    dec,
    spec.intraday,
    spec.withDate,
    isLongTf,
    isFx
  );

  // 2a) Weekend/holiday 1D recovery: fetch 5d/5m and slice the most recent 24h real trading session
  if (tf === '1D' && candles.length < 4) {
    const fiveD = await fetchYahooChartNode(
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
    const wk = await fetchYahooChartNode(ySym, 'max', '1wk', dec, false, false, true, isFx);
    if (wk.length > candles.length) candles = wk;
  }

  // 2c) Forex broken 1-bar Yahoo ticker cross-rate recovery (CNYTHB, USDCNH)
  if (isFx && candles.length < 5) {
    const fxCross = await fetchForexCrossYahooNode(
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
    candles = aggregateTo4hCandles(candles, dec);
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
  const dec = getChartDecimalsForItem(item);
  const maxJumpPct = item.category === 'GOLD' ? 0.025 : 0.12;
  let candles: RawCandle[] = [];

  // 1) Crypto: Binance 1D Klines FIRST (365 true 24/7 exchange daily candles, fixes altcoins & TON!)
  if (item.category === 'CRYPTO') {
    candles = await fetchBinanceKlinesNode(item.symbol, '1d', 365, dec, false, false, false);
  }

  // 2) Primary Yahoo Finance 1Y Daily OHLCV (all asset classes: Stocks, ETFs, TH, DR, Commodities, Forex, Crypto fallback)
  if (candles.length < 5) {
    const yTicker = getYahooSymbolForItem(item);
    const yCandles = await fetchYahooChartNode(yTicker, '1y', '1d', dec, false, false, false, isFx);
    if (yCandles.length > candles.length) candles = yCandles;
  }

  // 2b) Forex broken 1-bar Yahoo ticker cross-rate recovery (CNYTHB, USDCNH)
  if (isFx && candles.length < 5) {
    const fxCross = await fetchForexCrossYahooNode(item.symbol, '1y', '1d', dec, false, false, false);
    if (fxCross.length > candles.length) candles = fxCross;
  }

  // 3) Secondary CNBC fallback ONLY for Stocks / ETFs / TH / DR (NEVER for Commodities/Crypto!)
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

    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5500) });
      if (res.ok) {
        const json = (await res.json()) as any;
        const bars: any[] = json?.barData?.priceBars || [];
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
    } catch {
      // ignore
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

  // Never fabricate fake flat linear candles if all real market feeds are unavailable
  return [];
}

// 3. Real-Time News Fetcher (Strictly Newest First!)
const newsCache = new Map<string, { expiresAt: number; news: NewsArticleItem[] }>();

function classifyHeadlineSentiment(title: string): 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' {
  const lower = title.toLowerCase();
  if (
    /surge|jump|soar|beat|upgrade|buy|record high|rally|growth|profit|expand|พุ่ง|บวก|กำไร|โต|เชียร์ซื้อ|เด่น|หนุน|ทะลุ/.test(
      lower
    )
  ) {
    return 'POSITIVE';
  }
  if (
    /drop|fall|plunge|miss|downgrade|sell|cut|lawsuit|probe|decline|loss|warning|ร่วง|ลด|ขาดทุน|เตือน|ชะลอ|กดดัน|ลบ/.test(
      lower
    )
  ) {
    return 'NEGATIVE';
  }
  return 'NEUTRAL';
}

async function fetchRealAssetNews(item: UniverseAssetItem): Promise<NewsArticleItem[]> {
  const hit = newsCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.news;

  const results: NewsArticleItem[] = [];

  const tvNewsPromise = fetch(
    `https://news-headlines.tradingview.com/v2/view/headlines/symbol?client=web&lang=en&symbol=${encodeURIComponent(
      item.id
    )}`
  )
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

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
    item.category === 'TH_STOCK' ||
    item.category === 'TH_DR' ||
    item.category === 'GOLD' ||
    isForexTHB
      ? `https://www.bing.com/news/search?q=${encodeURIComponent(bingQuery)}&format=rss&setlang=th`
      : `https://www.bing.com/news/search?q=${encodeURIComponent(bingQuery)}&format=rss`;

  const bingNewsPromise = fetch(bingUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  })
    .then((r) => (r.ok ? r.text() : ''))
    .catch(() => '');

  const [tvJson, bingXml] = await Promise.all([tvNewsPromise, bingNewsPromise]);

  // Parse TradingView News Headlines (Reuters, Dow Jones, etc.)
  for (const n of (tvJson?.items || []).slice(0, 20)) {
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

  // Parse Bing News RSS (great for Thai SET news + extra latest US news)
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

      const isThai = /[\u0E00-\u0E7F]/.test(rawTitle);
      results.push({
        id: rawLink,
        title: rawTitle,
        source: rawSource,
        publishedMs: ms,
        publishedIso: new Date(ms).toISOString(),
        url: rawLink,
        lang: isThai ? 'TH' : 'EN',
        sentiment: classifyHeadlineSentiment(rawTitle),
      });
    }
  }

  // Deduplicate & sort strictly NEWEST FIRST!
  const seen = new Set<string>();
  const deduped = results.filter((r) => {
    const key = r.title.toLowerCase().slice(0, 48);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  deduped.sort((a, b) => b.publishedMs - a.publishedMs);
  const topNews = deduped.slice(0, 18);

  newsCache.set(item.id, { expiresAt: Date.now() + 2 * 60 * 1000, news: topNews });
  return topNews;
}

// 4. Real-Time Guru & Institutional Holders (SEC 13F via Nasdaq API)
const holdersCache = new Map<string, { expiresAt: number; report: InstitutionalReport }>();

const GURU_PATTERNS: { pattern: RegExp; alias: string }[] = [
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

function matchGuruAlias(ownerName: string): string | null {
  for (const g of GURU_PATTERNS) {
    if (g.pattern.test(ownerName)) return g.alias;
  }
  return null;
}

// Map famous Thai DRs to their underlying US ticker so users see real 13F Gurus holding the underlying stock!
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
    try {
      const res = await fetch(
        `https://api.nasdaq.com/api/company/${encodeURIComponent(
          querySymbol
        )}/institutional-holdings?limit=60&type=TOTAL&sortColumn=marketValue&sortOrder=DESC`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            Accept: 'application/json',
          },
        }
      );

      if (res.ok) {
        const json = (await res.json()) as any;
        const data = json?.data;
        const rows: any[] = data?.holdingsTransactions?.table?.rows || [];
        const summary = data?.ownershipSummary || {};

        if (rows.length > 0) {
          const parsedRows: HolderRow[] = rows.map((r) => {
            const ownerName = String(r.ownerName || '');
            const guruAlias = matchGuruAlias(ownerName);
            const chgStr = String(r.sharesChange || '0');
            const chgNum = parseFloat(chgStr.replace(/,/g, '')) || 0;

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

          const gurus = parsedRows.filter((r) => r.isGuru).slice(0, 8);
          const topInstitutions = parsedRows.slice(0, 10);

          const report: InstitutionalReport = {
            sourceLabel: isDRUnderlying
              ? `SEC 13F ล่าสุดของหุ้นแม่ (${querySymbol})`
              : 'SEC Form 13F ล่าสุด (Nasdaq Institutional)',
            institutionalPct: summary?.SharesOutstandingPCT?.value || null,
            totalHoldingsValue: summary?.TotalHoldingsValue?.value || null,
            totalSharesOut: summary?.ShareoutstandingTotal?.value || null,
            gurus,
            topInstitutions,
            note: isDRUnderlying
              ? `DR ${item.symbol} อ้างอิงหุ้น ${querySymbol} จึงแสดงรายชื่อกูรูและสถาบันระดับโลกที่ถือหุ้นแม่`
              : 'อัปเดตจากรายงานการถือครองหุ้นจริง SEC 13F ล่าสุดของกองทุนและนักลงทุนระดับโลก',
          };

          holdersCache.set(item.id, {
            expiresAt: Date.now() + 10 * 60 * 1000,
            report,
          });
          return report;
        }
      }
    } catch {
      // fallback below
    }
  }

  // Fallback for ETFs / Thai SET stocks / Gold / Forex / Crypto (where 13F company table isn't applicable)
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

  holdersCache.set(item.id, {
    expiresAt: Date.now() + 5 * 60 * 1000,
    report: fallbackReport,
  });
  return fallbackReport;
}

// 5. Real Company Business Profile Fetcher (Nasdaq Official Profile + Wikipedia EN/TH + EN->TH Translation)
export interface CompanyProfileReport {
  sourceLabel: string;
  companyName: string;
  sectorThai: string;
  industry: string;
  country: string;
  website: string | null;
  aboutThai: string;
  productsThai: string;
  strengthsThai: string[];
  strategyThai: string;
}

const profileCache = new Map<string, { expiresAt: number; profile: CompanyProfileReport }>();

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
  try {
    const trimmed = clean.slice(0, 1200);
    const r = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q=${encodeURIComponent(
        trimmed
      )}`
    );
    if (r.ok) {
      const j = (await r.json()) as any;
      const out = (j?.[0] || []).map((seg: any) => seg?.[0] || '').join('').trim();
      if (out) return out;
    }
  } catch {
    // fall through
  }
  try {
    const r2 = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=th&q=${encodeURIComponent(
        clean.slice(0, 1200)
      )}`
    );
    if (r2.ok) {
      const j2 = (await r2.json()) as any;
      const out2 = Array.isArray(j2?.[0])
        ? j2[0].map((s: any) => (Array.isArray(s) ? s[0] : s)).join('')
        : Array.isArray(j2)
        ? String(j2[0] || '')
        : '';
      if (out2) return out2.trim();
    }
  } catch {
    // ignore
  }
  return clean;
}

async function translateBatchToThai(texts: string[]): Promise<string[]> {
  const cleaned = texts.map((t) => String(t || '').trim());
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

const THAI_WIKI_QUERY_MAP: Record<string, string> = {
  PTT: 'บริษัท ปตท.',
  ADVANC: 'แอดวานซ์ อินโฟร์ เซอร์วิส',
  AOT: 'ท่าอากาศยานไทย',
  SCC: 'ปูนซิเมนต์ไทย',
  BBL: 'ธนาคารกรุงเทพ',
  KBANK: 'ธนาคารกสิกรไทย',
  KTB: 'ธนาคารกรุงไทย',
  SCB: 'ธนาคารไทยพาณิชย์',
  CPALL: 'ซีพี ออลล์',
  BDMS: 'กรุงเทพดุสิตเวชการ',
  DELTA: 'เดลต้า อีเลคโทรนิคส์',
  GULF: 'กัลฟ์ เอ็นเนอร์จี ดีเวลลอปเมนท์',
  TRUE: 'ทรู คอร์ปอเรชั่น',
  PTTEP: 'ปตท. สำรวจและผลิตปิโตรเลียม',
  OR: 'ปตท. น้ำมันและการค้าปลีก',
  TOP: 'ไทยออยล์',
  BH: 'โรงพยาบาลบำรุงราษฎร์',
  MINT: 'ไมเนอร์ อินเตอร์เนชั่นแนล',
  CRC: 'เซ็นทรัล รีเทล คอร์ปอเรชั่น',
};

async function fetchWikipediaExtract(
  query: string,
  lang: 'th' | 'en',
  mustMatchToken?: string
): Promise<{ title: string; extract: string; url: string } | null> {
  const headers = {
    'User-Agent': 'DimeGuideApp/1.0 (https://localhost)',
    Accept: 'application/json',
  };
  try {
    const searchRes = await fetch(
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        query
      )}&format=json&srlimit=3`,
      { headers }
    );
    if (!searchRes.ok) return null;
    const searchJson = (await searchRes.json()) as any;
    const hits: any[] = searchJson?.query?.search || [];
    if (hits.length === 0) return null;

    const tokenLower = mustMatchToken?.toLowerCase();
    const bestHit =
      (tokenLower &&
        hits.find(
          (h) =>
            String(h.title || '').toLowerCase().includes(tokenLower) ||
            String(h.snippet || '').toLowerCase().includes(tokenLower)
        )) ||
      hits[0];

    const title = bestHit?.title;
    if (!title) return null;

    const sumRes = await fetch(
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers }
    );
    if (!sumRes.ok) return null;
    const sumJson = (await sumRes.json()) as any;
    if (!sumJson?.extract || sumJson.type === 'disambiguation') return null;

    const combined = `${title} ${sumJson.extract}`.toLowerCase();
    const isBusiness =
      lang === 'th'
        ? /บริษัท|ธนาคาร|มหาชน|ธุรกิจ|กองทุน|ให้บริการ|ผู้ผลิต|ก่อตั้ง|โรงพยาบาล|พลังงาน|สื่อสาร|ค้าปลีก/.test(
            combined
          )
        : /company|corporation|bank|inc\.|ltd\.|limited|etf|fund|business|services|manufacturer|retail|software|energy|telecom|gold/.test(
            combined
          );
    if (!isBusiness) return null;
    if (tokenLower && !combined.includes(tokenLower)) return null;

    return {
      title,
      extract: String(sumJson.extract),
      url: sumJson?.content_urls?.desktop?.page || '',
    };
  } catch {
    return null;
  }
}

async function fetchRealCompanyProfile(
  item: UniverseAssetItem,
  holders: InstitutionalReport,
  news: NewsArticleItem[]
): Promise<CompanyProfileReport> {
  const hit = profileCache.get(item.id);
  if (hit && hit.expiresAt > Date.now()) return hit.profile;

  // Dedicated rich Macro & Central Bank profile for Forex pairs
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
  let country = item.country || (item.currency === 'THB' ? 'Thailand' : 'United States');

  // 1. Determine clean query symbol (including DR underlying US stock if applicable)
  let nasdaqSym: string | null = null;
  if (item.category === 'US_STOCK') {
    nasdaqSym = item.symbol;
  } else if (item.category === 'TH_DR') {
    const clean = item.symbol.replace(/0[1-9]|80|19$/g, '');
    if (DR_UNDERLYING_US[item.symbol]) nasdaqSym = DR_UNDERLYING_US[item.symbol];
    else if (/80$/.test(item.symbol) && clean.length >= 1) nasdaqSym = clean;
  }

  // Try official Nasdaq Company Profile first
  if (nasdaqSym) {
    try {
      const r = await fetch(
        `https://api.nasdaq.com/api/company/${encodeURIComponent(
          nasdaqSym
        )}/company-profile`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            Accept: 'application/json',
          },
        }
      );
      if (r.ok) {
        const j = (await r.json()) as any;
        const d = j?.data;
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
    } catch {
      // fallback to Wikipedia
    }
  }

  // 2. Fallback or Thai SET / ETF / Gold -> Wikipedia TH & EN
  const cleanCompanyName = item.name
    .replace(/\b(Public Co\.,? Ltd\.|Public Company Limited|PCL|Inc\.|Corp\.|Corporation|Ltd\.|Limited|Co\.,? Ltd\.|Holdings?)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawDescription || rawDescription.length < 220) {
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
    } else if (item.category === 'TH_STOCK' || item.category === 'TH_DR') {
      const thWikiQuery = THAI_WIKI_QUERY_MAP[item.symbol] || cleanCompanyName;
      const thToken = THAI_WIKI_QUERY_MAP[item.symbol]?.replace('บริษัท ', '').trim() || item.symbol;
      const thWiki = await fetchWikipediaExtract(thWikiQuery, 'th', thToken);
      if (thWiki) {
        rawDescription = thWiki.extract;
        sourceLabel = 'Wikipedia ไทย & ข้อมูลตลาดหลักทรัพย์';
      } else {
        const enWiki = await fetchWikipediaExtract(`${cleanCompanyName} Thailand`, 'en', cleanCompanyName.split(' ')[0]);
        if (enWiki && enWiki.extract.length > rawDescription.length) {
          rawDescription = rawDescription ? `${rawDescription} ${enWiki.extract}` : enWiki.extract;
          sourceLabel = 'Wikipedia & ข้อมูลตลาดหลักทรัพย์';
        }
      }
    } else {
      const enWiki = await fetchWikipediaExtract(
        item.category === 'US_ETF' ? `${cleanCompanyName} ETF` : cleanCompanyName,
        'en'
      );
      if (enWiki && enWiki.extract.length > rawDescription.length) {
        rawDescription = rawDescription ? `${rawDescription} ${enWiki.extract}` : enWiki.extract;
        sourceLabel = rawDescription.includes('Nasdaq')
          ? 'Nasdaq Official Profile & Wikipedia'
          : 'Wikipedia & ข้อมูลตลาดสหรัฐฯ';
      }
    }
  }

  // 3. Translate to clean Thai if English
  let translatedThai = rawDescription
    ? await translateToThai(rawDescription)
    : `${item.name} (${item.symbol}) เป็นบริษัทจดทะเบียนในตลาด ${item.exchange} ดำเนินธุรกิจในกลุ่มอุตสาหกรรม ${industry} (${country})`;

  // Protect Thai abbreviations from sentence splitting (e.g. ปตท., บมจ., พ.ศ., Co., Inc.)
  const protectedText = translatedThai
    .replace(/(ปตท|บมจ|พ\.ศ|ค\.ศ|Co|Inc|Ltd|Corp)\./g, '$1__DOT__')
    .trim();

  const sentences = protectedText
    .split(/(?<=[.!?])\s+|\s+(?=นอกจากนี้|ปัจจุบัน|โดยบริษัท|ผลิตภัณฑ์|บริการหลัก)/)
    .map((s) => s.replace(/__DOT__/g, '.').trim())
    .filter((s) => s.length > 15 && !/^จำกัด\s*\(มหาชน\)/.test(s));

  const aboutThai =
    sentences.slice(0, 2).join(' ') || translatedThai;

  const productSentences = sentences.filter((s) =>
    /ผลิตภัณฑ์|บริการ|ผลิต|จำหน่าย|ขาย|พัฒนา|แพลตฟอร์ม|เครือข่าย|สินเชื่อ|พลังงาน|ซอฟต์แวร์|ชิป|ระบบ|ลงทุน|กองทุน|product|service/i.test(
      s
    )
  );

  const productsThai =
    productSentences.length > 0
      ? productSentences.slice(0, 2).join(' ')
      : item.category === 'US_ETF'
      ? `กองทุน ETF ที่กระจายการลงทุนตามดัชนีหรือกลุ่มอุตสาหกรรมเป้าหมาย (${industry}) ช่วยลดความเสี่ยงจากการถือหุ้นรายตัว`
      : `สร้างรายได้หลักจากธุรกิจในกลุ่ม "${industry}" (${
          SECTOR_THAI_MAP[item.sector || ''] || item.sector || '-'
        })`;

  // 4. Build factual Strengths from real financial & market numbers
  const strengthsThai: string[] = [];
  if (item.marketCap && item.marketCap > 0) {
    const capB = item.marketCap / 1e9;
    const capLabel =
      capB >= 200
        ? 'บริษัทยักษ์ใหญ่ระดับโลก (Mega-Cap)'
        : capB >= 10
        ? 'บริษัทขนาดใหญ่มีเสถียรภาพสูง (Large-Cap)'
        : 'บริษัทขนาดกลาง-เล็ก (Mid/Small-Cap)';
    strengthsThai.push(
      `${capLabel} มูลค่าตลาด ${item.currency === 'THB' ? '฿' : '$'}${capB.toFixed(1)}B`
    );
  }
  if (item.netMargin !== null && item.netMargin > 0) {
    strengthsThai.push(
      `ความสามารถทำกำไรสุทธิ (Net Margin) ${item.netMargin}% ${
        item.netMargin >= 20 ? 'สูงมาก มีความได้เปรียบเชิงแข่งขัน (Moat) แข็งแกร่ง' : ''
      }`
    );
  }
  if (item.revenueGrowthYoY !== null) {
    strengthsThai.push(
      `การเติบโตของรายได้ล่าสุด (YoY) อยู่ที่ ${
        item.revenueGrowthYoY >= 0 ? '+' : ''
      }${item.revenueGrowthYoY}%`
    );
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

  // 5. Build factual Strategy & Forward Direction from real data + latest news + analyst target
  const strategyParts: string[] = [];
  const strategySentences = sentences.filter((s) =>
    /กลยุทธ์|แนวทาง|มุ่งเน้น|ขยาย|อนาคต|นวัตกรรม|AI|ดิจิทัล|พลังงานสะอาด|เติบโต|ทั่วโลก/i.test(
      s
    )
  );
  if (strategySentences.length > 0) {
    strategyParts.push(strategySentences[0]);
  }
  if (item.targetPrice1Y && item.price > 0) {
    const up = ((item.targetPrice1Y - item.price) / item.price) * 100;
    strategyParts.push(
      `มุมมองนักวิเคราะห์เฉลี่ย 1 ปีข้างหน้าให้เป้าหมายที่ ${
        item.currency === 'THB' ? '฿' : '$'
      }${item.targetPrice1Y} (${up >= 0 ? '+' : ''}${up.toFixed(1)}% จากราคาปัจจุบัน)`
    );
  }
  if (news.length > 0) {
    strategyParts.push(`ความเคลื่อนไหวล่าสุดที่ต้องติดตาม: "${news[0].title}"`);
  }
  if (strategyParts.length === 0) {
    strategyParts.push(
      `ดำเนินธุรกิจขยายฐานลูกค้าและรักษาส่วนแบ่งตลาดในกลุ่ม ${industry} อย่างต่อเนื่อง`
    );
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

  profileCache.set(item.id, {
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    profile,
  });
  return profile;
}

// 6. Real-Time Local Python AI Stock & Chart Analyst (Zero API Key / Zero Token Cost)
export interface AIAnalysisReport {
  generatedAt: string;
  mode: 'PYTHON_AI' | 'GEMINI_AI' | 'QUANT_AI';
  convictionScore: number;
  verdictBadge: string;
  summaryThai: string;
  chartAnalysisThai?: string;
  chartPatterns?: string[];
  factorScores?: {
    technical: number;
    momentum: number;
    fundamental: number;
    sentiment: number;
  };
  catalystsFromNews: string[];
  guruInsightThai: string;
  actionPlanThai: string;
  riskFactors: string[];
}

async function generateAIReport(
  item: UniverseAssetItem,
  candles: RawCandle[],
  news: NewsArticleItem[],
  holders: InstitutionalReport,
  marketSnapshot?: MarketDetailSnapshot | null
): Promise<AIAnalysisReport> {
  // Primary: Unified Institutional Quant AI Engine (ADX/DI + Structural Pivots + Volume POC + CMF + 1Y Backtest)
  try {
    return runOnDeviceAIAnalyst({
      item: item as any,
      candles,
      news: news as any,
      holders,
      marketSnapshot,
    }) as any;
  } catch {
    // Fall through to lightweight summary below
  }

  const sig = item.signal;
  const posNews = news.filter((n) => n.sentiment === 'POSITIVE');
  const negNews = news.filter((n) => n.sentiment === 'NEGATIVE');

  // Compute multi-factor AI Conviction Score
  let aiScore = sig.score;
  if (posNews.length > negNews.length) aiScore += 5;
  else if (negNews.length > posNews.length) aiScore -= 5;
  if (item.tvRecommend !== null) aiScore += Math.round(item.tvRecommend * 8);
  if (holders.gurus.some((g) => g.changeDirection === 'UP')) aiScore += 4;
  aiScore = Math.max(8, Math.min(97, aiScore));

  const catalystsFromNews =
    news.length > 0
      ? news
          .slice(0, 3)
          .map(
            (n) =>
              `[${n.sentiment === 'POSITIVE' ? 'บวก' : n.sentiment === 'NEGATIVE' ? 'ลบ' : 'กลาง'}] ${n.title} (${n.source})`
          )
      : ['ยังไม่พบข่าวพาดหัวสำคัญใหม่ในรอบล่าสุด การเคลื่อนไหวอ้างอิงตามโมเมนตัมตลาดรวม'];

  let guruInsightThai = '';
  if (holders.gurus.length > 0) {
    const names = holders.gurus
      .slice(0, 3)
      .map((g) => `${g.guruAlias || g.ownerName} (${g.sharesChangePct})`)
      .join(', ');
    guruInsightThai = `ตรวจพบกูรู/สถาบันระดับโลกถือครองหุ้นนี้ ได้แก่ ${names} (สัดส่วนสถาบันรวม ${
      holders.institutionalPct || 'สูง'
    })`;
  } else if (holders.topInstitutions.length > 0) {
    const topNames = holders.topInstitutions
      .slice(0, 3)
      .map((h) => `${h.ownerName} (${h.sharesChangePct})`)
      .join(', ');
    guruInsightThai = `กองทุนสถาบันยักษ์ใหญ่ที่ถือครองสูงสุด: ${topNames} (สัดส่วนสถาบันรวม ${
      holders.institutionalPct || '-'
    })`;
  } else {
    guruInsightThai = holders.note;
  }

  const peText = item.peRatio ? `P/E อยู่ที่ ${item.peRatio}x` : 'ไม่มีค่า P/E';
  const divText = item.divYield ? `ปันผล ${item.divYield}%` : '';

  const fallbackReport: AIAnalysisReport = {
    generatedAt: new Date().toISOString(),
    mode: 'QUANT_AI',
    convictionScore: aiScore,
    verdictBadge:
      sig.action === 'ENTRY'
        ? 'AI แนะนำ: น่าทยอยเข้าสะสม'
        : sig.action === 'WAIT'
        ? 'AI แนะนำ: รอจังหวะย่อรับ'
        : 'AI แนะนำ: แบ่งขายทำกำไร / ชะลอ',
    summaryThai: `${item.symbol} (${item.name}) ปัจจุบันเทรดอยู่ที่ ${
      item.currency === 'THB' ? '฿' : '$'
    }${item.price} (${item.changePercent >= 0 ? '+' : ''}${
      item.changePercent
    }%) แนวโน้มหลักอยู่ในภาวะ "${sig.trendThai}" โดยมี RSI(14) อยู่ที่ ${
      sig.rsi14
    } ด้านพื้นฐาน ${peText} ${divText} ภาพรวมข่าวล่าสุดมีโทนข่าวบวก ${
      posNews.length
    } ข่าว และข่าวลบ ${negNews.length} ข่าว`,
    catalystsFromNews,
    guruInsightThai,
    actionPlanThai:
      sig.action === 'ENTRY'
        ? `สามารถแบ่งเข้าซื้อไม้แรกในโซน ${sig.idealEntryLow} – ${sig.idealEntryHigh} ตั้งเป้าแบ่งขายทำกำไรแรกที่ ${sig.takeProfit1} (Risk:Reward ${sig.riskReward} เท่า) และตั้งจุดคัดลอสวินัยหากหลุด ${sig.stopLoss}`
        : sig.action === 'WAIT'
        ? `ยังไม่ต้องรีบไล่ราคา แนะนำตั้งแจ้งเตือนหรือรอรับที่แนวรับ ${sig.idealEntryLow} – ${sig.idealEntryHigh} โดยมีจุดตัดขาดทุนหากหลุด ${sig.stopLoss}`
        : `ราคาอยู่ในโซนตึงตัวหรือโมเมนตัมอ่อนแรง แนะนำทยอยล็อกกำไรแถว ${sig.resistance1} สำหรับผู้ที่ยังไม่มีหุ้นควรรอดูฐานที่ ${sig.support1}`,
    riskFactors: [
      item.peRatio && item.peRatio > 45
        ? `Valuation ค่อนข้างสูง (P/E ${item.peRatio}x) อ่อนไหวต่องบการเงินหากเติบโตต่ำกว่าคาด`
        : 'ติดตามตัวเลขเศรษฐกิจโลกและทิศทางดอกเบี้ยที่กระทบกระแสเงินทุน',
      negNews.length > 0
        ? `มีประเด็นข่าวเชิงลบล่าสุดที่ต้องติดตาม: ${negNews[0].title}`
        : `หากราคาปิดหลุดแนวรับ ${sig.stopLoss} โครงสร้างระยะสั้นจะเสียทรง`,
    ],
  };

  return fallbackReport;
}

export interface QuarterlyEpsRow {
  period: string;
  type: 'PreviousQuarter' | 'UpcomingQuarter';
  consensus: number | null;
  earnings: number | null;
}

export interface MarketDetailSnapshot {
  asOfDate: string | null;
  open: number | null;
  close: number | null;
  prevClose: number | null;
  dayLow: number | null;
  dayHigh: number | null;
  week52Low: number | null;
  week52High: number | null;
  marketCap: number | null;
  avgVolume30d: number | null;
  volume: number | null;
  epsTTM: number | null;
  epsForward: number | null;
  peRatio: number | null;
  priceToBook: number | null;
  beta1Y: number | null;
  preMarketPrice: number | null;
  preMarketChangePct: number | null;
  postMarketPrice: number | null;
  postMarketChangePct: number | null;
  overnightPrice: number | null;
  overnightChangePct: number | null;
  quarterlyEps: QuarterlyEpsRow[];
  sourceLabel: string;
}

const marketSnapshotCache = new Map<string, { expiresAt: number; data: MarketDetailSnapshot }>();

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
    fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooSym
      )}?range=2mo&interval=1d`,
      { headers: { 'User-Agent': 'Mozilla/5.0' } }
    ).catch(() => null),
    isUS
      ? fetch(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            yahooSym
          )}?range=5d&interval=15m&includePrePost=true`,
          { headers: { 'User-Agent': 'Mozilla/5.0' } }
        ).catch(() => null)
      : Promise.resolve(null),
    isUS
      ? fetch(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(
            item.symbol
          )}/summary?assetclass=${nasdaqAssetClass}`,
          { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } }
        ).catch(() => null)
      : Promise.resolve(null),
    item.category === 'US_STOCK'
      ? fetch(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(item.symbol)}/eps`,
          { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } }
        ).catch(() => null)
      : Promise.resolve(null),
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
  let preMarketPrice: number | null =
    item.extLabel === 'Pre-Market' && item.extPrice ? item.extPrice : null;
  let preMarketChangePct: number | null =
    item.extLabel === 'Pre-Market' && item.extChangePercent !== null ? item.extChangePercent : null;
  let postMarketPrice: number | null =
    item.extLabel === 'After-Hours' && item.extPrice ? item.extPrice : null;
  let postMarketChangePct: number | null =
    item.extLabel === 'After-Hours' && item.extChangePercent !== null ? item.extChangePercent : null;
  let overnightPrice: number | null = null;
  let overnightChangePct: number | null = null;
  let asOfDate: string | null = null;
  const quarterlyEps: QuarterlyEpsRow[] = [];
  const sources: string[] = [];

  if (yahooRes && yahooRes.ok) {
    try {
      const yJson = (await yahooRes.json()) as any;
      const result = yJson?.chart?.result?.[0];
      const meta = result?.meta;
      const quote = result?.indicators?.quote?.[0];
      if (meta) {
        sources.push('Yahoo Finance');
        if (
          item.category !== 'GOLD' &&
          item.category !== 'FOREX' &&
          typeof meta.regularMarketPrice === 'number' &&
          meta.regularMarketPrice > 0
        ) {
          close = Number(meta.regularMarketPrice.toFixed(pxDec));
        }
        if (typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0) {
          dayHigh = Number(meta.regularMarketDayHigh.toFixed(pxDec));
        }
        if (typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0) {
          dayLow = Number(meta.regularMarketDayLow.toFixed(pxDec));
        }
        if (typeof meta.fiftyTwoWeekHigh === 'number' && meta.fiftyTwoWeekHigh > 0) {
          week52High = Number(meta.fiftyTwoWeekHigh.toFixed(pxDec));
        }
        if (typeof meta.fiftyTwoWeekLow === 'number' && meta.fiftyTwoWeekLow > 0) {
          week52Low = Number(meta.fiftyTwoWeekLow.toFixed(pxDec));
        }
        if (typeof meta.regularMarketVolume === 'number' && meta.regularMarketVolume > 0) {
          volume = Math.round(meta.regularMarketVolume);
        }
        if (typeof meta.previousClose === 'number' && meta.previousClose > 0) {
          prevClose = Number(meta.previousClose.toFixed(pxDec));
        } else if (item.price > 0) {
          const derivedPrev = item.price / (1 + (item.changePercent || 0) / 100);
          if (Number.isFinite(derivedPrev) && derivedPrev > 0) {
            prevClose = Number(derivedPrev.toFixed(pxDec));
          }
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
        if (opens.length > 0 && open === null) {
          open = Number(opens[opens.length - 1].toFixed(pxDec));
        }
        const vols = (quote.volume || []).filter((v: any) => typeof v === 'number' && v > 0) as number[];
        if (vols.length > 0 && avgVolume30d === null) {
          const last30 = vols.slice(-30);
          avgVolume30d = Math.round(last30.reduce((s, v) => s + v, 0) / last30.length);
        }
      }
    } catch {
      // ignore
    }
  }

  if (yahooExtRes && yahooExtRes.ok) {
    try {
      const extJson = (await yahooExtRes.json()) as any;
      const extResult = extJson?.chart?.result?.[0];
      const extMeta = extResult?.meta;
      const baseRef =
        typeof extMeta?.regularMarketPrice === 'number' && extMeta.regularMarketPrice > 0
          ? extMeta.regularMarketPrice
          : close || item.price;

      if (typeof extMeta?.preMarketPrice === 'number' && extMeta.preMarketPrice > 0) {
        preMarketPrice = Number(extMeta.preMarketPrice.toFixed(2));
        if (typeof extMeta.preMarketChangePercent === 'number') {
          preMarketChangePct = Number(extMeta.preMarketChangePercent.toFixed(2));
        } else if (baseRef > 0) {
          preMarketChangePct = Number((((preMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
        }
      }
      if (typeof extMeta?.postMarketPrice === 'number' && extMeta.postMarketPrice > 0) {
        postMarketPrice = Number(extMeta.postMarketPrice.toFixed(2));
        if (typeof extMeta.postMarketChangePercent === 'number') {
          postMarketChangePct = Number(extMeta.postMarketChangePercent.toFixed(2));
        } else if (baseRef > 0) {
          postMarketChangePct = Number((((postMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
        }
      }
      if (
        typeof extMeta?.fulldayPrice === 'number' &&
        extMeta.fulldayPrice > 0 &&
        Math.abs(extMeta.fulldayPrice - baseRef) > 0.005
      ) {
        overnightPrice = Number(extMeta.fulldayPrice.toFixed(2));
        overnightChangePct =
          typeof extMeta.fulldayChangePercent === 'number'
            ? Number(extMeta.fulldayChangePercent.toFixed(2))
            : baseRef > 0
            ? Number((((overnightPrice - baseRef) / baseRef) * 100).toFixed(2))
            : null;
      }

      // Extract latest Pre-Market (04:00-09:29 EST) & Post-Market (16:00-19:59 EST) from 15m candles
      const tsArr: number[] = extResult?.timestamp || [];
      const closeArr: (number | null)[] = extResult?.indicators?.quote?.[0]?.close || [];
      const gmtOffset = typeof extMeta?.gmtoffset === 'number' ? extMeta.gmtoffset : -18000;

      for (let i = tsArr.length - 1; i >= 0; i--) {
        const cVal = closeArr[i];
        if (typeof cVal !== 'number' || cVal <= 0) continue;
        const localDate = new Date((tsArr[i] + gmtOffset) * 1000);
        const mins = localDate.getUTCHours() * 60 + localDate.getUTCMinutes();
        if (postMarketPrice === null && mins >= 16 * 60 && mins < 20 * 60) {
          postMarketPrice = Number(cVal.toFixed(2));
          if (baseRef > 0) {
            postMarketChangePct = Number((((postMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
          }
        }
        if (preMarketPrice === null && mins >= 4 * 60 && mins < 9 * 60 + 30) {
          preMarketPrice = Number(cVal.toFixed(2));
          if (baseRef > 0) {
            preMarketChangePct = Number((((preMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
          }
        }
        if (preMarketPrice !== null && postMarketPrice !== null) break;
      }
    } catch {
      // ignore
    }
  }

  if (nasdaqSumRes && nasdaqSumRes.ok) {
    try {
      const nJson = (await nasdaqSumRes.json()) as any;
      const sd = nJson?.data?.summaryData;
      if (sd) {
        sources.push('Nasdaq');
        const parseNum = (raw: any): number | null => {
          if (typeof raw !== 'string') return null;
          const cleaned = raw.replace(/[$,%]/g, '').replace(/,/g, '').trim();
          const n = Number(cleaned);
          return Number.isFinite(n) && n > 0 ? n : null;
        };
        if (marketCap === null) {
          marketCap = parseNum(sd?.MarketCap?.value);
        }
        if (prevClose === null) {
          prevClose = parseNum(sd?.PreviousClose?.value);
        }
        if (volume === null) {
          const sv = parseNum(sd?.ShareVolume?.value);
          if (sv !== null) volume = Math.round(sv);
        }
        if (peRatio === null) {
          peRatio = parseNum(sd?.PERatio?.value);
        }
        if (typeof sd?.TodayHighLow?.value === 'string' && sd.TodayHighLow.value.includes('/')) {
          const parts = sd.TodayHighLow.value.split('/');
          const hi = parseNum(parts[0]);
          const lo = parseNum(parts[1]);
          if (dayHigh === null && hi) dayHigh = Number(hi.toFixed(2));
          if (dayLow === null && lo) dayLow = Number(lo.toFixed(2));
        }
      }
    } catch {
      // ignore
    }
  }

  if (nasdaqEpsRes && nasdaqEpsRes.ok) {
    try {
      const eJson = (await nasdaqEpsRes.json()) as any;
      const rows: any[] = eJson?.data?.earningsPerShare || [];
      for (const r of rows) {
        if (!r?.period) continue;
        const type = r.type === 'UpcomingQuarter' ? 'UpcomingQuarter' : 'PreviousQuarter';
        quarterlyEps.push({
          period: String(r.period),
          type,
          consensus: typeof r.consensus === 'number' ? Number(r.consensus.toFixed(2)) : null,
          earnings:
            type === 'PreviousQuarter' && typeof r.earnings === 'number'
              ? Number(r.earnings.toFixed(2))
              : null,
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
    } catch {
      // ignore
    }
  }

  // Fallback from CNBC/Yahoo candles if Yahoo meta missed anything
  if (candles.length > 0) {
    const lastC = candles[candles.length - 1];
    if (open === null && lastC.open > 0) open = Number(lastC.open.toFixed(pxDec));
    if (dayHigh === null && lastC.high > 0) dayHigh = Number(lastC.high.toFixed(pxDec));
    if (dayLow === null && lastC.low > 0) dayLow = Number(lastC.low.toFixed(pxDec));
    if (prevClose === null && candles.length >= 2 && candles[candles.length - 2].close > 0) {
      prevClose = Number(candles[candles.length - 2].close.toFixed(pxDec));
    }
    if (avgVolume30d === null) {
      const vols = candles.map((c) => c.volume).filter((v) => v > 0);
      if (vols.length > 0) {
        const last30 = vols.slice(-30);
        avgVolume30d = Math.round(last30.reduce((s, v) => s + v, 0) / last30.length);
      }
    }
  }

  // Fallback EPS from Price / P/E if both TradingView and Nasdaq EPS were unavailable (e.g. Thai stocks)
  if (epsTTM === null && peRatio && peRatio > 0 && close && close > 0) {
    epsTTM = Number((close / peRatio).toFixed(2));
  }
  if (peRatio === null && epsTTM && epsTTM > 0 && close && close > 0) {
    peRatio = Number((close / epsTTM).toFixed(2));
  }

  if (!asOfDate) {
    asOfDate = new Date().toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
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

export interface DividendPayoutRow {
  exDate: string;
  exDateTs: number;
  payDate: string | null;
  amount: number;
  type: string;
}

export interface DividendReport {
  paysDividend: boolean;
  annualDividendPerShare: number | null;
  divYieldPct: number | null;
  payoutRatioPct: number | null;
  frequencyThai: string;
  payoutsPerYear: number;
  nextExDate: string | null;
  lastExDate: string | null;
  lastPayDate: string | null;
  lastAmount: number | null;
  history: DividendPayoutRow[];
  sourceLabel: string;
}

const dividendCache = new Map<string, { expiresAt: number; data: DividendReport }>();

function parseUSDateToISO(raw: string | null | undefined): { iso: string; ts: number } | null {
  if (!raw || raw === 'N/A') return null;
  const parts = raw.trim().split('/');
  if (parts.length === 3) {
    const [mm, dd, yyyy] = parts;
    const d = new Date(`${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return { iso: d.toISOString().slice(0, 10), ts: Math.floor(d.getTime() / 1000) };
    }
  }
  const d2 = new Date(raw);
  if (!Number.isNaN(d2.getTime())) {
    return { iso: d2.toISOString().slice(0, 10), ts: Math.floor(d2.getTime() / 1000) };
  }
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

  const yahooSym =
    item.category === 'TH_STOCK'
      ? `${item.symbol}.BK`
      : item.symbol.replace(/\./g, '-');
  const isUS = item.category === 'US_STOCK' || item.category === 'US_ETF';
  const nasdaqAssetClass = item.category === 'US_ETF' ? 'etf' : 'stocks';

  const [yahooDivRes, nasdaqDivRes] = await Promise.all([
    fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooSym
      )}?range=10y&interval=1mo&events=div`,
      { headers: { 'User-Agent': 'Mozilla/5.0' } }
    ).catch(() => null),
    isUS
      ? fetch(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(
            item.symbol
          )}/dividends?assetclass=${nasdaqAssetClass}`,
          { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } }
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const byDateMap = new Map<string, DividendPayoutRow>();
  const sources: string[] = [];
  let nasdaqAnnualized: number | null = null;
  let nasdaqYield: number | null = null;
  let payoutRatioPct: number | null = null;
  let nextExDate: string | null = null;

  if (nasdaqDivRes && nasdaqDivRes.ok) {
    try {
      const nj = (await nasdaqDivRes.json()) as any;
      const d = nj?.data;
      if (d) {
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
        if (exParsed && exParsed.ts * 1000 >= Date.now() - 86400000) {
          nextExDate = exParsed.iso;
        }

        const rows: any[] = d?.dividends?.rows || [];
        for (const r of rows) {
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
    } catch {
      // ignore
    }
  }

  if (yahooDivRes && yahooDivRes.ok) {
    try {
      const yj = (await yahooDivRes.json()) as any;
      const divsObj = yj?.chart?.result?.[0]?.events?.dividends || {};
      const entries = Object.values(divsObj) as any[];
      if (entries.length > 0) sources.push('Yahoo Finance');
      for (const ev of entries) {
        if (typeof ev?.date !== 'number' || typeof ev?.amount !== 'number' || ev.amount <= 0) {
          continue;
        }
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
    } catch {
      // ignore
    }
  }

  if (!nextExDate && item.upcomingExDivTs && item.upcomingExDivTs * 1000 >= Date.now() - 86400000) {
    nextExDate = new Date(item.upcomingExDivTs * 1000).toISOString().slice(0, 10);
  }

  const history = Array.from(byDateMap.values()).sort((a, b) => b.exDateTs - a.exDateTs);
  const nowSec = Math.floor(Date.now() / 1000);
  const oneYearAgo = nowSec - 365 * 86400;
  const twoYearsAgo = nowSec - 730 * 86400;
  const last1Y = history.filter((h) => h.exDateTs >= oneYearAgo);
  const last2Y = history.filter((h) => h.exDateTs >= twoYearsAgo);

  let payoutsPerYear = last1Y.length;
  if (payoutsPerYear === 0 && last2Y.length > 0) {
    payoutsPerYear = Math.max(1, Math.round(last2Y.length / 2));
  }
  if (payoutsPerYear === 0 && history.length > 0) {
    payoutsPerYear = 1;
  }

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

  const ttmSum =
    last1Y.length > 0
      ? Number(last1Y.reduce((s, h) => s + h.amount, 0).toFixed(4))
      : null;

  const annualDividendPerShare =
    nasdaqAnnualized ??
    ttmSum ??
    (item.divYield && item.price > 0
      ? Number(((item.divYield / 100) * item.price).toFixed(4))
      : null);

  const divYieldPct =
    item.divYield ??
    nasdaqYield ??
    (annualDividendPerShare && item.price > 0
      ? Number(((annualDividendPerShare / item.price) * 100).toFixed(2))
      : null);

  const paysDividend =
    history.length > 0 || (annualDividendPerShare !== null && annualDividendPerShare > 0);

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

// ─── Portfolio Trade Database & Dime! Slip AI Parser ───────────────────────────

interface ServerPortfolioTrade {
  id: string;
  assetId: string;
  symbol: string;
  assetName?: string;
  category?: AssetCategory;
  side: 'BUY' | 'SELL';
  shares: number;
  price: number;
  currency: 'USD' | 'THB';
  fee: number;
  fxRate?: number;
  tradeDate: string;
  note?: string;
  slipThumbnail?: string;
  source?: 'SLIP_AI' | 'MANUAL';
  createdAt: string;
}

const PORTFOLIO_DB_PATH = path.join(os.homedir(), '.dime-wealth-portfolio.json');
const USER_PREFS_DB_PATH = path.join(os.homedir(), '.dime-wealth-prefs.json');

function loadUserPrefsFromDisk(): Record<string, any> | null {
  try {
    if (!fs.existsSync(USER_PREFS_DB_PATH)) return null;
    const raw = fs.readFileSync(USER_PREFS_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveUserPrefsToDisk(prefs: Record<string, any>): void {
  try {
    fs.writeFileSync(USER_PREFS_DB_PATH, JSON.stringify(prefs, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

function loadPortfolioTrades(): ServerPortfolioTrade[] {
  try {
    if (!fs.existsSync(PORTFOLIO_DB_PATH)) return [];
    const raw = fs.readFileSync(PORTFOLIO_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.trades) ? parsed.trades : [];
  } catch {
    return [];
  }
}

function savePortfolioTrades(trades: ServerPortfolioTrade[]): void {
  try {
    fs.writeFileSync(
      PORTFOLIO_DB_PATH,
      JSON.stringify({ updatedAt: new Date().toISOString(), trades }, null, 2),
      'utf8'
    );
  } catch {
    // ignore disk errors
  }
}

function readJsonBody(req: any, maxBytes = 12 * 1024 * 1024): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

async function parseDimeSlipWithGemini(
  imageBase64: string,
  mimeType: string,
  geminiKey: string
) {
  const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    geminiKey.trim()
  )}`;

  const prompt = `คุณคือระบบอ่านสลิปยืนยันการซื้อขายหุ้น/ETF/ทองคำจากแอป Dime! (แอปดำ) หรือโบรกเกอร์ไทย/ต่างประเทศ
จงอ่านรูปภาพสลิปนี้อย่างละเอียดและตอบกลับเป็น JSON เท่านั้น (ห้ามใส่ markdown code fence หรือข้อความอื่น) ตามโครงสร้างนี้:
{
  "symbol": "ชื่อย่อหุ้นตัวพิมพ์ใหญ่ เช่น NVDA, AAPL, SCHD, PTT, BABA80, XAUUSD",
  "side": "BUY หรือ SELL",
  "shares": ตัวเลขจำนวนหุ้น/หน่วย (ทศนิยมได้ เช่น 0.54321),
  "price": ตัวเลขราคาต่อหุ้น ณ ตอนซื้อ/ขาย,
  "currency": "USD หรือ THB",
  "fee": ตัวเลขค่าธรรมเนียมรวม/VAT (ถ้าไม่มีให้ใส่ 0),
  "fxRate": ตัวเลขเรทแลกเปลี่ยน THB/USD ถ้ามีระบุในสลิป (ถ้าไม่มีใส่ null),
  "tradeDate": "วันที่ซื้อขายในรูปแบบ YYYY-MM-DD (หากเป็น พ.ศ. ให้แปลงเป็น ค.ศ., หากไม่พบให้ใช้วันนี้ ${new Date()
    .toISOString()
    .slice(0, 10)})",
  "totalAmount": ตัวเลขยอดเงินสุทธิในสลิป (ถ้ามี ไม่งั้น null),
  "confidence": "HIGH หรือ MEDIUM หรือ LOW",
  "rawNote": "สรุปข้อความสำคัญที่อ่านได้จากสลิปสั้นๆ เป็นภาษาไทย"
}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: cleanBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini Vision error (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const data = await resp.json();
  const rawText =
    data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const sym = String(parsed.symbol || '').trim().toUpperCase();
  const matched =
    universeBySymbol.get(sym) ||
    universeById.get(sym) ||
    universeList.find((u) => u.symbol.toUpperCase() === sym) ||
    null;

  return {
    matchedAssetId: matched?.id ?? null,
    matchedName: matched?.name ?? null,
    matchedCategory: matched?.category ?? null,
    symbol: matched?.symbol || sym,
    side: String(parsed.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
    shares: Number(parsed.shares) || 0,
    price: Number(parsed.price) || (matched?.price ?? 0),
    currency:
      String(parsed.currency || matched?.currency || 'USD').toUpperCase() === 'THB'
        ? 'THB'
        : 'USD',
    fee: Math.max(0, Number(parsed.fee) || 0),
    fxRate:
      parsed.fxRate !== null && parsed.fxRate !== undefined && Number(parsed.fxRate) > 0
        ? Number(parsed.fxRate)
        : null,
    tradeDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.tradeDate || ''))
      ? String(parsed.tradeDate)
      : new Date().toISOString().slice(0, 10),
    totalAmount:
      parsed.totalAmount !== null && parsed.totalAmount !== undefined
        ? Number(parsed.totalAmount)
        : null,
    confidence:
      parsed.confidence === 'HIGH' || parsed.confidence === 'LOW'
        ? parsed.confidence
        : 'MEDIUM',
    rawNote: String(parsed.rawNote || 'อ่านข้อมูลจากสลิปสำเร็จ'),
  };
}

const detailResponseCache = new Map<string, { expiresAt: number; payload: any }>();

export function marketApiPlugin(): Plugin {
  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let unhandledGuardAttached = false;

  return {
    name: 'dime-real-universe-api',
    configureServer(server) {
      if (!unhandledGuardAttached) {
        unhandledGuardAttached = true;
        process.on('unhandledRejection', (reason: any) => {
          const code = reason?.cause?.code || reason?.code || '';
          if (
            code === 'ECONNRESET' ||
            code === 'ETIMEDOUT' ||
            code === 'UND_ERR_CONNECT_TIMEOUT' ||
            reason?.name === 'AbortError' ||
            reason?.name === 'TimeoutError'
          ) {
            return;
          }
          console.warn('[marketApi] Transient async rejection:', reason?.message || reason);
        });
      }
      syncUniverseNow(true).catch(() => {});
      if (intervalTimer) clearInterval(intervalTimer);
      intervalTimer = setInterval(() => {
        syncUniverseNow(false).catch(() => {});
      }, 30000);

      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();

        // Hardened Kairo Core Hybrid AI Proxy (Dev Server — eliminates browser CORS for Gemini/OpenAI/Ollama)
        if (
          (req.url.startsWith('/api/ai/kairo-core') || req.url.startsWith('/api/ai/test-connection')) &&
          req.method === 'POST'
        ) {
          try {
            const payload = await readJsonBody(req, 2 * 1024 * 1024);
            const rawUrl = String(payload?.url || '');
            const kind = payload?.kind === 'LOCAL' ? 'LOCAL' : 'CLOUD';
            const check = isAllowedAiEndpointUrl(rawUrl, kind);
            if (!check.ok || !check.normalizedUrl) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, status: 400, error: check.reason || 'URL ไม่อนุญาต' }));
              return;
            }
            const method = payload?.method === 'GET' ? 'GET' : 'POST';
            const rawHeaders = payload?.headers && typeof payload.headers === 'object' ? payload.headers : {};
            const fwdHeaders: Record<string, string> = { Accept: 'application/json' };
            if (method === 'POST') fwdHeaders['Content-Type'] = 'application/json';
            for (const [k, v] of Object.entries(rawHeaders)) {
              const lower = k.toLowerCase();
              if (
                (lower === 'authorization' || lower === 'x-api-key' || lower === 'http-referer' || lower === 'x-title') &&
                typeof v === 'string' &&
                v.trim()
              ) {
                fwdHeaders[k] = v.trim();
              }
            }

            const upstream = await fetch(check.normalizedUrl, {
              method,
              headers: fwdHeaders,
              body: method === 'POST' ? JSON.stringify(payload?.body ?? {}) : undefined,
              redirect: 'error',
              signal: AbortSignal.timeout(kind === 'LOCAL' ? 90_000 : 35_000),
            });
            const text = await upstream.text();
            let parsedData: any = null;
            try {
              parsedData = text ? JSON.parse(text) : null;
            } catch {
              parsedData = { rawText: text.slice(0, 600) };
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: upstream.ok,
                status: upstream.status,
                data: parsedData,
                error: upstream.ok
                  ? undefined
                  : parsedData?.error?.message || `HTTP ${upstream.status}`,
              })
            );
            return;
          } catch (err: any) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                ok: false,
                status: 502,
                error: err?.message || 'AI proxy request failed',
              })
            );
            return;
          }
        }

        // ── 1-Click Ollama Lifecycle Management Endpoints (Loopback & Official HTTPS Only) ──
        if (req.url.startsWith('/api/ai/ollama/')) {
          const remoteAddr = String(req.socket?.remoteAddress || '');
          const isLoopbackClient =
            remoteAddr === '127.0.0.1' ||
            remoteAddr === '::1' ||
            remoteAddr === '::ffff:127.0.0.1';
          if (!isLoopbackClient) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, message: 'Ollama management is restricted to localhost only.' }));
            return;
          }
          const parsedUrl = new URL(req.url, 'http://localhost');
          const pName = parsedUrl.pathname;
          const sendJson = (code: number, obj: unknown) => {
            res.statusCode = code;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(obj));
          };

          const findOllamaBinary = (): { installed: boolean; binaryPath: string | null; appBundle: string | null } => {
            const home = os.homedir();
            const plat = process.platform;
            if (plat === 'darwin') {
              const appPaths = ['/Applications/Ollama.app', path.join(home, 'Applications', 'Ollama.app')];
              const foundApp = appPaths.find((p) => fs.existsSync(p)) || null;
              const binPaths = [
                '/usr/local/bin/ollama',
                '/opt/homebrew/bin/ollama',
                path.join(home, 'Applications', 'Ollama.app', 'Contents', 'Resources', 'ollama'),
                '/Applications/Ollama.app/Contents/Resources/ollama',
              ];
              const foundBin = binPaths.find((p) => fs.existsSync(p)) || null;
              return { installed: Boolean(foundApp || foundBin), binaryPath: foundBin, appBundle: foundApp };
            }
            if (plat === 'win32') {
              const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
              const winBin = path.join(localApp, 'Programs', 'Ollama', 'ollama.exe');
              return { installed: fs.existsSync(winBin), binaryPath: fs.existsSync(winBin) ? winBin : null, appBundle: null };
            }
            const linBin = ['/usr/local/bin/ollama', '/usr/bin/ollama'].find((p) => fs.existsSync(p)) || null;
            return { installed: Boolean(linBin), binaryPath: linBin, appBundle: null };
          };

          const probeOllamaTags = async (): Promise<{ running: boolean; models: string[] }> => {
            try {
              const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
              if (!r.ok) return { running: false, models: [] };
              const j: any = await r.json();
              const models = Array.isArray(j?.models)
                ? j.models.map((m: any) => String(m?.name || '')).filter(Boolean)
                : [];
              return { running: true, models };
            } catch {
              return { running: false, models: [] };
            }
          };

          if (pName === '/api/ai/ollama/status' && req.method === 'GET') {
            const bin = findOllamaBinary();
            const probe = await probeOllamaTags();
            sendJson(200, {
              installed: bin.installed || probe.running,
              running: probe.running,
              endpoint: 'http://127.0.0.1:11434/v1',
              models: probe.models,
              platform: process.platform,
              binaryPath: bin.binaryPath,
              canAutoInstall: process.platform === 'darwin' || process.platform === 'win32',
            });
            return;
          }

          if (pName === '/api/ai/ollama/start' && req.method === 'POST') {
            const already = await probeOllamaTags();
            if (already.running) {
              sendJson(200, { ok: true, running: true, message: 'Ollama กำลังทำงานอยู่แล้ว' });
              return;
            }
            const bin = findOllamaBinary();
            if (!bin.installed) {
              sendJson(200, { ok: false, running: false, message: 'ยังไม่ได้ติดตั้ง Ollama บนเครื่องนี้ กรุณากดปุ่ม "ติดตั้ง Ollama"' });
              return;
            }
            try {
              if (process.platform === 'darwin' && bin.appBundle) {
                const child = spawn('open', ['-a', bin.appBundle], { detached: true, stdio: 'ignore' });
                child.unref();
              } else if (bin.binaryPath) {
                const child = spawn(bin.binaryPath, ['serve'], { detached: true, stdio: 'ignore' });
                child.unref();
              }
              for (let i = 0; i < 12; i++) {
                await new Promise((r) => setTimeout(r, 600));
                const check = await probeOllamaTags();
                if (check.running) {
                  sendJson(200, { ok: true, running: true, message: 'เปิด Ollama สำเร็จพร้อมใช้งานแล้ว' });
                  return;
                }
              }
              sendJson(200, { ok: false, running: false, message: 'สั่งเปิด Ollama แล้ว กรุณารอสักครู่แล้วกดรีเฟรชสถานะ' });
            } catch (err: any) {
              sendJson(200, { ok: false, running: false, message: err?.message || 'เปิด Ollama ไม่สำเร็จ' });
            }
            return;
          }

          if (pName === '/api/ai/ollama/install' && req.method === 'POST') {
            const plat = process.platform;
            if (plat !== 'darwin' && plat !== 'win32') {
              sendJson(200, {
                ok: true,
                manualUrl: OLLAMA_OFFICIAL_DOWNLOADS.page,
                message: 'เปิดหน้าดาวน์โหลด Ollama ทางการสำหรับระบบของคุณ',
              });
              return;
            }
            try {
              const dlUrl = plat === 'darwin' ? OLLAMA_OFFICIAL_DOWNLOADS.darwin : OLLAMA_OFFICIAL_DOWNLOADS.win32;
              const resp = await fetch(dlUrl, { signal: AbortSignal.timeout(180_000) });
              if (!resp.ok || !String(resp.url || '').startsWith('https://')) {
                sendJson(200, { ok: false, manualUrl: OLLAMA_OFFICIAL_DOWNLOADS.page, message: `ดาวน์โหลดไม่สำเร็จหรือไม่ปลอดภัย (HTTP ${resp.status})` });
                return;
              }
              const arrBuf = await resp.arrayBuffer();
              const buf = Buffer.from(arrBuf);
              if (!hasValidInstallerMagicBytes(buf, plat)) {
                sendJson(200, { ok: false, manualUrl: OLLAMA_OFFICIAL_DOWNLOADS.page, message: 'ไฟล์ติดตั้งที่โหลดมาไม่ผ่านการตรวจความถูกต้อง (Magic Bytes)' });
                return;
              }
              const home = os.homedir();
              if (plat === 'darwin') {
                const zipPath = path.join(os.tmpdir(), `kairo-ollama-darwin-${Date.now()}.zip`);
                const userAppsDir = path.join(home, 'Applications');
                fs.mkdirSync(userAppsDir, { recursive: true });
                fs.writeFileSync(zipPath, buf);
                try {
                  await new Promise<void>((resolve, reject) => {
                    const u = spawn('/usr/bin/unzip', ['-oq', zipPath, '-d', userAppsDir], { stdio: 'ignore' });
                    u.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`unzip exit ${code}`))));
                    u.on('error', reject);
                  });
                } finally {
                  fs.promises.unlink(zipPath).catch(() => {});
                }
                const appTarget = path.join(userAppsDir, 'Ollama.app');
                if (fs.existsSync(appTarget)) {
                  const launcher = spawn('open', ['-a', appTarget], { detached: true, stdio: 'ignore' });
                  launcher.unref();
                  for (let i = 0; i < 12; i++) {
                    await new Promise((r) => setTimeout(r, 700));
                    const check = await probeOllamaTags();
                    if (check.running) {
                      sendJson(200, { ok: true, installed: true, running: true, message: 'ติดตั้งและเปิด Ollama ที่ ~/Applications/Ollama.app สำเร็จแล้ว!' });
                      return;
                    }
                  }
                  sendJson(200, { ok: true, installed: true, running: false, message: 'ติดตั้ง Ollama ที่ ~/Applications/Ollama.app แล้ว กรุณากดยืนยันหน้าต่าง Ollama ที่เด้งขึ้นมา' });
                  return;
                }
              } else {
                const dlDir = path.join(home, 'Downloads');
                fs.mkdirSync(dlDir, { recursive: true });
                const exePath = path.join(dlDir, 'OllamaSetup.exe');
                fs.writeFileSync(exePath, buf);
                const launcher = spawn(exePath, [], { detached: true, stdio: 'ignore' });
                launcher.unref();
                sendJson(200, { ok: true, installed: false, running: false, message: 'ดาวน์โหลดและเปิดหน้าต่างติดตั้ง OllamaSetup.exe ให้แล้ว ติดตั้งเสร็จแล้วกดรีเฟรชได้เลย' });
                return;
              }
            } catch (err: any) {
              sendJson(200, {
                ok: false,
                manualUrl: OLLAMA_OFFICIAL_DOWNLOADS.page,
                message: err?.message || 'ติดตั้งอัตโนมัติไม่สำเร็จ สามารถดาวน์โหลดจาก ollama.com ได้โดยตรง',
              });
            }
            return;
          }

          if (pName === '/api/ai/ollama/pull-status' && req.method === 'GET') {
            sendJson(200, ollamaPullState);
            return;
          }

          if (pName === '/api/ai/ollama/pull' && req.method === 'POST') {
            try {
              const body = await readJsonBody(req, 64 * 1024);
              const model = String(body?.model || '').trim();
              if (!isValidOllamaModelName(model)) {
                sendJson(400, { ok: false, message: 'ชื่อโมเดลไม่ถูกต้อง' });
                return;
              }
              if (ollamaPullState.status === 'PULLING') {
                sendJson(409, { ok: false, message: `กำลังดาวน์โหลดโมเดล ${ollamaPullState.model} อยู่ กรุณารอให้เสร็จก่อน` });
                return;
              }
              const probe = await probeOllamaTags();
              if (!probe.running) {
                sendJson(200, { ok: false, message: 'Ollama ยังไม่ทำงาน กรุณากด "เปิด Ollama" ก่อนโหลดโมเดล' });
                return;
              }
              ollamaPullState = { status: 'PULLING', model, progressPct: 2, detail: `กำลังเชื่อมต่อเพื่อโหลด ${model}...` };
              void (async () => {
                let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
                try {
                  const pullResp = await fetch('http://127.0.0.1:11434/api/pull', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: model, stream: true }),
                  });
                  if (!pullResp.ok || !pullResp.body) {
                    ollamaPullState = { status: 'ERROR', model, progressPct: 0, detail: 'โหลดโมเดลไม่สำเร็จ', error: `HTTP ${pullResp.status}` };
                    return;
                  }
                  reader = pullResp.body.getReader();
                  const decoder = new TextDecoder();
                  let carry = '';
                  while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    carry += decoder.decode(value, { stream: true });
                    const lines = carry.split('\n');
                    carry = lines.pop() || '';
                    for (const line of lines) {
                      if (!line.trim()) continue;
                      try {
                        const evt = JSON.parse(line);
                        if (evt.error) {
                          ollamaPullState = { status: 'ERROR', model, progressPct: 0, detail: String(evt.error), error: String(evt.error) };
                          await reader.cancel().catch(() => {});
                          return;
                        }
                        const pct =
                          typeof evt.total === 'number' && evt.total > 0 && typeof evt.completed === 'number'
                            ? Math.min(99, Math.max(1, Math.round((evt.completed / evt.total) * 100)))
                            : ollamaPullState.progressPct;
                        ollamaPullState = {
                          status: evt.status === 'success' ? 'DONE' : 'PULLING',
                          model,
                          progressPct: evt.status === 'success' ? 100 : pct,
                          detail: String(evt.status || `กำลังโหลด ${model}...`),
                        };
                      } catch {
                        // ignore partial line
                      }
                    }
                  }
                  if (ollamaPullState.status === 'PULLING') {
                    ollamaPullState = { status: 'DONE', model, progressPct: 100, detail: `โหลดโมเดล ${model} สำเร็จพร้อมใช้งาน` };
                  }
                } catch (e: any) {
                  ollamaPullState = { status: 'ERROR', model, progressPct: 0, detail: e?.message || 'การโหลดโมเดลขัดข้อง', error: e?.message };
                }
              })();
              sendJson(200, { ok: true, message: `เริ่มดาวน์โหลดโมเดล ${model} แล้ว` });
            } catch (err: any) {
              sendJson(500, { ok: false, message: err?.message || 'Pull failed' });
            }
            return;
          }
        }

        // SVG Logo Proxy endpoint: /api/logo?id=nvidia or /api/logo?id=country/JP
        if (req.url.startsWith('/api/logo')) {
          try {
            const parsed = new URL(req.url, 'http://localhost');
            const id = parsed.searchParams.get('id') || '';
            const svg = await fetchSVGLogo(id);
            if (!svg) {
              res.statusCode = 404;
              res.end('');
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.end(svg);
            return;
          } catch {
            res.statusCode = 404;
            res.end('');
            return;
          }
        }

        if (req.url.startsWith('/api/user/prefs')) {
          try {
            if (req.method === 'GET') {
              const prefs = loadUserPrefsFromDisk();
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ prefs }));
              return;
            }
            if (req.method === 'POST') {
              const body = await readJsonBody(req, 2 * 1024 * 1024);
              const nextPrefs = body?.prefs && typeof body.prefs === 'object' ? body.prefs : body;
              if (nextPrefs && typeof nextPrefs === 'object') {
                saveUserPrefsToDisk(nextPrefs);
              }
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true }));
              return;
            }
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: err?.message || 'Prefs error' }));
            return;
          }
        }

        if (req.url.startsWith('/api/portfolio')) {
          try {
            const parsed = new URL(req.url, 'http://localhost');
            const pathname = parsed.pathname;

            if (pathname === '/api/portfolio/trades' && req.method === 'GET') {
              const trades = loadPortfolioTrades();
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ trades }));
              return;
            }

            if (pathname === '/api/portfolio/trades' && req.method === 'POST') {
              const body = await readJsonBody(req);
              const sym = String(body.symbol || '').trim().toUpperCase();
              const matched =
                (body.assetId ? universeById.get(String(body.assetId)) : null) ||
                universeBySymbol.get(sym) ||
                universeById.get(sym) ||
                null;

              const trade: ServerPortfolioTrade = {
                id: String(body.id || `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
                assetId: matched?.id || String(body.assetId || sym),
                symbol: matched?.symbol || sym,
                assetName: matched?.name || body.assetName || sym,
                category: matched?.category || body.category,
                side: body.side === 'SELL' ? 'SELL' : 'BUY',
                shares: Math.max(0, Number(body.shares) || 0),
                price: Math.max(0, Number(body.price) || 0),
                currency: body.currency === 'THB' ? 'THB' : 'USD',
                fee: Math.max(0, Number(body.fee) || 0),
                fxRate: body.fxRate ? Number(body.fxRate) : undefined,
                tradeDate: String(body.tradeDate || new Date().toISOString().slice(0, 10)),
                note: body.note ? String(body.note) : undefined,
                slipThumbnail: body.slipThumbnail ? String(body.slipThumbnail) : undefined,
                source: body.source === 'SLIP_AI' ? 'SLIP_AI' : 'MANUAL',
                createdAt: String(body.createdAt || new Date().toISOString()),
              };

              if (!trade.symbol || trade.shares <= 0 || trade.price <= 0) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: 'กรุณาระบุชื่อหุ้น จำนวนหุ้น และราคาให้ถูกต้อง' }));
                return;
              }

              const trades = loadPortfolioTrades();
              const existingIdx = trades.findIndex((t) => t.id === trade.id);
              if (existingIdx >= 0) trades[existingIdx] = trade;
              else trades.unshift(trade);
              savePortfolioTrades(trades);

              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true, trade, trades }));
              return;
            }

            if (pathname === '/api/portfolio/trades' && req.method === 'DELETE') {
              const id = (parsed.searchParams.get('id') || '').trim();
              const trades = loadPortfolioTrades().filter((t) => t.id !== id);
              savePortfolioTrades(trades);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true, trades }));
              return;
            }

            if (pathname === '/api/portfolio/parse-slip' && req.method === 'POST') {
              const geminiKey = (req.headers['x-gemini-key'] as string | undefined)?.trim();
              if (!geminiKey) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(
                  JSON.stringify({
                    ok: false,
                    needsGeminiKey: true,
                    error: 'กรุณาใส่ Gemini API Key เพื่อเปิดระบบอ่านสลิปอัตโนมัติ หรือกรอกข้อมูลจากรูปสลิปด้านซ้ายได้เลย',
                  })
                );
                return;
              }

              const body = await readJsonBody(req);
              const parsedSlip = await parseDimeSlipWithGemini(
                String(body.imageBase64 || ''),
                String(body.mimeType || 'image/jpeg'),
                geminiKey
              );

              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true, parsed: parsedSlip }));
              return;
            }
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: err?.message || 'Portfolio API error' }));
            return;
          }
        }

        if (!req.url.startsWith('/api/universe')) {
          return next();
        }

        try {
          const parsed = new URL(req.url, 'http://localhost');
          const pathname = parsed.pathname;
          const force = parsed.searchParams.get('force') === '1';

          // Stale-while-revalidate: NEVER block user requests once the 11,968-asset universe is loaded in RAM!
          if (universeList.length < 100 || force) {
            await syncUniverseNow(force);
          } else {
            syncUniverseNow(false).catch(() => {});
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
            const watchlistIds = (parsed.searchParams.get('watchlist') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            const alertIds = (parsed.searchParams.get('alertIds') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            const portfolioIds = (parsed.searchParams.get('portfolioIds') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            // Also track the currently-selected asset for live price sync
            const selectedId = (parsed.searchParams.get('selectedId') || '').trim();

            const page = Math.max(1, Number(parsed.searchParams.get('page') || 1));
            const limit = Math.min(120, Math.max(12, Number(parsed.searchParams.get('limit') || 48)));

            const watchSet = new Set(watchlistIds);
            const nowSec = Math.floor(Date.now() / 1000);

            const matchesSector = (item: UniverseAssetItem): boolean => {
              if (sector === 'ALL') return true;
              if (
                sector === 'FX_MAJOR' ||
                sector === 'FX_THB' ||
                sector === 'FX_CROSS' ||
                sector === 'FX_EXOTIC'
              ) {
                return item.category === 'FOREX' && item.industry === sector;
              }
              const s = (item.sector || '').toLowerCase();
              const ind = (item.industry || '').toLowerCase();
              if (sector === 'TECH')
                return s.includes('technology') || s === 'electronic technology' || s === 'technology services';
              if (sector === 'COMM')
                return s.includes('communication');
              if (sector === 'CONSUMER')
                return s === 'retail trade' || s === 'consumer services' || s === 'consumer durables' || s.includes('cyclical') || s.includes('discretionary');
              if (sector === 'CONSUMER_DEF')
                return s === 'consumer non-durables' || s.includes('defensive') || s.includes('staples');
              if (sector === 'HEALTHCARE')
                return s.includes('health');
              if (sector === 'INDUSTRIALS')
                return s === 'producer manufacturing' || s === 'industrial services' || s === 'transportation' || s === 'commercial services' || s === 'distribution services' || s.includes('industrial');
              if (sector === 'MATERIALS')
                return s === 'non-energy minerals' || s === 'process industries' || s === 'energy minerals' || s.includes('material') || s === 'energy';
              if (sector === 'REAL_ESTATE')
                return s.includes('real estate') || ind.includes('reit') || ind.includes('real estate') || ind.includes('real estate development') || ind.includes('property');
              if (sector === 'UTILITIES')
                return s.includes('utilit');
              if (sector === 'FINANCE')
                // Exclude Real Estate sub-industries from Finance (they appear in REAL_ESTATE sector)
                return (s === 'finance' || s.includes('financial')) &&
                  !ind.includes('real estate') && !ind.includes('reit') && !ind.includes('property');
              return true;
            };

            const matchesTrending = (item: UniverseAssetItem): boolean => {
              if (trending === 'NONE') return true;
              if (trending === 'SMALL_CAP_ROCKET') {
                return (
                  item.category !== 'US_ETF' &&
                  item.category !== 'GOLD' &&
                  item.category !== 'FOREX' &&
                  item.marketCap !== null &&
                  item.marketCap > 0 &&
                  item.marketCap < 2_000_000_000 &&
                  item.changePercent > 0
                );
              }
              if (trending === 'WHALE_RACE') {
                return (
                  item.category !== 'US_ETF' &&
                  item.category !== 'GOLD' &&
                  item.category !== 'FOREX' &&
                  item.marketCap !== null &&
                  item.marketCap >= 10_000_000_000 &&
                  item.changePercent > 0
                );
              }
              if (trending === 'NEAR_XD') {
                return (
                  item.upcomingExDivTs !== null &&
                  item.upcomingExDivTs >= nowSec - 86400
                );
              }
              if (trending === 'TOP_GAINERS') return item.changePercent > 0;
              if (trending === 'TOP_LOSERS') return item.changePercent < 0;
              if (trending === 'ETF_HIGH_DIV') {
                return item.category === 'US_ETF' && (item.divYield ?? 0) >= 10;
              }
              if (trending === 'MOST_ACTIVE') return item.valueTraded > 0;
              return true;
            };

            const baseMatched = universeList.filter((item) => {
              if (category === 'WATCHLIST') {
                if (!watchSet.has(item.id) && !watchSet.has(item.symbol)) return false;
              } else if (category !== 'ALL' && item.category !== category) {
                return false;
              }

              if (!matchesSector(item)) return false;
              if (!matchesTrending(item)) return false;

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

            const finalMatched =
              signal === 'ALL'
                ? baseMatched
                : baseMatched.filter((item) => item.signal.action === signal);

            const sorted = [...finalMatched];
            if (sortBy === 'SCORE_DESC') {
              sorted.sort((a, b) => b.signal.score - a.signal.score || b.valueTraded - a.valueTraded);
            } else if (sortBy === 'CHANGE_DESC') {
              sorted.sort((a, b) => b.changePercent - a.changePercent);
            } else if (sortBy === 'CHANGE_ASC') {
              sorted.sort((a, b) => a.changePercent - b.changePercent);
            } else if (trending === 'SMALL_CAP_ROCKET' || trending === 'TOP_GAINERS') {
              sorted.sort((a, b) => b.changePercent - a.changePercent);
            } else if (trending === 'TOP_LOSERS') {
              sorted.sort((a, b) => a.changePercent - b.changePercent);
            } else if (trending === 'WHALE_RACE') {
              sorted.sort(
                (a, b) =>
                  b.changePercent * Math.log10(Math.max(10, b.valueTraded)) -
                  a.changePercent * Math.log10(Math.max(10, a.valueTraded))
              );
            } else if (trending === 'NEAR_XD') {
              sorted.sort((a, b) => (a.upcomingExDivTs ?? 9e12) - (b.upcomingExDivTs ?? 9e12));
            } else if (trending === 'ETF_HIGH_DIV') {
              sorted.sort((a, b) => (b.divYield ?? 0) - (a.divYield ?? 0));
            } else if (trending === 'MOST_ACTIVE') {
              sorted.sort((a, b) => b.valueTraded - a.valueTraded);
            }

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

            const categoryTotals = {
              ALL: universeList.length,
              US_STOCK: 0,
              US_ETF: 0,
              TH_STOCK: 0,
              TH_DR: 0,
              GOLD: 0,
              FOREX: 0,
              CRYPTO: 0,
            };
            for (const u of universeList) categoryTotals[u.category]++;

            const includeFx = parsed.searchParams.get('includeFx') !== '0';

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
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
              })
            );
            return;
          }

          if (pathname === '/api/universe/live-batch') {
            const rawIds = (parsed.searchParams.get('ids') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 45);

            const pulseTickers = ['OANDA:XAUUSD', 'OANDA:EURUSD', 'SET:SET', 'AMEX:SPY', 'NASDAQ:QQQ', 'FX_IDC:USDTHB'];
            const fxPairTickers = Object.values(TV_FX_MAP).map((v) => v.ticker);
            const allTickers = Array.from(new Set([...rawIds, ...pulseTickers, ...fxPairTickers]));
            const fxUpdates: Record<string, { priceTHB: number; changePercent: number }> = {};
            const quotes: Record<
              string,
              {
                price: number;
                changePercent: number;
                extPrice: number | null;
                extChangePercent: number | null;
                extLabel: string | null;
                dayHigh: number | null;
                dayLow: number | null;
              }
            > = {};

            const LIVE_COLS = [
              'close',
              'change',
              'premarket_close',
              'premarket_change',
              'postmarket_close',
              'postmarket_change',
              'high',
              'low',
            ];

            const cryptoIds = rawIds.filter((id) => id.startsWith('CRYPTO:') && id.endsWith('USD'));
            const binancePromise =
              cryptoIds.length > 0
                ? fetchCachedBinanceSnapshot()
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
                ? fetch(
                    `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(
                      uniqueYSyms.join(',')
                    )}&range=1d&interval=1m&_ts=${Date.now()}`,
                    { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(1600) }
                  )
                    .then((r) => (r.ok ? r.json() : null))
                    .catch(() => null)
                : Promise.resolve(null);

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
                try {
                  const r = await fetch(
                    `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${pairRaw.slice(0, 3)}/${pairRaw.slice(3, 6)}?_ts=${Date.now()}`,
                    { signal: AbortSignal.timeout(1200) }
                  );
                  if (!r.ok) return null;
                  const best = pickTightestSwissquoteMid(await r.json());
                  if (best && best.mid > 0) return { id, mid: best.mid };
                } catch {}
                return null;
              })
            );

            const tvPromise =
              Date.now() > tvCooldownUntilMs && allTickers.length > 0
                ? fetch('https://scanner.tradingview.com/global/scan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      symbols: { tickers: allTickers },
                      columns: LIVE_COLS,
                    }),
                    signal: AbortSignal.timeout(1600),
                  }).catch(() => null)
                : Promise.resolve(null);

            const [tvRes, binanceMap, ySparkData, sqList] = await Promise.all([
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
              { price: number; changePercent: number; high: number | null; low: number | null }
            >();
            if (Array.isArray(ySparkData?.spark?.result)) {
              for (const r of ySparkData.spark.result) {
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
                  high: typeof meta?.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0 ? meta.regularMarketDayHigh : null,
                  low: typeof meta?.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0 ? meta.regularMarketDayLow : null,
                });
              }
            }

            if (tvRes) {
              try {
                if (tvRes.status === 429) {
                  tvCooldownUntilMs = Date.now() + 30_000;
                } else if (tvRes.ok) {
                  const tvJson = (await tvRes.json()) as any;
                  const tvMap = new Map<string, any[]>();
                  for (const row of tvJson?.data || []) {
                    if (row?.s && Array.isArray(row.d)) tvMap.set(row.s, row.d);
                  }

                  for (const id of rawIds) {
                    const item = universeById.get(id);
                    if (!item) continue;
                    const dec = item.priceDecimals ?? 2;
                    const bTick =
                      item.category === 'CRYPTO'
                        ? resolveSafeCryptoTick(item.symbol, item.price, binanceMap)
                        : null;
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

                    const d = tvMap.get(id);
                    const sqMid = sqMap.get(id);
                    const ySym = nonCryptoMap.get(id);
                    const yTick = ySym ? ySparkMap.get(ySym) : undefined;
                    if (!d && !sqMid && !yTick) continue;
                    const tvC = d && typeof d[0] === 'number' && d[0] > 0 ? Number(d[0].toFixed(dec)) : item.price;
                    const c = sqMid && sqMid > 0 ? Number(sqMid.toFixed(dec)) : (yTick && yTick.price > 0 && item.category !== 'GOLD' ? Number(yTick.price.toFixed(dec)) : tvC);
                    const chg = d && typeof d[1] === 'number' ? Number(d[1].toFixed(2)) : (yTick ? Number(yTick.changePercent.toFixed(2)) : item.changePercent);
                    const preP = d && typeof d[2] === 'number' && d[2] > 0 ? Number(d[2].toFixed(dec)) : null;
                    const preC = d && typeof d[3] === 'number' ? Number(d[3].toFixed(2)) : null;
                    const postP = d && typeof d[4] === 'number' && d[4] > 0 ? Number(d[4].toFixed(dec)) : null;
                    const postC = d && typeof d[5] === 'number' ? Number(d[5].toFixed(2)) : null;
                    const hi = d && typeof d[6] === 'number' && d[6] > 0 ? Number(d[6].toFixed(dec)) : (yTick?.high ? Number(yTick.high.toFixed(dec)) : item.dayHigh ?? null);
                    const lo = d && typeof d[7] === 'number' && d[7] > 0 ? Number(d[7].toFixed(dec)) : (yTick?.low ? Number(yTick.low.toFixed(dec)) : item.dayLow ?? null);

                    let extPrice = item.extPrice;
                    let extChangePercent = item.extChangePercent;
                    let extLabel = item.extLabel;
                    if (item.category === 'US_STOCK' || item.category === 'US_ETF') {
                      if (item.session === 'PRE_MARKET' && preP !== null) {
                        extPrice = preP;
                        extChangePercent = preC;
                        extLabel = 'Pre-Market';
                      } else if (item.session === 'POST_MARKET' && postP !== null) {
                        extPrice = postP;
                        extChangePercent = postC;
                        extLabel = 'After-Hours';
                      } else if (postP !== null) {
                        extPrice = postP;
                        extChangePercent = postC;
                        extLabel = 'After-Hours';
                      } else if (preP !== null) {
                        extPrice = preP;
                        extChangePercent = preC;
                        extLabel = 'Pre-Market';
                      }
                    }

                    item.price = c;
                    item.changePercent = chg;
                    item.extPrice = extPrice;
                    item.extChangePercent = extChangePercent;
                    item.extLabel = extLabel;
                    if (hi !== null) item.dayHigh = hi;
                    if (lo !== null) item.dayLow = lo;

                    quotes[id] = {
                      price: c,
                      changePercent: chg,
                      extPrice,
                      extChangePercent,
                      extLabel,
                      dayHigh: hi,
                      dayLow: lo,
                    };
                  }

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

                  // Also update live Market Pulse (SET, SPY, QQQ, Gold, EUR/USD, USD/THB)
                  const setD = tvMap.get('SET:SET');
                  const spyD = tvMap.get('AMEX:SPY');
                  const qqqD = tvMap.get('NASDAQ:QQQ');
                  const goldD = tvMap.get('OANDA:XAUUSD');
                  const eurD = tvMap.get('OANDA:EURUSD');
                  const usdD = tvMap.get('FX_IDC:USDTHB');
                  const nextPulse: MarketPulseItem[] = [];
                  if (setD && typeof setD[0] === 'number' && setD[0] > 0) {
                    nextPulse.push({
                      symbol: 'SET',
                      label: 'SET Index',
                      price: setD[0].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                      changePercent: Number((setD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (spyD && typeof spyD[0] === 'number' && spyD[0] > 0) {
                    nextPulse.push({
                      symbol: 'SPY',
                      label: 'S&P 500',
                      price: `$${spyD[0].toFixed(2)}`,
                      changePercent: Number((spyD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (qqqD && typeof qqqD[0] === 'number' && qqqD[0] > 0) {
                    nextPulse.push({
                      symbol: 'QQQ',
                      label: 'Nasdaq 100',
                      price: `$${qqqD[0].toFixed(2)}`,
                      changePercent: Number((qqqD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (goldD && typeof goldD[0] === 'number' && goldD[0] > 0) {
                    nextPulse.push({
                      symbol: 'XAU',
                      label: 'ทองโลก',
                      price: `$${goldD[0].toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                      changePercent: Number((goldD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (eurD && typeof eurD[0] === 'number' && eurD[0] > 0) {
                    nextPulse.push({
                      symbol: 'EURUSD',
                      label: 'EUR/USD',
                      price: eurD[0].toFixed(4),
                      changePercent: Number((eurD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (usdD && typeof usdD[0] === 'number' && usdD[0] > 0) {
                    nextPulse.push({
                      symbol: 'USD',
                      label: 'USD/THB',
                      price: `฿${usdD[0].toFixed(2)}`,
                      changePercent: Number((usdD[1] ?? 0).toFixed(2)),
                    });
                  }
                  if (nextPulse.length > 0) {
                    liveMarketPulse = nextPulse;
                  }
                }
              } catch {
                // fallback to cached RAM items below
              }
            }

            // Patch any Binance Crypto, Swissquote Metals/FX, or Yahoo Spark quotes even if TradingView didn't run
            for (const id of rawIds) {
              if (quotes[id]) continue;
              const item = universeById.get(id);
              if (!item) continue;
              const dec = item.priceDecimals ?? 2;
              if (item.category === 'CRYPTO') {
                const bTick = resolveSafeCryptoTick(item.symbol, item.price, binanceMap);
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
                    dayHigh: bTick.high,
                    dayLow: bTick.low,
                  };
                  continue;
                }
              }
              const sqMid = sqMap.get(id);
              if (sqMid && sqMid > 0) {
                const p = Number(sqMid.toFixed(dec));
                const prevPx = item.price / (1 + (item.changePercent || 0) / 100);
                const chg = prevPx > 0 ? Number((((p - prevPx) / prevPx) * 100).toFixed(2)) : item.changePercent;
                item.price = p;
                item.changePercent = chg;
                quotes[id] = {
                  price: p,
                  changePercent: chg,
                  extPrice: item.extPrice,
                  extChangePercent: item.extChangePercent,
                  extLabel: item.extLabel,
                  dayHigh: item.dayHigh ?? null,
                  dayLow: item.dayLow ?? null,
                };
                continue;
              }
              const ySym = nonCryptoMap.get(id);
              const yTick = ySym ? ySparkMap.get(ySym) : undefined;
              if (yTick) {
                const p = Number(yTick.price.toFixed(dec));
                const chg = Number(yTick.changePercent.toFixed(2));
                item.price = p;
                item.changePercent = chg;
                if (yTick.high !== null) item.dayHigh = Number(yTick.high.toFixed(dec));
                if (yTick.low !== null) item.dayLow = Number(yTick.low.toFixed(dec));
                quotes[id] = {
                  price: p,
                  changePercent: chg,
                  extPrice: item.extPrice,
                  extChangePercent: item.extChangePercent,
                  extLabel: item.extLabel,
                  dayHigh: item.dayHigh ?? null,
                  dayLow: item.dayLow ?? null,
                };
              }
            }

            // Fill any missing IDs from RAM so response is complete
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
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                quotes,
                fxUpdates,
                clocks: marketClocks,
                marketPulse: liveMarketPulse,
                updatedAt: new Date().toISOString(),
              })
            );
            return;
          }

          if (pathname === '/api/universe/live-quote') {
            const id = (parsed.searchParams.get('id') || '').trim();
            const item = universeById.get(id) || universeBySymbol.get(id);
            if (!item) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: `Not found: ${id}` }));
              return;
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
            const pxDec = item.priceDecimals ?? 2;

            let livePrice = item.price;
            let liveChangePct = item.changePercent;
            let preMarketPrice: number | null = null;
            let preMarketChangePct: number | null = null;
            let postMarketPrice: number | null = null;
            let postMarketChangePct: number | null = null;
            let overnightPrice: number | null = null;
            let overnightChangePct: number | null = null;
            let dayHigh: number | null = item.dayHigh ?? null;
            let dayLow: number | null = item.dayLow ?? null;
            let gotTvQuote = false;

            const isUSAsset = item.category === 'US_STOCK' || item.category === 'US_ETF';
            const fastMode = parsed.searchParams.get('fast') === '1';

            // Anchor true daily previous close once per asset to prevent cumulative rounding drift
            let anchoredPrevClose = livePrevCloseMap.get(item.id) || 0;
            if (!anchoredPrevClose && item.price > 0) {
              anchoredPrevClose = item.price / (1 + (item.changePercent || 0) / 100);
              if (Number.isFinite(anchoredPrevClose) && anchoredPrevClose > 0) {
                livePrevCloseMap.set(item.id, anchoredPrevClose);
              }
            }

            // FAST-PATH 1: Crypto -> Cached Binance snapshot + sanity guard (zero cross-exchange jumping!)
            if (item.category === 'CRYPTO') {
              try {
                const binSnap = await fetchCachedBinanceSnapshot();
                const safeTick = resolveSafeCryptoTick(item.symbol, item.price, binSnap);
                if (safeTick) {
                  livePrice = safeTick.price;
                  liveChangePct = safeTick.changePercent;
                  dayHigh = safeTick.high;
                  dayLow = safeTick.low;
                  gotTvQuote = true;
                } else {
                  const bSym = getSafeBinanceUsdtPair(item.symbol);
                  if (bSym) {
                    const bRes = await fetch(
                      `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(bSym)}`,
                      { signal: AbortSignal.timeout(1200) }
                    );
                    if (bRes.ok) {
                      const bJson = (await bRes.json()) as any;
                      const lp = parseFloat(bJson?.lastPrice);
                      const cp = parseFloat(bJson?.priceChangePercent);
                      const hp = parseFloat(bJson?.highPrice);
                      const lwp = parseFloat(bJson?.lowPrice);
                      if (isPlausibleLiveTick(lp, item.price)) {
                        livePrice = Number(lp.toFixed(pxDec));
                        if (Number.isFinite(cp)) liveChangePct = Number(cp.toFixed(2));
                        if (Number.isFinite(hp)) dayHigh = Number(hp.toFixed(pxDec));
                        if (Number.isFinite(lwp)) dayLow = Number(lwp.toFixed(pxDec));
                        gotTvQuote = true;
                      }
                    }
                  }
                }
              } catch {
                // fallback below
              }
            }

            // FAST-PATH 2: Forex & Spot Gold/Silver -> Swissquote BBO direct (returns immediately in ~90-180ms without waiting for Yahoo/TV!)
            const pairRaw = item.symbol || item.id.split(':')[1] || '';
            const isSqSpot =
              (item.id === 'OANDA:XAUUSD' ||
                item.id === 'OANDA:XAGUSD' ||
                item.id === 'TVC:SILVER' ||
                item.symbol === 'XAGUSD' ||
                item.category === 'FOREX') &&
              /^[A-Z]{6}$/.test(pairRaw);

            if (!gotTvQuote && isSqSpot) {
              try {
                const sqRes = await fetch(
                  `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${pairRaw.slice(
                    0,
                    3
                  )}/${pairRaw.slice(3, 6)}?_ts=${Date.now()}`,
                  { signal: AbortSignal.timeout(950) }
                );
                if (sqRes.ok) {
                  const best = pickTightestSwissquoteMid(await sqRes.json());
                  if (best && best.mid > 0) {
                    const mid = Number(best.mid.toFixed(pxDec));
                    livePrice = mid;
                    if (anchoredPrevClose > 0) {
                      liveChangePct = Number((((mid - anchoredPrevClose) / anchoredPrevClose) * 100).toFixed(2));
                    }
                    if (dayHigh !== null && mid > dayHigh) dayHigh = mid;
                    if (dayLow !== null && mid < dayLow) dayLow = mid;
                    gotTvQuote = true;
                  }
                }
              } catch {
                // fallback to TV/Yahoo below
              }
            }

            // FAST-PATH 3 (fast=1 for Stocks/ETFs/Minerals): Race Yahoo Spark vs TradingView — fastest wins in ~120-250ms!
            if (!gotTvQuote && fastMode) {
              const yahooHost = Date.now() % 2 === 0 ? 'query1.finance.yahoo.com' : 'query2.finance.yahoo.com';
              const sparkFast = fetch(
                `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(
                  ySym
                )}?range=1d&interval=1m&includePrePost=true&_ts=${Date.now()}`,
                {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                  signal: AbortSignal.timeout(1100),
                }
              ).then(async (r) => {
                if (!r.ok) throw new Error('yahoo-fail');
                const yJson = (await r.json()) as any;
                const meta = yJson?.chart?.result?.[0]?.meta;
                const regPx = typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0 ? meta.regularMarketPrice : 0;
                if (!regPx) throw new Error('yahoo-empty');
                const pClose =
                  typeof meta?.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
                    ? meta.chartPreviousClose
                    : typeof meta?.previousClose === 'number' && meta.previousClose > 0
                    ? meta.previousClose
                    : anchoredPrevClose;
                if (pClose > 0) livePrevCloseMap.set(item.id, pClose);
                const px = Number(regPx.toFixed(pxDec));
                const chg = pClose > 0 ? Number((((px - pClose) / pClose) * 100).toFixed(2)) : liveChangePct;
                return {
                  price: px,
                  changePercent: chg,
                  preMarketPrice: typeof meta?.preMarketPrice === 'number' && meta.preMarketPrice > 0 ? Number(meta.preMarketPrice.toFixed(2)) : null,
                  preMarketChangePct: typeof meta?.preMarketChangePercent === 'number' ? Number(meta.preMarketChangePercent.toFixed(2)) : null,
                  postMarketPrice: typeof meta?.postMarketPrice === 'number' && meta.postMarketPrice > 0 ? Number(meta.postMarketPrice.toFixed(2)) : null,
                  postMarketChangePct: typeof meta?.postMarketChangePercent === 'number' ? Number(meta.postMarketChangePercent.toFixed(2)) : null,
                  dayHigh: typeof meta?.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0 ? Number(meta.regularMarketDayHigh.toFixed(pxDec)) : dayHigh,
                  dayLow: typeof meta?.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0 ? Number(meta.regularMarketDayLow.toFixed(pxDec)) : dayLow,
                };
              });

              const tvFast =
                Date.now() > tvCooldownUntilMs
                  ? fetch('https://scanner.tradingview.com/global/scan', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        symbols: { tickers: [item.id] },
                        columns: [
                          'close',
                          'change',
                          'premarket_close',
                          'premarket_change',
                          'postmarket_close',
                          'postmarket_change',
                          'high',
                          'low',
                        ],
                      }),
                      signal: AbortSignal.timeout(1000),
                    }).then(async (r) => {
                      if (r.status === 429) {
                        tvCooldownUntilMs = Date.now() + 65_000;
                        throw new Error('tv-429');
                      }
                      if (!r.ok) throw new Error('tv-fail');
                      const tvJson = (await r.json()) as any;
                      const d = tvJson?.data?.[0]?.d;
                      if (!Array.isArray(d) || typeof d[0] !== 'number' || d[0] <= 0) throw new Error('tv-empty');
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
                const fastWinner = await new Promise<Awaited<typeof sparkFast>>((resolve, reject) => {
                  let failures = 0;
                  const racers = [sparkFast, tvFast];
                  for (const p of racers) {
                    p.then(resolve).catch(() => {
                      failures += 1;
                      if (failures >= racers.length) reject(new Error('all-failed'));
                    });
                  }
                });
                livePrice = fastWinner.price;
                liveChangePct = fastWinner.changePercent;
                if (fastWinner.preMarketPrice !== null) preMarketPrice = fastWinner.preMarketPrice;
                if (fastWinner.preMarketChangePct !== null) preMarketChangePct = fastWinner.preMarketChangePct;
                if (fastWinner.postMarketPrice !== null) postMarketPrice = fastWinner.postMarketPrice;
                if (fastWinner.postMarketChangePct !== null) postMarketChangePct = fastWinner.postMarketChangePct;
                if (fastWinner.dayHigh !== null) dayHigh = fastWinner.dayHigh;
                if (fastWinner.dayLow !== null) dayLow = fastWinner.dayLow;
                gotTvQuote = true;
              } catch {
                // fallback to full path below
              }
            }

            // Full path (first tick or fallback): TradingView + Yahoo 1m Chart with full extended hours
            const tvPromise =
              !gotTvQuote && Date.now() > tvCooldownUntilMs
                ? fetch('https://scanner.tradingview.com/global/scan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      symbols: { tickers: [item.id] },
                      columns: [
                        'close',
                        'change',
                        'premarket_close',
                        'premarket_change',
                        'postmarket_close',
                        'postmarket_change',
                        'high',
                        'low',
                      ],
                    }),
                    signal: AbortSignal.timeout(1500),
                  }).catch(() => null)
                : Promise.resolve(null);

            const yahooHost = Date.now() % 2 === 0 ? 'query1.finance.yahoo.com' : 'query2.finance.yahoo.com';
            const yahooPromise = !gotTvQuote
              ? fetch(
                  `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(
                    ySym
                  )}?range=1d&interval=1m&includePrePost=true&_ts=${Date.now()}`,
                  {
                    headers: { 'User-Agent': 'Mozilla/5.0' },
                    signal: AbortSignal.timeout(1600),
                  }
                ).catch(() => null)
              : Promise.resolve(null);

            const [tvRes, yRes] = await Promise.all([tvPromise, yahooPromise]);

            if (tvRes) {
              if (tvRes.status === 429) {
                tvCooldownUntilMs = Date.now() + 65_000;
              } else if (tvRes.ok) {
                try {
                  const tvJson = (await tvRes.json()) as any;
                  const d = tvJson?.data?.[0]?.d;
                  if (Array.isArray(d) && typeof d[0] === 'number' && d[0] > 0) {
                    gotTvQuote = true;
                    livePrice = Number(d[0].toFixed(pxDec));
                    if (typeof d[1] === 'number') liveChangePct = Number(d[1].toFixed(2));
                    if (typeof d[2] === 'number' && d[2] > 0) preMarketPrice = Number(d[2].toFixed(pxDec));
                    if (typeof d[3] === 'number') preMarketChangePct = Number(d[3].toFixed(2));
                    if (typeof d[4] === 'number' && d[4] > 0) postMarketPrice = Number(d[4].toFixed(pxDec));
                    if (typeof d[5] === 'number') postMarketChangePct = Number(d[5].toFixed(2));
                    if (typeof d[6] === 'number' && d[6] > 0) dayHigh = Number(d[6].toFixed(pxDec));
                    if (typeof d[7] === 'number' && d[7] > 0) dayLow = Number(d[7].toFixed(pxDec));
                  }
                } catch {}
              }
            }

            if (yRes && yRes.ok) {
              try {
                const yJson = (await yRes.json()) as any;
                const yResult = yJson?.chart?.result?.[0];
                const meta = yResult?.meta;
                const prevClose =
                  typeof meta?.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
                    ? meta.chartPreviousClose
                    : typeof meta?.previousClose === 'number' && meta.previousClose > 0
                    ? meta.previousClose
                    : null;

                if (!gotTvQuote && typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0) {
                  livePrice = Number(meta.regularMarketPrice.toFixed(pxDec));
                  if (prevClose) {
                    liveChangePct = Number((((livePrice - prevClose) / prevClose) * 100).toFixed(2));
                  }
                }
                if (dayHigh === null && typeof meta?.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0) {
                  dayHigh = Number(meta.regularMarketDayHigh.toFixed(pxDec));
                }
                if (dayLow === null && typeof meta?.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0) {
                  dayLow = Number(meta.regularMarketDayLow.toFixed(pxDec));
                }

                const baseRef = livePrice;
                if (preMarketPrice === null && typeof meta?.preMarketPrice === 'number' && meta.preMarketPrice > 0) {
                  preMarketPrice = Number(meta.preMarketPrice.toFixed(pxDec));
                  preMarketChangePct =
                    typeof meta.preMarketChangePercent === 'number'
                      ? Number(meta.preMarketChangePercent.toFixed(2))
                      : baseRef > 0
                      ? Number((((preMarketPrice - baseRef) / baseRef) * 100).toFixed(2))
                      : null;
                }
                if (postMarketPrice === null && typeof meta?.postMarketPrice === 'number' && meta.postMarketPrice > 0) {
                  postMarketPrice = Number(meta.postMarketPrice.toFixed(pxDec));
                  postMarketChangePct =
                    typeof meta.postMarketChangePercent === 'number'
                      ? Number(meta.postMarketChangePercent.toFixed(2))
                      : baseRef > 0
                      ? Number((((postMarketPrice - baseRef) / baseRef) * 100).toFixed(2))
                      : null;
                }
                if (
                  typeof meta?.fulldayPrice === 'number' &&
                  meta.fulldayPrice > 0 &&
                  Math.abs(meta.fulldayPrice - baseRef) > 0.005
                ) {
                  overnightPrice = Number(meta.fulldayPrice.toFixed(pxDec));
                  overnightChangePct =
                    typeof meta.fulldayChangePercent === 'number'
                      ? Number(meta.fulldayChangePercent.toFixed(2))
                      : baseRef > 0
                      ? Number((((overnightPrice - baseRef) / baseRef) * 100).toFixed(2))
                      : null;
                }

                if (isUSAsset && (preMarketPrice === null || postMarketPrice === null)) {
                  const tsArr: number[] = yResult?.timestamp || [];
                  const closeArr: (number | null)[] = yResult?.indicators?.quote?.[0]?.close || [];
                  const gmtOffset = typeof meta?.gmtoffset === 'number' ? meta.gmtoffset : -18000;
                  for (let i = tsArr.length - 1; i >= 0; i--) {
                    const cVal = closeArr[i];
                    if (typeof cVal !== 'number' || cVal <= 0) continue;
                    const localDate = new Date((tsArr[i] + gmtOffset) * 1000);
                    const mins = localDate.getUTCHours() * 60 + localDate.getUTCMinutes();
                    if (postMarketPrice === null && mins >= 16 * 60 && mins < 20 * 60) {
                      postMarketPrice = Number(cVal.toFixed(2));
                      if (baseRef > 0) {
                        postMarketChangePct = Number((((postMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
                      }
                    }
                    if (preMarketPrice === null && mins >= 4 * 60 && mins < 9 * 60 + 30) {
                      preMarketPrice = Number(cVal.toFixed(2));
                      if (baseRef > 0) {
                        preMarketChangePct = Number((((preMarketPrice - baseRef) / baseRef) * 100).toFixed(2));
                      }
                    }
                    if (preMarketPrice !== null && postMarketPrice !== null) break;
                  }
                }
              } catch {
                // keep TV/cached price
              }
            }

            // Update in-memory item so scanner & portfolio stay synced too
            item.price = livePrice;
            item.changePercent = liveChangePct;
            if (dayHigh !== null) item.dayHigh = dayHigh;
            if (dayLow !== null) item.dayLow = dayLow;
            if (item.session === 'PRE_MARKET' && preMarketPrice !== null) {
              item.extPrice = preMarketPrice;
              item.extChangePercent = preMarketChangePct;
              item.extLabel = 'Pre-Market';
            } else if (item.session === 'POST_MARKET' && postMarketPrice !== null) {
              item.extPrice = postMarketPrice;
              item.extChangePercent = postMarketChangePct;
              item.extLabel = 'After-Hours';
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                price: livePrice,
                changePercent: liveChangePct,
                preMarketPrice,
                preMarketChangePct,
                postMarketPrice,
                postMarketChangePct,
                overnightPrice,
                overnightChangePct,
                dayHigh,
                dayLow,
                updatedAt: new Date().toISOString(),
              })
            );
            return;
          }

          if (pathname === '/api/universe/detail') {
            const id = (parsed.searchParams.get('id') || '').trim();
            const item = universeById.get(id) || universeBySymbol.get(id);
            if (!item) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: `ไม่พบสินทรัพย์ ${id}` }));
              return;
            }

            // Fast 45s cache for detail + Python AI report (always patched with latest live RAM price!)
            const cachedDetail = detailResponseCache.get(item.id);
            if (!force && cachedDetail && cachedDetail.expiresAt > Date.now()) {
              const freshPayload = {
                ...cachedDetail.payload,
                item: { ...item },
              };
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify(freshPayload));
              return;
            }

            // Refresh latest live price in parallel with candles/news/holders so AI always analyzes the exact real-time price!
            const liveTickPromise =
              Date.now() > tvCooldownUntilMs
                ? fetch('https://scanner.tradingview.com/global/scan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      symbols: { tickers: [item.id] },
                      columns: [
                        'close',
                        'change',
                        'premarket_close',
                        'premarket_change',
                        'postmarket_close',
                        'postmarket_change',
                        'high',
                        'low',
                      ],
                    }),
                    signal: AbortSignal.timeout(2500),
                  }).catch(() => null)
                : Promise.resolve(null);

            const [candles, news, holders, liveTvRes] = await Promise.all([
              fetchAssetDailyCandles(item),
              fetchRealAssetNews(item),
              fetchRealHolders(item),
              liveTickPromise,
            ]);

            if (liveTvRes) {
              if (liveTvRes.status === 429) {
                tvCooldownUntilMs = Date.now() + 65_000;
              } else if (liveTvRes.ok) {
                try {
                  const tvJson = (await liveTvRes.json()) as any;
                  const d = tvJson?.data?.[0]?.d;
                  if (Array.isArray(d) && typeof d[0] === 'number' && d[0] > 0) {
                    const dec = item.priceDecimals ?? 2;
                    item.price = Number(d[0].toFixed(dec));
                    if (typeof d[1] === 'number') item.changePercent = Number(d[1].toFixed(2));
                    if (typeof d[6] === 'number' && d[6] > 0) item.dayHigh = Number(d[6].toFixed(dec));
                    if (typeof d[7] === 'number' && d[7] > 0) item.dayLow = Number(d[7].toFixed(dec));
                    const preP = typeof d[2] === 'number' && d[2] > 0 ? Number(d[2].toFixed(dec)) : null;
                    const preC = typeof d[3] === 'number' ? Number(d[3].toFixed(2)) : null;
                    const postP = typeof d[4] === 'number' && d[4] > 0 ? Number(d[4].toFixed(dec)) : null;
                    const postC = typeof d[5] === 'number' ? Number(d[5].toFixed(2)) : null;
                    if (item.session === 'PRE_MARKET' && preP !== null) {
                      item.extPrice = preP;
                      item.extChangePercent = preC;
                      item.extLabel = 'Pre-Market';
                    } else if (item.session === 'POST_MARKET' && postP !== null) {
                      item.extPrice = postP;
                      item.extChangePercent = postC;
                      item.extLabel = 'After-Hours';
                    }
                  }
                } catch {}
              }
            }

            const [companyProfile, marketSnapshot, dividendReport] = await Promise.all([
              fetchRealCompanyProfile(item, holders, news),
              fetchRealMarketSnapshot(item, candles),
              fetchRealDividendReport(item),
            ]);

            // Run Python AI with the exact fresh live price + full historical candles + extended-hours snapshot!
            const aiReport = await generateAIReport(item, candles, news, holders, marketSnapshot);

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

            detailResponseCache.set(item.id, {
              expiresAt: Date.now() + 45_000,
              payload: detailPayload,
            });
            if (detailResponseCache.size > 120) {
              const oldestKey = detailResponseCache.keys().next().value;
              if (oldestKey) detailResponseCache.delete(oldestKey);
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(detailPayload));
            return;
          }

          // ── Extended Multi-Timeframe Chart Endpoint (+ Infinite Scroll Backfill via &before=<unixSec>) ──
          if (pathname === '/api/universe/chart') {
            const id = (parsed.searchParams.get('id') || '').trim();
            const tf = (parsed.searchParams.get('tf') || '3M').trim().toUpperCase();
            const beforeRaw = Number(parsed.searchParams.get('before') || '0');
            const item = universeById.get(id) || universeBySymbol.get(id.toUpperCase());
            if (!item) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: `ไม่พบสินทรัพย์ ${id}` }));
              return;
            }
            if (Number.isFinite(beforeRaw) && beforeRaw > 0) {
              const older = await fetchOlderCandlesBefore(item, tf, Math.floor(beforeRaw));
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  tf,
                  before: Math.floor(beforeRaw),
                  candles: older.candles,
                  hasMore: older.hasMore,
                })
              );
              return;
            }
            const candles = await fetchAssetCandlesForTimeframe(item, tf);
            const firstClose = candles[0]?.close || item.price || 1;
            const lastClose = candles[candles.length - 1]?.close || item.price || firstClose;
            const periodChangePct = firstClose > 0 ? Number((((lastClose - firstClose) / firstClose) * 100).toFixed(2)) : 0;
            const periodHigh = candles.length ? Math.max(...candles.map((c) => c.high || c.close)) : item.price;
            const periodLow = candles.length ? Math.min(...candles.map((c) => c.low || c.close)) : item.price;

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                tf,
                candles,
                periodChangePct,
                periodHigh,
                periodLow,
              })
            );
            return;
          }

          // ── Real-Time Thai News Translation Endpoint ──
          if (pathname === '/api/universe/translate' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const texts: string[] = Array.isArray(body?.texts)
              ? body.texts.slice(0, 24).map((t: any) => String(t || ''))
              : [];
            const translations = await translateBatchToThai(texts);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ translations }));
            return;
          }

          // ── Stock Compare (up to 8 assets side-by-side with real candles + AI) ──
          if (pathname === '/api/universe/compare') {
            const rawIds = (parsed.searchParams.get('ids') || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 8);
            const fullHistory = parsed.searchParams.get('full') === '1';

            const resolvedItems = rawIds
              .map((id) => universeById.get(id) || universeBySymbol.get(id.toUpperCase()))
              .filter((x): x is UniverseAssetItem => Boolean(x));

            const compared = await Promise.all(
              resolvedItems.map(async (item) => {
                const cached = !fullHistory ? detailResponseCache.get(item.id) : null;
                if (cached && cached.expiresAt > Date.now()) {
                  return {
                    item: { ...item },
                    candles: cached.payload.candles || [],
                    aiReport: cached.payload.aiReport || null,
                  };
                }
                const candles = fullHistory
                  ? await fetchAssetCandlesForTimeframe(item, '5Y')
                  : await fetchAssetDailyCandles(item);
                const aiReport = await generateAIReport(item, candles, [], {
                  sourceLabel: 'Market Data',
                  institutionalPct: null,
                  totalHoldingsValue: null,
                  totalSharesOut: null,
                  gurus: [],
                  topInstitutions: [],
                  note: '',
                });
                return { item, candles, aiReport };
              })
            );

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ items: compared }));
            return;
          }

          // ── Real-Data DCA Simulator (1Y–5Y monthly historical prices from Yahoo Finance) ──
          if (pathname === '/api/universe/dca') {
            const id = (parsed.searchParams.get('id') || '').trim();
            const years = Math.min(5, Math.max(1, Number(parsed.searchParams.get('years') || 3)));
            const monthlyThb = Math.min(10_000_000, Math.max(500, Number(parsed.searchParams.get('monthlyThb') || 5000)));
            const item = universeById.get(id) || universeBySymbol.get(id.toUpperCase());
            if (!item) {
              res.statusCode = 404;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ error: `ไม่พบสินทรัพย์ ${id}` }));
              return;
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

            try {
              const yRes = await fetch(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
                  ySym
                )}?range=${years}y&interval=1mo`,
                {
                  headers: { 'User-Agent': 'Mozilla/5.0' },
                  signal: AbortSignal.timeout(5000),
                }
              );
              if (yRes.ok) {
                const yJson = (await yRes.json()) as any;
                const r0 = yJson?.chart?.result?.[0];
                const tsArr: number[] = r0?.timestamp || [];
                const closes: (number | null)[] = r0?.indicators?.quote?.[0]?.close || [];
                for (let i = 0; i < tsArr.length; i++) {
                  const c = closes[i];
                  if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
                  const dt = new Date(tsArr[i] * 1000);
                  const dateStr = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
                  // deduplicate same YYYY-MM
                  if (monthlyPoints.length > 0 && monthlyPoints[monthlyPoints.length - 1].dateStr === dateStr) {
                    monthlyPoints[monthlyPoints.length - 1].close = Number(c.toFixed(pxDec));
                  } else {
                    monthlyPoints.push({ dateStr, close: Number(c.toFixed(pxDec)) });
                  }
                }
              }
            } catch {}

            // Fallback to daily candles resampled monthly if Yahoo monthly failed
            if (monthlyPoints.length < 3) {
              const daily = await fetchAssetDailyCandles(item);
              const byMonth = new Map<string, number>();
              for (const c of daily) {
                const ym = (c.dateStr || '').slice(0, 7);
                if (ym && c.close > 0) byMonth.set(ym, c.close);
              }
              for (const [dateStr, close] of byMonth.entries()) {
                monthlyPoints.push({ dateStr, close });
              }
            }

            // Compute exact monthly DCA simulation
            let totalInvestedTHB = 0;
            let totalShares = 0;
            let peakVal = 0;
            let maxDrawdownPct = 0;
            const series: Array<{
              dateStr: string;
              price: number;
              investedTHB: number;
              valueTHB: number;
              shares: number;
              pnlPct: number;
            }> = [];

            for (const pt of monthlyPoints) {
              const priceInTHB = isUSD ? pt.close * fxRate : pt.close;
              if (priceInTHB <= 0) continue;
              const boughtShares = monthlyThb / priceInTHB;
              totalShares += boughtShares;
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

            // Mark final value at current live price
            const latestPrice = item.price > 0 ? item.price : monthlyPoints[monthlyPoints.length - 1]?.close || 0;
            const latestPriceTHB = isUSD ? latestPrice * fxRate : latestPrice;
            const finalValueTHB = totalShares * latestPriceTHB;
            const totalProfitTHB = finalValueTHB - totalInvestedTHB;
            const totalReturnPct = totalInvestedTHB > 0 ? (totalProfitTHB / totalInvestedTHB) * 100 : 0;
            const avgCostNative =
              totalShares > 0
                ? (isUSD ? totalInvestedTHB / fxRate : totalInvestedTHB) / totalShares
                : 0;
            const actualYears = Math.max(0.25, series.length / 12);
            const cagrPct =
              totalInvestedTHB > 0 && finalValueTHB > 0
                ? (Math.pow(finalValueTHB / totalInvestedTHB, 1 / actualYears) - 1) * 100
                : 0;

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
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
              })
            );
            return;
          }

          // ── Local Python AI Portfolio Health, Dividend & Earnings/XD Calendar ──
          if (pathname === '/api/universe/portfolio-health' && req.method === 'POST') {
            const chunks: Buffer[] = [];
            for await (const ch of req) chunks.push(Buffer.from(ch));
            const rawBody = Buffer.concat(chunks).toString('utf8');
            const body = rawBody ? JSON.parse(rawBody) : {};
            const inputHoldings = Array.isArray(body.holdings) ? body.holdings : [];
            const watchlistIds: string[] = Array.isArray(body.watchlistIds) ? body.watchlistIds : [];
            const usdRate = Number(body.usdThbRate) || liveFXMap?.USD?.priceTHB || 34.0;

            const enrichedHoldings = inputHoldings.map((h: any) => {
              const u =
                universeById.get(h.assetId) ||
                universeBySymbol.get(String(h.symbol || '').toUpperCase());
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
              .map((wid) => universeById.get(wid) || universeBySymbol.get(wid.toUpperCase()))
              .filter((x): x is UniverseAssetItem => Boolean(x))
              .map((u) => ({
                id: u.id,
                symbol: u.symbol,
                name: u.name,
                divYield: u.divYield ?? 0,
                nextEarningsTs: u.nextEarningsTs ?? null,
                upcomingExDivTs: u.upcomingExDivTs ?? null,
              }));

            const finalHealthReport = runOnDevicePortfolioHealth({
              holdings: enrichedHoldings,
              watchlist: enrichedWatchlist,
              usdThbRate: usdRate,
            });

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(finalHealthReport));
            return;
          }

          if (pathname === '/api/universe/economic-calendar') {
            if (econCalCache && econCalCache.expiresAt > Date.now()) {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  events: econCalCache.events,
                  updatedAt: new Date().toISOString(),
                })
              );
              return;
            }
            const [thisWk, nextWk] = await Promise.all([
              fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
                headers: { 'User-Agent': 'Mozilla/5.0' },
                signal: AbortSignal.timeout(4500),
              })
                .then((r) => (r.ok ? r.json() : []))
                .catch(() => []),
              fetch('https://nfs.faireconomy.media/ff_calendar_nextweek.json', {
                headers: { 'User-Agent': 'Mozilla/5.0' },
                signal: AbortSignal.timeout(4500),
              })
                .then((r) => (r.ok ? r.json() : []))
                .catch(() => []),
            ]);
            const raw = [
              ...(Array.isArray(thisWk) ? thisWk : []),
              ...(Array.isArray(nextWk) ? nextWk : []),
            ];
            const events = normalizeEconomicEvents(raw);
            if (events.length > 0) {
              econCalCache = { expiresAt: Date.now() + 15 * 60 * 1000, events };
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                events: events.length > 0 ? events : econCalCache?.events || [],
                updatedAt: new Date().toISOString(),
              })
            );
            return;
          }

          res.statusCode = 404;
          res.end(JSON.stringify({ error: 'Unknown endpoint' }));
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
        }
      });
    },
  };
}
