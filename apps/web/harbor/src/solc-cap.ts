// Same SOLC series as the home page. The API uses the original mint supply
// once and its Solana pool's USD price. Never use historical highs as quotes.
export type SolcCap = { usd: number; at: number; source: string; expires: number }
export function readSolcCap(value: unknown, now = Date.now()): SolcCap | undefined {
  const page = value as { asOf: number; coins: { id: string; source: unknown; supplyVerified: boolean; points: unknown[] }[] }
  if (!Number.isSafeInteger(page?.asOf) || page.asOf > now / 1000 + 60 || !Array.isArray(page.coins)) return
  const rows = page.coins.filter(row => row?.id === 'solc')
  if (rows.length !== 1) return
  const row = rows[0]!
  if (row.supplyVerified !== true || (row.source !== 'DEX Screener' && row.source !== 'GeckoTerminal')) return
  const point = Array.isArray(row.points) && row.points.at(-1)
  if (!Array.isArray(point) || point.length !== 2) return
  const [at, usd] = point
  if (!Number.isSafeInteger(at) || at > page.asOf || !Number.isSafeInteger(usd) || usd <= 0) return
  // The public feed and its edge cache can each contribute about one minute.
  const expires = Math.min(page.asOf + 180, at + (row.source === 'GeckoTerminal' ? 1200 : 180)) * 1000
  if (now >= expires) return
  return { usd, source:row.source, at, expires }
}
export const capDollars = new Intl.NumberFormat('en-US', {
  style:'currency', currency:'USD', maximumFractionDigits:0,
})
export const compactCap = new Intl.NumberFormat('en-US', {
  style:'currency', currency:'USD', notation:'compact', maximumFractionDigits:2,
})
