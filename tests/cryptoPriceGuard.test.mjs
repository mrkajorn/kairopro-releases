import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSafeBinanceUsdtPair,
  resolveSafeCryptoTick,
  isPlausibleLiveTick,
} from '../src/utils/cryptoPriceGuard.ts';

test('getSafeBinanceUsdtPair maps standard crypto pairs and blocks colliding stablecoin tickers', () => {
  assert.equal(getSafeBinanceUsdtPair('BTCUSD'), 'BTCUSDT');
  assert.equal(getSafeBinanceUsdtPair('ETHUSD'), 'ETHUSDT');
  assert.equal(getSafeBinanceUsdtPair('SOLUSD'), 'SOLUSDT');
  assert.equal(getSafeBinanceUsdtPair('DOGEUSD'), 'DOGEUSDT');
  assert.equal(getSafeBinanceUsdtPair('PEPEUSD'), 'PEPEUSDT');

  // Must NEVER map TUSD -> TUSDT (Threshold $0.02) or SUSD -> SUSDT (Sonic $0.50) or USDTUSD -> USDTUSDT
  assert.equal(getSafeBinanceUsdtPair('TUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('TUSDUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('SUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('SUSDUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('USDTUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('USDCUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('FDUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('PYUSD'), null);
  assert.equal(getSafeBinanceUsdtPair('DAIUSD'), null);
});

test('isPlausibleLiveTick rejects cross-token / corrupted spike ticks (>15% instant jump)', () => {
  assert.equal(isPlausibleLiveTick(97250, 97100), true);
  assert.equal(isPlausibleLiveTick(0.02, 1.0), false); // TUSD vs TUSDT collision
  assert.equal(isPlausibleLiveTick(0.5, 1.0), false); // SUSD vs SUSDT collision
  assert.equal(isPlausibleLiveTick(0, 97100), false);
  assert.equal(isPlausibleLiveTick(NaN, 97100), false);
  assert.equal(isPlausibleLiveTick(105, 100), true);
  assert.equal(isPlausibleLiveTick(135, 100), false);
});

test('resolveSafeCryptoTick returns validated Binance tick or null on symbol mismatch/spike', () => {
  const map = new Map([
    ['BTCUSDT', { price: 97420.5, changePercent: 2.34, high: 98100, low: 95200 }],
    ['TUSDT', { price: 0.021, changePercent: 5.1, high: 0.022, low: 0.019 }],
    ['SUIUSDT', { price: 3.456, changePercent: -1.2, high: 3.6, low: 3.3 }],
    ['FAKEUSDT', { price: 0.12, changePercent: 1.0, high: 0.13, low: 0.11 }],
  ]);

  const btc = resolveSafeCryptoTick('BTCUSD', 97300, map);
  assert.equal(btc?.price, 97420.5);
  assert.equal(btc?.changePercent, 2.34);

  // Blocked stablecoin collision
  assert.equal(resolveSafeCryptoTick('TUSD', 1.0, map), null);

  // Blocked price-deviation collision (different coin sharing ticker)
  assert.equal(resolveSafeCryptoTick('FAKEUSD', 42.5, map), null);

  // Valid decimal precision for sub-$10 coins
  const sui = resolveSafeCryptoTick('SUIUSD', 3.44, map);
  assert.equal(sui?.price, 3.456);
});
