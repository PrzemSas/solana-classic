import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decimal, lifetime, pending, raw, restore, review } from './src/sol-pair-review'

test('exact nine-decimal input, opening price conversion and fee reserve', () => {
  assert.equal(raw('0.000000001'), 1n)
  assert.equal(decimal(raw('18446744073.709551615')), '18,446,744,073.709551615')
  for (const text of ['0', '18446744073.709551616', '0.0000000001', '1e5', ' 1', '-1', '1.2.3'])
    assert.throws(() => raw(text))
  const seed = { action: 'seed', value: '10000', bps: 50 } as const
  assert.deepEqual(review(seed), [
    ['Native SOLC', '10,000 SOLC'],
    ['SOL on Classic', '0.1 SOL'],
  ])
  assert.throws(() => review({ ...seed, value: '0.09' }))
  assert.throws(() => review({ ...seed, value: '99999.990000001' }))
})

test('both directions show the input fee and exact minimum, return is 1:1', () => {
  const sell = { action: 'sell', value: '0.001', bps: 50 } as const
  assert.deepEqual(review(sell).at(-1), ['Minimum received', '98.48549987 SOLC'])
  assert.deepEqual(review({ ...sell, action: 'buy' }).at(-1), ['Minimum received', '0.000000008 SOL'])
  assert.deepEqual(review({ ...sell, action: 'return', value: '0.000000001' }), [
    ['Burn on Classic', '0.000000001 SOL'],
    ['Release on Solana', '0.000000001 SOL'],
  ])
  assert.throws(() => review({ ...sell, bps: 101 }))
  assert.throws(() => review({ ...sell, value: '2.000000001' }))
})

test('expired and duplicate reviews stop, old pending receipts still resume', () => {
  const ticket = { action: 'return', value: '0.000000001', bps: 50, created: 100 } as const
  const stored = pending(ticket, 101, null)
  assert.equal(JSON.stringify(restore(stored)), stored)
  assert.throws(() => pending(ticket, 99, null))
  assert.throws(() => pending(ticket, 100 + lifetime, null))
  assert.throws(() => pending(ticket, 105, stored))
  for (const text of ['{', '{}', stored.replace('return', 'toString'), stored.replace('0.000000001', '4')])
    assert.throws(() => restore(text))
})

test('withdraw preview displays the current reserve share and a separate full exit', () => {
  const q = (value: string) => review({ action: 'withdraw', value, bps: 50 })
  assert.deepEqual(q('25').slice(0, 3), [
    ['Reserve share', '25%'],
    ['Minimum native SOLC', '125,000 SOLC'],
    ['Minimum backed SOL', '1.25 SOL'],
  ])
  assert.equal(q('0.01')[0]![1], '0.01%')
  assert.equal(q('100.00').at(-1)![1], 'Closed')
  for (const v of ['0', '-1', '0.001', '100.1', '1e2']) assert.throws(() => q(v))
})
