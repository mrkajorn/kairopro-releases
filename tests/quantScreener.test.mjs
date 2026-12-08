import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuantFilterParam,
  matchesQuantScreenerFilters,
} from '../src/utils/quantScreener.ts';

function makeAsset(overrides = {}) {
  return {
    id: 'NASDAQ:NVDA',
    symbol: 'NVDA',
    category: 'US_STOCK',
    price: 100,
    high52w: 150,
    low52w: 90,
    volume: 2_000_000,
    avgVolume30d: 1_000_000,
    signal: {
      action: 'ENTRY',
      score: 78,
      rsi14: 28,
      idealEntryLow: 98,
      idealEntryHigh: 102,
      stopLoss: 92,
      takeProfit1: 120,
      riskReward: 2.5,
    },
    ...overrides,
  };
}

test('parseQuantFilterParam parses valid comma-separated IDs and ignores unknown tokens', () => {
  assert.deepEqual(
    parseQuantFilterParam('inEntry,rsiOversold,INVALID,volSurge,inEntry'),
    ['inEntry', 'rsiOversold', 'volSurge']
  );
  assert.deepEqual(parseQuantFilterParam(''), []);
  assert.deepEqual(parseQuantFilterParam(null), []);
});

test('matchesQuantScreenerFilters enforces composable AND across all 5 real-data predicates', () => {
  const ideal = makeAsset();
  assert.equal(
    matchesQuantScreenerFilters(ideal, ['inEntry', 'rsiOversold', 'volSurge', 'highRR', 'nearLow52']),
    true
  );

  // Fails inEntry when price is outside [idealEntryLow, idealEntryHigh]
  assert.equal(matchesQuantScreenerFilters(makeAsset({ price: 110 }), ['inEntry']), false);
  // Fails rsiOversold when RSI >= 30
  assert.equal(
    matchesQuantScreenerFilters(makeAsset({ signal: { ...ideal.signal, rsi14: 35 } }), ['rsiOversold']),
    false
  );
  // Fails volSurge gracefully when volume or avgVolume30d is null
  assert.equal(matchesQuantScreenerFilters(makeAsset({ volume: null }), ['volSurge']), false);
  assert.equal(matchesQuantScreenerFilters(makeAsset({ avgVolume30d: null }), ['volSurge']), false);
  // Fails highRR when riskReward < 2
  assert.equal(
    matchesQuantScreenerFilters(makeAsset({ signal: { ...ideal.signal, riskReward: 1.6 } }), ['highRR']),
    false
  );
  // Fails nearLow52 when price is above 20% of 52W range
  assert.equal(matchesQuantScreenerFilters(makeAsset({ price: 130 }), ['nearLow52']), false);
});
