import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'
import { publicKey, type Head } from './classic-market.js'
import { LAUNCHPAD_TOKEN_PROGRAM as token } from './launchpad.js'
import { buyback, curveAddress, feeConfig, pump, quote } from './solc-pump.js'

export type Venue = 'curve' | 'pool'
export type SwapIntent = {
  owner: string
  mint: string
  side: 'buy' | 'sell'
  venue: Venue
  amount: string
  minimum: string
}
export const pumpAmm = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA')
const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const feeProgram = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ')
const pda = (program: PublicKey, s: string, ...seeds: Uint8Array[]) =>
  PublicKey.findProgramAddressSync([Buffer.from(s), ...seeds], program)[0]
const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), token.toBytes(), mint.toBytes()], associated)[0]
export const canonicalPool = (mint: PublicKey) =>
  pda(
    pumpAmm,
    'pool',
    Buffer.of(0, 0),
    pda(pump, 'pool-authority', mint.toBytes()).toBytes(),
    mint.toBytes(),
    quote.toBytes(),
  )
const tags = {
  pool: { buy: 'c2ab1c46684d5b2f', sell: '5df6823ce7e940b2' },
  curve: { buy: 'e1f7501ed5b38488', sell: '1c92de7726c469d5' },
} as const
export const swapMin = (out: bigint, bps: number) => {
  if (![10, 50, 100].includes(bps) || out <= 0n || out > 0xffffffffffffffffn)
    throw Error('Invalid price limit.')
  return (out * BigInt(10000 - bps) + 9999n) / 10000n
}
const units = (n: string) => {
  if (typeof n !== 'string' || !/^[1-9]\d{0,19}$/.test(n) || BigInt(n) > 0xffffffffffffffffn)
    throw Error('Invalid swap amount.')
  return BigInt(n)
}
function prepare(user: PublicKey, holder: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: associated,
    keys: [user, ata(holder, mint), holder, mint, SystemProgram.programId, token].map((pubkey, i) => ({
      pubkey,
      isSigner: i === 0,
      isWritable: i < 2,
    })),
    data: Buffer.from([1]),
  })
}
export function swapAccounts(owner: PublicKey, mint: PublicKey, venue: Venue) {
  const curve = curveAddress(mint),
    pool = canonicalPool(mint)
  const curveTrade = venue === 'curve'
  const market = curveTrade ? curve : pool,
    program = curveTrade ? pump : pumpAmm
  return {
    curve,
    pool,
    market,
    program,
    userBase: ata(owner, mint),
    userQuote: ata(owner, quote),
    vaultBase: ata(market, mint),
    vaultQuote: ata(market, quote),
    global: pda(program, curveTrade ? 'global' : 'global_config'),
    volume: pda(program, 'user_volume_accumulator', owner.toBytes()),
    fees: curveTrade ? feeConfig : pda(feeProgram, 'fee_config', program.toBytes()),
    buybackAta: ata(buyback, quote),
    events: pda(program, '__event_authority'),
  }
}
// The venue determines every program, vault and recipient. No remote instruction
// or payout address is accepted. The paired output always lands in the signer’s ATA.
export function expectedPumpSwap(i: SwapIntent, h: Head) {
  const owner = publicKey(i.owner),
    mint = publicKey(i.mint)
  if (
    !['pool', 'curve'].includes(i.venue) ||
    !['buy', 'sell'].includes(i.side) ||
    mint.equals(owner) ||
    mint.equals(quote) ||
    new PublicKey(h.blockhash).toBase58() !== h.blockhash ||
    !Number.isSafeInteger(h.lastValidBlockHeight) ||
    h.lastValidBlockHeight <= 0
  )
    throw Error('Invalid swap.')
  const {
    market,
    program,
    userBase,
    userQuote,
    vaultBase,
    vaultQuote,
    global,
    volume,
    fees,
    buybackAta,
    events,
  } = swapAccounts(owner, mint, i.venue)
  const isPool = i.venue === 'pool'
  const data = Buffer.alloc(!isPool && i.side === 'buy' ? 25 : 24)
  data.write(tags[i.venue][i.side], 'hex')
  data.writeBigUInt64LE(units(i.amount), 8)
  data.writeBigUInt64LE(units(i.minimum), 16)
  const keys = isPool
    ? [
        market,
        owner,
        global,
        mint,
        quote,
        userBase,
        userQuote,
        vaultBase,
        vaultQuote,
        token,
        token,
        SystemProgram.programId,
        volume,
        fees,
        buybackAta,
        events,
        program,
      ]
    : [
        global,
        mint,
        quote,
        token,
        token,
        market,
        vaultBase,
        vaultQuote,
        owner,
        userBase,
        userQuote,
        volume,
        fees,
        buybackAta,
        SystemProgram.programId,
        events,
        program,
      ]
  const writable = isPool ? [0, 1, 5, 6, 7, 8, 12, 14] : [5, 6, 7, 8, 9, 10, 11, 13]
  return new Transaction({
    feePayer: owner,
    blockhash: h.blockhash,
    lastValidBlockHeight: h.lastValidBlockHeight,
  }).add(
    prepare(owner, owner, i.side === 'buy' ? mint : quote),
    prepare(owner, buyback, quote),
    new TransactionInstruction({
      programId: program,
      keys: keys.map((pubkey, n) => ({
        pubkey,
        isSigner: n === (isPool ? 1 : 8),
        isWritable: writable.includes(n),
      })),
      data,
    }),
  )
}
// Local wallet gate for the exact three-instruction ATA + Pump message.
export function isPumpSwap(tx: Transaction, address: string) {
  try {
    const ix = tx.instructions[2]
    if (tx.instructions.length !== 3 || !ix || !tx.recentBlockhash || tx.feePayer?.toString() !== address)
      return false
    const venue = ix.programId.equals(pumpAmm) ? 'pool' : 'curve'
    const side = ix.data.subarray(0, 8).toString('hex') === tags[venue].buy ? 'buy' : 'sell'
    const mint = ix.keys[venue === 'pool' ? 3 : 1]!.pubkey.toBase58()
    const expected = expectedPumpSwap(
      {
        owner: address,
        mint,
        side,
        venue,
        amount: String(ix.data.readBigUInt64LE(8)),
        minimum: String(ix.data.readBigUInt64LE(16)),
      },
      { blockhash: tx.recentBlockhash, lastValidBlockHeight: 1 },
    )
    return expected.serializeMessage().equals(tx.serializeMessage())
  } catch {
    return false
  }
}
