import { isQuoteMint } from '../lib/quote-mints.js'
const mint = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'

export function hasMarket(pairs) {
  return (
    Array.isArray(pairs) &&
    pairs.some((pair) => {
      if (pair?.chainId !== 'solana' || pair.baseToken?.address !== mint) return false
      const trades = pair.txns?.h1
      return (
        (trades?.buys > 0 || trades?.sells > 0) &&
        Number(pair.priceNative) > 0 &&
        (pair.liquidity == null || (pair.liquidity.base > 0 && pair.liquidity.quote > 0))
      )
    })
  )
}

export function usdQuote(pairs) {
  if (!Array.isArray(pairs)) return null
  const best = pairs
    .filter(
      (p) =>
        hasMarket([p]) &&
        Number.isFinite(Number(p.priceUsd)) &&
        Number(p.priceUsd) > 0 &&
        Number.isFinite(Number(p.liquidity?.usd)) &&
        Number(p.liquidity?.usd) > 0 &&
        isQuoteMint(p.quoteToken?.address),
    )
    .sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd))[0]
  return best ? Number(best.priceUsd) : null
}
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405
    return res.end()
  }
  let trading = false,
    usd = null
  try {
    const response = await fetch('https://api.dexscreener.com/token-pairs/v1/solana/' + mint, {
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    })
    if (response.ok) {
      const pairs = await response.json()
      trading = hasMarket(pairs)
      usd = usdQuote(pairs)
    }
  } catch {
    // Leave the public address visible without claiming trading is available.
  }
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15')
  res.end(JSON.stringify({ mint, trading, usd, quotedAt: usd ? Date.now() : null }))
}
