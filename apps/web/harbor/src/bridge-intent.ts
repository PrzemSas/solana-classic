import { Buffer } from 'buffer'
import { PublicKey, Transaction } from '@solana/web3.js'
import {
  BRIDGE_TOKEN_PROGRAM,
  bridgeDepositInstruction,
  bridgeReturnInstruction,
} from '../../../../packages/chain/src/bridge'
import {
  SOLC_MINT_ADDRESS,
  approvedBridge,
  type BridgeStatus,
  type BridgeReceipt,
} from '../../../../packages/config/src/bridge'
export function units(value: string) {
  if (!/^(0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(value)) return 0n
  const [integer, fraction = ''] = value.split('.')
  return BigInt(integer!) * 1000000n + BigInt(fraction.padEnd(6, '0'))
}
export function decimal(value: bigint) {
  return (
    (value / 1000000n).toLocaleString('en-US') +
    ('.' + (value % 1000000n).toString().padStart(6, '0')).replace(/\.?0+$/, '')
  )
}
export type Intent = { sender: string; recipient: string; amount: string; direction: 'to-native' | 'to-solana' }
export function reviewPacket(
  status: BridgeStatus,
  request: Intent,
  packet: { receipt: BridgeReceipt; transaction: string },
) {
  const { receipt: r, transaction } = packet
  if (
    !approvedBridge(status) ||
    r.state !== 'prepared' ||
    !/^\w{8}-\w{4}-4\w{3}-[89ab]\w{3}-\w{12}$/.test(r.id) ||
    r.sender !== request.sender ||
    r.recipient !== request.recipient ||
    r.direction !== request.direction ||
    r.amount !== request.amount
  )
    throw new Error('Route or recipient changed. Nothing was signed.')
  const bytes = Buffer.from(transaction, 'base64')
  const tx = Transaction.from(bytes),
    ix = tx.instructions[0]
  if (
    !ix ||
    ix.data.length !== 49 ||
    tx.instructions.length !== 1 ||
    !tx.recentBlockhash ||
    tx.signatures.length !== 1 ||
    tx.signature
  )
    throw new Error('Unexpected transaction. Nothing was signed.')
  const sender = new PublicKey(request.sender),
    mint = new PublicKey(SOLC_MINT_ADDRESS),
    recipient = new PublicKey(request.recipient)
  const bridge = new PublicKey(status.bridge!),
    nonce = Buffer.from(ix.data).readBigUInt64LE(9),
    amount = BigInt(request.amount)
  const sourceToken = PublicKey.findProgramAddressSync(
    [sender.toBuffer(), BRIDGE_TOKEN_PROGRAM.toBuffer(), mint.toBuffer()],
    new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
  )[0]
  const expected =
    request.direction === 'to-native'
      ? bridgeDepositInstruction({
          program: new PublicKey(status.sourceProgram!),
          bridge,
          sender,
          recipient,
          amount,
          nonce,
          mint,
          sourceToken,
        })
      : bridgeReturnInstruction({
          program: new PublicKey(status.destinationProgram!),
          bridge,
          sender,
          recipient,
          amount,
          nonce,
        })
  const rebuilt = new Transaction({ feePayer: sender, recentBlockhash: tx.recentBlockhash }).add(expected)
  if (
    expected.keys[3]!.pubkey.toBase58() !== r.event ||
    !rebuilt.serialize({ requireAllSignatures: false, verifySignatures: false }).equals(bytes)
  )
    throw new Error('Transaction differs from your transfer. Nothing was signed.')
  return {
    unsigned: Uint8Array.from(bytes),
    verify: (signed: Uint8Array) => {
      const authorized = Transaction.from(signed)
      if (
        !authorized.serializeMessage().equals(rebuilt.serializeMessage()) ||
        !authorized.verifySignatures() ||
        !authorized.signature
      )
        throw new Error('The signed transfer changed. Nothing was submitted.')
      return authorized.serialize().toString('base64')
    },
  }
}
