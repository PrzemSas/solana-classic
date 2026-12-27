import { NATIVE_MINT } from '../chain/src/native-mint.js'
import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  compileTransactionMessage,
  getCompiledTransactionMessageEncoder,
  type TransactionMessage,
  type TransactionMessageWithFeePayer,
  type TransactionMessageWithBlockhashLifetime,
} from '@solana/transaction-messages'
import { sha256 } from '@noble/hashes/sha256'
export { signAsync, verifyAsync }
import { signAsync, verifyAsync } from '@noble/ed25519'
import { quote, pumpBuy, buyback, type PumpOrder } from '../chain/src/solc-pump.js'
import { type Head, publicKey } from '../chain/src/classic-market.js'
import { LAUNCHPAD_TOKEN_PROGRAM as token } from '../chain/src/launchpad.js'
export const amm = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA')
const spl = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
  associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const wsol = NATIVE_MINT
const pd = (program: PublicKey, seed: string, key?: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from(seed), ...(key ? [key.toBuffer()] : [])], program)[0]
export const config = pd(amm, 'global_config'),
  fees = new PublicKey('5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx')
const feeAccount = () =>
  PublicKey.findProgramAddressSync([buyback.toBuffer(), spl.toBuffer(), wsol.toBuffer()], associated)[0]
export const poolKeys = [
  '3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC',
  '99gneDPivrBeqZJCzzH2Rk5jWoB5ScvQ6uRxPxTPAs7h',
  'GY1TSNuy9qU2Dx2DqDWPd4W4h2k1sKKdUxqLf5yu8f3Y',
].map((k) => new PublicKey(k))
export const plannedReserve = (amount?: string) => (amount ? BigInt(amount) + 10000n : 0n)
export type Funding = { units: string; maxLamports: number; wrapRent: number }
export function buildFunded(intent: PumpOrder, head: Head) {
  const { fund } = intent
  if (
    !fund ||
    !/^([1-9][0-9]{0,19})$/.test(fund.units) ||
    BigInt(fund.units) > BigInt(intent.maxSolc!) + plannedReserve(intent.poolSolc) ||
    !Number.isSafeInteger(fund.maxLamports) ||
    fund.maxLamports < 1 ||
    !Number.isSafeInteger(fund.wrapRent) ||
    fund.wrapRent < 1 ||
    fund.wrapRent > 3000000 ||
    !Number.isSafeInteger(fund.maxLamports + fund.wrapRent)
  )
    throw Error('Invalid SOL quote.')
  const { tx } = pumpBuy(intent, head)
  const owner = publicKey(intent.owner),
    seed = intent.mint.slice(0, 32)
  const userQuote = tx.instructions[3]!.keys[10]!.pubkey
  const { instructions: funding, swap, tmp } = solcPurchase(owner, seed, userQuote, fund)
  const instructions = [tx.instructions[0]!, ...funding, ...tx.instructions.slice(1)]
  return compileLaunch(intent, head, owner, swap, tmp, tx, instructions)
}
export function solcPurchase(owner: PublicKey, seed: string, userQuote: PublicKey, fund: Funding) {
  if (
    !/^[1-9][0-9]{0,18}$/.test(fund.units) ||
    !Number.isSafeInteger(fund.maxLamports) ||
    fund.maxLamports <= 0 ||
    !Number.isSafeInteger(fund.wrapRent) ||
    fund.wrapRent <= 0 ||
    fund.wrapRent > 3000000 ||
    !Number.isSafeInteger(fund.maxLamports + fund.wrapRent)
  )
    throw Error('Invalid purchase.')
  const tmp = new PublicKey(sha256(Buffer.concat([owner.toBuffer(), Buffer.from(seed), spl.toBuffer()])))
  const swap = [
    poolKeys[0]!,
    owner,
    config,
    quote,
    wsol,
    userQuote,
    tmp,
    poolKeys[1]!,
    poolKeys[2]!,
    token,
    spl,
    SystemProgram.programId,
    pd(amm, 'user_volume_accumulator', owner),
    fees,
    feeAccount(),
    pd(amm, '__event_authority'),
    amm,
  ]
  const data = Buffer.alloc(24)
  data.write('b817ee6167c5d33d', 'hex')
  data.writeBigUInt64LE(BigInt(fund.units), 8)
  data.writeBigUInt64LE(BigInt(fund.maxLamports), 16)
  const ix = (programId: PublicKey, accounts: PublicKey[], write: number[], sign: number[], data: Buffer) =>
    new TransactionInstruction({
      programId,
      keys: accounts.map((pubkey, i) => ({
        pubkey,
        isWritable: write.includes(i),
        isSigner: sign.includes(i),
      })),
      data,
    })
  // Create first so SOLC's pre-swap price is used for Pump's launch quote. Never close the wallet's existing WSOL.
  const instructions = [
    ix(
      associated,
      [owner, userQuote, owner, quote, SystemProgram.programId, token],
      [0, 1],
      [0],
      Buffer.from([1]),
    ),
    SystemProgram.createAccountWithSeed({
      fromPubkey: owner,
      newAccountPubkey: tmp,
      basePubkey: owner,
      seed,
      space: 165,
      lamports: fund.maxLamports + fund.wrapRent,
      programId: spl,
    }),
    ix(spl, [tmp, wsol], [0], [], Buffer.concat([Buffer.from([18]), owner.toBuffer()])),
    ix(amm, swap, [0, 1, 5, 6, 7, 8, 12, 14], [1], data),
    ix(spl, [tmp, owner, owner], [0, 1], [2], Buffer.from([9])),
  ]
  return { instructions, swap, tmp }
}
function compileLaunch(
  intent: PumpOrder,
  head: Head,
  owner: PublicKey,
  swap: PublicKey[],
  tmp: PublicKey,
  tx: ReturnType<typeof pumpBuy>['tx'],
  instructions: TransactionInstruction[],
) {
  const { compiled, keys, message } = v1Message(intent.owner, head, instructions)
  if (
    compiled.header.numSignerAccounts !== 2 ||
    !keys[0]?.equals(owner) ||
    keys[1]?.toBase58() !== intent.mint ||
    message[0] !== 129 ||
    message.length + 128 > 4096
  )
    throw Error('Invalid funded launch.')
  const wire = Buffer.concat([message, Buffer.alloc(128)])
  const idx = (k: PublicKey) => keys.findIndex((v) => v.equals(k))
  const buy = tx.instructions[3]!.keys.map((a) => idx(a.pubkey))
  return { message, wire, keys, idx, buy, swap: swap.map(idx), tmp }
}
export function v1Message(payer: string, head: Head, instructions: TransactionInstruction[]) {
  const v1 = {
    version: 1,
    feePayer: { address: payer },
    lifetimeConstraint: { blockhash: head.blockhash, lastValidBlockHeight: BigInt(head.lastValidBlockHeight) },
    config: { computeUnitLimit: 780000, loadedAccountsDataSizeLimit: 32 * 1024 * 1024 },
    instructions: instructions.map((ix) => ({
      programAddress: ix.programId.toBase58(),
      accounts: ix.keys.map((k) => ({
        address: k.pubkey.toBase58(),
        role: (k.isSigner ? 2 : 0) + (k.isWritable ? 1 : 0),
      })),
      data: Uint8Array.from(ix.data),
    })),
  } as unknown as TransactionMessage &
    TransactionMessageWithFeePayer &
    TransactionMessageWithBlockhashLifetime & { version: 1 }
  const compiled = compileTransactionMessage(v1)
  const keys = compiled.staticAccounts.map((a) => new PublicKey(a))
  const message = Buffer.from(getCompiledTransactionMessageEncoder().encode(compiled))
  return { compiled, keys, message }
}
export type Funded = ReturnType<typeof buildFunded>
export async function signPart(bundle: Funded, bytes: Uint8Array, index: 0 | 1, secret: Uint8Array) {
  const data = Buffer.from(bytes),
    n = bundle.message.length
  if (data.length !== n + 128 || !bundle.message.equals(data.subarray(0, n)))
    throw Error('The SOL purchase changed.')
  const seed = secret.slice(0, 32)
  try {
    const sig = await signAsync(Uint8Array.from(bundle.message), seed)
    if (!(await verifyAsync(sig, Uint8Array.from(bundle.message), bundle.keys[index]!.toBytes())))
      throw Error('Wallet mismatch.')
    data.set(sig, n + 64 * index)
    return Uint8Array.from(data)
  } finally {
    seed.fill(0)
  }
}
