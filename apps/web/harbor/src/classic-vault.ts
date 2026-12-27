import { Buffer } from 'buffer'
import { exactSolcTrade, type Trade } from '../../../../packages/chain/src/solc-swap'
import { isPumpSwap } from '../../../../packages/chain/src/pump-swap'
import { generateMnemonic, validateMnemonic, mnemonicToSeedWebcrypto } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { base58, hex } from '@scure/base'
import { derivePath } from 'ed25519-hd-key'
import { buildFunded, signPart } from '../../../../packages/launch-tools/funded'
import { pumpBuy, type PumpOrder } from '../../../../packages/chain/src/solc-pump'
import type { Head } from '../../../../packages/chain/src/classic-market'
import { Keypair, Transaction, VersionedTransaction } from '@solana/web3.js'
import {
  CLASSIC_GENESIS,
  publicKey,
  marketTransaction,
  PROGRAM,
} from '../../../../packages/chain/src/classic-market'

export const path = "m/44'/501'/0'/0'"
export const vaultKey = 'classic.native.wallet.v1'
export const iterations = 600000
export const makePhrase = () => generateMnemonic(wordlist, 128)
const encoder = new TextEncoder()
const to64 = (v: Uint8Array) => btoa(String.fromCharCode(...v))
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
type Vault = {
  address: string
  kind: 'phrase' | 'key'
  salt: string
  iv: string
  data: string
  version: number
  genesis: string
}
const aad = (v: Vault) =>
  encoder.encode(JSON.stringify([v.version, v.genesis, v.address, v.kind, path, iterations]))
function parse(raw: string): Vault {
  try {
    if (!raw || raw.length > 2048) throw Error()
    const v = JSON.parse(raw)
    if (
      v.version !== 1 ||
      v.genesis !== CLASSIC_GENESIS ||
      !['phrase', 'key'].includes(v.kind) ||
      from64(v.salt).length !== 16 ||
      from64(v.iv).length !== 12 ||
      from64(v.data).length < 17
    )
      throw Error()
    publicKey(v.address)
    return v
  } catch {
    throw Error(
      'Cannot read this saved Classic wallet. Keep the original backup and restore on a different device.',
    )
  }
}
export function saved() {
  const raw = localStorage.getItem(vaultKey)
  if (raw === null) return
  const { address, kind } = parse(raw)
  return { address, kind }
}
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.trim().length < 12 || password.length > 128)
    throw Error('Choose a password with 12 to 128 characters.')
  const bytes = encoder.encode(password)
  try {
    const base = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  } finally {
    bytes.fill(0)
  }
}
function normalize(secret: string, kind: Vault['kind']) {
  if (kind === 'key') return secret.trim()
  return secret.toLowerCase().trim().replace(/\s+/g, ' ')
}
async function identity(secret: string, kind: Vault['kind']) {
  if (kind === 'key') {
    let bytes: Uint8Array | undefined
    try {
      if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(secret)) throw Error()
      bytes = base58.decode(secret)
      if (bytes.length !== 64) throw Error()
      return Keypair.fromSecretKey(Uint8Array.from(bytes))
    } catch {
      throw Error('Use the 64 byte Base58 private key exported from Classic Wallet.')
    } finally {
      bytes?.fill(0)
    }
  }
  if (secret.split(' ').length !== 12 || !validateMnemonic(secret, wordlist))
    throw Error('Check the 12 recovery words and their order.')
  const seed = await mnemonicToSeedWebcrypto(secret)
  try {
    const result = derivePath(path, hex.encode(seed))
    try {
      return Keypair.fromSeed(result.key)
    } finally {
      result.key.fill(0)
      result.chainCode.fill(0)
    }
  } finally {
    seed.fill(0)
  }
}
export async function addressOf(secret: string, kind: Vault['kind']) {
  return (await identity(normalize(secret, kind), kind)).publicKey.toBase58()
}
export async function seal(secret: string, kind: Vault['kind'], password: string) {
  const text = normalize(secret, kind),
    address = await addressOf(text, kind)
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(password, salt)
  const record: Vault = {
    version: 1,
    genesis: CLASSIC_GENESIS,
    address,
    kind,
    salt: to64(salt),
    iv: to64(iv),
    data: '',
  }
  const bytes = encoder.encode(text)
  try {
    record.data = to64(
      new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(record) }, key, bytes),
      ),
    )
  } finally {
    bytes.fill(0)
  }
  return JSON.stringify(record)
}
async function open(raw: string, password: string, expected: string) {
  const v = parse(raw)
  if (v.address !== expected) throw Error('Wallet changed. Reopen the wallet.')
  const key = await derive(password, from64(v.salt))
  let plain: Uint8Array | undefined
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: from64(v.iv), additionalData: aad(v) },
        key,
        from64(v.data),
      ),
    )
    const secret = new TextDecoder('utf-8', { fatal: true }).decode(plain)
    const signer = await identity(secret, v.kind)
    if (signer.publicKey.toBase58() !== expected) throw Error()
    return { signer, secret, kind: v.kind }
  } catch {
    throw Error('Check your password. The saved wallet could not be unlocked.')
  } finally {
    plain?.fill(0)
  }
}
export async function save(secret: string, kind: Vault['kind'], password: string, expected: string) {
  if (!navigator.locks || !crypto.subtle) throw Error('A secure browser with storage locks is required.')
  const raw = await seal(secret, kind, password)
  await open(raw, password, expected)
  await navigator.locks.request(vaultKey, async () => {
    if (localStorage.getItem(vaultKey) !== null)
      throw Error('A Classic wallet is already saved here. It has not been replaced.')
    localStorage.setItem(vaultKey, raw)
    if (localStorage.getItem(vaultKey) !== raw) throw Error('This browser could not save the wallet.')
  })
  void navigator.storage?.persist?.().catch(() => {})
}
async function unlock(password: string, address: string) {
  const raw = localStorage.getItem(vaultKey)
  if (!raw) throw Error('Restore this Classic wallet first.')
  const user = await open(raw, password, address)
  if (localStorage.getItem(vaultKey) !== raw) throw Error('The saved wallet changed.')
  return user
}
export async function reveal(address: string, password: string, kind: Vault['kind']) {
  const user = await unlock(password, address)
  if (kind === 'phrase') {
    if (user.kind !== 'phrase') throw Error('This wallet was restored with a private key.')
    return user.secret
  }
  const bytes = user.signer.secretKey
  try {
    return base58.encode(bytes)
  } finally {
    bytes.fill(0)
  }
}
export async function signLocal(tx: Transaction, address: string, password: string) {
  const msg = tx.serializeMessage()
  // Extra instruction is valid only for this exact AMM launch + immutable logo combination.
  let withLogo = false
  if (tx.instructions.length === 2) {
    const [create, meta] = tx.instructions
    if (
      create?.programId.equals(PROGRAM) &&
      meta?.programId.equals(PROGRAM) &&
      create.data.length === 52 &&
      create.data[0] === 1 &&
      meta.data[0] === 8 &&
      meta.data.length === 49 &&
      tx.recentBlockhash
    ) {
      const field = (a: number, b: number) => create.data.subarray(a, b).toString('utf8').replace(/\0+$/, '')
      const expected = marketTransaction(
        {
          action: 'launch',
          owner: address,
          mint: create.keys[3]!.pubkey.toBase58(),
          name: field(1, 33),
          symbol: field(33, 43),
          art: create.data[43]!,
          liquidity: String(create.data.readBigUInt64LE(44)),
          curve: false,
          imageHash: meta.data.subarray(1, 33).toString('hex'),
        },
        { blockhash: tx.recentBlockhash, lastValidBlockHeight: 1 },
      )
      withLogo = msg.equals(expected.serializeMessage())
    }
  }
  if (
    tx.feePayer?.toBase58() !== address ||
    (tx.instructions.length !== 1 && !withLogo && !isPumpSwap(tx, address))
  )
    throw Error('Unexpected wallet request.')
  const user = await unlock(password, address)
  if (!msg.equals(tx.serializeMessage())) throw Error('Order changed. Nothing was signed.')
  tx.partialSign(user.signer)
  return new Uint8Array(tx.serialize())
}
import { pairWire, verifyPair, type DualRequest } from '../../../../packages/chain/src/paired'
export type PumpApproval = { solcTrade: Trade; head: Head } | { intent: PumpOrder; head: Head } | { dual: DualRequest; head: Head }
export async function signPumpBuy(bytes: Uint8Array, address: string, password: string, review: PumpApproval) {
  if ('solcTrade' in review) {
    const tx = exactSolcTrade(bytes, address, review.solcTrade, review.head)
    const user = await unlock(password, address)
    tx.partialSign(user.signer)
    return new Uint8Array(tx.serialize())
  }
  if ('dual' in review) {
    // Browser Buffer.equals requires a Buffer. Keep the reviewed bytes stable across unlock.
    const reviewed = Buffer.from(bytes)
    if (review.dual.owner !== address || !pairWire(review.dual, review.head).wire.equals(reviewed))
      throw Error('Pool authorization changed.')
    const user = await unlock(password, address)
    return new Uint8Array((await verifyPair(review.dual, review.head, reviewed, user.signer.secretKey)).raw)
  }
  const { intent, head } = review
  if (address !== intent.owner) throw Error('Creator changed.')
  if (intent.fund) {
    const bundle = buildFunded(intent, head)
    if (
      bytes.length !== bundle.wire.length ||
      !bytes.slice(-64).some(Boolean) ||
      !bundle.message.every((v, i) => v === bytes[i])
    )
      throw Error('Unexpected SOL purchase.')
    const user = await unlock(password, address)
    return signPart(bundle, bytes, 0, user.signer.secretKey)
  }
  const { wire } = pumpBuy(intent, head)
  const expected = wire.message.serialize()
  const tx = VersionedTransaction.deserialize(bytes)
  const actual = tx.message.serialize()
  if (
    actual.length !== expected.length ||
    !actual.every((v, i) => v === expected[i]) ||
    tx.signatures.length !== 2 ||
    !tx.signatures[1]?.some(Boolean)
  )
    throw Error('Unexpected purchase.')
  const user = await unlock(password, address)
  tx.sign([user.signer])
  return tx.serialize()
}
