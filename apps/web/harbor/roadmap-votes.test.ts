import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { base58 } from '@scure/base'
import { sampleVotes } from './src/roadmap-votes'

const genesis = 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd'
const voters = ['BCdCfh835jsddx5Zp9VGcJm6dSZjyVZYegbKsjtQaDFx', '9GGULuRykqU6kGGojHakZMu5RBbRu91QhdUDm35sRH14']
const head = 500000
const now = Math.floor(Date.now() / 1000)
const signature = (i: number) => base58.encode(new Uint8Array(64).fill(i + 1))
function row(i: number) {
  return { kind: 'Vote', status: 'Finalized', blockTime: now, slot: head - i, signature: signature(i) }
}
function tx(i: number, validator: number) {
  return {
    ...row(i), genesis, payer: voters[validator], programs: ['Vote111111111111111111111111111111111111111'],
    tower: { root: head - 40, lockouts: [{ slot: head - 18 }, { slot: head - 15 }] },
  }
}
const feed = (entries: unknown[]) => ({ entries, finalizedSlot: head, genesis })
function mock(t: TestContext, entries: unknown, receipts: Record<string, unknown> = {}) {
  t.mock.method(Date, 'now', () => now * 1000)
  const requested: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    if (url === '/api/markets/feed') {
      assert.equal(options.body, undefined)
      return Response.json(entries)
    }
    assert.equal(url, '/api/markets/transaction')
    assert.equal(options.method, 'POST')
    const body = JSON.parse(String(options.body))
    assert.deepEqual(Object.keys(body), ['signature'])
    requested.push(body.signature)
    const result = receipts[body.signature]
    if (result instanceof Error) throw result
    return result === undefined ? new Response(null, { status: 503 }) : Response.json(result)
  })
  return requested
}
const sample = () => sampleVotes(new AbortController().signal)

test('two distinct finalized voters appear in validator order and stop further receipt requests', async t => {
  const requests = mock(t, feed([row(2), row(1), row(0), row(0)]), {
    [signature(0)]: tx(0, 1), [signature(1)]: tx(1, 0),
  })
  const result = await sample()
  assert.equal(result.head, head)
  assert.deepEqual(result.votes, [1, 0].map(i => ({
    signature: signature(i), slot: head - i, root: head - 40, lockouts: [head - 18, head - 15], blockTime: now,
  })))
  assert.deepEqual(requests, [signature(0), signature(1)])
})

test('at most four distinct lookups, newest per identity, partial results despite missing receipts', async t => {
  const requests = mock(t, feed([1, 1, 5, 4, 0, 2, 3].map(row)), {
    [signature(0)]: new Error('unavailable'), [signature(1)]: tx(1, 0),
    [signature(3)]: tx(3, 0), [signature(4)]: tx(4, 1),
  })
  const { votes } = await sample()
  assert.deepEqual(requests, [0, 1, 2, 3].map(signature))
  assert.equal(votes[0]?.signature, signature(1))
  assert.equal(votes[1], null)
})

test('ignore failed, stale, out-of-window, nonvote and malformed rows before receipt lookup', async t => {
  const requests = mock(t, feed([null, { ...row(0), slot: head + 1 }, row(13),
    { ...row(1), signature: '../private' }, { ...row(1), signature: 'a'.repeat(64) },
    { ...row(0), kind: 'Transfer' }, { ...row(0), status: 'Failed' }, { ...row(2), blockTime: now - 121 }]))
  assert.deepEqual(await sample(), { head, votes: [null, null] })
  assert.deepEqual(requests, [])
})

for (const [field, invalid] of Object.entries({
  payer: 'unknown', programs: ['other'], genesis: 'other', kind: 'Transfer', status: 'Failed',
  slot: head - 1, signature: signature(1), blockTime: now - 1,
})) {
  test('reject receipt with inconsistent ' + field, async t => {
    mock(t, feed([row(0)]), { [signature(0)]: { ...tx(0, 0), [field]: invalid } })
    assert.deepEqual((await sample()).votes, [null, null])
  })
}
test('receipt time must be present and recent even when feed time is unknown', async t => {
  const times = [now - 121, now + 121, null, 'invalid']
  mock(t, feed(times.map((_, i) => ({ ...row(i), blockTime: null }))),
    Object.fromEntries(times.map((blockTime, i) => [signature(i), { ...tx(i, 0), blockTime }])))
  assert.deepEqual((await sample()).votes, [null, null])
})
test('reject invalid towers, nonincreasing votes, future slots and unbounded histories', async t => {
  const votes = [[], [head - 30, head - 33], [head - 2], Array.from({ length: 32 }, (_, i) => head - 39 + i)]
  mock(t, feed(votes.map((_, i) => row(i))), Object.fromEntries(votes.map((slots, i) =>
    [signature(i), { ...tx(i, 0), tower: { root: head - 40, lockouts: slots.map(slot => ({ slot })) } }])))
  assert.deepEqual((await sample()).votes, [null, null])
})
test('a bad feed throws, a valid empty window has no votes', async t => {
  const data = [null, {}, { ...feed([]), genesis: 'devnet' }, { ...feed([]), finalizedSlot: 1.5 },
    { ...feed([]), entries: {} }, feed(Array(121).fill(row(0))), feed([])]
  t.mock.method(globalThis, 'fetch', async () => Response.json(data.shift()))
  while (data.length > 1) await assert.rejects(sample(), /Invalid Classic feed/)
  assert.deepEqual(await sample(), { head, votes: [null, null] })
})
test('a cancelled sample cannot issue new requests or return stale results', async t => {
  const ctl = new AbortController()
  let count = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++count === 1) return Response.json(feed([row(0), row(1)]))
    ctl.abort()
    return Response.json(tx(0, 0))
  })
  await assert.rejects(sampleVotes(ctl.signal), { name: 'AbortError' })
  await assert.rejects(sampleVotes(ctl.signal), { name: 'AbortError' })
  assert.equal(count, 2)
})
