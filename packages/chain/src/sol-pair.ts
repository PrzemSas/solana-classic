// Candidate protocol only. No wallet connection, signing, submission or live route registration.
import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction, SYSVAR_INSTRUCTIONS_PUBKEY } from '@solana/web3.js'
import { CLASSIC_ROUTE, SOLANA_MAINNET } from '../../config/src/bridge.js'
import {
  BRIDGE_TOKEN_PROGRAM as token,
  bridgeU64,
  bridgeEventAddress,
  decodeBridgeEvent,
  encodeBridgeEvent,
  type BridgeEvent,
} from './bridge.js'

const system = SystemProgram.programId
const classicGenesis = CLASSIC_ROUTE!.destinationGenesis
export const vaultProgram = new PublicKey('EzsV5sWuESoEngvLpidMVEGZnH3DWdyU8p4Vpq5PdhFC')
export const solMarketProgram = new PublicKey('G6eSSkKxZmxuxRweMbGnSc77QfyzNmr8ZQyDeELSV2kB')
const pd = (program: PublicKey, tag: string, ...keys: PublicKey[]) =>
  PublicKey.findProgramAddressSync([Buffer.from(tag), ...keys.map((k) => k.toBuffer())], program)[0]
export const solRoute = pd(
  solMarketProgram,
  'classic-sol-v1',
  new PublicKey(SOLANA_MAINNET),
  new PublicKey(classicGenesis),
  vaultProgram,
)
export const vaultConfig = pd(vaultProgram, 'config', solRoute)
export const solCustody = pd(vaultProgram, 'vault', vaultConfig)
export const solRegistry = pd(solMarketProgram, 'config', solRoute)
export const solMint = pd(solMarketProgram, 'sol-mint', solRegistry)
export const solPool = pd(solMarketProgram, 'pool', solMint)
export const solPoolTokens = pd(solMarketProgram, 'tokens', solMint)
export const solHolding = (owner: PublicKey) => pd(solMarketProgram, 'holding', solMint, owner)
export const solTrialAmount = 1_000_000n
export const solTrialNonce = (back: boolean) => (back ? 2n : 1n)
export const solFlags = { stopNew: 1, stopSettlement: 2, stopMarket: 4, private: 8 } as const
const u64max = 0xffffffffffffffffn
function positive(n: bigint) {
  if (typeof n !== 'bigint' || n < 1n || n > u64max) throw Error('Invalid raw units or slot.')
  return n
}
function words(...values: bigint[]) {
  return Buffer.concat(values.map((n) => bridgeU64(positive(n))))
}
function user(owner: PublicKey) {
  if (owner.equals(system) || !PublicKey.isOnCurve(owner.toBytes())) throw Error('Invalid SOL pair owner.')
  return owner
}
export function solSeed(native: bigint, solcRaw6: bigint, solLamports: bigint) {
  // Native SOLC is 9 decimals. The pricing pool's SOLC reserve has 6.
  const units = (positive(native) * positive(solLamports)) / (positive(solcRaw6) * 1000n)
  if (native < 100_000_000n || units < 2n) throw Error('Seed is too small.')
  return positive(units)
}
export function solTrade(native: bigint, tokens: bigint, amount: bigint, buy: boolean, bps: number) {
  const [x, y] = buy ? [native, tokens] : [tokens, native]
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 100 || positive(x) + positive(amount) > u64max)
    throw Error('Invalid slippage or reserve.')
  const fee = (amount + 99n) / 100n
  const net = amount - fee
  const received = positive((net * positive(y)) / (x + net))
  const minimum = positive((received * BigInt(10000 - bps)) / 10000n)
  return { fee, received, minimum }
}
export function solEvent(
  back: boolean,
  owner: PublicKey,
  amount: bigint,
  nonce: bigint,
  slot: bigint,
): BridgeEvent {
  const [src, dst] = back ? [solMarketProgram, vaultProgram] : [vaultProgram, solMarketProgram]
  return {
    bridge: String(solRoute),
    sourceChain: back ? classicGenesis : SOLANA_MAINNET,
    destinationChain: back ? SOLANA_MAINNET : classicGenesis,
    sourceProgram: String(src),
    destinationProgram: String(dst),
    sourceEvent: String(bridgeEventAddress(src, solRoute, user(owner), positive(nonce))),
    sender: String(owner),
    recipient: String(owner),
    originAmount: positive(amount),
    nonce,
    slot: positive(slot),
    epoch: 1n,
    direction: back ? 1 : 0,
  }
}
const magic = Buffer.from('SCSOLE01')
export function solEventBytes(event: BridgeEvent) {
  const bytes = encodeBridgeEvent(event)
  const expected = solEvent(
    event.direction === 1,
    new PublicKey(event.sender),
    event.originAmount,
    event.nonce,
    event.slot,
  )
  if (!bytes.equals(encodeBridgeEvent(expected)) || event.direction !== expected.direction)
    throw Error('SOL event mismatch.')
  magic.copy(bytes)
  return bytes
}
export function readSolEvent(data: Buffer) {
  if (data.length !== 297 || !data.subarray(0, 8).equals(magic)) throw Error('Invalid SOL event.')
  const event = decodeBridgeEvent(Buffer.concat([Buffer.from('SCEVT001'), data.subarray(8)]))
  if (!solEventBytes(event).equals(data)) throw Error('Unexpected SOL event.')
  return event
}
export function solClaim(event: BridgeEvent) {
  const source = new PublicKey(event.sourceEvent)
  return event.direction === 1
    ? pd(vaultProgram, 'claim', vaultConfig, source)
    : pd(solMarketProgram, 'claim', solRegistry, source)
}
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const write = (key: PublicKey) => meta(key, true)
function quorum(keys: PublicKey[]) {
  if (
    keys.length !== 3 ||
    new Set(keys.map(String)).size !== 3 ||
    keys.some((k) => !CLASSIC_ROUTE!.committee.includes(String(k)))
  )
    throw Error('Need three distinct committee signatures.')
  return keys.map((k) => meta(k, false, true))
}
function ix(
  classic: boolean,
  payer: PublicKey,
  op: number,
  rest: ReturnType<typeof meta>[],
  ...data: Buffer[]
) {
  if ((op === 0 || op === 1 || op === 3) && CLASSIC_ROUTE!.committee.includes(String(payer)))
    throw Error('Use a separate fee payer.')
  return new TransactionInstruction({
    programId: classic ? solMarketProgram : vaultProgram,
    keys: [meta(user(payer), true, true), meta(classic ? solRegistry : vaultConfig, op < 4), ...rest],
    data: Buffer.concat([Buffer.of(op), ...data]),
  })
}
export type SolLimits = { creator: PublicKey; cap: bigint; limit: bigint; daily: bigint }
export function solInit(classic: boolean, payer: PublicKey, members: PublicKey[], limits: SolLimits) {
  const { creator, cap, limit, daily } = limits
  if (limit < solTrialAmount || limit > cap || limit > daily) throw Error('Invalid SOL route limits.')
  if (creator.equals(payer) || CLASSIC_ROUTE!.committee.includes(String(creator)))
    throw Error('Use an independent creator.')
  return ix(
    classic,
    payer,
    0,
    [
      write(classic ? solMint : solCustody),
      meta(system),
      ...(classic ? [meta(token)] : []),
      ...quorum(members),
    ],
    user(creator).toBuffer(),
    words(cap, limit, daily),
  )
}
export function solPause(classic: boolean, payer: PublicKey, members: PublicKey[], flags: number) {
  if (!Number.isInteger(flags) || flags < 0 || flags > 15) throw Error('Invalid pause flags.')
  return ix(classic, payer, 1, quorum(members), Buffer.of(flags))
}
export function solSend(back: boolean, owner: PublicKey, amount: bigint, nonce: bigint, deadline: bigint) {
  const event = bridgeEventAddress(back ? solMarketProgram : vaultProgram, solRoute, owner, nonce)
  return ix(
    back,
    owner,
    2,
    [
      write(back ? solMint : solCustody),
      write(event),
      meta(system),
      ...(back ? [write(solHolding(owner)), meta(token)] : []),
      meta(SYSVAR_INSTRUCTIONS_PUBKEY),
    ],
    words(amount, nonce, deadline),
  )
}
export function solSettle(payer: PublicKey, members: PublicKey[], event: BridgeEvent) {
  const bytes = solEventBytes(event),
    classic = event.direction === 0,
    owner = new PublicKey(event.recipient)
  if (owner.equals(payer)) throw Error('Settlement payer must be distinct from recipient.')
  return ix(
    classic,
    payer,
    3,
    [
      write(classic ? solMint : solCustody),
      write(solClaim(event)),
      meta(owner, !classic),
      meta(system),
      ...(classic ? [write(solHolding(owner)), meta(token)] : []),
      ...quorum(members),
    ],
    bytes,
  )
}
export function solMarket(
  owner: PublicKey,
  side: 'seed' | 'buy' | 'sell',
  amount: bigint,
  other: bigint,
  deadline: bigint,
) {
  // Seed signs (represented SOL, native SOLC). Swaps sign (input, minimum output).
  if (side === 'seed' && (amount < 2n || other < 100_000_000n)) throw Error('Invalid seed.')
  if (!['seed', 'buy', 'sell'].includes(side)) throw Error('Invalid market action.')
  return ix(
    true,
    owner,
    side === 'seed' ? 4 : side === 'buy' ? 5 : 6,
    [
      write(solPool),
      meta(solMint),
      write(solPoolTokens),
      write(solHolding(owner)),
      meta(token),
      meta(system),
    ],
    words(amount, other, deadline),
  )
}

// Upgrade candidate only. No payer selection or signer lookup from external input.
export const solUpgradeLimits = Object.freeze({
  cap: 5_000_000_000n,
  limit: 2_000_000_000n,
  daily: 5_000_000_000n,
})
export const solTrialCreator = new PublicKey('ChEg46nJrwJcXwP2yA11pUQuQVerCfjYi7aqJi86GLiA')
export const solUpgradePayers = [
  new PublicKey('DaiDKYhwws28Yi8gAPKV5pji3SivSa6UXLR51W5NZTXK'),
  new PublicKey('DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu'),
] as const
export function independentCreator(creator: PublicKey) {
  return (
    !creator.equals(system) &&
    PublicKey.isOnCurve(creator.toBytes()) &&
    ![solTrialCreator, ...solUpgradePayers].some((k) => creator.equals(k)) &&
    !CLASSIC_ROUTE!.committee.includes(String(creator))
  )
}
export function solMigrate(classic: boolean, creator: PublicKey, members: PublicKey[]) {
  if (typeof classic !== 'boolean' || !independentCreator(creator))
    throw Error('A separate consenting creator is required.')
  return new TransactionInstruction({
    programId: classic ? solMarketProgram : vaultProgram,
    keys: [
      meta(solUpgradePayers[classic ? 1 : 0], true, true),
      write(classic ? solRegistry : vaultConfig),
      meta(classic ? solMint : solCustody),
      meta(solTrialCreator, false, true),
      meta(creator, false, true),
      ...(classic ? [meta(solPool)] : []),
      ...quorum(members),
      meta(SYSVAR_INSTRUCTIONS_PUBKEY),
    ],
    data: Buffer.of(7),
  })
}

// Separate local profile. Public sends and all redemptions retain the ordinary limit.
export const solDepthLimits = Object.freeze({
  cap: 250_000_000_000n,
  limit: 2_000_000_000n,
  daily: 250_000_000_000n,
})
export const solDepthStart = 200_000_000_000n

// FLEX only. One provider owns the live, tracked reserves. A full exit
// leaves no active market and does not reduce outstanding backed SOL.
export function solExitQuote(native: bigint, tokens: bigint, bps: bigint) {
  if (positive(bps) > 10000n) throw Error('Choose 1 to 10000 basis points.')
  const nativeOut = positive((positive(native) * bps) / 10000n)
  const tokensOut = positive((positive(tokens) * bps) / 10000n)
  if (bps !== 10000n && (native - nativeOut < 100000000n || tokens - tokensOut < 2n))
    throw Error('Remaining pool too small. Choose less or exit in full.')
  return { nativeOut, tokensOut }
}
export function solWithdraw(
  owner: PublicKey,
  bps: bigint,
  minNative: bigint,
  minTokens: bigint,
  deadline: bigint,
) {
  if (!independentCreator(owner) || positive(bps) > 10000n) throw Error('Invalid liquidity withdrawal.')
  return ix(
    true,
    owner,
    8,
    [
      write(solPool),
      meta(solMint),
      write(solPoolTokens),
      write(solHolding(owner)),
      meta(token),
      meta(system),
    ],
    words(bps, minNative, minTokens, deadline),
  )
}
