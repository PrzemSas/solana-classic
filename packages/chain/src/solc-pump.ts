import { Buffer } from 'buffer'
import {
  AddressLookupTableAccount,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { publicKey, type Head } from './classic-market.js'
import { LAUNCHPAD_TOKEN_PROGRAM as token, TOKEN_SUPPLY } from './launchpad.js'
import { SOLC_MINT_ADDRESS } from '../../config/src/bridge.js'

export const pump = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P')
const mayhem = new PublicKey('MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e')
const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const quote = new PublicKey(SOLC_MINT_ADDRESS)
const pda = (program: PublicKey, seed: string, mint?: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from(seed), ...(mint ? [mint.toBuffer()] : [])], program)[0]
const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), token.toBuffer(), mint.toBuffer()], associated)[0]
export const curveAddress = (mint: PublicKey) => pda(pump, 'bonding-curve', mint)
const solVault = pda(mayhem, 'sol-vault')
// Pinned PumpSwap canonical SOLC / WSOL pool and vaults, in Pump SDK 4.3.1 order.
// These are only read by Pump for custom quote admission and pricing.
const pool = [
  '3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC',
  '99gneDPivrBeqZJCzzH2Rk5jWoB5ScvQ6uRxPxTPAs7h',
  'GY1TSNuy9qU2Dx2DqDWPd4W4h2k1sKKdUxqLf5yu8f3Y',
].map((k) => new PublicKey(k))
const field = (s: string) => {
  const v = Buffer.from(s),
    prefix = Buffer.alloc(4)
  prefix.writeUInt32LE(v.length)
  return Buffer.concat([prefix, v])
}
export type PumpOrder = {
  mint: string
  owner: string
  name: string
  symbol: string
  imageHash: string
  metadataCid?: string
  fund?: { units: string; maxLamports: number; wrapRent: number }
  paySol?: boolean
  poolSolc?: string
  creatorFeeBps?: number
  allocationBps?: number
  maxSolc?: string
}
export type PumpListing = PumpOrder & { signature: string; slot: number; external?: boolean }
export const pumpUri = (hash: string) =>
  'https://solanaclassic.io/uploaded-assets/assets/' + hash + '/metadata.json'
export function pinUri(cid: string) {
  if (!/^b(?:afybei|afkrei)[a-z2-7]{52}$/.test(cid)) throw Error('Invalid Pinata link.')
  return 'https://gateway.pinata.cloud/ipfs/' + cid
}
export function pumpCreate(i: PumpOrder, h: Head) {
  const user = publicKey(i.owner),
    mint = publicKey(i.mint)
  if (
    user.equals(mint) ||
    mint.equals(quote) ||
    typeof i.name !== 'string' ||
    !i.name ||
    i.name !== i.name.trim() ||
    [...i.name].length > 24 ||
    Buffer.byteLength(i.name) > 32 ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(i.name) ||
    typeof i.symbol !== 'string' ||
    !/^[A-Z0-9]{1,10}$/.test(i.symbol) ||
    ['SOLC', 'SOL', 'BTC', 'USDC', 'USDT'].includes(i.symbol) ||
    typeof i.imageHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(i.imageHash) ||
    /^0+$/.test(i.imageHash) ||
    new PublicKey(h.blockhash).toBase58() !== h.blockhash ||
    !Number.isSafeInteger(h.lastValidBlockHeight) ||
    h.lastValidBlockHeight <= 0
  )
    throw Error('Invalid Pump launch.')
  const curve = curveAddress(mint)
  const keys = [
    mint,
    pda(pump, 'mint-authority'),
    curve,
    ata(curve, mint),
    pda(pump, 'global'),
    user,
    SystemProgram.programId,
    token,
    associated,
    mayhem,
    pda(mayhem, 'global-params'),
    solVault,
    pda(mayhem, 'mayhem-state', mint),
    ata(solVault, mint),
    pda(pump, '__event_authority'),
    pump,
    quote,
    ata(curve, quote),
    token,
    pda(pump, 'quote-control'),
    curveAddress(quote),
    ...pool,
  ]
  // Pump's create_v2 ends with mayhem, cashback, a little-endian u64 creator fee and holder rewards.
  const flags = Buffer.alloc(11)
  if (i.creatorFeeBps !== undefined) {
    if (!Number.isInteger(i.creatorFeeBps) || i.creatorFeeBps < minFee || i.creatorFeeBps > maxFee)
      throw Error('Invalid creator fee.')
    flags.writeBigUInt64LE(BigInt(i.creatorFeeBps), 2)
  }
  allocation(i.allocationBps)
  if (i.allocationBps && !i.creatorFeeBps) throw Error('Choose a creator fee.')
  const data = Buffer.concat([
    Buffer.from('d6904cec5f8b31b4', 'hex'),
    field(i.name),
    field(i.symbol),
    field(i.metadataCid ? pinUri(i.metadataCid) : pumpUri(i.imageHash)),
    user.toBuffer(),
    flags,
  ])
  return new Transaction({
    feePayer: user,
    blockhash: h.blockhash,
    lastValidBlockHeight: h.lastValidBlockHeight,
  }).add(
    new TransactionInstruction({
      programId: pump,
      data,
      keys: keys.map((pubkey, index) => ({
        pubkey,
        isSigner: index === 0 || index === 5,
        isWritable: [0, 2, 3, 5, 9, 11, 12, 13, 17].includes(index),
      })),
    }),
  )
}
export function opening(virtualQuote: bigint, virtualBase: bigint) {
  if (virtualQuote <= 0n || virtualBase <= 0n) throw Error('Invalid virtual reserves.')
  return { fdv: (virtualQuote * TOKEN_SUPPLY) / virtualBase }
}
export const minFee = 30,
  maxFee = 100,
  maxAllocation = 7930
export function allocation(bps = 0) {
  if (!Number.isInteger(bps) || bps < 0 || bps > maxAllocation) throw Error('Invalid creator allocation.')
  return (TOKEN_SUPPLY * BigInt(bps)) / 10000n
}
export function percentBps(raw: string) {
  const m = /^(\d{1,2})(?:\.(\d{0,2}))?$/.exec(raw.trim().replace(/^\./, '0.'))
  return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : -1
}
export const pct = (rate: number) => (rate / 100).toFixed(2).replace(/\.?0+$/, '') + '%'
export const feeConfig = new PublicKey('8Wf5TiAheLUqBrKXeYg2JtAFFMWtKdG2BSFgqUcPVwTt')
export const buyback = new PublicKey('5YxQFdt3Tr9zJLvkFccqXVUwhdTWJQc1fFg2YPbxvxeD')
export const altKey = new PublicKey('6rZuW7Kh9C5dGENPChACcyDd6vJ1KdT5XeFVEPvYb2uW')
// Only these indices are used. The server also verifies the frozen mainnet table.
export const lookupEntries: [number, PublicKey][] = [
  [2, feeConfig],
  [3, mayhem],
  [4, token],
  [7, SystemProgram.programId],
  [9, pda(pump, 'global')],
  [10, pda(pump, 'mint-authority')],
  [11, pda(pump, '__event_authority')],
  [13, pda(mayhem, 'global-params')],
  [14, solVault],
  [17, buyback],
]
const addresses: PublicKey[] = Array(19).fill(pump)
for (const [index, key] of lookupEntries) addresses[index] = key
const lookup = new AddressLookupTableAccount({
  key: altKey,
  state: {
    addresses,
    deactivationSlot: 0xffffffffffffffffn,
    lastExtendedSlot: 0,
    lastExtendedSlotStartIndex: 0,
  },
})
export function buyQuote(base: bigint, paired: bigint, bps: number, fee: number, protocol: number) {
  const units = allocation(bps)
  if (
    !units ||
    base <= units ||
    paired <= 0n ||
    !Number.isInteger(protocol) ||
    protocol < 0 ||
    protocol > 10000 ||
    !Number.isInteger(fee) ||
    fee < minFee ||
    fee > maxFee
  )
    throw Error('Invalid quote.')
  const net = (units * paired) / (base - units) + 1n
  const charge = (n: number) => (net * BigInt(n) + 9999n) / 10000n
  const gross = net + charge(fee) + charge(protocol)
  if (gross > 0xffffffffffffffffn) throw Error('Buy exceeds token precision.')
  return { net, gross }
}
function initAta(user: PublicKey, holder: PublicKey, asset: PublicKey) {
  return new TransactionInstruction({
    programId: associated,
    keys: [user, ata(holder, asset), holder, asset, SystemProgram.programId, token].map((pubkey, index) => ({
      pubkey,
      isSigner: index === 0,
      isWritable: index < 2,
    })),
    data: Buffer.from([1]),
  })
}
export function pumpBuy(i: PumpOrder, h: Head) {
  const tx = pumpCreate(i, h)
  if (
    !i.allocationBps ||
    !i.maxSolc ||
    !/^[1-9]\d{0,19}$/.test(i.maxSolc) ||
    BigInt(i.maxSolc) > 0xffffffffffffffffn
  )
    throw Error('Review max SOLC.')
  const user = publicKey(i.owner),
    mint = publicKey(i.mint),
    curve = curveAddress(mint)
  const data = Buffer.alloc(25)
  data.write('07051dc4f5176550', 'hex')
  data.writeBigUInt64LE(allocation(i.allocationBps), 8)
  data.writeBigUInt64LE(BigInt(i.maxSolc), 16)
  // buy_v3 exact output, partial fills disabled. Token accounts belong to the signer and Pump's buyback recipient.
  const keys = [
    pda(pump, 'global'),
    mint,
    quote,
    token,
    token,
    curve,
    ata(curve, mint),
    ata(curve, quote),
    user,
    ata(user, mint),
    ata(user, quote),
    pda(pump, 'user_volume_accumulator', user),
    feeConfig,
    ata(buyback, quote),
    SystemProgram.programId,
    pda(pump, '__event_authority'),
    pump,
  ]
  tx.add(
    initAta(user, user, mint),
    initAta(user, buyback, quote),
    new TransactionInstruction({
      programId: pump,
      data,
      keys: keys.map((pubkey, k) => ({
        pubkey,
        isSigner: k === 8,
        isWritable: (k >= 5 && k <= 11) || k === 13,
      })),
    }),
  )
  const msg = new TransactionMessage({
    payerKey: user,
    recentBlockhash: h.blockhash,
    instructions: tx.instructions,
  }).compileToV0Message([lookup])
  const wire = new VersionedTransaction(msg)
  if (wire.serialize().length > 1232) throw Error('Shorten coin details.')
  return { tx, wire }
}
