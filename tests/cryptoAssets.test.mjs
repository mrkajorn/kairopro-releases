import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCryptoBaseTicker,
  getCryptoDisplayName,
  getCryptoLogoUrls,
} from '../src/utils/cryptoAssets.ts';

test('getCryptoBaseTicker normalizes IDs, USD/USDT suffixes, and 1000x prefixes', () => {
  assert.equal(getCryptoBaseTicker('CRYPTO:BTCUSD'), 'BTC');
  assert.equal(getCryptoBaseTicker('ETHUSDT'), 'ETH');
  assert.equal(getCryptoBaseTicker('SOL/USD'), 'SOL');
  assert.equal(getCryptoBaseTicker('CRYPTO:1000PEPEUSD'), 'PEPE');
});

test('getCryptoDisplayName resolves authentic full coin names', () => {
  assert.equal(getCryptoDisplayName('CRYPTO:BTCUSD'), 'Bitcoin (BTC)');
  assert.equal(getCryptoDisplayName('ETHUSD'), 'Ethereum (ETH)');
  assert.equal(getCryptoDisplayName('SOLUSD'), 'Solana (SOL)');
});

test('getCryptoLogoUrls produces multi-tier official real logo URLs', () => {
  const urls = getCryptoLogoUrls('CRYPTO:BTCUSD', null, (id, v) => `https://tv.test/${id}-${v}.svg`);
  assert.ok(urls.includes('https://tv.test/crypto/XTVCBTC-big.svg'));
  assert.ok(urls.includes('https://assets.coincap.io/assets/icons/btc@2x.png'));
  assert.ok(
    urls.includes(
      'https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/btc.png'
    )
  );
  assert.ok(urls.includes('https://bin.bnbstatic.com/static/assets/logos/BTC.png'));
});
