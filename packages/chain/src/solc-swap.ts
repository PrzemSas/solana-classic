import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { solcPurchase, poolKeys } from '../../launch-tools/funded.js'
import { quote } from './solc-pump.js'
import { LAUNCHPAD_TOKEN_PROGRAM as token } from './launchpad.js'
import { publicKey, type Head } from './classic-market.js'

export type Trade = { owner: string; side: 'buy' | 'sell'; amount: string; minimum: string; wrapRent: number }
export const solcPool = poolKeys[0]!.toBase58()
const tags = { buy: 'c2ab1c46684d5b2f', sell: '5df6823ce7e940b2' } as const
const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const solcAccount = (owner: PublicKey) => PublicKey.findProgramAddressSync(
  [owner.toBytes(), token.toBytes(), quote.toBytes()], associated,
)[0]
export function units(n: string) {
  if (typeof n !== 'string' || !/^[1-9][0-9]{0,19}$/.test(n) || BigInt(n) > 0xffffffffffffffffn)
    throw Error('Enter a valid trade size.')
  return BigInt(n)
}
export function solcOrder(i: Trade, head: Head) {
  const owner = publicKey(i.owner)
  const { blockhash, lastValidBlockHeight } = head
  if (owner.equals(quote) || (i.side !== 'buy' && i.side !== 'sell') ||
      typeof blockhash !== 'string' || new PublicKey(blockhash).toBase58() !== blockhash ||
      !Number.isSafeInteger(lastValidBlockHeight) || lastValidBlockHeight < 1 ||
      !Number.isSafeInteger(i.wrapRent) || i.wrapRent <= 0 || i.wrapRent > 3000000)
    throw Error('Invalid SOLC trade.')
  const input = units(i.amount), output = units(i.minimum)
  const buy = i.side === 'buy'
  const lamports = buy ? Number(input) : 0
  if (!Number.isSafeInteger(lamports + i.wrapRent)) throw Error('SOL amount is too large.')
  // Reuse exactly the launcher's canonical pool accounts, ATA and isolated WSOL
  // account. Both exact-in instructions use the same accounts as buy_v2.
  const seed = blockhash.slice(0,32)
  const tokenAccount = solcAccount(owner)
  const { instructions, swap, tmp } = solcPurchase(owner, seed, tokenAccount, {
    units: '1', maxLamports: Math.max(1, lamports), wrapRent: i.wrapRent,
  })
  const [create, wrap, init, trade, close] = instructions
  if (!create || !wrap || !init || !trade || !close) throw Error('Invalid pool setup.')
  if (!buy) {
    // On a sale the new account only needs rent. Its entire output returns to the user.
    wrap.data = SystemProgram.createAccountWithSeed({
      fromPubkey: owner, newAccountPubkey: tmp, basePubkey: owner, seed, space: 165,
      lamports: i.wrapRent, programId: init.programId,
    }).data
  }
  const data = Buffer.alloc(24)
  data.write(tags[i.side], 'hex')
  data.writeBigUInt64LE(input, 8)
  data.writeBigUInt64LE(output, 16)
  trade.data = data
  const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight })
  if (buy) tx.add(create)
  tx.add(wrap, init, trade, close)
  return {tx, tokenAccount, swap, tmp}
}

// The local vault accepts only a byte-for-byte rebuild of the reviewed order.
export function exactSolcTrade(bytes: Uint8Array, owner: string, trade: Trade, head: Head) {
  if (owner !== trade.owner) throw Error('Wallet changed.')
  const {tx} = solcOrder(trade,head)
  const wire = tx.serialize({requireAllSignatures:false})
  if (!Buffer.from(bytes).equals(wire)) throw Error('Trade changed. Nothing signed.')
  return tx
}
