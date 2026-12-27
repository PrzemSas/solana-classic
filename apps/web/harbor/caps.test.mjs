import { test } from 'node:test'
import assert from 'node:assert/strict'
import history from './release/lib/cap-history.js'
// Generated test data only. This test process never contacts a price feed.
const nativeFixture = '1'.repeat(31) + '2'
const usdFixture = '1'.repeat(31) + '3'
process.env.CLASSIC_WRAPPED_SOL_MINT = nativeFixture
process.env.CLASSIC_USD_QUOTE_MINT = usdFixture
const { seriesFor, solcMarket } = await import('./release/api/caps.js')
const { usdQuote } = await import('./release/api/solc.js')
import { capMultiple } from './src/cap-multiple.ts'
import { readSolcCap } from './src/solc-cap.ts'

test('market cap comparisons use the current SOLC estimate even when the chart shows a historical peak', () => {
  const now = 1797863123
  const solc = {
    id: 'solc', source: 'DEX Screener', supplyVerified: true,
    points: [[now - 60, 1010893], [now, 902042]],
  }
  const quote = (changes = {}, age = 0) =>
    readSolcCap({ asOf: now, coins: [{ ...solc, ...changes }, { id: 'etc' }, { id: 'bch' }] }, (now + age) * 1000)?.usd
  assert.equal(capMultiple(3496264689, quote()), '3,876×')
  assert.equal(capMultiple(764244008, quote()), '847×')
  assert.equal(capMultiple(902042, quote()), '1×')
  assert.equal(capMultiple(1010893, quote()), '1.12×')
  assert.equal(capMultiple(1, quote()), '<0.01×')
  for (const invalid of [0, Infinity, NaN, -1, quote({ supplyVerified: false }), quote({ source: null }), quote({}, 180)]) {
    assert.equal(capMultiple(3496264689, invalid), undefined)
  }
  for (const invalid of [0, NaN, -1, Infinity]) assert.equal(capMultiple(invalid, quote()), undefined)
})
test('peaks include intraday quotes and their contemporary supply', () => {
  assert.deepEqual(history.bch.high, [1513789175, Math.round(4355.6201171875 * 16866712.5)])
  assert.deepEqual(history.etc.high, [1620325985, Math.round(176.15769168 * 116313299)])
  assert.deepEqual(history.solc.high, [1797826560, Math.round(0.0008385222300919619 * 968811534.260761)])
  for (const { series, high } of Object.values(history)) {
    assert.deepEqual(
      series.find(([ts]) => ts === high[0]),
      high,
    )
    assert.equal(high[1], Math.max(...series.map((p) => p[1])))
    assert(series.every(([ts, y], i) => y > 0 && (!i || ts > series[i - 1][0])))
  }
})
test('preserve an intraday high in dense samples even if the close fell', () => {
  const t = 1797811200
  const peak = [t + 235, 98000000000]
  const rows = Array.from({ length: 1000 }, (_, i) => [t + i, 5, i === 235 ? peak[1] : 12])
  const result = seriesFor('bch', rows, [t + 1200, 11, 'spot'])
  assert.deepEqual(result.high, peak)
  assert(result.points.find(([x]) => x === peak[0]))
  assert.equal(result.points.at(-1)[1], 11)
  assert.equal(seriesFor('etc', []).source, null)
})
test('ignore unrelated pools and never use FDV or double count bridged supply', () => {
  const baseToken = { address: '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC' },
    quoteToken = { address: nativeFixture }
  const pair = {
    baseToken,
    quoteToken,
    pairAddress: '3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC',
    chainId: 'solana',
    priceUsd: '0.0005',
    marketCap: 1e10,
  }
  const now = 1797833600,
    supply = { result: { value: { decimals: 6, amount: '900000000000000' } } }
  assert.equal(solcMarket({ pairs: [pair] }, supply, {}, now).points.at(-1)[1], 450000)
  assert.equal(solcMarket({ pairs: [{ ...pair, pairAddress: 'other' }] }, supply, {}, now).source, null)
  assert.equal(
    solcMarket(
      {},
      supply,
      {
        meta: { base: quoteToken, quote: baseToken },
        data: { attributes: { ohlcv_list: [[now, 2, 3, 1, 2, 5]] } },
      },
      now,
    ).source,
    null,
  )
})

test('USD price filters out pools that use unconfigured quotes', () => {
  const market = address => ({
    chainId: 'solana', baseToken: { address: '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC' },
    quoteToken: { address }, txns: { h1: { buys: 1 } }, liquidity: { base: 5, quote: 5, usd: 10 },
    priceNative: 1, priceUsd: 2,
  })
  assert.equal(usdQuote([market(nativeFixture)]), 2)
  assert.equal(usdQuote([market(usdFixture)]), 2)
  assert.equal(usdQuote([market(undefined), market('1'.repeat(31) + '4')]), null)
})

test('missing and malformed quote configuration never authorizes a price', async () => {
  delete process.env.CLASSIC_WRAPPED_SOL_MINT
  process.env.CLASSIC_USD_QUOTE_MINT = '1'.repeat(32)
  const { isQuoteMint, isWrappedSol } = await import('./release/lib/quote-mints.js?invalid')
  for (const value of [undefined, null, '1'.repeat(32), nativeFixture, usdFixture]) {
    assert.equal(isQuoteMint(value), false)
    assert.equal(isWrappedSol(value), false)
  }
})
