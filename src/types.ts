export type AssetCategory =
  | 'US_STOCK'
  | 'US_ETF'
  | 'TH_STOCK'
  | 'TH_DR'
  | 'GOLD'
  | 'FOREX'
  | 'CRYPTO';
export type TrendingFilter =
  | 'NONE'
  | 'WHALE_RACE'
  | 'SMALL_CAP_ROCKET'
  | 'NEAR_XD'
  | 'TOP_GAINERS'
  | 'TOP_LOSERS'
  | 'ETF_HIGH_DIV'
  | 'MOST_ACTIVE';
export type SectorFilter =
  | 'ALL'
  | 'TECH'
  | 'COMM'
  | 'CONSUMER'
  | 'CONSUMER_DEF'
  | 'HEALTHCARE'
  | 'INDUSTRIALS'
  | 'MATERIALS'
  | 'REAL_ESTATE'
  | 'UTILITIES'
  | 'FINANCE'
  | 'FX_MAJOR'
  | 'FX_THB'
  | 'FX_CROSS'
  | 'FX_EXOTIC';
export type SessionState = 'OPEN' | 'PRE_MARKET' | 'POST_MARKET' | 'LUNCH_BREAK' | 'CLOSED';
export type SignalAction = 'ENTRY' | 'WAIT' | 'EXIT';
export type Timeframe =
  | '1D'
  | '5D'
  | '1M'
  | '3M'
  | '6M'
  | 'YTD'
  | '1Y'
  | '3Y'
  | '5Y'
  | '10Y'
  | 'MAX'
  | 'M15'
  | 'H1'
  | 'H4'
  | 'D1'
  | 'W1'
  | 'MN';
export type TradeHorizon = 'SHORT' | 'MEDIUM' | 'LONG';
export type FXCurrencyCode =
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

export interface TechnicalSignal {
  action: SignalAction;
  actionLabel?: string;
  subLabel?: string;
  score: number;
  rsi14: number;
  ema20: number;
  ema50: number;
  sma200: number;
  macdLine?: number;
  macdSignal?: number;
  macdHistogram: number;
  bbUpper?: number;
  bbLower?: number;
  bbPercentB: number;
  atr14: number;
  volumeRatio?: number;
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
  tvRecommend: number | null;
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
  signal: TechnicalSignal;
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

export interface TimeframeTradePlan {
  horizon: TradeHorizon;
  labelThai: string;
  timeframeHint: string;
  action: SignalAction;
  actionLabelThai: string;
  direction?: 'LONG' | 'SHORT' | 'NEUTRAL';
  convictionScore: number;
  trendThai: string;
  entryLow: number;
  entryHigh: number;
  takeProfit1: number;
  takeProfit2: number;
  stopLoss: number;
  riskReward: number;
  estimatedDurationThai: string;
  durationBasisThai: string;
  invalidationThai: string;
  reasoningThai: string;
  planStepsThai: string[];
  strategyTagThai?: string;
  timeframeCode?: Timeframe;
  mtfRelation?: 'MACRO' | 'ALIGNED' | 'COUNTER_SHIFT';
  mtfAlignmentNoteThai?: string;
  winRatePct?: number | null;
  expectancyR?: number | null;
  backtestTrades?: number;
  suggestedAllocPct?: number;
  recommendedRiskPct?: number;
  sessionQualityThai?: string;
  riskMultiplierNoteThai?: string;
  planAudit?: {
    status: 'APPROVED' | 'REFINED' | 'BLOCKED';
    passedCount: number;
    totalCount: number;
    confluenceCount: number;
    estimatedEvR: number;
    summaryThai: string;
    checks: Array<{ label: string; passed: boolean; noteThai: string }>;
  };
  fxSignals?: {
    emaStackThai?: string;
    divergenceThai?: string;
    fibonacciThai?: string;
    fibLevels?: {
      fib382: number;
      fib500: number;
      fib618: number;
      ext1272: number;
      ext1618: number;
    };
    patternThai?: string;
    newsBiasThai?: string;
    smcThai?: string;
    shockAlertThai?: string | null;
    smcLevels?: {
      structureTag: 'BOS_BULL' | 'BOS_BEAR' | 'CHOCH_BULL' | 'CHOCH_BEAR' | 'RANGE';
      demandZone?: { low: number; high: number } | null;
      supplyZone?: { low: number; high: number } | null;
      bullishOB?: { low: number; high: number } | null;
      bearishOB?: { low: number; high: number } | null;
      fvgZone?: { low: number; high: number; side: 'BULL' | 'BEAR' } | null;
    };
  };
}

export type MarketRegimeCode = 'TRENDING' | 'RANGING' | 'HIGH_VOL_STRESS' | 'TRANSITION';

export interface AIQuantRegimeTelemetry {
  code: MarketRegimeCode;
  labelThai: string;
  adx: number;
  choppiness: number;
  efficiencyRatio: number;
  annVolPct: number;
  vwap20: number | null;
  zShort: number;
  zMed: number;
  zLong: number;
  earningsDaysAway: number | null;
  epsBeatStreak: number;
}

export interface AIAnalysisReport {
  generatedAt: string;
  mode: 'PYTHON_AI' | 'GEMINI_AI' | 'QUANT_AI';
  engineDomain?: 'FOREX_LEVERAGED' | 'EQUITY_SPOT';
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
  timeframePlans?: Record<TradeHorizon, TimeframeTradePlan>;
  regime?: AIQuantRegimeTelemetry;
  quantEdgeThai?: string;
  fxConfluenceSummary?: {
    emaStackThai: string;
    divergenceThai: string;
    fibonacciThai: string;
    patternThai: string;
    newsBiasThai: string;
    smcThai?: string;
    shockAlertThai?: string | null;
  };
  computedIndicators?: {
    rsi14: number;
    ema20: number;
    ema50: number;
    sma200: number;
    macdHistogram: number;
    atr14: number;
    support1: number;
    resistance1: number;
    trendStatus: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  };
}

export interface CompanyProfileReport {
  sourceLabel: string;
  companyName: string;
  sectorThai: string;
  industry: string;
  country: string;
  website: string | null;
  aboutThai: string; // บริษัทเกี่ยวกับอะไร
  productsThai: string; // ขายสินค้า/บริการอะไร
  strengthsThai: string[]; // จุดเด่นอะไรบ้าง (อ้างอิงจากข้อมูลจริง)
  strategyThai: string; // แนวทางและทิศทางธุรกิจ
}

export interface QuarterlyEpsRow {
  period: string;
  type: 'PreviousQuarter' | 'UpcomingQuarter';
  consensus: number | null;
  earnings: number | null;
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

export type FXVerdictType = 'EXCHANGE_NOW' | 'GRADUAL_DCA' | 'WAIT_THB_WEAK';

export interface FXTranche {
  step: number;
  label: string;
  targetRate: number;
  allocationPct: number;
  status: 'READY_NOW' | 'PENDING_DIP';
  note: string;
}

export interface FXCurrencyMeta {
  code: FXCurrencyCode;
  flag: string;
  svgLogoid: string;
  countryThai: string;
  currencyThai: string;
  symbolPrefix: string;
  unit: number;
  unitLabel: string;
  decimals: number;
}

export interface FXTimingAnalysis {
  meta: FXCurrencyMeta;
  currentRate: number;
  changePercent: number;
  session?: SessionState;
  avg30d: number;
  avg90d: number;
  avg1y: number;
  min1y: number;
  max1y: number;
  min90d: number;
  max90d: number;
  percentile1y: number;
  percentile90d: number;
  blendedPercentile: number;
  rsi14: number;
  ema20: number;
  sma50: number;
  sma200: number;
  dxyPrice: number | null;
  dxyChangePct: number | null;
  verdict: FXVerdictType;
  shortBadge: string;
  verdictTitle: string;
  verdictSubtitle: string;
  recommendedNowPct: number;
  headline: string;
  reasons: string[];
  tranches: FXTranche[];
  candles: RawCandle[];
}

export type AlertConditionType =
  | 'PRICE_LTE'
  | 'PRICE_GTE'
  | 'SIGNAL_ENTRY'
  | 'SIGNAL_EXIT'
  | 'FX_LTE';

export interface AlertRule {
  id: string;
  targetType: 'ASSET' | 'FX';
  targetId: string;
  symbolLabel: string;
  category?: AssetCategory;
  currency: 'USD' | 'THB';
  quoteCurrency?: string | null;
  priceDecimals?: number;
  condition: AlertConditionType;
  thresholdValue?: number;
  enabled: boolean;
  triggered: boolean;
  triggeredAt?: string;
  createdAt: string;
  note?: string;
}

export interface AlertNotificationItem {
  id: string;
  ruleId?: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  targetType: 'ASSET' | 'FX';
  targetId: string;
}

export interface UserGuidePrefs {
  watchlist: string[];
  costNotes: Record<string, number>;
  assetMemos?: Record<string, string>;
  alerts: AlertRule[];
  notifications: AlertNotificationItem[];
  autoAlertWatchlistEntry: boolean;
  soundEnabled: boolean;
  geminiApiKey?: string;
  updatedAt?: number;
}

export type TradeSide = 'BUY' | 'SELL';

export interface PortfolioTrade {
  id: string;
  assetId: string;
  symbol: string;
  assetName?: string;
  category?: AssetCategory;
  side: TradeSide;
  shares: number;
  price: number;
  currency: 'USD' | 'THB';
  fee: number;
  fxRate?: number;
  tradeDate: string; // YYYY-MM-DD
  note?: string;
  slipThumbnail?: string; // compressed data URL for ledger audit
  source?: 'SLIP_AI' | 'MANUAL';
  createdAt: string;
}

export interface SlipParseResult {
  matchedAssetId: string | null;
  matchedName: string | null;
  matchedCategory: AssetCategory | null;
  symbol: string;
  side: TradeSide;
  shares: number;
  price: number;
  currency: 'USD' | 'THB';
  fee: number;
  fxRate: number | null;
  tradeDate: string;
  totalAmount: number | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  rawNote: string;
}

export interface PortfolioHolding {
  assetId: string;
  symbol: string;
  name: string;
  category: AssetCategory;
  currency: 'USD' | 'THB';
  shares: number;
  avgCost: number;
  totalCostNative: number;
  totalCostTHB: number;
  livePrice: number;
  changePercent: number;
  marketValueNative: number;
  marketValueTHB: number;
  unrealizedPnlNative: number;
  unrealizedPnlTHB: number;
  unrealizedPnlPct: number;
  todayPnlTHB: number;
  realizedPnlNative: number;
  realizedPnlTHB: number;
  totalFeesNative: number;
  weightPct: number;
  divYield: number | null;
  estAnnualDivTHB: number;
  buyCount: number;
  sellCount: number;
  lastTradeDate: string;
  liveAsset?: UniverseAssetItem;
}

export interface PortfolioSummary {
  totalValueTHB: number;
  totalCostTHB: number;
  totalUnrealizedPnlTHB: number;
  totalUnrealizedPnlPct: number;
  totalRealizedPnlTHB: number;
  totalTodayPnlTHB: number;
  totalTodayPnlPct: number;
  totalFeesTHB: number;
  estAnnualDividendTHB: number;
  usdExposurePct: number;
  thbExposurePct: number;
  holdings: PortfolioHolding[];
  closedRealizedPnlTHB: number;
}

// ── Kairo Core Dual-Engine Hybrid AI Protocol ──

export type KairoCoreSignal = 'STRONG BUY' | 'BUY' | 'WAIT' | 'SELL' | 'STRONG SELL';
export type KairoCorePlanStatus = 'ACTIVE' | 'TP1_HIT' | 'TP2_HIT' | 'SL_BREACHED';
export type KairoAIProvider =
  | 'AUTO'
  | 'EMBEDDED_EDGE'
  | 'GEMINI'
  | 'OPENAI_COMPAT'
  | 'LOCAL_LLM'
  | 'QUANT_ONLY';

export interface KairoAIConfig {
  provider: KairoAIProvider;
  embeddedModelId: string;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiApiKey?: string;
  openaiModel: string;
  localBaseUrl: string;
  localModel: string;
  autoAnalyzeOnOpen: boolean;
  defaultAccountBalanceUsd: number;
  defaultStockRiskPct: number;
  defaultForexRiskPct: number;
  defaultForexLeverage: number;
}

export interface KairoCoreNumericLevels {
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
}

export interface KairoCoreAnalysis {
  analysis_engine: 'Stock' | 'Forex';
  market_context: string;
  conviction_score: number;
  signal: KairoCoreSignal;
  execution_plan: {
    entry_zone: string;
    stop_loss: string;
    take_profit_levels: string[];
    position_sizing: {
      risk_amount_usd: string;
      recommended_size: string;
    };
  };
  beginner_translation: string;
  _meta?: {
    provider: 'EMBEDDED_EDGE' | 'GEMINI' | 'OPENAI_COMPAT' | 'LOCAL_LLM' | 'QUANT_FALLBACK';
    model: string;
    generatedAt: string;
    latencyMs: number;
    verifiedMathNote?: string;
    levels?: KairoCoreNumericLevels;
    accountBalanceUsd?: number;
    riskPct?: number;
    leverage?: number;
  };
}
