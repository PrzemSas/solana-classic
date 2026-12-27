import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { Buffer } from 'buffer'
export const BRIDGE_TOKEN_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
const fields = [
  'bridge',
  'sourceChain',
  'destinationChain',
  'sourceProgram',
  'destinationProgram',
  'sourceEvent',
  'sender',
  'recipient',
] as const
export type BridgeEvent = Record<(typeof fields)[number], string> & {
  originAmount: bigint
  nonce: bigint
  slot: bigint
  epoch: bigint
  direction: number
}
export function bridgeU64(value: bigint) {
  if (value < 0n || value > 0xffffffffffffffffn) throw new Error('Bridge integer exceeds u64.')
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64LE(value)
  return bytes
}
export function bridgeAddresses(program: PublicKey, bridge: PublicKey) {
  const config = PublicKey.findProgramAddressSync([Buffer.from('config'), bridge.toBuffer()], program)[0]
  return {
    config,
    vault: PublicKey.findProgramAddressSync([Buffer.from('vault'), config.toBuffer()], program)[0],
    escrow: PublicKey.findProgramAddressSync([Buffer.from('escrow'), config.toBuffer()], program)[0],
  }
}
export function bridgeEventAddress(program: PublicKey, bridge: PublicKey, sender: PublicKey, nonce: bigint) {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from('event'),
      bridgeAddresses(program, bridge).config.toBuffer(),
      sender.toBuffer(),
      bridgeU64(nonce),
    ],
    program,
  )[0]
}
export function decodeBridgeEvent(data: Uint8Array): BridgeEvent {
  const bytes = Buffer.from(data)
  if (bytes.length !== 297 || bytes.subarray(0, 8).toString() !== 'SCEVT001')
    throw new Error('Unknown bridge event.')
  let offset = 8
  const result = {} as BridgeEvent
  for (const field of fields) {
    result[field] = new PublicKey(bytes.subarray(offset, offset + 32)).toBase58()
    offset += 32
  }
  for (const field of ['originAmount', 'nonce', 'slot', 'epoch'] as const) {
    result[field] = bytes.readBigUInt64LE(offset)
    offset += 8
  }
  result.direction = bytes[offset]!
  if (result.direction > 1 || result.originAmount === 0n || result.slot === 0n)
    throw new Error('Invalid bridge event.')
  return result
}
export function encodeBridgeEvent(event: BridgeEvent) {
  return Buffer.concat([
    Buffer.from('SCEVT001'),
    ...fields.map((field) => new PublicKey(event[field]).toBuffer()),
    ...['originAmount', 'nonce', 'slot', 'epoch'].map((field) => bridgeU64(event[field as 'originAmount'])),
    Buffer.from([event.direction]),
  ])
}
export function bridgeDepositInstruction(input: {
  program: PublicKey
  bridge: PublicKey
  sender: PublicKey
  recipient: PublicKey
  mint: PublicKey
  sourceToken: PublicKey
  amount: bigint
  nonce: bigint
}) {
  const { config, vault, escrow } = bridgeAddresses(input.program, input.bridge)
  const event = bridgeEventAddress(input.program, input.bridge, input.sender, input.nonce)
  const key = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
  return new TransactionInstruction({
    programId: input.program,
    keys: [
      key(input.sender, true, true),
      key(config, true),
      key(vault, true),
      key(event, true),
      key(SystemProgram.programId),
      key(input.sourceToken, true),
      key(escrow, true),
      key(input.mint),
      key(BRIDGE_TOKEN_PROGRAM),
    ],
    data: Buffer.concat([
      Buffer.from([1]),
      bridgeU64(input.amount),
      bridgeU64(input.nonce),
      input.recipient.toBuffer(),
    ]),
  })
}
export function bridgeClaimInstruction(event: BridgeEvent, payer: PublicKey, committee: PublicKey[]) {
  if (
    event.direction !== 0 ||
    committee.length !== 3 ||
    new Set(committee.map((key) => key.toBase58())).size !== 3
  )
    throw new Error('Native release requires three distinct signers.')
  const program = new PublicKey(event.destinationProgram)
  const { config, vault } = bridgeAddresses(program, new PublicKey(event.bridge))
  const claim = PublicKey.findProgramAddressSync(
    [Buffer.from('claim'), config.toBuffer(), new PublicKey(event.sourceEvent).toBuffer()],
    program,
  )[0]
  const key = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
  return new TransactionInstruction({
    programId: program,
    keys: [
      key(payer, true, true),
      key(config, true),
      key(vault, true),
      key(claim, true),
      key(new PublicKey(event.recipient), true),
      key(SystemProgram.programId),
      ...committee.map((member) => key(member, false, true)),
    ],
    data: Buffer.concat([Buffer.from([2]), encodeBridgeEvent(event)]),
  })
}
export function bridgeReturnInstruction(input: {
  program: PublicKey
  bridge: PublicKey
  sender: PublicKey
  recipient: PublicKey
  amount: bigint
  nonce: bigint
}) {
  const { config, vault } = bridgeAddresses(input.program, input.bridge)
  const event = bridgeEventAddress(input.program, input.bridge, input.sender, input.nonce)
  const key = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
  return new TransactionInstruction({
    programId: input.program,
    keys: [
      key(input.sender, true, true),
      key(config, true),
      key(vault, true),
      key(event, true),
      key(SystemProgram.programId),
    ],
    data: Buffer.concat([
      Buffer.from([1]),
      bridgeU64(input.amount),
      bridgeU64(input.nonce),
      input.recipient.toBuffer(),
    ]),
  })
}
export function bridgeRedemptionInstruction(
  event: BridgeEvent,
  payer: PublicKey,
  committee: PublicKey[],
  mint: PublicKey,
  destinationToken: PublicKey,
) {
  if (
    event.direction !== 1 ||
    committee.length !== 3 ||
    new Set(committee.map((key) => key.toBase58())).size !== 3
  )
    throw new Error('Origin redemption requires three distinct signers.')
  const program = new PublicKey(event.destinationProgram),
    { config, vault, escrow } = bridgeAddresses(program, new PublicKey(event.bridge))
  const claim = PublicKey.findProgramAddressSync(
    [Buffer.from('claim'), config.toBuffer(), new PublicKey(event.sourceEvent).toBuffer()],
    program,
  )[0]
  const key = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
  return new TransactionInstruction({
    programId: program,
    keys: [
      key(payer, true, true),
      key(config, true),
      key(vault, true),
      key(claim, true),
      key(new PublicKey(event.recipient), true),
      key(SystemProgram.programId),
      key(escrow, true),
      key(destinationToken, true),
      key(mint),
      key(BRIDGE_TOKEN_PROGRAM),
      ...committee.map((member) => key(member, false, true)),
    ],
    data: Buffer.concat([Buffer.from([2]), encodeBridgeEvent(event)]),
  })
}
