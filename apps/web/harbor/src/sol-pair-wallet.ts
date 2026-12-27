import { sha256 } from '@noble/hashes/sha2.js'
import { Buffer } from 'buffer'
import { getWallets } from '@wallet-standard/app'
import { PublicKey, Transaction } from '@solana/web3.js'
import { publicKey, signatureText } from '../../../../packages/chain/src/classic-market'
import { CLASSIC_ROUTE, SOLANA_MAINNET } from '../../../../packages/config/src/bridge'
import {
  independentCreator,
  solWithdraw,
  solExitQuote,
  solDepthStart,
  solDepthLimits,
  solUpgradeLimits,
  solMarket,
  solSend,
  solTrade,
} from '../../../../packages/chain/src/sol-pair'
import { percent } from './sol-pair-exit'
import type { PairRelease } from './sol-pair-release'
import type { Choice } from './market-client'

export const openingPolicy = 'sol90-v1'
export const openingBacking = '90000000000'
type Opening = Readonly<{
  policy: typeof openingPolicy
  native: string
  backedSol: typeof openingBacking
  spotSlot: number
  base: string
  effective: string
}>
export type Action = 'lock' | 'return' | 'buy' | 'sell' | 'seed' | 'withdraw'
export type Order = Readonly<
  { owner: string; amount: string; keepNative: string; maxRentAndFee: string; openingPolicy?: typeof openingPolicy } & (
    | { action: 'lock' | 'return'; nonce: string }
    | { action: 'buy' | 'sell'; slippageBps: number }
    | { action: 'seed'; maxBackedSol: string }
    | { action: 'withdraw' }
  )
>
type Market = { native: string; tokens: string }
export type PairState = PairRelease & {
  owner: string
  solanaGenesis: string
  classicGenesis: string
  solanaFlags: number
  classicFlags: number
  held: string
  workerReady?: boolean
  solanaSlot?: number
  classicSlot?: number
  lockCapacity: string
  returnCapacity: string
  startCapacity?: string
  closed?: boolean
  market?: Market
  opening?: Opening
  pending?: Pending
}
type Quote = Readonly<{
  owner: string
  action: Action
  amount: string
  chain: 'solana' | 'classic'
  deadline: string
  lastValidBlockHeight: string
  keep: string
  fee: string
  rent: string
  digest: string
  expires: number
  market?: Market
  marketFee?: string
  output?: string
  minimum?: string
  spotSlot?: number
  opening?: Opening
  openingPolicy?: typeof openingPolicy
  backedSol?: string
  withdrawable?: boolean
  nativeOut?: string
  tokensOut?: string
  returnMinimum?: string
}>
type TransferReceipt = {
  back: boolean
  owner: string
  signature: string
  amount: string
  nonce: string
  deadline: string
}
export type Pending = { owner: string; action: Action; signature: string; receipt?: TransferReceipt }
export type Outcome = { signature: string; state: 'pending' | 'settled' | 'failed'; reconciliation?: boolean }
export type Ticket = Readonly<{
  order: Order
  quote: Quote
  created: number
  profile: PairRelease['profile']
}>
export type PairAPI = {
  state(request: { owner: string }): Promise<PairState>
  review(request: Order): Promise<Quote>
  unsigned(request: { digest: string; liquidity: boolean }): Promise<{ wire: string }>
  submit(request: { digest: string; wire: string }): Promise<Outcome>
  status(request: Pending): Promise<Outcome>
}
const releaseHeader = 'x-classic-sol-pair-release'
// Gateway messages may contain untrusted data. Describe only what this client knows.
function routeProblem(step: keyof PairAPI, status: number, body: unknown) {
  const pending = step === 'status' || step === 'submit'
  if (pending) {
    const wait = status === 429 ? 'Wait a moment, then check' : 'Check'
    return 'Finality is unknown. ' + wait + ' the pending receipt. Do not submit again.'
  }
  const reason = status === 403 ? 'Access denied. Open the wallet on solanaclassic.io.'
    : status === 429 ? 'Too many requests. Wait a moment before refreshing.'
    : status === 409 ? 'The networks are still being checked. Refresh in a moment.'
    : status === 400 ? 'The SOL route could not read this request.'
    : 'The SOL service is temporarily unavailable.'
  if (step === 'state') return reason + ' Check any pending receipt before starting a new order.'
  if (step === 'unsigned')
    return 'The wallet approval could not start. Nothing was submitted. ' +
      (status === 409 ? 'The review may have expired. Request a fresh review.' : reason)
  const prefix = 'Nothing was signed or submitted. '
  if (status !== 409) return 'Review unavailable. Nothing was signed or submitted. ' + reason
  switch ((body as Order | undefined)?.action) {
    case 'lock':
      return prefix + 'Keep extra SOL on Solana for fees and rent, and native SOLC on Classic for the return. Refresh balances before trying again.'
    case 'return':
      return prefix + 'Check backed SOL and native SOLC on Classic, SOL on Solana and available return capacity.'
    case 'buy':
      return prefix + 'Check your native SOLC on Classic. Try a smaller amount to leave room for rent, fees and a return.'
    case 'sell':
      return prefix + 'Check your backed SOL on Classic and leave native SOLC for fees and rent. Refresh before buying SOLC.'
    default:
      return prefix + 'Refresh balances and check the amount, fees and reserves.'
  }
}
async function post<T>(release: string, action: keyof PairAPI, body: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch('/api/sol-pair/' + action, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [releaseHeader]: release },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(body),
    })
  } catch {
    throw Error(routeProblem(action, 0, body))
  }
  if (!r.ok) throw Error(routeProblem(action, r.status, body))
  check(r.headers.get(releaseHeader) === release, 'The SOL route changed. Keep your receipt.')
  try {
    return await r.json()
  } catch {
    throw Error(routeProblem(action, 0, body))
  }
}
function pairAPI(p: PairRelease): PairAPI {
  const release = 'v2:' + p.solanaProgramData + ':' + p.classicProgramData
  return {
    state: (v) => post(release, 'state', v),
    review: (v) => post(release, 'review', v),
    unsigned: (v) => post(release, 'unsigned', v),
    submit: (v) => post(release, 'submit', v),
    status: (v) => post(release, 'status', v),
  }
}
function check(ok: unknown, why = 'The SOL pair response could not be verified.'): asserts ok {
  if (!ok) throw Error(why)
}
const hex = (v: string) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const uint = (v: unknown, zero = false): bigint => {
  check(
    typeof v === 'string' &&
      /^(0|[1-9][0-9]{0,19})$/.test(v) &&
      BigInt(v) <= 0xffffffffffffffffn &&
      (zero || v !== '0'),
    'Invalid raw amount.',
  )
  return BigInt(v)
}
export function toRaw(value: string) {
  check(
    typeof value === 'string' && /^\d{1,11}(\.\d{1,9})?$/.test(value),
    'Enter a positive amount with up to nine decimals.',
  )
  const [n, f = ''] = value.split('.')
  return uint(String(BigInt(n! + f.padEnd(9, '0')))).toString()
}
export function show(raw: string) {
  const n = uint(raw, true),
    f = (n % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '')
  return (n / 1000000000n).toLocaleString('en-US') + (f ? '.' + f : '')
}
function ownerKey(owner: string) {
  // Deny before reading an account, receipt or sending a request. The relay
  // independently enforces the complete local exclusion policy on every request.
  check(Buffer.from(sha256(new TextEncoder().encode(owner))).toString('hex') !== 'bec25d2f90a17d738d4a684493e16e1fded81c07830226e8432176601ee45f85', 'This account is unavailable.')
  const key = publicKey(owner)
  check(independentCreator(key), 'Use a separate, eligible wallet.')
  return key
}
const transfer = (a: Action) => a === 'lock' || a === 'return'
const actions = ['lock', 'return', 'buy', 'sell', 'seed', 'withdraw']
export const liquidityAction = (a: Action) => a === 'seed' || a === 'withdraw'
function validateRelease(p: PairRelease | null, owner: string): asserts p is PairRelease {
  check(
    p &&
      p.version === 2 &&
      ['flex', 'depth', 'trial-upgrade'].includes(p.profile) &&
      ['paused', 'private-market', 'public'].includes(p.mode) &&
      hex(p.solanaProgramData) &&
      hex(p.classicProgramData) &&
      p.solanaProgramData !== p.classicProgramData,
    'No approved SOL pair release.',
  )
  ownerKey(p.creator)
  ownerKey(owner)
  check(p.mode !== 'private-market' || owner === p.creator, 'Private liquidity provider only.')
}
// All quantities stay in base units. The reference reserve has six decimals,
// native SOLC and backed SOL have nine. A fresh seed must consume exactly 90 SOL.
function checkedOpening(o: Opening | undefined): asserts o is Opening {
  check(o && o.policy === openingPolicy && o.backedSol === openingBacking &&
    Number.isSafeInteger(o.spotSlot) && o.spotSlot > 0, 'The 90 SOL opening is unavailable.')
  const native = uint(o.native), base = uint(o.base), effective = uint(o.effective)
  const target = BigInt(openingBacking)
  check(
    native === ((target * base + effective - 1n) / effective) * 1000n &&
      native * effective / (base * 1000n) === target,
    'The native SOLC amount does not match 90 SOL at the reference price.',
  )
}
export function openingStage(s: PairState) {
  return s.profile === 'flex' && s.mode === 'private-market' && s.creator === s.owner &&
    !s.closed && !s.market && s.classicFlags === 8 && s.solanaFlags === 8
}
export function redemptions(raw: string, capacity: string) {
  const limit = uint(capacity)
  return String((uint(raw, true) + limit - 1n) / limit)
}
function checkedIdentity(s: PairState, p: PairRelease, owner: string) {
  check(
    s &&
      s.version === 2 &&
      s.profile === p.profile &&
      s.owner === owner &&
      s.creator === p.creator &&
      s.solanaGenesis === SOLANA_MAINNET &&
      s.classicGenesis === CLASSIC_ROUTE!.destinationGenesis &&
      s.solanaProgramData === p.solanaProgramData &&
      s.classicProgramData === p.classicProgramData &&
      (s.mode === p.mode || s.mode === 'paused'),
    'Network or program changed. Refresh after verification.',
  )
}
function checkedState(s: PairState, owner: string) {
  check(s.workerReady === undefined || typeof s.workerReady === 'boolean')
  const recovery =
    s.profile === 'flex' && s.mode === 'private-market' && s.solanaFlags === 13 && s.classicFlags === 12
  for (const flag of [s.solanaFlags, s.classicFlags])
    check(
      Number.isInteger(flag) &&
        flag >= 0 &&
        (s.mode === 'paused'
          ? flag === 15
          : s.mode === 'private-market'
            ? recovery || (flag >= 8 && flag <= 11)
            : flag <= 7),
    )
  const flex = s.profile === 'flex'
  const deep = flex || s.profile === 'depth'
  check(
    flex ? typeof s.closed === 'boolean' && !(s.closed && s.market) : !s.closed,
    'Invalid pool closure state.',
  )
  const max = deep ? solDepthLimits : solUpgradeLimits
  // Only the upgraded public flex release uses the remaining daily allowance.
  // The relay further reduces each direction for spend, backing and outstanding receipts.
  const publicFlex = flex && s.mode === 'public'
  const limit = publicFlex ? (max.cap < max.daily ? max.cap : max.daily) : max.limit
  check(
    uint(s.held, true) <= max.cap &&
      uint(s.lockCapacity, true) <= limit &&
      uint(s.returnCapacity, true) <= limit,
  )
  if (publicFlex) {
    const outside = max.cap - (s.market ? uint(s.market.tokens) : 0n)
    check(uint(s.lockCapacity, true) + uint(s.held, true) <= outside &&
      uint(s.returnCapacity, true) <= outside, 'Transfer capacity exceeds the backing limit.')
  }
  const start = uint(s.startCapacity ?? '0', true)
  if (start)
    check(
      deep &&
        !s.closed &&
        start <= solDepthStart &&
        s.classicFlags === 8 &&
        s.solanaFlags === 8 &&
        s.mode === 'private-market' &&
        owner === s.creator &&
        !s.market &&
        s.held === '0',
    )
  if (s.opening !== undefined) {
    check(openingStage(s))
    checkedOpening(s.opening)
  }
  if (s.market) check(uint(s.market.native) > 0n && uint(s.market.tokens) + BigInt(s.held) <= max.cap)
  return s
}
export type PublicPool = Omit<PairState, 'held' | 'owner' | 'pending' | 'opening'>
export async function readPublicPool(p: PairRelease): Promise<PublicPool> {
  validateRelease(p, p.creator)
  check(p.mode === 'public')
  const s = await post<PublicPool>('v2:' + p.solanaProgramData + ':' + p.classicProgramData, 'state', {})
  check(s && !('owner' in s || 'held' in s || 'pending' in s || 'opening' in s) &&
    typeof s.workerReady === 'boolean' && s.startCapacity === '0' &&
    Number.isSafeInteger(s.solanaSlot) && s.solanaSlot! > 0 &&
    Number.isSafeInteger(s.classicSlot) && s.classicSlot! > 0)
  // Reuse the deployment, genesis, flags, capacity and reserve checks offline.
  // No address is queried or used for the anonymous market view.
  const snapshot = { ...s, owner: '', held: '0' }
  checkedIdentity(snapshot, p, '')
  checkedState(snapshot, '')
  check(s.market || s.closed || s.mode === 'paused', 'Waiting for verified pool balances.')
  return s
}
export function nextNonce(s: PairState, action: 'lock' | 'return', amount: string) {
  if (
    action === 'lock' &&
    uint(amount) > uint(s.lockCapacity, true) &&
    uint(amount) <= uint(s.startCapacity ?? '0', true)
  )
    return '3'
  const n = crypto.getRandomValues(new BigUint64Array(1))[0]!
  return String(n < 4n ? 4n : n)
}
function validOrder(o: Order, s: PairState) {
  const n = uint(o.amount)
  uint(o.maxRentAndFee)
  uint(o.keepNative)
  check(o.owner === s.owner && actions.includes(o.action), 'Account changed.')
  if (o.action === 'seed' || (o.action === 'lock' && s.mode === 'private-market')) {
    const opening = s.opening
    check(openingStage(s) && o.openingPolicy === openingPolicy && opening,
      'Refresh the provider match before reviewing the opening.')
    check(o.action === 'lock'
      ? o.nonce === '3' && o.amount === openingBacking && s.held === '0' &&
        uint(s.startCapacity, true) >= BigInt(openingBacking)
      : o.action === 'seed' && o.amount === opening.native && o.maxBackedSol === openingBacking && s.held === openingBacking,
      'The opening price or balances changed. Refresh the 90 SOL match.')
  } else check(o.openingPolicy === undefined, 'Unexpected opening terms.')
  if (o.action === 'withdraw') {
    check(
      s.profile === 'flex' && s.market && !s.closed && s.creator === o.owner && n <= 10000n,
      'Only the sole provider can withdraw 0.01% through 100% of an open pool.',
    )
    return
  }
  check(s.mode !== 'paused', 'Route paused.')
  check(s.mode !== 'public' || s.workerReady !== false || o.action === 'return', 'The relay is checking both networks. Refresh availability in a moment.')
  check(!s.closed || o.action === 'return', 'This market has closed. Return backed SOL to Solana.')
  check(
    s.mode !== 'public' || s.market || (s.closed && o.action === 'return'),
    'Public trading requires a seeded pool.',
  )
  if (o.action === 'return' || o.action === 'lock') {
    check(o.action !== 'lock' || s.mode !== 'private-market' || !s.market, 'Private funding is closed.')
    const back = o.action === 'return'
    const ordinary = uint(back ? s.returnCapacity : s.lockCapacity, true)
    const initial = !back && n > ordinary && n <= uint(s.startCapacity ?? '0', true)
    const [from, to] = back ? [s.classicFlags, s.solanaFlags] : [s.solanaFlags, s.classicFlags]
    check(
      !(from & 1) && !(to & 2) && (initial ? o.nonce === '3' : n <= ordinary && uint(o.nonce) > 3n),
      'Transfer exceeds available capacity or has a retired nonce.',
    )
  } else {
    check(!(s.classicFlags & 4), 'Trading is paused.')
    if (o.action === 'seed')
      check(
        s.mode === 'private-market' &&
          s.profile === 'flex' &&
          s.classicFlags === 8 &&
          s.solanaFlags === 8 &&
          s.creator === o.owner &&
          !s.market &&
          n >= 100000000n &&
          uint(o.maxBackedSol) >= 2n,
        'Opening liquidity requires the designated creator in private mode.',
      )
    else
      check(
        'slippageBps' in o && s.market && [50, 100].includes(o.slippageBps),
        'Choose a live market and slippage limit.',
      )
  }
  if (o.action === 'sell' || o.action === 'return')
    check(n <= uint(s.held, true), 'Insufficient backed SOL on Classic.')
}
function validateTicket(t: Ticket, s: PairState) {
  const { order: o, quote: q } = t
  validOrder(o, s)
  check(
    q &&
      q.owner === o.owner &&
      q.amount === o.amount &&
      q.action === o.action &&
      q.chain === (o.action === 'lock' ? 'solana' : 'classic') &&
      hex(q.digest),
  )
  check(
    uint(q.fee) + uint(q.rent, true) <= uint(o.maxRentAndFee) && uint(q.keep) >= uint(o.keepNative),
    'The fee or reserve changed.',
  )
  uint(
    String(
      uint(q.rent, true) +
        uint(q.fee) +
        uint(q.keep) +
        (['buy', 'seed', 'lock'].includes(o.action) ? uint(o.amount) : 0n),
    ),
  )
  uint(q.deadline)
  uint(q.lastValidBlockHeight)
  if (o.openingPolicy) {
    checkedOpening(q.opening)
    check(q.openingPolicy === openingPolicy && q.spotSlot === q.opening.spotSlot &&
      q.opening.native === s.opening?.native &&
      (o.action === 'lock' || (o.action === 'seed' && q.backedSol === openingBacking && o.amount === q.opening.native)),
      'The opening match changed. Refresh before approval.')
  } else check(q.opening === undefined && q.openingPolicy === undefined, 'Unexpected opening quote.')
  if (q.returnMinimum !== undefined) uint(q.returnMinimum)
  check(!('permanent' in q), 'A legacy liquidity quote cannot be approved.')
  if (o.action === 'withdraw') {
    check(
      q.market && s.market && q.market.native === s.market.native && q.market.tokens === s.market.tokens,
      'Pool reserves changed. Review withdrawal again.',
    )
    const out = solExitQuote(uint(s.market.native), uint(s.market.tokens), uint(o.amount))
    check(
      uint(q.nativeOut) === out.nativeOut && uint(q.tokensOut) === out.tokensOut,
      'Withdrawal minimums changed.',
    )
  } else if (o.action === 'seed') {
    const backed = uint(q.backedSol)
    check(
      q.withdrawable === true &&
        backed >= 2n &&
        backed <= uint(o.maxBackedSol) &&
        backed <= uint(s.held, true),
      'Opening price or backing changed.',
    )
  } else if (o.action === 'buy' || o.action === 'sell') {
    check(
      q.market && s.market && q.market.native === s.market.native && q.market.tokens === s.market.tokens,
      'Pool reserves changed. Review a new quote.',
    )
    const trade = solTrade(
      uint(s.market.native),
      uint(s.market.tokens),
      uint(o.amount),
      o.action === 'buy',
      o.slippageBps,
    )
    check(
      uint(q.output) === trade.received &&
        uint(q.marketFee, true) === trade.fee &&
        uint(q.minimum) === trade.minimum,
      'Pool quote changed.',
    )
  } else
    check(q.output === o.amount && q.minimum === o.amount && q.marketFee === '0', 'Unexpected bridge rate.')
  fresh(t)
}
export const expiry = (t: Ticket) => Math.min(t.created + 30000, t.quote.expires)
function fresh(t: Ticket) {
  const now = Date.now()
  check(
    Number.isSafeInteger(t.quote.expires) && now >= t.created && now < expiry(t),
    'Review expired. Request a fresh quote.',
  )
}
async function verifyWire(t: Ticket, wire: string) {
  const { order: o, quote: q } = t
  check(typeof wire === 'string' && wire.length < 1700)
  const bytes = Buffer.from(wire, 'base64')
  check(bytes.toString('base64') === wire && bytes.length <= 1232)
  const tx = Transaction.from(bytes),
    owner = ownerKey(o.owner)
  check(tx.recentBlockhash && !tx.signature)
  const n = uint(o.amount),
    deadline = uint(q.deadline)
  const ix =
    'nonce' in o
      ? solSend(o.action === 'return', owner, n, uint(o.nonce), deadline)
      : o.action === 'seed'
        ? solMarket(owner, 'seed', uint(q.backedSol), n, deadline)
        : o.action === 'withdraw'
          ? solWithdraw(owner, n, uint(q.nativeOut), uint(q.tokensOut), deadline)
          : solMarket(owner, o.action, n, uint(q.minimum), deadline)
  const expected = new Transaction({ feePayer: owner, recentBlockhash: tx.recentBlockhash }).add(ix)
  check(
    expected.serialize({ requireAllSignatures: false, verifySignatures: false }).equals(bytes),
    'Refused a changed or bundled order.',
  )
  const message = expected.serializeMessage()
  const meta = JSON.stringify([
    q.fee, q.rent, q.keep, q.lastValidBlockHeight, o.maxRentAndFee, q.expires,
    ...(o.openingPolicy ? [o.openingPolicy, q.spotSlot, o.action === 'seed' ? o.maxBackedSol : null,
      q.opening!.native, q.opening!.base, q.opening!.effective] : []),
  ])
  const digest = await crypto.subtle.digest(
    'SHA-256',
    Uint8Array.from(Buffer.concat([Buffer.from(q.chain), message, Buffer.from(meta)])),
  )
  check(Buffer.from(digest).toString('hex') === q.digest, 'The review no longer matches the transaction.')
  return { message, bytes }
}
function readReceipt(text: string, owner: string, recovered = false): Pending {
  check(text.length < 1800)
  const p = JSON.parse(text) as Pending
  check(
    p &&
      p.owner === owner &&
      typeof p.action === 'string' &&
      actions.includes(p.action) &&
      typeof p.signature === 'string' &&
      /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(p.signature),
    'The saved receipt is invalid. Preserve it for recovery.',
  )
  const record: Pending = { owner, action: p.action, signature: p.signature }
  if (transfer(p.action)) {
    const r = p.receipt
    check(
      r &&
        r.owner === owner &&
        r.signature === p.signature &&
        r.back === (p.action === 'return') &&
        uint(r.nonce) > 2n,
    )
    uint(r.amount)
    uint(r.deadline)
    record.receipt = {
      owner,
      signature: r.signature,
      back: r.back,
      amount: r.amount,
      nonce: r.nonce,
      deadline: r.deadline,
    }
  } else check(p.receipt === undefined)
  if (recovered) {
    // Server-side field order can differ. Store only the canonical public fields.
    check(Object.keys(p).length === Object.keys(record).length &&
      (!p.receipt || Object.keys(p.receipt).length === Object.keys(record.receipt!).length))
    return record
  }
  check(JSON.stringify(record) === text, 'The saved receipt has changed. Preserve it for recovery.')
  return record
}
export type Signer = (ticket: Ticket, bytes: Uint8Array) => Promise<Uint8Array>
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Locks = Pick<LockManager, 'request'>
export function pairClient(
  pins: PairRelease | null,
  owner: string,
  transport?: PairAPI,
  store: Store = localStorage,
  locks: Locks = navigator.locks,
) {
  validateRelease(pins, owner)
  const approved = Object.freeze({ ...pins })
  const api = transport ?? pairAPI(approved)
  const key = 'classic.sol-pair.v2.' + owner
  const pending = () => {
    const value = store.getItem(key)
    return value === null ? null : readReceipt(value, owner)
  }
  const exclusive = <T>(run: () => Promise<T>) => {
    check(locks?.request, 'Use a secure browser with storage locks to keep receipts safe.')
    return locks.request(key, { ifAvailable: true }, async (lock) => {
      check(lock, 'Another tab is using this wallet. Check its receipt first.')
      return run()
    })
  }
  const readState = async (locked: boolean) => {
    const s = await api.state({ owner })
    checkedIdentity(s, approved, owner)
    if (s.pending !== undefined) {
      const recovered = readReceipt(JSON.stringify(s.pending), owner, true)
      const restore = async () => {
        const existing = pending()
        const text = JSON.stringify(recovered)
        if (!existing) store.setItem(key, text)
        check(store.getItem(key) === text, 'A different receipt needs attention. Keep both signatures.')
      }
      if (locked) await restore()
      else await exclusive(restore)
      throw Error('Recovered a pending receipt. Check finality before reviewing another order.')
    }
    return checkedState(s, owner)
  }
  const state = () => readState(false)
  const finish = (record: Pending, result: Outcome) => {
    check(
      result?.signature === record.signature &&
        ['pending', 'failed', 'settled'].includes(result.state) &&
        (result.reconciliation == null ||
          result.reconciliation === false ||
          (result.reconciliation === true && result.state === 'pending')),
      'Unable to confirm receipt. Keep it and check again.',
    )
    check(store.getItem(key) === JSON.stringify(record), 'The pending receipt changed.')
    if (result.state !== 'pending') store.removeItem(key)
    return result
  }
  let current: Ticket | undefined,
    epoch = 0
  const cancel = () => {
    epoch++
    current = undefined
  }
  return {
    state,
    pending,
    cancel,
    async review(order: Order) {
      cancel()
      const revision = epoch
      check(!pending() && order.owner === owner, 'Check the existing receipt before another order.')
      const o = Object.freeze({ ...order })
      const s = await state()
      validOrder(o, s)
      // Start a local cap as well as respecting the server's signed expiry.
      const created = Date.now()
      const quote = await api.review(o)
      const ticket = Object.freeze({
        order: o,
        profile: s.profile,
        quote: Object.freeze({
          ...quote,
          opening: quote.opening ? Object.freeze({ ...quote.opening }) : undefined,
          market: quote.market ? Object.freeze({ ...quote.market }) : undefined,
        }),
        created,
      })
      validateTicket(ticket, s)
      check(epoch === revision && !pending(), 'Review cancelled or a receipt is pending.')
      current = ticket
      return ticket
    },
    async confirm(ticket: Ticket, liquidity: boolean, sign: Signer, active: () => boolean) {
      check(ticket === current, 'Review was cancelled or already used.')
      check(
        !liquidityAction(ticket.order.action) || liquidity === true,
        'Confirm the liquidity change separately.',
      )
      current = undefined
      const revision = ++epoch
      return exclusive(async () => {
        const valid = () => {
          check(revision === epoch && active() && !pending(), 'Wallet changed or review was cancelled.')
          fresh(ticket)
        }
        valid()
        validateTicket(ticket, await readState(true))
        valid()
        const {
          order,
          quote: { digest, deadline },
        } = ticket
        const unsigned = await api.unsigned({ digest, liquidity: liquidityAction(order.action) && liquidity })
        const { message, bytes } = await verifyWire(ticket, unsigned.wire)
        valid()
        const raw = Buffer.from(await sign(ticket, Uint8Array.from(bytes)))
        valid()
        check(raw.length <= 1232)
        const signed = Transaction.from(raw)
        check(
          signed.signature &&
            signed.serializeMessage().equals(message) &&
            signed.verifySignatures() &&
            signed.serialize().equals(raw),
          'The wallet returned an invalid signature or changed the order.',
        )
        const signature = signatureText(signed.signature)
        const record: Pending = { owner, action: order.action, signature }
        if ('nonce' in order)
          record.receipt = {
            owner,
            signature,
            back: order.action === 'return',
            amount: order.amount,
            nonce: order.nonce,
            deadline,
          }
        const serialized = JSON.stringify(record)
        valid()
        store.setItem(key, serialized)
        check(store.getItem(key) === serialized, 'Cannot save the receipt. Nothing was submitted.')
        const result = await api.submit({ digest, wire: raw.toString('base64') })
        return finish(record, result)
      })
    },
    async resume() {
      return exclusive(async () => {
        const record = pending()
        check(record, 'No pending receipt.')
        const result = await api.status(record)
        return finish(record, result)
      })
    },
  }
}
export type PairClient = ReturnType<typeof pairClient>
// Only a unique, currently registered Jupiter signing adapter may omit the
// optional chain field on Classic. The release-pinned, single-instruction
// message and owner signature are checked independently by pairClient.
export function jupiterPairSigner(choice?: Choice) {
  if (!choice) return false
  const { wallet, account } = choice
  const matches = getWallets().get().filter((w) =>
    ['Jupiter Wallet', 'Jupiter', 'Jupiter Wallet Extension'].includes(w.name))
  if (matches.length !== 1 || matches[0] !== wallet) return false
  const live = wallet.accounts.find((a) => a.address === account.address)
  const signer = wallet.features['solana:signTransaction'] as {
    signTransaction?: unknown
    supportedTransactionVersions?: readonly (number | string)[]
  } | undefined
  const connect = wallet.features['standard:connect'] as { connect?: unknown } | undefined
  return !!live && typeof signer?.signTransaction === 'function' && typeof connect?.connect === 'function' &&
    (!signer.supportedTransactionVersions || signer.supportedTransactionVersions.includes('legacy')) &&
    [live, account].every((a) => a.chains.includes('solana:mainnet') &&
      !a.chains.includes('solana:classic') && a.features.includes('solana:signTransaction')) &&
    Buffer.from(live.publicKey).equals(Buffer.from(account.publicKey))
}
export function adapter(
  choice: Choice | undefined,
  local?: (label: string, summary: string, bytes: Uint8Array) => Promise<Uint8Array>,
): Signer {
  return async (ticket, bytes) => {
    const { order: o, quote: q } = ticket
    if (local) {
      check(!choice)
      return local(
        labels[o.action],
        summary(ticket)
          .map(([k, v]) => k + ' ' + v)
          .join(' · '),
        bytes,
      )
    }
    check(choice, 'Connect a signing wallet.')
    const { account, wallet } = choice,
      chain = q.chain === 'classic' ? 'solana:classic' : 'solana:mainnet'
    const jupiter = jupiterPairSigner(choice)
    const feature = wallet.features['solana:signTransaction'] as {
      signTransaction(v: {
        account: Choice['account']
        chain?: string
        transaction: Uint8Array
      }): Promise<{ signedTransaction: Uint8Array }[]>
    }
    const checkAccount = () => {
      const current = wallet.accounts.find((a) => a.address === o.owner)
      check(
        current &&
          account.address === o.owner &&
          ownerKey(o.owner).toBuffer().equals(Buffer.from(account.publicKey)) &&
          Buffer.from(current.publicKey).equals(Buffer.from(account.publicKey)) &&
          current.features.includes('solana:signTransaction') &&
          account.features.includes('solana:signTransaction') &&
          (jupiter ? jupiterPairSigner(choice) :
           current.chains.includes(chain) && account.chains.includes(chain) &&
           (o.action !== 'lock' ||
             (current.chains.includes('solana:classic') && account.chains.includes('solana:classic')))),
        o.action === 'lock'
          ? 'Choose a wallet that supports Solana and Classic before locking SOL.'
          : 'Choose a wallet that supports this network and account.',
      )
    }
    checkAccount()
    check(feature && typeof feature.signTransaction === 'function')
    const result = await feature.signTransaction({
      account, transaction: bytes,
      ...(jupiter && q.chain === 'classic' ? {} : { chain }),
    })
    checkAccount()
    check(Array.isArray(result) && result.length === 1 && result[0]?.signedTransaction instanceof Uint8Array, 'Wallet cancelled the signature.')
    return result[0].signedTransaction
  }
}
export const labels = {
  lock: 'Bridge SOL',
  return: 'Return SOL',
  seed: 'Open pool',
  withdraw: 'Withdraw liquidity',
  buy: 'Sell SOLC',
  sell: 'Buy SOLC',
}
export function summary({ order: o, quote: q, profile }: Ticket): [string, string][] {
  const a = o.action,
    native = q.chain === 'classic' ? ' SOLC' : ' SOL',
    input = a === 'buy' || a === 'seed' ? ' SOLC' : ' SOL',
    output = a === 'sell' ? ' SOLC' : ' SOL'
  const rows: [string, string][] = [
    ['Network', q.chain === 'classic' ? 'Classic mainnet' : 'Solana mainnet'],
    ['Action', labels[a]],
    a === 'withdraw' ? ['Share of current reserves', percent(o.amount)] : ['You pay', show(o.amount) + input],
  ]
  if (q.opening) {
    rows.push(
      ['Solana reference slot', q.opening.spotSlot.toLocaleString('en-US')],
      ['Opening SOLC at this price', show(q.opening.native) + ' SOLC'],
      ['Opening backing', '90 SOL'],
    )
    if (a === 'lock') rows.push(['Deposit approval', 'Separate review at the latest price'])
  }
  if (profile === 'flex' && a !== 'return')
    rows.push(['Liquidity risk', 'The sole provider can remove all liquidity at any time.'])
  if (a === 'withdraw') {
    rows.push(
      ['Minimum native SOLC', show(q.nativeOut!) + ' SOLC'],
      ['Minimum backed SOL', show(q.tokensOut!) + ' SOL'],
      ['Pool after withdrawal', o.amount === '10000' ? 'Closed to trading' : 'Reduced reserves'],
      ['Native SOL', 'Separate burn and release required'],
      ['Return capacity', 'Check again after the withdrawal settles'],
    )
  } else if (a === 'seed')
    rows.push(
      ['Also deposit', show(q.backedSol!) + ' backed SOL'],
      ['Liquidity', 'Withdrawable at current reserves'],
    )
  else if ('slippageBps' in o) {
    const buy = o.action === 'buy'
    const x = uint(buy ? q.market?.native : q.market?.tokens)
    const y = uint(buy ? q.market?.tokens : q.market?.native)
    const expected = uint(o.amount) * y
    const below = ((expected - uint(q.output) * x) * 10000n) / expected
    rows.push(
      ['Pool fee included', show(q.marketFee!) + input],
      ['Expected output', show(q.output!) + output],
      ['Below spot, including fee', (Number(below) / 100).toFixed(2) + '%'],
      ['Minimum output', show(q.minimum!) + output],
      ['Slippage limit', o.slippageBps / 100 + '%'],
    )
  } else
    rows.push([
      'Same address receives',
      show(o.amount) + (a === 'lock' ? ' backed SOL on Classic' : ' native SOL on Solana'),
    ])
  if (q.returnMinimum)
    rows.push([q.opening ? 'Required on Classic for opening and exit' : 'Required to return', show(q.returnMinimum) + ' SOLC'])
  rows.push(
    ['Network fee', show(q.fee) + native],
    ['Maximum rent', show(q.rent) + native],
    [
      'Maximum native debit',
      show(
        String(
          uint(q.rent, true) + uint(q.fee) + (['buy', 'seed', 'lock'].includes(a) ? uint(o.amount) : 0n),
        ),
      ) + native,
    ],
    ['Keep at least', show(q.keep) + native],
    ['Last slot', q.deadline],
  )
  return rows
}
