// Finalized Classic swaps only. These display-only values never authorize an order.
import { CLASSIC_GENESIS } from '../../../../packages/chain/src/classic-market'
import { solMarketProgram, solPool } from '../../../../packages/chain/src/sol-pair'
export type Reserves = { native: string; tokens: string }
type Stamp = Reserves & { slot: number; time: number | null }
export type Fill = Stamp & { signature: string; side: 'buy' | 'sell' }
export type History = {
  genesis: string; pool: string; program: string; checkedAt: number; slot: number
  entries: Fill[]; total: number; partial: boolean; seed?: Stamp | null; market?: Reserves | null
}
export type Bar = { time: number; open: number; high: number; low: number; close: number; buy: bigint; sell: bigint }
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const amount = (n: string) => typeof n === 'string' && /^[1-9][0-9]{0,19}$/.test(n) && BigInt(n) <= 0xffffffffffffffffn
const reserves = (r: Reserves) => !!r && amount(r.native) && amount(r.tokens)
const stamp = (r: Stamp, slot: number) => reserves(r) && positive(r.slot) && r.slot <= slot &&
  (r.time === null || positive(r.time) && r.time <= 253402300799)
// Classic uses nine decimals for both assets. The feed's side names refer to SOL.
export const rate = (r: Reserves) => Number(r.tokens) / Number(r.native)
export const solcSide = (f: Fill) => f.side === 'buy' ? 'sell' : 'buy'
export function checkHistory(h: History) {
  const invalid = () => { throw Error('Invalid Classic price history.') }
  if (!h || h.genesis !== CLASSIC_GENESIS || h.program !== String(solMarketProgram) || h.pool !== String(solPool) ||
      !positive(h.checkedAt) || h.checkedAt > 253402300799 || !positive(h.slot) ||
      typeof h.partial !== 'boolean' || !Array.isArray(h.entries) || h.entries.length > 500 ||
      !Number.isSafeInteger(h.total) || h.total < h.entries.length ||
      (!h.partial && h.total !== h.entries.length) ||
      (h.seed != null && !stamp(h.seed, h.slot)) || (h.market != null && !reserves(h.market))) invalid()
  const seen = new Set<string>()
  let previous = h.slot
  for (const f of h.entries) {
    if (!stamp(f, previous) || !['buy','sell'].includes(f.side) || typeof f.signature !== 'string' ||
        !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(f.signature) || seen.has(f.signature)) invalid()
    seen.add(f.signature)
    previous=f.slot
  }
  return h
}
// The execution ratio includes fees and price impact. To chart the marginal
// pool price, replay the exact reserve deltas in ledger order. A partial tape
// or a withdrawal can break continuity. Never mix the two price bases.
function poolPrices(h: History, trades: Fill[]) {
  if (h.partial || h.total !== trades.length || !h.seed || !h.market) return
  let native = BigInt(h.seed.native), tokens = BigInt(h.seed.tokens)
  let time = h.seed.time ?? 0
  const prices = [rate(h.seed)]
  for (const f of trades) {
    if (!f.time || f.time < time || f.slot < h.seed.slot) return
    time = f.time
    const sign = f.side === 'buy' ? 1n : -1n
    native += sign * BigInt(f.native)
    tokens -= sign * BigInt(f.tokens)
    if (native <= 0n || tokens <= 0n || native > 0xffffffffffffffffn || tokens > 0xffffffffffffffffn) return
    prices.push(Number(tokens) / Number(native))
  }
  if (native === BigInt(h.market.native) && tokens === BigInt(h.market.tokens)) return prices
}

export function candleSeries(h: History, span: number) {
  if (!positive(span)) throw Error('Invalid candle interval.')
  const trades = h.entries.slice().reverse()
  const prices = poolPrices(h, trades)
  const bins = new Map<number, Bar>()
  for (const [i, f] of trades.entries()) {
    if (!f.time) continue
    const time = Math.floor(f.time/span)*span
    const v = prices ? prices[i+1]! : rate(f)
    const open = prices ? prices[i]! : v
    const row = bins.get(time) ?? {time,open,high:open,low:open,close:open,buy:0n,sell:0n}
    row.high=Math.max(row.high,v)
    row.low=Math.min(row.low,v)
    row.close=v
    row[solcSide(f)]+=BigInt(f.native)
    bins.set(time,row)
  }
  const ordered = [...bins.values()].sort((a,b)=>a.time-b.time)
  const end = ordered.at(-1)?.time ?? 0
  return {source: prices ? 'pool' as const : 'fills' as const,
    bars: ordered.filter(b => end - b.time < 52 * span)}
}

export function bars(h: History, span: number) {
  return candleSeries(h, span).bars
}

// Pick a legible scale on first load, keeping 1m when it already shows
// plenty of activity. Never switch the interval during a live refresh.
export function initialInterval(history: History) {
  const times = history.entries.flatMap(f=>f.time ? [f.time] : [])
  if (!times.length) return 60
  const last = Math.max(...times)
  function active(span:number) {
    const end = Math.floor(last/span)
    return new Set(times.map(t=>Math.floor(t/span)).filter(t=>t>end-52)).size
  }
  const minutes = active(60)
  if (minutes >= 26) return 60
  const five = active(300)
  if (five >= 8 && five > minutes) return 300
  if (Math.max(minutes,five) < 8 && active(3600) >= 8) return 3600
  return minutes < 4 && five > minutes ? 300 : 60
}
