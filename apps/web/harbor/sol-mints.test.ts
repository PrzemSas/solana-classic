import assert from 'node:assert/strict'
import test from 'node:test'
import { NATIVE_MINT } from '../../../packages/chain/src/native-mint'
import { solMarketProgram, solMint, solPool, solPoolTokens, solRegistry } from '../../../packages/chain/src/sol-pair'
import { poolKeys, wsol } from '../../../packages/launch-tools/funded'
import { mint, pool, program, registry, vault } from './src/rpc-starter.mjs'
import { solBook, solPair } from './src/sol-arbitrage'

test('standalone RPC starter derives the same backed SOL mint as the Classic program client', () => {
  assert.equal(program.toBase58(), solMarketProgram.toBase58())
  assert.equal(registry.toBase58(), solRegistry.toBase58())
  assert.equal(mint.toBase58(), solMint.toBase58())
  assert.equal(pool.toBase58(), solPool.toBase58())
  assert.equal(vault.toBase58(), solPoolTokens.toBase58())
  assert.notEqual(mint.toBase58(), NATIVE_MINT.toBase58())
})

test('funded launches and arbitrage use SPL wrapped SOL and the correct Classic mint', () => {
  assert.equal(wsol.toBase58(), NATIVE_MINT.toBase58())
  const asOf = Date.now()
  const book = solBook({
    asOf, expiresAt: asOf + 30_000,
    classic: { slot: 100, pool: solPool.toBase58(), native: '100', tokens: '200' },
    solana: { slot: 101, pool: poolKeys[0]!.toBase58(), base: '200', actual: '100', effective: '100', feesBps: [1, 1, 1] }
  }).pairs[0]!
  assert.equal(book.origin, NATIVE_MINT.toBase58())
  assert.equal(book.mint, solMint.toBase58())
  assert.equal(solPair(book), true)
  assert.equal(solPair({ ...book, origin: book.mint }), false)
  assert.equal(solPair({ ...book, mint: book.origin }), false)
})
