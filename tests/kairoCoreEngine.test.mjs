import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedAiEndpointUrl } from '../src/utils/aiSecurity.ts';
import {
  KAIRO_CORE_SYSTEM_PROMPT,
  parseAndGuardKairoCoreJson,
  runQuantFallbackKairoCore,
  evaluateKairoCorePlanStatus,
} from '../src/engine/kairoCoreEngine.ts';

test('isAllowedAiEndpointUrl enforces strict HTTPS for cloud and loopback-only HTTP for local LLMs', () => {
  assert.equal(isAllowedAiEndpointUrl('https://api.openai.com/v1', 'CLOUD').ok, true);
  assert.equal(
    isAllowedAiEndpointUrl('https://generativelanguage.googleapis.com/v1beta/models', 'CLOUD').ok,
    true
  );
  assert.equal(isAllowedAiEndpointUrl('http://127.0.0.1:11434', 'LOCAL').ok, true);
  assert.equal(isAllowedAiEndpointUrl('http://localhost:1234/v1', 'LOCAL').ok, true);

  // Blocked SSRF / cleartext / LAN URLs (Review Focus #3)
  assert.equal(isAllowedAiEndpointUrl('http://192.168.1.50:11434', 'LOCAL').ok, false);
  assert.equal(isAllowedAiEndpointUrl('http://evil.com/v1', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('http://127.0.0.1:11434', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('file:///etc/passwd', 'LOCAL').ok, false);
  assert.equal(isAllowedAiEndpointUrl('javascript:alert(1)', 'CLOUD').ok, false);
});

test('KAIRO_CORE_SYSTEM_PROMPT includes verbatim Dual-Engine Protocol directives', () => {
  assert.equal(KAIRO_CORE_SYSTEM_PROMPT.includes('You are "Kairo Core"'), true);
  assert.equal(KAIRO_CORE_SYSTEM_PROMPT.includes('=== THE DUAL-ENGINE PROTOCOL ==='), true);
  assert.equal(KAIRO_CORE_SYSTEM_PROMPT.includes('ENGINE A: EQUITIES & STOCKS (SPOT MARKET)'), true);
  assert.equal(KAIRO_CORE_SYSTEM_PROMPT.includes('ENGINE B: FOREX & COMMODITIES (HIGH LEVERAGE MARKET)'), true);
  assert.equal(KAIRO_CORE_SYSTEM_PROMPT.includes('=== OUTPUT PROTOCOL (STRICT JSON ONLY) ==='), true);
});

test('parseAndGuardKairoCoreJson strips fences, clamps conviction, and synthesizes mandatory Forex SL + Lot Size', () => {
  const messyLlmResponse = `Here is the setup:\n\`\`\`json
  {
    "analysis_engine": "Forex",
    "market_context": "Swept Asian low liquidity and tapped H4 bullish order block.",
    "conviction_score": 150,
    "signal": "STRONG BUY",
    "execution_plan": {
      "entry_zone": "1.0840 - 1.0855",
      "stop_loss": "",
      "take_profit_levels": ["1.0920", "1.0980"],
      "position_sizing": {
        "risk_amount_usd": "NaN",
        "recommended_size": ""
      }
    },
    "beginner_translation": "ราคาลงมาแตะแนวรับสำคัญแล้ว เป็นโซนน่าสนใจสำหรับเริ่มแบ่งซื้อด้วยความเสี่ยงต่ำ"
  }
  \`\`\`\nGood luck!`;

  const parsed = parseAndGuardKairoCoreJson(messyLlmResponse, {
    asset: {
      id: 'OANDA:EURUSD',
      symbol: 'EURUSD',
      name: 'EUR/USD',
      category: 'FOREX',
      currency: 'USD',
      price: 1.085,
      pipSize: 0.0001,
      priceDecimals: 5,
    },
    atr14: 0.0035,
    accountBalanceUsd: 10000,
    riskPct: 1,
    leverage: 100,
    usdThbRate: 34,
  });

  assert.equal(parsed.analysis_engine, 'Forex');
  assert.equal(parsed.conviction_score, 100);
  assert.equal(parsed.signal, 'STRONG BUY');
  assert.equal(Boolean(parsed.execution_plan.stop_loss && parsed.execution_plan.stop_loss !== ''), true);
  assert.equal(parsed.execution_plan.position_sizing.risk_amount_usd, '$100.00');
  assert.equal(parsed.execution_plan.position_sizing.recommended_size.includes('Lots'), true);
});

test('runQuantFallbackKairoCore routes NVDA & WHEAT to Stock and EURUSD/XAUUSD to Forex with exact schema', () => {
  const nvda = runQuantFallbackKairoCore({
    asset: {
      id: 'NASDAQ:NVDA',
      symbol: 'NVDA',
      name: 'NVIDIA Corp.',
      category: 'US_STOCK',
      currency: 'USD',
      price: 135.0,
      changePercent: 2.1,
      signal: {
        action: 'ENTRY',
        score: 78,
        rsi14: 54,
        ema20: 131,
        ema50: 126,
        sma200: 112,
        atr14: 4.5,
        support1: 128,
        resistance1: 145,
        idealEntryLow: 131,
        idealEntryHigh: 136,
        stopLoss: 126,
        takeProfit1: 155,
        takeProfit2: 175,
        trendStatus: 'UPTREND',
        trendThai: 'ขาขึ้นแข็งแกร่ง',
      },
    },
    timeframe: '3M',
    candles: [],
    accountBalanceUsd: 10000,
    riskPct: 3,
    leverage: 1,
    usdThbRate: 34,
  });

  assert.equal(nvda.analysis_engine, 'Stock');
  assert.equal(nvda.execution_plan.position_sizing.risk_amount_usd, '$300.00');
  assert.equal(nvda.execution_plan.position_sizing.recommended_size.includes('Shares'), true);

  const wheat = runQuantFallbackKairoCore({
    asset: {
      id: 'TVC:WHEAT',
      symbol: 'WHEAT',
      name: 'Wheat Futures',
      category: 'GOLD',
      currency: 'USD',
      price: 560,
      changePercent: -0.4,
      signal: {
        action: 'WAIT',
        score: 52,
        rsi14: 48,
        ema20: 558,
        ema50: 565,
        sma200: 580,
        atr14: 12,
        support1: 540,
        resistance1: 585,
        idealEntryLow: 542,
        idealEntryHigh: 552,
        stopLoss: 530,
        takeProfit1: 590,
        takeProfit2: 620,
        trendStatus: 'SIDEWAYS',
        trendThai: 'แกว่งตัวออกข้าง',
      },
    },
    timeframe: '3M',
    candles: [],
    accountBalanceUsd: 10000,
    riskPct: 3,
    leverage: 1,
    usdThbRate: 34,
  });
  assert.equal(wheat.analysis_engine, 'Stock');

  const xau = runQuantFallbackKairoCore({
    asset: {
      id: 'OANDA:XAUUSD',
      symbol: 'XAUUSD',
      name: 'Gold Spot',
      category: 'GOLD',
      currency: 'USD',
      price: 2650,
      pipSize: 0.1,
      priceDecimals: 2,
      changePercent: 0.8,
      signal: {
        action: 'ENTRY',
        score: 81,
        rsi14: 56,
        ema20: 2635,
        ema50: 2610,
        sma200: 2450,
        atr14: 18,
        support1: 2625,
        resistance1: 2690,
        idealEntryLow: 2638,
        idealEntryHigh: 2652,
        stopLoss: 2620,
        takeProfit1: 2695,
        takeProfit2: 2730,
        trendStatus: 'UPTREND',
        trendThai: 'ขาขึ้นแข็งแกร่ง',
      },
    },
    timeframe: 'H4',
    candles: [],
    accountBalanceUsd: 10000,
    riskPct: 1,
    leverage: 100,
    usdThbRate: 34,
  });
  assert.equal(xau.analysis_engine, 'Forex');
  assert.equal(xau.execution_plan.position_sizing.recommended_size.includes('Lots'), true);
});

test('evaluateKairoCorePlanStatus detects SL_BREACHED, TP1_HIT, TP2_HIT, and ACTIVE accurately', () => {
  const longPlan = {
    analysis_engine: 'Forex',
    market_context: 'Bullish OB',
    conviction_score: 80,
    signal: 'BUY',
    execution_plan: {
      entry_zone: '1.0840 - 1.0860',
      stop_loss: '1.0800',
      take_profit_levels: ['1.0920', '1.0980'],
      position_sizing: { risk_amount_usd: '$100.00', recommended_size: '0.20 Lots' },
    },
    beginner_translation: 'Buy setup.',
  };

  assert.equal(evaluateKairoCorePlanStatus(longPlan, 1.085), 'ACTIVE');
  assert.equal(evaluateKairoCorePlanStatus(longPlan, 1.093), 'TP1_HIT');
  assert.equal(evaluateKairoCorePlanStatus(longPlan, 1.099), 'TP2_HIT');
  assert.equal(evaluateKairoCorePlanStatus(longPlan, 1.079), 'SL_BREACHED');
});

test('Review Fix #2: LLM cannot override Engine A into Forex on non-CFD commodities like WHEAT', () => {
  const rogueLlm = JSON.stringify({
    analysis_engine: 'Forex',
    market_context: 'Wheat resistance test',
    conviction_score: 68,
    signal: 'BUY',
    execution_plan: {
      entry_zone: '$550 - $560',
      stop_loss: '$530',
      take_profit_levels: ['$600', '$640'],
      position_sizing: { risk_amount_usd: '$300', recommended_size: '0.50 Lots' },
    },
    beginner_translation: 'ซื้อสะสมตามแนวรับ',
  });
  const parsed = parseAndGuardKairoCoreJson(rogueLlm, {
    asset: {
      id: 'TVC:WHEAT',
      symbol: 'WHEAT',
      name: 'Wheat Futures',
      category: 'GOLD',
      currency: 'USD',
      price: 558,
      priceDecimals: 2,
    },
    atr14: 12,
    accountBalanceUsd: 10000,
    riskPct: 3,
    leverage: 1,
    usdThbRate: 34,
  });
  assert.equal(parsed.analysis_engine, 'Stock');
  assert.equal(parsed.execution_plan.position_sizing.recommended_size.includes('Shares'), true);
});

test('Review Fix #3: extractNumericPrices ignores timeframe/TP/SL prefixes and WAIT preserves bearish direction', () => {
  const prefixedShort = JSON.stringify({
    analysis_engine: 'Forex',
    market_context: 'Swept London high into H4 bearish OB',
    conviction_score: 82,
    signal: 'SELL',
    execution_plan: {
      entry_zone: 'H4 OB 1.0900 - 1.0920',
      stop_loss: 'SL: 1.0955',
      take_profit_levels: ['TP1: 1.0820 (-0.8%)', 'TP2: 1.0750 (-1.5%)'],
      position_sizing: { risk_amount_usd: '$100', recommended_size: '0.20 Lots' },
    },
    beginner_translation: 'ราคาติดแนวต้านสำคัญ โซนเหมาะสำหรับฝั่งขาย',
  });
  const parsedShort = parseAndGuardKairoCoreJson(prefixedShort, {
    asset: {
      id: 'OANDA:EURUSD',
      symbol: 'EURUSD',
      name: 'EUR/USD',
      category: 'FOREX',
      currency: 'USD',
      price: 1.091,
      pipSize: 0.0001,
      priceDecimals: 5,
    },
    atr14: 0.004,
    accountBalanceUsd: 10000,
    riskPct: 1,
    leverage: 100,
    usdThbRate: 34,
  });
  assert.equal(parsedShort._meta.levels.entryLow, 1.09);
  assert.equal(parsedShort._meta.levels.entryHigh, 1.092);
  assert.equal(parsedShort._meta.levels.stopLoss, 1.0955);
  assert.equal(parsedShort._meta.levels.tp1, 1.082);
  assert.equal(parsedShort._meta.levels.tp2, 1.075);

  const bearishWait = JSON.stringify({
    analysis_engine: 'Forex',
    market_context: 'Waiting for retest of bearish OB',
    conviction_score: 60,
    signal: 'WAIT',
    execution_plan: {
      entry_zone: '1.0860 - 1.0880',
      stop_loss: '1.0910',
      take_profit_levels: ['1.0780', '1.0720'],
      position_sizing: { risk_amount_usd: '$100', recommended_size: '0.25 Lots' },
    },
    beginner_translation: 'รอราคาเด้งเข้าแนวต้านก่อนเปิดสถานะขาย',
  });
  const parsedWait = parseAndGuardKairoCoreJson(bearishWait, {
    asset: {
      id: 'OANDA:EURUSD',
      symbol: 'EURUSD',
      name: 'EUR/USD',
      category: 'FOREX',
      currency: 'USD',
      price: 1.085,
      pipSize: 0.0001,
      priceDecimals: 5,
    },
    atr14: 0.0035,
    accountBalanceUsd: 10000,
    riskPct: 1,
    leverage: 100,
    usdThbRate: 34,
  });
  assert.equal(parsedWait._meta.levels.stopLoss, 1.091);
  assert.equal(parsedWait._meta.levels.tp1, 1.078);
  assert.equal(parsedWait._meta.levels.direction, 'SHORT');
});

test('Review Fix #6: isAllowedAiEndpointUrl rejects 0.0.0.0, 127.0.0.2, CGNAT, and IPv6 ULA/link-local in CLOUD mode', () => {
  assert.equal(isAllowedAiEndpointUrl('https://0.0.0.0/v1', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('https://127.0.0.2/v1', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('https://100.64.0.1/v1', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('https://[fe80::1]/v1', 'CLOUD').ok, false);
  assert.equal(isAllowedAiEndpointUrl('https://[fc00::1]/v1', 'CLOUD').ok, false);
});
