import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { CLASSIC_GENESIS, publicKey, type Head } from './classic-market.js'

export type Transfer = { genesis: string; owner: string; recipient: string; amount: string }
export function nativeTransfer(order: Transfer, head: Head) {
  if (
    order.genesis !== CLASSIC_GENESIS ||
    order.owner === order.recipient ||
    typeof order.amount !== 'string' ||
    !/^[1-9][0-9]{0,19}$/.test(order.amount) ||
    BigInt(order.amount) > 0xffffffffffffffffn
  )
    throw Error('Check the network, amount and recipient.')
  const fromPubkey = publicKey(order.owner),
    toPubkey = publicKey(order.recipient)
  if (
    new PublicKey(head.blockhash).toBase58() !== head.blockhash ||
    !Number.isSafeInteger(head.lastValidBlockHeight)
  )
    throw Error('Refresh your balance.')
  return new Transaction({
    feePayer: fromPubkey,
    blockhash: head.blockhash,
    lastValidBlockHeight: head.lastValidBlockHeight,
  }).add(SystemProgram.transfer({ fromPubkey, toPubkey, lamports: BigInt(order.amount) }))
}
