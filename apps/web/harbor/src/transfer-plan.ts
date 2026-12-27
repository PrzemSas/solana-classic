import { approvedBridge, type BridgeReceipt, type BridgeStatus } from '../../../../packages/config/src/bridge'

// Amounts use six-decimal origin units throughout. Version 1 plans retain their
// original split under any future deployment, even when the direction is inbound.
export const maxBatch = 10_000_000_000_000n
export const maxSingle = 1_000_000_000_000n
export const inboundBatch = 100_000_000_000_000n
export const inboundSingle = 20_000_000_000_000n
export const inboundProfile = 'inbound-20m-100m'
type Status = Omit<BridgeStatus, 'solcCapacity' | 'maxReturnAmount'> & {
  solcCapacity?: string
  maxReturnAmount?: string
}
export const planKey = 'classic.bridge.parts.v1'
export type Plan = {
  owner: string
  back: boolean
  total: string
  ids: string[]
  pending?: string
  version?: 2
  profile?: typeof inboundProfile
}
export const idRE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
function raw(v: unknown, maximum: bigint) {
  if (typeof v !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(v)) return null
  const n = BigInt(v)
  return n <= maximum ? n : null
}
function v2(p: Plan) {
  return p.version === 2 && p.profile === inboundProfile && p.back === false
}
export function transferTerms(s: Status | null, back: boolean, plan?: Plan) {
  if (!s || !approvedBridge(s as BridgeStatus)) return null
  if (s.maintenance !== undefined && s.maintenance !== false) return null
  if (['BRIDGE_HOLD', 'BRIDGE_CHECKS', 'BRIDGE_RPC', 'BRIDGE_CLOSED'].includes(s.reason ?? '')) return null
  // Older relays omit returnsEnabled. An explicit pause must always win over cached capacity.
  if (back ? s.reason === 'RETURNS_PAUSED' || (s.returnsEnabled !== undefined && s.returnsEnabled !== true)
           : s.reason === 'DEPOSITS_PAUSED' || s.depositsEnabled !== true) return null
  const upgraded =
    s.solcCapacity === inboundProfile &&
    s.maxAmount === String(inboundSingle) &&
    s.maxReturnAmount === String(maxSingle)
  const ceiling = raw(s.maxAmount, inboundSingle)
  if (
    !ceiling ||
    (!upgraded && (s.solcCapacity !== undefined || s.maxReturnAmount !== undefined || ceiling > maxSingle))
  )
    return null
  if (
    plan &&
    (plan.back !== back ||
      ((plan.version !== undefined || plan.profile !== undefined) && (!v2(plan) || !upgraded)))
  )
    return null
  const expanded = upgraded && !back && (!plan || v2(plan))
  const available = back
    ? raw(s.availableOriginUnits, maxBatch)
    : raw(s.availableNativeUnits, (upgraded ? inboundBatch : maxBatch) * 1000n)
  if (available === null) return null
  const capacity = back ? available : available / 1000n
  const perPart = !expanded && ceiling > maxSingle ? maxSingle : ceiling
  return { expanded, capacity, limit: capacity < perPart ? capacity : perPart }
}
// This is only shown when the selected direction cannot be used. Never render a relay error.
export function bridgeNotice(s: Status | null, checked: boolean, back: boolean) {
  if (!checked) return { title: 'Checking both networks…', detail: 'Transfers stay disabled until both networks respond.' }
  if (s?.maintenance === true || s?.reason === 'BRIDGE_HOLD')
    return { title: 'Bridge maintenance', detail: 'New transfers are paused. Keep any pending receipt.' }
  const paused = back ? 'Returns to Solana paused' : 'Deposits to Classic paused'
  if (s?.reason === 'BRIDGE_FEES')
    return {
      title: paused,
      detail: 'The bridge needs more funds for network fees. The operator handles this. We’ll check again automatically.',
    }
  if (s?.reason === 'BRIDGE_RPC')
    return { title: 'Network check delayed', detail: 'A network did not respond. We’ll check again automatically.' }
  if (s?.reason === 'BRIDGE_CHECKS' || s?.reason === 'BRIDGE_CLOSED')
    return { title: 'Bridge checks pending', detail: 'We’ll check the route again automatically. Keep any pending receipt.' }
  if (s && (back ? s.returnsEnabled === false : s.depositsEnabled === false) && s.state === 'ready')
    return { title: paused, detail: 'We’ll check again automatically. Keep any pending receipt.' }
  return { title: 'Bridge status unavailable', detail: 'We could not verify this route. We’ll check again automatically. Keep any pending receipt.' }
}
export function requireInbound(s: Status | null, n: bigint) {
  const terms = transferTerms(s, false)
  if (!terms?.expanded || n < 10000n || n > terms.limit)
    throw Error('Bridge capacity changed. Review the amount again.')
}
// Classic returns always keep 0.005 SOLC for each receipt and signature.
export function spendable(balance: bigint, back: boolean, capacity = maxBatch, expanded = false) {
  if (expanded && !back) {
    const max = capacity < inboundBatch ? capacity : inboundBatch
    const n = balance < max ? balance : max
    return n < 10000n ? 0n : n
  }
  const upper = capacity < maxBatch ? capacity : maxBatch
  let best = 0n
  for (let i = 1n; i <= 10n; i++) {
    const afterFees = balance - (back ? 5000n * i : 0n)
    const candidate = [upper, afterFees, maxSingle * i].reduce((a, b) => (a < b ? a : b))
    if (candidate > best) best = candidate
  }
  return best < (back ? 1n : 10000n) ? 0n : best
}
export function parts(total: bigint, expanded = false) {
  const perPart = expanded ? inboundSingle : maxSingle
  if (total <= 0n || total > (expanded ? inboundBatch : maxBatch)) return []
  const count = (total + perPart - 1n) / perPart
  const amounts: bigint[] = []
  for (let i = 0n; i < count; i++) amounts.push(total / count + (i < total % count ? 1n : 0n))
  return amounts
}
export function parsePlan(rawPlan: string): Plan {
  const p = JSON.parse(rawPlan)
  if (
    !p ||
    typeof p !== 'object' ||
    Array.isArray(p) ||
    typeof p.owner !== 'string' ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.owner) ||
    typeof p.back !== 'boolean' ||
    ((p.version !== undefined || p.profile !== undefined) && !v2(p)) ||
    typeof p.total !== 'string' ||
    !/^[1-9]\d{0,14}$/.test(p.total) ||
    !Array.isArray(p.ids) ||
    !p.ids.every((id: string) => typeof id === 'string' && idRE.test(id)) ||
    new Set(p.ids).size !== p.ids.length ||
    p.ids.length >= parts(BigInt(p.total), v2(p)).length ||
    (p.pending !== undefined &&
      (typeof p.pending !== 'string' || !idRE.test(p.pending) || p.ids.includes(p.pending))) ||
    (v2(p) && (BigInt(p.total) < 10000n || (!p.pending && !p.ids.length)))
  )
    throw Error('Invalid saved transfer. Check receipts before continuing.')
  return p
}
export function readPlan(): Plan | undefined {
  const raw = localStorage.getItem(planKey)
  return raw === null ? undefined : parsePlan(raw)
}
export function receiptMatches(p: Plan, r: BridgeReceipt) {
  const amount = parts(BigInt(p.total), v2(p))[p.ids.length]
  return (
    amount !== undefined &&
    !!p.pending &&
    p.pending === r.id &&
    p.owner === r.sender &&
    p.owner === r.recipient &&
    r.direction === (p.back ? 'to-solana' : 'to-native') &&
    r.amount === String(amount)
  )
}
export function advance(p: Plan, r: BridgeReceipt): Plan | undefined {
  if (!receiptMatches(p, r) || r.state !== 'complete' || !r.sourceSignature || !r.destinationSignature)
    throw Error('Settlement is unconfirmed. Keep this receipt.')
  const ids = [...p.ids, r.id]
  if (ids.length === parts(BigInt(p.total), v2(p)).length) return
  return { ...p, ids, pending: undefined }
}
