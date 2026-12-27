import { isWrappedSol } from '../lib/quote-mints.js'
import history from '../lib/cap-history.js'

const mint = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
const pool = '3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC'
const ids = { bch: 'bitcoin-cash', etc: 'ethereum-classic' }
const lastSupply = 968806757.331271 // finalized mint supply, 2026-12-21 05:17:43 UTC
const seconds = () => Math.floor(Date.now() / 1000)
const fresh = (t, now) => t <= now + 60 && t > now - 1200
const positive = (n) => Number.isFinite(n) && n > 0
async function read(url, body) {
  try {
    const res = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
      ...(body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    })
    if (res.ok) return await res.json()
  } catch {
    /* A single unavailable provider should not hide the other markets. */
  }
}

function publicQuote(id, cg, paprika, now) {
  const data = cg?.[ids[id]]
  if (positive(data?.usd_market_cap) && fresh(data.last_updated_at, now))
    return [data.last_updated_at, data.usd_market_cap, 'CoinGecko']
  const time = Math.floor(Date.parse(paprika?.last_updated) / 1000)
  if (paprika?.id === id + '-' + ids[id] && positive(paprika.quotes?.USD?.market_cap) && fresh(time, now))
    return [time, paprika.quotes.USD.market_cap, 'CoinPaprika']
}

export function seriesFor(id, observations, quote) {
  const base = history[id]
  let high = base.high
  const points = [...base.series]
  const cutoff = points.at(-1)[0]
  const rows = observations
    .filter(([t, c, h]) => t > cutoff && positive(c) && positive(h))
    .sort((a, b) => a[0] - b[0])
  for (const [time, , max] of rows) if (max > high[1]) high = [time, Math.round(max)]
  const stride = Math.max(1, Math.ceil(rows.length / 160))
  for (let i = 0; i < rows.length; i += stride) {
    const bucket = rows.slice(i, i + stride)
    const [time, close] = bucket.find((row) => row[0] === high[0]) || bucket.at(-1)
    points.push([time, time === high[0] ? high[1] : Math.round(close)])
  }
  if (quote && quote[0] >= points.at(-1)[0]) {
    if (quote[0] === points.at(-1)[0]) points.pop()
    points.push([quote[0], Math.round(quote[1])])
    if (points.at(-1)[1] > high[1]) high = points.at(-1)
  }
  return { id, high, points, source: quote && quote[0] === points.at(-1)[0] ? quote[2] : null }
}

export function solcMarket(dex, supply, candles, now) {
  const raw = supply?.result?.value
  const current = raw?.decimals === 6 && /^\d+$/.test(raw.amount) ? Number(raw.amount) / 1e6 : 0
  const verified = positive(current) && current <= 1e9
  const circulating = verified ? current : lastSupply
  const matching = candles?.meta?.base?.address === mint && isWrappedSol(candles?.meta?.quote?.address)
  const rows = candles?.data?.attributes?.ohlcv_list
  const prices =
    matching && Array.isArray(rows)
      ? rows
          .filter(
            (r) =>
              Array.isArray(r) &&
              Number.isInteger(r[0]) &&
              r[0] <= now &&
              positive(r[2]) &&
              positive(r[4]) &&
              r[4] <= r[2],
          )
          .map(([t, , hi, , close]) => [t, close * circulating, hi * circulating])
      : []
  const pair =
    Array.isArray(dex?.pairs) &&
    dex.pairs.find(
      (p) =>
        p?.chainId === 'solana' &&
        p.pairAddress === pool &&
        p.baseToken?.address === mint &&
        isWrappedSol(p.quoteToken?.address),
    )
  const price = Number(pair?.priceUsd)
  const last = prices.reduce((a, b) => (a[0] > b[0] ? a : b), [0, 0])
  const quote = positive(price)
    ? [now, price * circulating, 'DEX Screener']
    : fresh(last[0], now)
      ? [last[0], last[1], 'GeckoTerminal']
      : undefined
  return { ...seriesFor('solc', prices, quote), supplyVerified: verified }
}

export async function snapshot() {
  const start = 1797811200
  const interval =
    seconds() - history.solc.series.at(-1)[0] < 59000
      ? 'minute'
      : seconds() - history.solc.series.at(-1)[0] < 3590000
        ? 'hour'
        : 'day'
  const [cg, bch, etc, dex, supply, gt, ...metrics] = await Promise.all([
    read(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin-cash,ethereum-classic&vs_currencies=usd&include_market_cap=true&include_last_updated_at=true',
    ),
    ...Object.entries(ids).map(([key, slug]) =>
      read('https://api.coinpaprika.com/v1/tickers/' + key + '-' + slug),
    ),
    read('https://api.dexscreener.com/latest/dex/pairs/solana/' + pool),
    read('https://api.mainnet-beta.solana.com', {
      jsonrpc: '2.0',
      id: 1,
      method: 'getTokenSupply',
      params: [mint, { commitment: 'finalized' }],
    }),
    read(
      'https://api.geckoterminal.com/api/v2/networks/solana/pools/' +
        pool +
        '/ohlcv/' +
        interval +
        '?aggregate=1&limit=1000&currency=usd',
    ),
    ...[1831, 1321].map((id) =>
      read(
        'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/historical?id=' +
          id +
          '&convertId=2781&timeStart=' +
          start +
          '&timeEnd=' +
          seconds(),
      ),
    ),
  ])
  const now = seconds()
  const coins = Object.keys(ids).map((id, i) => {
    const data = metrics[i]?.data
    const rows =
      data?.symbol === id.toUpperCase() && Array.isArray(data.quotes)
        ? data.quotes.flatMap(({ quote: q, timeHigh }) => {
            if (q?.name !== '2781' || !positive(q.high) || !positive(q.circulatingSupply)) return []
            const t = Date.parse(timeHigh) / 1000,
              peak = q.high * q.circulatingSupply,
              end = Math.floor(Date.parse(q.timestamp) / 1000)
            return [
              [t, peak, peak],
              [end, q.marketCap, q.marketCap],
            ].filter((row) => row[0] <= now)
          })
        : []
    return seriesFor(id, rows, publicQuote(id, cg, id === 'bch' ? bch : etc, now))
  })
  return { asOf: now, coins: [...coins, solcMarket(dex, supply, gt, now)] }
}

let pending, cached
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405
    return res.end()
  }
  if (!cached || cached.asOf < seconds() - 55) {
    pending ??= snapshot().finally(() => {
      pending = undefined
    })
    cached = await pending
  }
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=60, stale-while-revalidate=60')
  res.end(JSON.stringify(cached))
}
