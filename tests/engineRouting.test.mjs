import test from 'node:test';
import assert from 'node:assert/strict';
import { isLeveragedFxInstrument } from '../src/engine/forexAiEngine.ts';
import { computeForexPositionSizing } from '../src/engine/assetClassQuant.ts';

test('Engine B routes FOREX, precious metals CFDs, and major crude oil CFDs', () => {
  assert.equal(isLeveragedFxInstrument({ category: 'FOREX', symbol: 'EURUSD' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XAUUSD' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XAGUSD' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XPTUSD' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'XPDUSD' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'WTI' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'USOIL' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'BRENT' }), true);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'UKOIL' }), true);
});

test('Non-CFD commodities and spot equities stay on Engine A (not leveraged FX)', () => {
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'WHEAT' }), false);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'CORN' }), false);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'COFFEE' }), false);
  assert.equal(isLeveragedFxInstrument({ category: 'GOLD', symbol: 'NATGAS' }), false);
  assert.equal(isLeveragedFxInstrument({ category: 'US_STOCK', symbol: 'NVDA' }), false);
  assert.equal(isLeveragedFxInstrument({ category: 'CRYPTO', symbol: 'BTCUSD' }), false);
});

test('computeForexPositionSizing calculates exact contract sizes for WTI/BRENT (1000 bbl) and XPT/XPD (100 oz)', () => {
  // $10,000 balance (340,000 THB @ 34), 1% risk = $100 risk.
  // WTI @ $70, pipSize = 0.01, slPips = 100 ($1.00 SL).
  // 1 Lot = 1,000 bbl -> $10/pip -> 100 pips = $1,000/lot -> $100 / $1,000 = 0.10 Lots.
  const wti = computeForexPositionSizing({
    symbol: 'WTI',
    livePrice: 70,
    usdThbRate: 34,
    pipSize: 0.01,
    slPips: 100,
    tp1Pips: 200,
    budgetTHB: 340000,
    riskPct: 1,
    leverage: 100,
    splitOrders: 1,
  });
  assert.equal(wti.pipValuePerLotUSD, 10);
  assert.equal(wti.totalLots, 0.1);

  const brent = computeForexPositionSizing({
    symbol: 'UKOIL',
    livePrice: 74,
    usdThbRate: 34,
    pipSize: 0.01,
    slPips: 100,
    tp1Pips: 200,
    budgetTHB: 340000,
    riskPct: 1,
    leverage: 100,
    splitOrders: 1,
  });
  assert.equal(brent.pipValuePerLotUSD, 10);
  assert.equal(brent.totalLots, 0.1);

  // XPTUSD @ $950, 100 oz/lot, pipSize = 0.1 -> $10/pip -> 100 pips ($10 SL) = $1,000/lot -> 0.10 Lots
  const xpt = computeForexPositionSizing({
    symbol: 'XPTUSD',
    livePrice: 950,
    usdThbRate: 34,
    pipSize: 0.1,
    slPips: 100,
    tp1Pips: 200,
    budgetTHB: 340000,
    riskPct: 1,
    leverage: 100,
    splitOrders: 1,
  });
  assert.equal(xpt.pipValuePerLotUSD, 10);
  assert.equal(xpt.totalLots, 0.1);
});
