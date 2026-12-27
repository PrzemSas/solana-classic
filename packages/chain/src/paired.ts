import { signAsync, verifyAsync } from '../../launch-tools/funded.js'
import { solcPurchase, v1Message, type Funding } from '../../launch-tools/funded.js'
import { Buffer } from 'buffer'
import { PublicKey, Transaction, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  BRIDGE_TOKEN_PROGRAM as token,
  bridgeAddresses,
  bridgeDepositInstruction,
  bridgeEventAddress,
  bridgeU64,
  encodeBridgeEvent,
  type BridgeEvent,
} from './bridge.js'
import { classicLaunchpad, TOKEN_SUPPLY } from './launchpad.js'
import { CLASSIC_ROUTE, SOLC_MINT_ADDRESS, SOLANA_MAINNET } from '../../config/src/bridge.js'
export const pairedProgram = new PublicKey('AYWhg6sZjgCNNkCJLApX1frSCieqRjWfVESCska1wy22')
export const paired = classicLaunchpad(pairedProgram)
export const originProgram = new PublicKey(CLASSIC_ROUTE!.sourceProgram)
export const solc = new PublicKey(SOLC_MINT_ADDRESS)
export const nativeRoute = new PublicKey(CLASSIC_ROUTE!.bridge)
const system = SystemProgram.programId
const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const pd = (p: PublicKey, ...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, p)[0]
export const ata = (user: PublicKey, asset: PublicKey) =>
  pd(associated, user.toBuffer(), token.toBuffer(), asset.toBuffer())
export const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({
  pubkey,
  isWritable,
  isSigner,
})
const w = (k: PublicKey) => meta(k, true)
const account = (k: PublicKey) => meta(k, true, true)
export function pairKeys(origin: PublicKey) {
  if (origin.equals(solc) || origin.equals(system) || !PublicKey.isOnCurve(origin.toBytes()))
    throw Error('Invalid origin mint.')
  const id = pd(pairedProgram, Buffer.from('asset-v1'), origin.toBuffer())
  const mint = pd(pairedProgram, Buffer.from('wrapped'), origin.toBuffer())
  return {
    id,
    mint,
    registry: bridgeAddresses(pairedProgram, id).config,
    origin,
    source: bridgeAddresses(originProgram, id),
    pool: paired.launchpadPoolAddress(mint),
    vault: paired.launchpadVaultAddress(mint),
  }
}
const ix = (keys: ReturnType<typeof meta>[], op: number, ...bytes: Buffer[]) =>
  new TransactionInstruction({ programId: pairedProgram, keys, data: Buffer.concat([Buffer.of(op), ...bytes]) })
const integer = (n: bigint) => {
  if (n < 1n || n > 0xffffffffffffffffn) throw Error('Invalid raw units.')
  return bridgeU64(n)
}
export function seedQuote(solcUnits: bigint, base: bigint, quote: bigint, held: bigint) {
  if (solcUnits < 100000n || base <= 0n || quote <= 0n || base > TOKEN_SUPPLY)
    throw Error('Price unavailable or amount too small.')
  const tokens = (solcUnits * base) / quote
  if (!tokens || tokens > held || tokens > TOKEN_SUPPLY)
    throw Error('The creator needs more coins to pair this much SOLC. Reduce the pool amount.')
  return tokens
}
export function pairedTrade(
  owner: PublicKey,
  origin: PublicKey,
  treasury: PublicKey,
  buy: boolean,
  amount: bigint,
  minimum: bigint,
  deadline: number,
) {
  const { registry, mint, pool, vault } = pairKeys(origin)
  return ix(
    [
      account(owner),
      meta(registry),
      w(pool),
      w(vault),
      w(paired.launchpadHoldingAddress(mint, owner)),
      meta(mint),
      meta(token),
      meta(system),
      w(treasury),
    ],
    buy ? 2 : 3,
    integer(amount),
    integer(minimum),
    integer(BigInt(deadline)),
  )
}
export function seedPool(
  owner: PublicKey,
  origin: PublicKey,
  amount: bigint,
  liquidity: bigint,
  deadline: number,
) {
  const { registry, mint, pool, vault } = pairKeys(origin)
  if (amount > TOKEN_SUPPLY || liquidity < 100000000n) throw Error('Invalid pool reserves.')
  return ix(
    [
      account(owner),
      meta(registry),
      w(pool),
      w(mint),
      w(vault),
      w(paired.launchpadHoldingAddress(mint, owner)),
      meta(token),
      meta(system),
    ],
    1,
    integer(amount),
    integer(liquidity),
    integer(BigInt(deadline)),
  )
}
export function depositAsset(owner: PublicKey, origin: PublicKey, amount: bigint, nonce: bigint) {
  const bridge = origin.equals(solc) ? nativeRoute : pairKeys(origin).id
  return bridgeDepositInstruction({
    program: originProgram,
    bridge,
    sender: owner,
    recipient: owner,
    mint: origin,
    sourceToken: ata(owner, origin),
    amount,
    nonce,
  })
}
export function returnAsset(owner: PublicKey, origin: PublicKey, amount: bigint, nonce: bigint) {
  const { id, registry, mint } = pairKeys(origin)
  return ix(
    [
      account(owner),
      meta(registry),
      w(mint),
      w(bridgeEventAddress(pairedProgram, id, owner, nonce)),
      w(paired.launchpadHoldingAddress(mint, owner)),
      meta(token),
      meta(system),
    ],
    5,
    integer(amount),
    bridgeU64(nonce),
  )
}
export function checkEvent(
  event: BridgeEvent,
  origin: PublicKey,
  owner: PublicKey,
  amount: bigint,
  nonce: bigint,
  back: boolean,
  slot: bigint,
) {
  const from = back ? pairedProgram : originProgram,
    to = back ? originProgram : pairedProgram
  const { id } = pairKeys(origin)
  if (
    event.sourceChain !== (back ? CLASSIC_ROUTE!.destinationGenesis : SOLANA_MAINNET) ||
    event.destinationChain !== (back ? SOLANA_MAINNET : CLASSIC_ROUTE!.destinationGenesis) ||
    event.sourceProgram !== from.toString() ||
    event.destinationProgram !== to.toString() ||
    event.bridge !== id.toString() ||
    event.originAmount !== amount ||
    event.nonce !== nonce ||
    event.direction !== Number(back) ||
    event.slot !== slot ||
    event.slot < 1n ||
    event.epoch !== 1n ||
    event.sender !== owner.toString() ||
    event.recipient !== event.sender ||
    event.sourceEvent !== bridgeEventAddress(from, id, owner, nonce).toString() ||
    amount <= 0n ||
    amount > TOKEN_SUPPLY
  )
    throw Error('Invalid finalized asset event.')
}
export function issueAsset(origin: PublicKey, event: BridgeEvent, payer: PublicKey, committee: PublicKey[]) {
  const owner = new PublicKey(event.sender)
  checkEvent(event, origin, owner, event.originAmount, event.nonce, false, event.slot)
  const { registry, mint } = pairKeys(origin)
  const marker = pd(
    pairedProgram,
    Buffer.from('claim'),
    registry.toBuffer(),
    new PublicKey(event.sourceEvent).toBuffer(),
  )
  return ix(
    [
      account(payer),
      meta(registry),
      w(mint),
      w(marker),
      meta(owner),
      w(paired.launchpadHoldingAddress(mint, owner)),
      meta(token),
      meta(system),
      ...committee.map((k) => meta(k, false, true)),
    ],
    4,
    encodeBridgeEvent(event),
  )
}
export type DualRequest = {
  owner: string
  origin: string
  action: 'seed' | 'return' | 'lock' | 'pair'
  quantity: string
  nonce: string
  liquidity?: string
  deadline?: number
  fund?: Funding
}
export function dualTx(i: DualRequest, head: { blockhash: string; lastValidBlockHeight: number }) {
  const owner = new PublicKey(i.owner),
    origin = new PublicKey(i.origin)
  if (!PublicKey.isOnCurve(owner.toBytes()) || owner.equals(system) || owner.equals(origin))
    throw Error('Invalid owner.')
  const qty = BigInt(i.quantity),
    nonce = BigInt(i.nonce)
  if (qty <= 0n || qty > TOKEN_SUPPLY) throw Error('Invalid amount.')
  const tx = new Transaction({ ...head, feePayer: owner })
  if (i.fund) {
    if (i.action !== 'pair' || BigInt(i.fund.units) > BigInt(i.liquidity!) + 10000n)
      throw Error('Invalid SOLC purchase.')
    tx.add(...solcPurchase(owner, i.origin.slice(0, 32), ata(owner, solc), i.fund).instructions)
  }
  if (i.action === 'seed')
    return tx.add(seedPool(owner, origin, qty, BigInt(i.liquidity!) * 1000n, i.deadline!))
  if (i.action === 'return') return tx.add(returnAsset(owner, origin, qty, nonce))
  if (i.action !== 'lock' && i.action !== 'pair') throw Error('Unknown transfer.')
  tx.add(depositAsset(owner, origin, qty, nonce))
  if (i.action === 'pair') tx.add(depositAsset(owner, solc, BigInt(i.liquidity!) + 10000n, nonce))
  return tx
}
export function pairWire(intent: DualRequest, head: { blockhash: string; lastValidBlockHeight: number }) {
  const tx = dualTx(intent, head)
  if (!intent.fund)
    return {
      message: tx.serializeMessage(),
      wire: tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
      offset: 1,
      tx,
    }
  const { compiled, keys, message } = v1Message(intent.owner, head, tx.instructions)
  if (
    compiled.header.numSignerAccounts !== 1 ||
    keys[0]?.toString() !== intent.owner ||
    message[0] !== 129 ||
    message.length + 64 > 2048
  )
    throw Error('Invalid paired transaction.')
  return { message, wire: Buffer.concat([message, Buffer.alloc(64)]), offset: message.length, tx }
}
export async function verifyPair(
  i: DualRequest,
  head: { blockhash: string; lastValidBlockHeight: number },
  raw: Uint8Array,
  secret?: Uint8Array,
) {
  const { wire, offset, message } = pairWire(i, head)
  const data = Buffer.from(raw),
    sig = data.subarray(offset, offset + 64)
  if (
    data.length !== wire.length ||
    !data.subarray(0, offset).equals(wire.subarray(0, offset)) ||
    !data.subarray(offset + 64).equals(wire.subarray(offset + 64))
  )
    throw Error('Pool instructions changed.')
  const seed = secret?.slice(0, 32)
  try {
    if (seed) {
      if (sig.some(Boolean)) throw Error('Already signed.')
      sig.set(await signAsync(Uint8Array.from(message), seed))
    }
    if (!(await verifyAsync(Uint8Array.from(sig), Uint8Array.from(message), new PublicKey(i.owner).toBytes())))
      throw Error('Pool signature mismatch.')
    return { raw: data, signature: sig }
  } finally {
    seed?.fill(0)
  }
}
export function sourceConfig(origin: PublicKey, paused = true) {
  const { id } = pairKeys(origin)
  return Buffer.concat([
    Buffer.from('SCCFG001'),
    id.toBuffer(),
    ...[
      SOLANA_MAINNET,
      CLASSIC_ROUTE!.destinationGenesis,
      pairedProgram.toString(),
      origin.toString(),
      ...CLASSIC_ROUTE!.committee,
    ].map((k) => new PublicKey(k).toBuffer()),
    Buffer.of(6, 9, 0, 3),
    bridgeU64(1n),
    Buffer.of(+paused, +paused),
    ...[TOKEN_SUPPLY, TOKEN_SUPPLY, 0n, 0n, 0n].map(bridgeU64),
  ])
}
export function registerAsset(
  payer: PublicKey,
  committee: PublicKey[],
  coin: { mint: string; owner: string; name: string; symbol: string; imageHash: string },
) {
  const { registry, origin, mint } = pairKeys(new PublicKey(coin.mint))
  const fixed = (s: string, n: number) => {
    if (Buffer.byteLength(s) > n || s.includes('\0') || !s) throw Error('Invalid label.')
    const b = Buffer.alloc(n)
    b.write(s)
    return b
  }
  return ix(
    [
      account(payer),
      w(registry),
      w(mint),
      meta(token),
      meta(system),
      ...committee.map((k) => meta(k, false, true)),
    ],
    0,
    origin.toBuffer(),
    new PublicKey(coin.owner).toBuffer(),
    fixed(coin.name, 32),
    fixed(coin.symbol, 10),
    Buffer.from(coin.imageHash, 'hex'),
  )
}
export function pauseAsset(payer: PublicKey, committee: PublicKey[], origin: PublicKey, paused: boolean) {
  const { registry, mint } = pairKeys(origin)
  return ix(
    [account(payer), w(registry), meta(mint), ...committee.map((k) => meta(k, false, true))],
    6,
    Buffer.of(+paused),
  )
}
