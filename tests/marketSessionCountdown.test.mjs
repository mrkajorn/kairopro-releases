import test from 'node:test';
import assert from 'node:assert/strict';
import { getNextMarketSessionCountdown } from '../src/utils/marketSessionCountdown.ts';

test('getNextMarketSessionCountdown handles Bangkok midnight (00:15 ICT) without hour=24 overflow', () => {
  // 2026-12-08 00:15 ICT = 2026-12-07 17:15 UTC (Monday 12:15 ET — US market is OPEN!)
  const dt = new Date('2026-12-07T17:15:00Z');
  const res = getNextMarketSessionCountdown(dt);
  assert.equal(res.market, 'US');
  assert.equal(res.isOpen, true);
  assert.match(res.countdownStr, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(res.secondsRemaining > 0 && res.secondsRemaining <= 4 * 3600);
});

test('getNextMarketSessionCountdown handles New York midnight (00:45 ET / 12:45 ICT) without hour=24 overflow', () => {
  // 2026-12-08 00:45 EST = 2026-12-08 05:45 UTC = 12:45 ICT (Tuesday — SET is in lunch break, opens 14:30 ICT!)
  const dt = new Date('2026-12-08T05:45:00Z');
  const res = getNextMarketSessionCountdown(dt);
  assert.equal(res.market, 'TH');
  assert.equal(res.isOpen, false);
  assert.match(res.countdownStr, /^01:45:00$/);
});

test('getNextMarketSessionCountdown handles New York midnight (00:15 ET / 12:15 ICT) during SET morning session', () => {
  // 2026-12-08 00:15 EST = 2026-12-08 05:15 UTC = 12:15 ICT (Tuesday — SET morning session open until 12:30!)
  const dt = new Date('2026-12-08T05:15:00Z');
  const res = getNextMarketSessionCountdown(dt);
  assert.equal(res.market, 'TH');
  assert.equal(res.isOpen, true);
  assert.match(res.countdownStr, /^00:15:00$/);
});

test('getNextMarketSessionCountdown handles weekend gracefully', () => {
  // 2026-12-12 12:00 UTC (Saturday)
  const dt = new Date('2026-12-12T12:00:00Z');
  const res = getNextMarketSessionCountdown(dt);
  assert.equal(res.market, 'CRYPTO');
  assert.equal(res.isOpen, true);
});
