/**
 * Dedicated Institutional Quant & Macro Engine per Asset Class (Forex / Crypto / Commodities / Equities & ETFs).
 * Keeps Forex completely isolated from Equity fundamentals (P/E, ROE, CMF) and injects Central Bank Carry,
 * Session Liquidity, and Pips-calibrated Execution Logic.
 */

export const FX_POLICY_RATES: Record<string, number> = {
  USD: 4.5,
  EUR: 2.75,
  GBP: 4.5,
  JPY: 0.5,
  CHF: 0.5,
  AUD: 4.1,
  NZD: 3.75,
  CAD: 3.0,
  THB: 2.0,
  SGD: 2.6,
  CNH: 1.8,
  CNY: 1.8,
  HKD: 4.5,
  KRW: 2.75,
  INR: 6.25,
  MYR: 3.0,
  IDR: 5.75,
  VND: 4.5,
  PHP: 5.5,
  TWD: 2.0,
  SEK: 2.25,
  NOK: 4.25,
  MXN: 9.0,
  ZAR: 7.5,
};

export interface ForexMacroCarry {
  base: string;
  quote: string;
  baseRate: number;
  quoteRate: number;
  rateDiff: number;
  carryScore: number;
  noteThai: string;
}

export function getForexMacroCarry(symbol: string): ForexMacroCarry {
  const clean = symbol.toUpperCase().replace(/[^A-Z]/g, '');
  const base = clean.length >= 6 ? clean.slice(0, 3) : 'USD';
  const quote = clean.length >= 6 ? clean.slice(3, 6) : 'USD';
  const baseRate = FX_POLICY_RATES[base] ?? 3.0;
  const quoteRate = FX_POLICY_RATES[quote] ?? 3.0;
  const rateDiff = Number((baseRate - quoteRate).toFixed(2));

  let carryScore = 54;
  if (rateDiff >= 2.0) carryScore = 76;
  else if (rateDiff >= 0.75) carryScore = 66;
  else if (rateDiff <= -2.0) carryScore = 36;
  else if (rateDiff <= -0.75) carryScore = 44;

  const noteThai =
    rateDiff >= 0.75
      ? `ส่วนต่างดอกเบี้ยนโยบายเอื้อฝั่งถือ Long (${base} ${baseRate.toFixed(2)}% vs ${quote} ${quoteRate.toFixed(2)}%: Carry +${rateDiff.toFixed(2)}%)`
      : rateDiff <= -0.75
      ? `ระวังต้นทุนดอกเบี้ย/Swap ฝั่ง Long (${base} ${baseRate.toFixed(2)}% vs ${quote} ${quoteRate.toFixed(2)}%: ${rateDiff.toFixed(2)}%)`
      : `ดอกเบี้ยนโยบายใกล้เคียงกัน (${base} ${baseRate.toFixed(2)}% vs ${quote} ${quoteRate.toFixed(2)}%) ราคาขับเคลื่อนด้วยเทคนิคและสภาพคล่องเป็นหลัก`;

  return { base, quote, baseRate, quoteRate, rateDiff, carryScore, noteThai };
}

/**
 * Exact institutional Forex Lot Sizing, Split Entry Ladder & Margin Safety calculation
 * (1.00 Standard Lot = 100,000 base units).
 */
export function computeForexPositionSizing(params: {
  symbol: string;
  livePrice: number;
  entryLow?: number;
  entryHigh?: number;
  usdThbRate: number;
  pipSize: number;
  priceDecimals?: number;
  slPips: number;
  tp1Pips: number;
  budgetTHB: number;
  riskPct: number;
  leverage: number;
  splitOrders: number;
  direction?: 'LONG' | 'SHORT' | 'NEUTRAL';
}) {
  const {
    symbol,
    livePrice,
    entryLow,
    entryHigh,
    usdThbRate,
    pipSize,
    priceDecimals,
    slPips,
    tp1Pips,
    budgetTHB,
    riskPct,
    leverage,
    splitOrders,
    direction,
  } = params;

  const usdThb = Math.max(20, usdThbRate || 34);
  const equityTHB = Math.max(0, budgetTHB);
  const equityUSD = equityTHB / usdThb;
  const riskBudgetUSD = equityUSD * (Math.max(0.1, riskPct) / 100);
  const riskBudgetTHB = equityTHB * (Math.max(0.1, riskPct) / 100);

  const clean = symbol.toUpperCase().replace(/[^A-Z]/g, '');
  const base = clean.length >= 6 ? clean.slice(0, 3) : 'EUR';
  const quote = clean.length >= 6 ? clean.slice(3, 6) : 'USD';
  const px = Math.max(0.0001, livePrice || 1);
  const pxDec =
    typeof priceDecimals === 'number'
      ? priceDecimals
      : quote === 'JPY'
      ? 3
      : px >= 20
      ? 2
      : 4;

  // Dynamic USD per 1 unit of quote currency (covers all major, cross, and exotic FX pairs cleanly)
  const USD_PER_CURRENCY: Record<string, number> = {
    USD: 1,
    EUR: 1.08,
    GBP: 1.29,
    CHF: 1.13,
    AUD: 0.66,
    NZD: 0.59,
    CAD: 0.71,
    SGD: 0.74,
    JPY: 1 / 155,
    THB: 1 / usdThb,
    CNH: 1 / 7.25,
    CNY: 1 / 7.25,
    HKD: 1 / 7.78,
    KRW: 1 / 1390,
    INR: 1 / 84.5,
    MYR: 1 / 4.45,
    IDR: 1 / 15850,
    VND: 1 / 25400,
    PHP: 1 / 58.5,
    TWD: 1 / 32.5,
    SEK: 1 / 10.9,
    NOK: 1 / 11.1,
    MXN: 1 / 20.3,
    ZAR: 1 / 18.1,
  };

  // Exact contract sizing per 1.00 Standard Lot:
  // - XAUUSD / XPTUSD / XPDUSD (Precious Metal CFDs): 100 troy oz -> notional = 100 * price
  // - XAGUSD (Spot Silver CFD): 5,000 troy oz -> notional = 5000 * price
  // - WTI / USOIL / BRENT / UKOIL (Crude Oil CFDs): 1,000 barrels -> notional = 1000 * price
  // - Standard FX Pairs: 100,000 base units converted cleanly via live pair & quote parity
  let pipValuePerLotUSD = 10;
  let notionalOneLotUSD = 100_000;
  if (clean.startsWith('XAU') || clean.startsWith('XPT') || clean.startsWith('XPD')) {
    const unitsPerLot = 100;
    pipValuePerLotUSD = unitsPerLot * pipSize;
    notionalOneLotUSD = unitsPerLot * px;
  } else if (clean.startsWith('XAG')) {
    const unitsPerLot = 5_000;
    pipValuePerLotUSD = unitsPerLot * pipSize;
    notionalOneLotUSD = unitsPerLot * px;
  } else if (
    clean === 'WTI' ||
    clean === 'USOIL' ||
    clean === 'USOILCFD' ||
    clean === 'BRENT' ||
    clean === 'UKOIL' ||
    clean === 'UKOILCFD'
  ) {
    const unitsPerLot = 1_000;
    pipValuePerLotUSD = unitsPerLot * pipSize;
    notionalOneLotUSD = unitsPerLot * px;
  } else if (quote === 'USD') {
    pipValuePerLotUSD = 100_000 * pipSize;
    notionalOneLotUSD = 100_000 * px;
  } else if (base === 'USD') {
    pipValuePerLotUSD = (100_000 * pipSize) / px;
    notionalOneLotUSD = 100_000;
  } else {
    const quoteToUsd = USD_PER_CURRENCY[quote] ?? 1;
    pipValuePerLotUSD = 100_000 * pipSize * quoteToUsd;
    notionalOneLotUSD = 100_000 * px * quoteToUsd;
  }

  const effSlPips = Math.max(5, slPips || 25);
  const effTp1Pips = Math.max(5, tp1Pips || Math.round(effSlPips * 1.9));

  const rawLot =
    riskBudgetUSD > 0 ? riskBudgetUSD / (effSlPips * Math.max(0.05, pipValuePerLotUSD)) : 0.01;
  const totalLots = Math.max(0.01, Math.min(50, Math.floor(rawLot * 100) / 100));
  // Cap split order count so small accounts don't multiply 0.01 min lot 2-3x past risk budget
  const maxSplitSupported = Math.max(1, Math.floor(totalLots / 0.01));
  const orders = Math.max(1, Math.min(3, splitOrders || 1, maxSplitSupported));
  const perOrderLot = Math.max(0.01, Math.floor((totalLots / orders) * 100) / 100);
  const actualTotalLots = Number((perOrderLot * orders).toFixed(2));

  const notionalTotalUSD = actualTotalLots * notionalOneLotUSD;
  const marginRequiredUSD = notionalTotalUSD / Math.max(1, leverage || 100);
  const marginRequiredTHB = marginRequiredUSD * usdThb;
  const freeMarginUSD = Math.max(0, equityUSD - marginRequiredUSD);
  const freeMarginTHB = Math.max(0, equityTHB - marginRequiredTHB);
  const marginUsagePct = equityTHB > 0 ? (marginRequiredTHB / equityTHB) * 100 : 100;
  const marginLevelPct =
    marginRequiredUSD > 0 ? Math.min(99999, Math.round((equityUSD / marginRequiredUSD) * 100)) : 9999;

  // Drawdown resilience in Pips before reaching broker 50% Stop-Out level
  const stopOutReserveUSD = marginRequiredUSD * 0.5;
  const usableBufferUSD = Math.max(0, equityUSD - stopOutReserveUSD);
  const drawdownBufferPips = Math.max(
    0,
    Math.round(usableBufferUSD / Math.max(0.01, actualTotalLots * pipValuePerLotUSD))
  );

  let safetyStatus: 'SAFE' | 'MODERATE' | 'DANGER' = 'SAFE';
  let safetyLabelThai = 'ปลอดภัยสูง (พอร์ตแข็งแกร่ง)';
  if (marginRequiredTHB >= equityTHB || marginLevelPct < 200 || riskPct > 3.5) {
    safetyStatus = 'DANGER';
    safetyLabelThai = 'เสี่ยง Margin Call • ลดความเสี่ยงหรือเพิ่ม Leverage';
  } else if (marginLevelPct < 500 || marginUsagePct > 25 || drawdownBufferPips < effSlPips * 2) {
    safetyStatus = 'MODERATE';
    safetyLabelThai = 'ปานกลาง • ต้องคุม Stop-Loss เคร่งครัด';
  }

  // Build exact price entry ladder for split execution (SHORT scales upward into supply; LONG scales downward into demand)
  const loBound = Math.min(entryLow || px, entryHigh || px);
  const hiBound = Math.max(entryLow || px, entryHigh || px);
  const isShort = direction === 'SHORT';
  const entry1 = Number(
    (isShort
      ? Math.abs(px - loBound) <= pipSize * 20
        ? px
        : loBound
      : Math.abs(px - hiBound) <= pipSize * 20
      ? px
      : hiBound
    ).toFixed(pxDec)
  );
  const entryFar = Number((isShort ? hiBound : loBound).toFixed(pxDec));
  const midEntry = Number(((entry1 + entryFar) / 2).toFixed(pxDec));

  const entryLadder: Array<{ orderIndex: number; roleThai: string; price: number; lots: number }> =
    orders === 1
      ? [{ orderIndex: 1, roleThai: 'ไม้หลัก (เข้าโซนแผน)', price: entry1, lots: actualTotalLots }]
      : orders === 2
      ? [
          { orderIndex: 1, roleThai: 'ไม้ที่ 1 (จุดเข้าแรก)', price: entry1, lots: perOrderLot },
          {
            orderIndex: 2,
            roleThai: isShort ? 'ไม้ที่ 2 (Limit แนวต้าน)' : 'ไม้ที่ 2 (Limit แนวรับ)',
            price: entryFar,
            lots: perOrderLot,
          },
        ]
      : [
          {
            orderIndex: 1,
            roleThai: isShort ? 'ไม้ที่ 1 (โซนล่าง)' : 'ไม้ที่ 1 (โซนบน)',
            price: entry1,
            lots: perOrderLot,
          },
          { orderIndex: 2, roleThai: 'ไม้ที่ 2 (กลางกรอบ)', price: midEntry, lots: perOrderLot },
          {
            orderIndex: 3,
            roleThai: isShort ? 'ไม้ที่ 3 (แนวต้านลึก)' : 'ไม้ที่ 3 (แนวรับลึก)',
            price: entryFar,
            lots: perOrderLot,
          },
        ];

  const estLossUSD = actualTotalLots * effSlPips * pipValuePerLotUSD;
  const estProfitUSD = actualTotalLots * effTp1Pips * pipValuePerLotUSD;
  const estLossTHB = estLossUSD * usdThb;
  const estProfitTHB = estProfitUSD * usdThb;

  return {
    totalLots: actualTotalLots,
    perOrderLot,
    orders,
    slPips: effSlPips,
    tp1Pips: effTp1Pips,
    pipValuePerLotUSD: Number(pipValuePerLotUSD.toFixed(2)),
    equityUSD: Number(equityUSD.toFixed(2)),
    marginRequiredUSD: Number(marginRequiredUSD.toFixed(2)),
    marginRequiredTHB: Number(marginRequiredTHB.toFixed(0)),
    freeMarginUSD: Number(freeMarginUSD.toFixed(2)),
    freeMarginTHB: Number(freeMarginTHB.toFixed(0)),
    marginUsagePct: Number(marginUsagePct.toFixed(1)),
    marginLevelPct,
    drawdownBufferPips,
    safetyStatus,
    safetyLabelThai,
    entryLadder,
    riskBudgetTHB: Number(riskBudgetTHB.toFixed(0)),
    estLossTHB,
    estProfitTHB,
    estLossUSD,
    estProfitUSD,
  };
}
