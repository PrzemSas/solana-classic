import { PublicKey, Transaction } from '@solana/web3.js'
import { classicLaunchpad, MIN_LIQUIDITY, type LaunchpadPool } from './launchpad.js'

import { pairKeys, pairedTrade } from './paired.js'
export const CLASSIC_GENESIS = 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd'
export const PROGRAM = new PublicKey('AyVL1XpBv29f3PEdH5cLitbQhtZBiUorqNyvUsXNGQ2A')
export const TREASURY = new PublicKey('DGupYKxLtnHNX2FyyXFq9EBgW48JSYfhuCmX8nEyaDRu')
export const pad = classicLaunchpad(PROGRAM)
export type Intent = { owner: string; mint: string } & (
  | {
      action: 'launch'
      name: string
      symbol: string
      art: number
      curve: boolean
      liquidity: string
      imageHash?: string
    }
  | { action: 'buy' | 'sell'; origin?: string; amount: string; minimum: string; deadline: number }
)
export type Head = { blockhash: string; lastValidBlockHeight: number }
export type Board = Head & {
  genesis: string
  program: string
  slot: number
  time: number
  launchRent: string
  holdingRent: string
  logoRent?: string
  target?: string
  targetExpiry?: number
  pools: LaunchpadPool[]
  native?: string
  held?: string
  hasAccount?: boolean
}
export function publicKey(s: string) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) throw Error('Invalid address.')
  const p = new PublicKey(s)
  if (!PublicKey.isOnCurve(p.toBytes()) || p.toBase58() !== s || p.equals(PublicKey.default))
    throw Error('Invalid address.')
  return p
}
function positive(s: string) {
  if (typeof s !== 'string' || !/^[1-9]\d{0,19}$/.test(s) || BigInt(s) > 18446744073709551615n)
    throw Error('Enter a valid amount.')
  return BigInt(s)
}
export function marketTransaction(i: Intent, h: Head) {
  const user = publicKey(i.owner),
    mint = i.action !== 'launch' && i.origin ? pairKeys(publicKey(i.origin)).mint : publicKey(i.mint)
  if (mint.toString() !== i.mint) throw Error('Market mint mismatch.')
  if (
    mint.equals(user) ||
    mint.equals(TREASURY) ||
    typeof h.blockhash !== 'string' ||
    new PublicKey(h.blockhash).toBase58() !== h.blockhash
  )
    throw Error('Invalid transaction.')
  const tx = new Transaction({
    feePayer: user,
    blockhash: h.blockhash,
    lastValidBlockHeight: h.lastValidBlockHeight,
  })
  if (i.action === 'launch') {
    if (
      typeof i.curve !== 'boolean' ||
      typeof i.name !== 'string' ||
      typeof i.symbol !== 'string' ||
      !/^[A-Z0-9]{1,10}$/.test(i.symbol) ||
      ['SOLC', 'SOL', 'USDC', 'USDT', 'BTC'].includes(i.symbol) ||
      /[\p{Cc}\p{Cf}]/u.test(i.name) ||
      i.name.trim() !== i.name
    )
      throw Error('Choose a distinct name and ticker.')
    const liquidity = i.curve ? 0n : positive(i.liquidity)
    if (i.curve ? i.liquidity !== '0' : liquidity < MIN_LIQUIDITY)
      throw Error('Direct pools need at least 0.1 SOLC.')
    tx.add(
      pad.launchTokenInstruction(user, mint, TREASURY, {
        name: i.name,
        symbol: i.symbol,
        art: i.art,
        curve: i.curve,
        liquidity,
      }),
    )
    if (i.imageHash !== undefined) {
      if (typeof i.imageHash !== 'string' || !/^[a-f0-9]{64}$/.test(i.imageHash) || /^0+$/.test(i.imageHash))
        throw Error('Invalid logo reference.')
      tx.add(
        pad.launchpadMetadataInstruction(user, mint, {
          imageHash: i.imageHash,
          description: '',
          website: '',
          twitter: '',
          telegram: '',
        }),
      )
    }
    return tx
  }
  if (!['buy', 'sell'].includes(i.action) || !Number.isSafeInteger(i.deadline) || i.deadline <= 0)
    throw Error('Invalid order.')
  if (i.origin)
    return tx.add(
      pairedTrade(
        user,
        publicKey(i.origin),
        TREASURY,
        i.action === 'buy',
        positive(i.amount),
        positive(i.minimum),
        i.deadline,
      ),
    )
  return tx.add(
    pad.launchpadTradeInstruction(
      user,
      mint,
      TREASURY,
      i.action === 'buy',
      positive(i.amount),
      positive(i.minimum),
      i.deadline,
    ),
  )
}
export function amount(s: string, decimals = 9) {
  const match = /^(\d{0,20})(?:\.(\d*))?$/.exec(s.trim())
  if (!match || (match[2]?.length ?? 0) > decimals) return 0n
  const n = BigInt(match[1] + (match[2] || '').padEnd(decimals, '0'))
  return n > 18446744073709551615n ? 0n : n
}
export function fmt(n: bigint | string, decimals = 9) {
  const s = BigInt(n)
    .toString()
    .padStart(decimals + 1, '0')
  return s.slice(0, -decimals) + ('.' + s.slice(-decimals)).replace(/\.?0+$/, '')
}
export function signatureText(bytes: Uint8Array) {
  if (bytes.length !== 64) throw Error('Missing signature.')
  let n = 0n,
    s = ''
  for (const byte of bytes) n = n * 256n + BigInt(byte)
  while (n) {
    s = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + s
    n /= 58n
  }
  for (const byte of bytes) {
    if (byte) break
    s = '1' + s
  }
  return s
}
