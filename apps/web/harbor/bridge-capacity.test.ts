import assert from 'node:assert/strict'
import test from 'node:test'
import { CLASSIC_ROUTE, SOLANA_MAINNET, SOLC_MINT_ADDRESS } from '../../../packages/config/src/bridge'
import {
  advance,
  maxSingle,
  maxBatch,
  inboundBatch,
  inboundSingle,
  inboundProfile,
  parts,
  parsePlan,
  receiptMatches,
  requireInbound,
  spendable,
  transferTerms,
  type Plan,
} from './src/transfer-plan'

const m = 1_000_000_000_000n
const status = {
  ...CLASSIC_ROUTE!,
  sourceGenesis: SOLANA_MAINNET,
  mint: SOLC_MINT_ADDRESS,
  availableNativeUnits: String(100n * m * 1000n),
  availableOriginUnits: String(10n * m),
  maxAmount: '20000000000000',
  maxReturnAmount: '1000000000000',
  rate: '1:1',
  mode: 'production',
  state: 'ready',
  message: 'Fixture only',
  decimals: 6,
  depositsEnabled: true,
  solcCapacity: 'inbound-20m-100m',
} as const
const legacy = {
  ...status,
  solcCapacity: undefined,
  maxReturnAmount: undefined,
  maxAmount: String(maxSingle),
  availableNativeUnits: String(10n * m * 1000n),
}
const owner = 'A'.repeat(32)
const id = (i: number) => '12345678-1234-4000-8000-' + String(i).padStart(12, '0')
function receipt(i: number, n: bigint) {
  return {
    id: id(i),
    sender: owner,
    recipient: owner,
    amount: String(n),
    direction: 'to-native',
    state: 'complete',
    event: 'demo',
    message: '',
    sourceSignature: 'source',
    destinationSignature: 'dest',
  } as const
}
function fresh(n: bigint): Plan {
  return {
    version: 2,
    profile: inboundProfile,
    owner,
    back: false,
    total: String(n),
    ids: [],
    pending: id(0),
  }
}
const restore = (p: unknown) => parsePlan(JSON.stringify(p))
test('inbound profile requires approved identity, both exact limits and available capacity', () => {
  for (const patch of [
    { solcCapacity: undefined },
    { solcCapacity: 'verified-v2' },
    { maxAmount: '20000000000001' },
    { maxAmount: 20000000000000 },
    { maxReturnAmount: '20000000000000' },
    { maxReturnAmount: undefined },
    { state: 'unavailable' },
    { mode: 'test' },
    { mint: SOLANA_MAINNET },
    { destinationProgram: SOLC_MINT_ADDRESS },
    { depositsEnabled: false },
    { availableNativeUnits: 1 },
    { availableNativeUnits: '18446744073709551616' },
    { availableNativeUnits: '-1' },
    { availableNativeUnits: '1e17' },
  ]) {
    assert.equal(transferTerms({ ...status, ...patch } as unknown as typeof status, false), null)
  }
  assert.throws(() => requireInbound(legacy, m))
  assert.throws(() => requireInbound(null, m))
  assert.throws(() => requireInbound(status, 9999n))
  assert.throws(() => requireInbound(status, 20n * m + 1n))
  assert.throws(() =>
    requireInbound({ ...status, availableNativeUnits: String(17n * m * 1000n - 1n) }, 17n * m),
  )
  requireInbound(status, 20n * m)
})
test('17M in one, 30M in two exact parts, 100M in five and no rounding drift', () => {
  const terms = transferTerms(status, false)!
  assert.equal(terms.expanded, true)
  assert.equal(terms.limit, 20n * m)
  assert.equal(terms.capacity, 100n * m)
  assert.deepEqual(parts(17n * m, true), [17n * m])
  assert.deepEqual(parts(30n * m, true), [15n * m, 15n * m])
  assert.deepEqual(parts(30n * m + 1n, true), [15n * m + 1n, 15n * m])
  assert.deepEqual(parts(100n * m, true), Array(5).fill(20n * m))
  assert.deepEqual(parts(100n * m + 1n, true), [])
  for (const n of [inboundSingle - 1n, inboundSingle + 1n, inboundBatch - 1n, inboundBatch]) {
    const amounts = parts(n, true)
    assert.equal(
      amounts.reduce((a, b) => a + b),
      n,
    )
    assert(amounts.every((a) => a <= inboundSingle && a >= 10000n))
  }
  assert.equal(spendable(150n * m, false, inboundBatch, true), inboundBatch)
  assert.equal(spendable(30n * m, false, 17n * m, true), 17n * m)
  assert.equal(spendable(9999n, false, 20n * m, true), 0n)
})
test('return remains 1M per transfer, 10M per batch, 0.005 SOLC retained per part', () => {
  const t = transferTerms({ ...status, depositsEnabled: false }, true)!
  assert.equal(t.expanded, false)
  assert.equal(t.limit, m)
  assert.equal(t.capacity, 10n * m)
  assert.equal(transferTerms({ ...status, availableOriginUnits: String(10n * m + 1n) }, true), null)
  assert.equal(transferTerms({ ...status, availableOriginUnits: undefined }, true), null)
  assert.deepEqual(parts(10n * m, t.expanded), Array(10).fill(m))
  assert.deepEqual(parts(10n * m + 1n, t.expanded), [])
  assert.equal(spendable(30n * m, true, 100n * m, true), 10n * m)
  assert.equal(spendable(10n * m, true, t.capacity, t.expanded), 10n * m - 50000n)
  assert.equal(spendable(m + 5001n, true), m)
})
test('new plans retain the exact amount, direction, ordered receipts and version after reload', () => {
  for (const total of [17n * m, 30n * m + 1n, 100n * m]) {
    let p: Plan | undefined = fresh(total)
    for (const [i, n] of parts(total, true).entries()) {
      const plan: Plan = restore({ ...p, pending: id(i) })
      assert.equal(transferTerms(status, false, plan)?.expanded, true)
      assert.equal(transferTerms(legacy, false, plan), null)
      assert.equal(transferTerms(status, true, plan), null)
      const r = receipt(i, n)
      assert.equal(receiptMatches(plan, r), true)
      for (const patch of [
        { amount: String(n - 1n) },
        { id: id(99) },
        { sender: 'elsewhere' },
        { recipient: 'elsewhere' },
        { direction: 'to-solana' as const },
        { sourceSignature: null },
        { destinationSignature: null },
        { state: 'locked' as const },
      ]) {
        assert.throws(() => advance(plan, { ...r, ...patch }))
      }
      p = advance(plan, r)
      if (p) {
        p = restore(p)
        assert.equal(p.version, 2)
        assert.equal(p.profile, inboundProfile)
        assert.equal(p.ids.length, i + 1)
        assert.throws(() => advance(p!, r))
      }
    }
    assert.equal(p, undefined)
  }
})
test('legacy recovery preserves 1M parts even after the inbound profile changes', () => {
  const p = restore({ owner, back: false, total: String(maxBatch), ids: [id(0)], pending: id(1) })
  assert.equal(transferTerms(legacy, false)?.expanded, false)
  assert.equal(transferTerms(status, false, p)?.expanded, false)
  assert.equal(transferTerms(status, false, p)?.limit, maxSingle)
  assert.deepEqual(parts(maxBatch), Array(10).fill(m))
  assert.deepEqual(parts(17n * m), [])
  assert.equal(receiptMatches(p, receipt(1, m)), true)
  assert.equal(receiptMatches(p, receipt(1, maxBatch)), false)
  assert.deepEqual(advance(p, receipt(1, m))?.ids, [id(0), id(1)])
})
test('corrupt or unsupported plan versions fail before signing', () => {
  const plan = fresh(30n * m)
  for (const patch of [
    { version: 1 },
    { version: 3 },
    { version: undefined },
    { profile: undefined },
    { profile: 'verified-v2' },
    { back: true },
    { total: String(inboundBatch + 1n) },
    { total: String(9999n) },
    { total: 30000000000000 },
    { pending: undefined },
    { pending: 'invalid' },
    { ids: [id(0)] },
    { ids: [id(1), id(1)] },
    { ids: [id(1), id(2)] },
  ])
    assert.throws(() => restore({ ...plan, ...patch }))
})
