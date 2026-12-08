import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateNewsRiskShield } from '../src/utils/newsRiskShield.ts';

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

function makeEvent(overrides = {}) {
  return {
    id: 'ev-1',
    title: 'Core CPI m/m',
    titleThai: 'ดัชนีเงินเฟ้อพื้นฐาน (Core CPI)',
    country: 'USD',
    impact: 'HIGH',
    ts: NOW + 45 * 60 * 1000, // 45 mins from now
    dateThai: '8 ธ.ค.',
    timeThai: '19:45',
    dayKey: '2026-12-08',
    forecast: '0.3%',
    previous: '0.3%',
    ...overrides,
  };
}

test('evaluateNewsRiskShield alerts on imminent HIGH USD macro event for US Stocks, Gold, Crypto, and USD FX', () => {
  const events = [makeEvent()];
  const usAlert = evaluateNewsRiskShield({ category: 'US_STOCK', symbol: 'NVDA' }, events, NOW);
  assert.ok(usAlert);
  assert.equal(usAlert.country, 'USD');
  assert.equal(usAlert.minutesUntil, 45);

  assert.ok(evaluateNewsRiskShield({ category: 'GOLD', symbol: 'XAUUSD' }, events, NOW));
  assert.ok(evaluateNewsRiskShield({ category: 'CRYPTO', symbol: 'BTCUSD' }, events, NOW));
  assert.ok(evaluateNewsRiskShield({ category: 'FOREX', symbol: 'EURUSD' }, events, NOW));
});

test('evaluateNewsRiskShield ignores LOW/MEDIUM impact, unrelated currencies, and distant events (>120m)', () => {
  const med = [makeEvent({ impact: 'MEDIUM' })];
  assert.equal(evaluateNewsRiskShield({ category: 'US_STOCK', symbol: 'AAPL' }, med, NOW), null);

  const audOnly = [makeEvent({ country: 'AUD', title: 'RBA Cash Rate' })];
  assert.equal(evaluateNewsRiskShield({ category: 'US_STOCK', symbol: 'NVDA' }, audOnly, NOW), null);
  assert.ok(evaluateNewsRiskShield({ category: 'FOREX', symbol: 'AUDJPY' }, audOnly, NOW));

  const far = [makeEvent({ ts: NOW + 180 * 60 * 1000 })];
  assert.equal(evaluateNewsRiskShield({ category: 'GOLD', symbol: 'XAUUSD' }, far, NOW), null);
});
