import { show, toRaw, type Action, type PairState } from './sol-pair-wallet'

// The program names the backed token side. The market names the SOLC side.
export function sellsSolc() {
  return new URLSearchParams(location.search).get('side') === 'sell'
}

// Finalized Classic rent for a system account, a return record and a token account.
// A review still simulates at current rates and enforces the wallet's own limits.
const floor = 890880n, record = 2958000n, holding = 2039280n, networkFee = 5000n
const returnReserve = floor + record + networkFee
export function funding(action: Action, amount: string, keep: string, held: string, balance?: bigint) {
  if (action === 'withdraw' || action === 'seed') return
  let value = 0n, reserved: bigint
  try {
    if (amount) value = BigInt(toRaw(amount))
    reserved = BigInt(toRaw(keep))
  } catch { return { message: 'Enter a positive amount with up to nine decimal places.' } }
  // A SOL deposit is paid on Solana, but its future return is paid on Classic.
  const minimum = action === 'buy' ? returnReserve : floor
  const leave = reserved > minimum ? reserved : minimum
  const overhead = action === 'lock' ? returnReserve
    : leave + networkFee + (action === 'buy' ? holding : action === 'return' ? record : 0n)
  const needed = overhead + (action === 'buy' ? value : 0n)
  const max = balance !== undefined && balance > overhead ? balance - overhead : 0n
  if (balance !== undefined && balance < needed) {
    const gap = needed - balance
    const small = gap <= 10000000n
    return { max, gap, message: (action === 'buy' && max > 0n
      ? 'You can sell up to ' + show(String(max)) + ' SOLC after fees and reserves.'
      : small ? 'Bridge a little SOLC for Classic fees. You keep the unused balance.'
      : 'Add ' + show(String(gap)) + ' SOLC to this wallet on Classic ' +
        (action === 'lock' ? 'to cover a future return.' : 'to cover this order and fees.')),
      topUp: small ? 'setup' : 'more' }
  }
  if (action === 'sell' && (BigInt(held) === 0n || value > BigInt(held)))
    return { message: held === '0' ? 'Bridge SOL to Classic first to buy SOLC.' :
      'You have ' + show(held) + ' SOL on Classic. Reduce the amount or bridge more SOL.', bridge: true }
  return { max }
}

// The existing Classic wallet endpoint enforces the exclusions and returns an exact
// decimal string, including for large balances. The bot RPC excludes the provider.
export async function nativeBalance(s: PairState, signal: AbortSignal) {
  if (s.mode !== 'public' || !s.owner || !Number.isSafeInteger(s.classicSlot) || !s.classicSlot || s.classicSlot < 1) throw Error()
  const r = await fetch('/api/markets/account', {method:'POST', credentials:'omit', redirect:'error', cache:'no-store',
    signal, headers:{'content-type':'application/json'}, body:JSON.stringify({address:s.owner, assets:false}) })
  if (!r.ok) throw Error()
  const data = await r.json()
  if (data?.address !== s.owner || data.genesis !== s.classicGenesis ||
      !Number.isSafeInteger(data.slot) || data.slot < s.classicSlot ||
      typeof data.native !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(data.native) ||
      BigInt(data.native) > 0xffffffffffffffffn) throw Error()
  return BigInt(data.native)
}

// Estimates only. The reviewed message and finalized simulation remain authoritative.
export function lockEstimate(amount: string, keep = '0.000329600') {
  try {
    const reserve = BigInt(toRaw(keep))
    const overhead = 1094375n + 5000n + (reserve < 329600n ? 329600n : reserve)
    return amount ? show(String(BigInt(toRaw(amount)) + overhead)) + ' SOL needed on Solana, including fees, rent and reserve.'
      : 'Leave ' + show(String(overhead)) + ' SOL on Solana for fees, rent and reserve.'
  } catch { return 'Enter a valid amount and reserve.' }
}
