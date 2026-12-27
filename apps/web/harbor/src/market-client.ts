import { Buffer } from 'buffer'
import { Keypair, Transaction } from '@solana/web3.js'
import type { Wallet, WalletAccount } from '@wallet-standard/base'
import {
  CLASSIC_GENESIS,
  PROGRAM,
  marketTransaction,
  publicKey,
  signatureText,
  type Intent,
  type Board,
  type Head,
} from '../../../../packages/chain/src/classic-market'
import type { LaunchpadPool } from '../../../../packages/chain/src/launchpad'
export type Choice = { wallet: Wallet; account: WalletAccount }
export type Receipt = {
  owner: string
  signature: string
  mint: string
  label: string
  lastValidBlockHeight: number
}
export type Review = {
  head: Head
  intent: Intent
  fee: string
  label: string
  details: [string, string][]
  mintKey?: Keypair
  at: number
}
export const receiptKey = 'classic.markets.pending.v1'
export class Rejected extends Error {}
export async function request(action: string, body?: unknown) {
  const res = await fetch('/api/markets/' + action, {
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(18000),
    redirect: 'error',
    ...(body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  const json = await res.json()
  if (!res.ok) {
    const Failure = [400, 409].includes(res.status) ? Rejected : Error
    throw new Failure(json.message || 'Unable to read the Classic network.')
  }
  return json
}
export async function snapshot(owner?: string, mint?: string): Promise<Board> {
  const data = await request('snapshot', owner ? { owner, mint } : undefined)
  if (data.genesis !== CLASSIC_GENESIS || data.program !== PROGRAM.toBase58() || !Array.isArray(data.pools))
    throw Error('Classic ledger mismatch.')
  data.pools = data.pools.map((p: LaunchpadPool) => ({
    ...p,
    nativeReserve: BigInt(p.nativeReserve),
    tokenReserve: BigInt(p.tokenReserve),
    virtualNative: BigInt(p.virtualNative!),
    volume: BigInt(p.volume),
    trades: BigInt(p.trades),
  }))
  return data
}
export async function connect(wallet: Wallet) {
  const { accounts } = await (
    wallet.features['standard:connect'] as { connect(): Promise<{ accounts: WalletAccount[] }> }
  ).connect()
  const account = accounts.find(
    (a) => a.features.includes('solana:signTransaction') && a.chains.some((c) => c.startsWith('solana:')),
  )
  if (!account || !publicKey(account.address).toBuffer().equals(Buffer.from(account.publicKey)))
    throw Error('Choose a Solana account that supports signing transactions.')
  return { account, wallet }
}
export async function sign(
  choice: Choice | undefined,
  r: Review,
  local?: (label: string, summary: string, bytes: Uint8Array) => Promise<Uint8Array>,
) {
  function check() {
    if (
      !local &&
      (!choice ||
        !choice.wallet.accounts.some((a) => a.address === choice.account.address) ||
        r.intent.owner !== choice.account.address)
    )
      throw Error('Wallet changed. Reconnect and review the order.')
    if (Date.now() - r.at > 50000) throw Error('Review expired. Request a fresh quote.')
  }
  check()
  const tx = marketTransaction(r.intent, r.head)
  if (r.mintKey) tx.partialSign(r.mintKey)
  const message = tx.serializeMessage()
  let answer: Transaction
  if (local) {
    const signed = await local(
      r.label,
      'Classic mainnet · ' + r.details.map(([k, v]) => k + ' ' + v).join(' · ') + ' · Mint ' + r.intent.mint,
      new Uint8Array(tx.serialize({ requireAllSignatures: false })),
    )
    answer = Transaction.from(signed)
  } else {
    const { wallet, account } = choice!
    const feature = wallet.features['solana:signTransaction'] as {
      signTransaction(input: {
        account: WalletAccount
        chain?: string
        transaction: Uint8Array
      }): Promise<{ signedTransaction: Uint8Array }[]>
    }
    const [result] = await feature.signTransaction({
      account,
      ...(account.chains.includes('solana:classic') ? { chain: 'solana:classic' } : {}),
      transaction: new Uint8Array(tx.serialize({ requireAllSignatures: false })),
    })
    if (!result) throw Error('Signature cancelled.')
    answer = Transaction.from(result.signedTransaction)
  }
  check()
  if (!answer.serializeMessage().equals(message)) throw Error('Wallet changed the order. Nothing sent.')
  if (r.mintKey) answer.partialSign(r.mintKey)
  if (!answer.verifySignatures() || !answer.signature)
    throw Error('The wallet did not sign this Classic transaction.')
  const receipt: Receipt = {
    owner: r.intent.owner,
    signature: signatureText(answer.signature),
    mint: r.intent.mint,
    label: r.label,
    lastValidBlockHeight: r.head.lastValidBlockHeight,
  }
  return { receipt, signed: answer.serialize().toString('base64') }
}
