// All internal amounts are integers. SOLC has 9 decimals on Classic, 6 on
// Solana. The original and escrow-backed coin both have 6 decimals.
export type VenueName = 'solana' | 'classic'
export type Side = {
  slot: number
  pool: string
  coin: string
  solc: string
  pricingSolc: string
  feesBps: number[]
}
export type Book = {
  origin: string
  mint: string
  symbol: string
  name: string
  imageHash: string
  solana: Side
  classic: Side
  active: boolean
}
export const other = (v: VenueName): VenueName => (v === 'classic' ? 'solana' : 'classic')
export const scale = (v: VenueName) => (v === 'classic' ? 1_000_000_000 : 1_000_000)
export const price = (b: Book, v: VenueName) =>
  (Number(b[v].pricingSolc) * 1e6) / Number(b[v].coin) / scale(v)
export function micros(s: string) {
  if (!/^(?:0|[1-9]\d{0,10})(?:\.\d{0,6})?$/.test(s)) return 0n
  const [n, f = ''] = s.split('.')
  const value = BigInt(n! + f.padEnd(6, '0'))
  return value <= 18446744073709551n ? value : 0n
}
export function decimal(n: bigint, places = 6) {
  const s = (n < 0n ? -n : n).toString().padStart(places + 1, '0')
  return (n < 0n ? '-' : '') + s.slice(0, -places) + ('.' + s.slice(-places)).replace(/\.?0+$/, '')
}
const max = (1n << 64n) - 1n
function fee(n: bigint, fees: number[]) {
  return fees.reduce((x, bps) => x + (n * BigInt(bps) + 9999n) / 10000n, 0n)
}
export function route(book: Book, buy: VenueName, input: bigint) {
  const sell = other(buy),
    a = book[buy],
    b = book[sell]
  if (input <= 0n || input * 1000n > max) return null
  const raw = buy === 'classic' ? input * 1000n : input
  const x = BigInt(a.coin),
    y = BigInt(a.pricingSolc),
    u = BigInt(b.coin),
    v = BigInt(b.pricingSolc)
  if ([x, y, u, v].some((n) => n <= 0n || n > max) || raw + y > max || raw + BigInt(a.solc) > max) return null
  // Classic charges on input. Pump charges each component on the net quote.
  let net = raw - fee(raw, a.feesBps)
  if (buy === 'solana') {
    net = (raw * 10000n) / (10000n + BigInt(a.feesBps.reduce((s, f) => s + f, 0)))
    while (net > 0n && net + fee(net, a.feesBps) > raw) net--
  }
  if (net <= 0n) return null
  const coins = (net * x) / (y + net)
  if (coins <= 0n || u + coins > max) return null
  const gross = (coins * v) / (u + coins)
  if (gross <= 0n || gross > BigInt(b.solc)) return null
  const receive = gross - fee(gross, b.feesBps)
  if (receive <= 0n) return null
  const out = receive * (sell === 'classic' ? 1n : 1000n)
  const spread = out - input * 1000n
  return {
    buy,
    sell,
    sizeSolc: decimal(input),
    coins: decimal(coins),
    buyFeeSolc: decimal(raw - net, buy === 'classic' ? 9 : 6),
    sellFeeSolc: decimal(gross - receive, sell === 'classic' ? 9 : 6),
    outputSolc: decimal(out, 9),
    netSolc: decimal(spread, 9),
    netPct: Number(spread) / Number(input) / 10,
  }
}
export function quotes(pair: Book, input: bigint) {
  return {
    ...pair,
    spot: { solana: price(pair, 'solana'), classic: price(pair, 'classic') },
    routes: { classic: route(pair, 'classic', input), solana: route(pair, 'solana', input) },
  }
}
