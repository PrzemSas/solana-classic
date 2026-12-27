export type Ranking = 'volume' | 'marketCap'
type Candidate = {
  mint: string
  slot: number
  venue: string
  window: string | null
  marketCap: number | null
  volumeUsd: number | null
}

// Only compare like units. A short sample of trades cannot stand in for 24h volume.
export function leadingCoins<T extends Candidate>(markets: T[], metric: Ranking) {
  const eligible = new Map<string, { coin: T; score: number }>()
  for (const coin of markets) {
    if (coin.venue !== 'curve' && coin.venue !== 'amm') continue
    if (metric === 'volume' && coin.window !== '24h') continue
    const score = metric === 'volume' ? coin.volumeUsd : coin.marketCap
    if (score === null || !Number.isFinite(score) || score <= 0 || eligible.has(coin.mint)) continue
    eligible.set(coin.mint, { coin, score })
  }
  return Array.from(eligible.values())
    .sort((a, b) => b.score - a.score || b.coin.slot - a.coin.slot || a.coin.mint.localeCompare(b.coin.mint))
    .slice(0, 4)
}
