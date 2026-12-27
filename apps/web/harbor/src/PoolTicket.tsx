import { useState, useEffect, useRef } from 'react'
import { Buffer } from 'buffer'
import { amount, fmt, signatureText, type Head } from '../../../../packages/chain/src/classic-market'
import { pairWire, verifyPair, type DualRequest } from '../../../../packages/chain/src/paired'
import { request, Rejected } from './market-client'
import { useClassic } from './WalletSession'
import { Modal, Copy } from './ui'
import type { Quote } from './DualPool'
type Action = DualRequest['action']
type Ticket = { id: string; i: DualRequest; head: Head; expires: number; maxCost: number }
type Pending = { id: string; signature: string; action: Action; liquidity?: string }
type State = { state: string; signature?: string; legs?: { state: string; signature?: string }[] }
const titles = {
  pair: 'Bridge both reserves',
  seed: 'Open Classic pool',
  return: 'Return to Solana',
  lock: 'Bridge to Classic',
}
const reason = (e: unknown) => (e instanceof Error ? e.message : 'Request failed. Check your receipt.')
export function PoolTicket({
  origin,
  bridgeOnly,
  q,
  entry,
  reload,
}: {
  origin: string
  bridgeOnly?: boolean
  q?: Quote
  entry: string
  reload: () => void
}) {
  const { active: owner, choice, authorize, local, open } = useClassic()
  const [value, set] = useState(''),
    [back, change] = useState(!!bridgeOnly && new URLSearchParams(location.search).get('from') === 'classic'),
    [error, fail] = useState(''),
    [busy, working] = useState(''),
    [review, show] = useState<Ticket>(),
    [state, status] = useState<State>(),
    [pending, save] = useState<Pending>()
  const [feeBalance, setFeeBalance] = useState<{ owner: string; lamports: bigint }>()
  const lock = useRef(false)
  const currentOwner = useRef(owner)
  currentOwner.current = owner
  const storage = 'classic.pair.v1.' + origin + '.' + owner
  const symbol = q?.symbol || 'coin'
  const bridgeAmount = amount(value, 6)
  const available = BigInt((back ? q?.wrapped : q?.holding) ?? '0')
  const isOwner = owner === q?.owner && !!owner
  const hasBuy = !bridgeOnly && isOwner && q?.active && !q.live && !q.resume && !!q.cap
  useEffect(() => {
    if (!hasBuy || !owner) return
    let stale = false
    request('pump-swap-review', { owner, mint: origin })
      .then((data) => {
        if (!stale && data?.owner === owner && data.mint === origin && /^\d{1,19}$/.test(data.sol))
          setFeeBalance({ owner, lamports: BigInt(data.sol) })
      })
      .catch(() => {
        if (!stale) setFeeBalance(undefined)
      })
    return () => {
      stale = true
    }
  }, [owner, origin, hasBuy, q?.slot])
  const missing =
    hasBuy && feeBalance && owner === feeBalance.owner && q?.cap ? BigInt(q.cap) - feeBalance.lamports : 0n
  useEffect(() => {
    show(undefined)
    save(undefined)
    status(undefined)
    fail('')
    if (!owner) return
    try {
      const s = localStorage.getItem(storage)
      if (!s) return
      const r = JSON.parse(s)
      if (
        !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r.signature) ||
        typeof r.id !== 'string' ||
        !Object.hasOwn(titles, r.action)
      )
        throw Error()
      save(r)
    } catch {
      fail('Cannot read your last receipt. Check the wallet before continuing.')
    }
  }, [storage])
  useEffect(() => {
    if (!pending) return
    let stopped = false,
      timer: number | undefined
    async function watch(r: Pending) {
      try {
        const received: State = await request('paired-status', { id: r.id })
        if (stopped) return
        if (received.signature && received.signature !== r.signature) throw Error('Receipt changed.')
        status(received)
        if (received.state === 'complete' || received.state === 'failed') {
          reload()
          return
        }
      } catch {
        if (!stopped) status({ state: 'unknown' })
      }
      if (!stopped) timer = window.setTimeout(() => watch(r), 4500)
    }
    void watch(pending)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [pending])
  function clear() {
    if (pending && JSON.parse(localStorage.getItem(storage) || '{}').id === pending.id)
      localStorage.removeItem(storage)
    status(undefined)
    save(undefined)
    reload()
  }
  async function prepare(action: Action) {
    if (!owner) return open()
    if (!q?.active || pending || lock.current) return
    lock.current = true
    working('Simulating…')
    fail('')
    try {
      if (localStorage.getItem(storage)) throw Error('There is an existing receipt. Reload to check it.')
      const opening = action === 'seed' || action === 'pair'
      const input: Partial<DualRequest> = {
        action,
        owner,
        origin,
        ...(opening ? { liquidity: String(amount(entry, 6)) } : { quantity: String(bridgeAmount) }),
      }
      const result: Ticket = await request('paired-review', input)
      const { i, head } = result
      if (
        i.owner !== owner ||
        i.origin !== origin ||
        i.action !== action ||
        i.liquidity !== input.liquidity ||
        !Number.isSafeInteger(result.maxCost) ||
        result.maxCost < 1 ||
        (opening
          ? !isOwner ||
            BigInt(i.quantity) * 10000n < BigInt(q.tokens) * 9950n ||
            BigInt(i.quantity) * 10000n > BigInt(q.tokens) * 10050n
          : i.quantity !== input.quantity) ||
        (i.fund && (!q.cap || i.fund.maxLamports > q.cap || i.fund.units !== q.shortfall)) ||
        (action === 'pair' && !!q.shortfall !== !!i.fund)
      )
        throw Error('Quote changed. Refresh the pool before continuing.')
      pairWire(i, head)
      show(result)
    } catch (e) {
      fail(reason(e))
    } finally {
      working('')
      lock.current = false
    }
  }
  function details(t: Ticket) {
    const i = t.i
    const list = [fmt(i.quantity, 6) + ' ' + symbol]
    if (i.liquidity) list.push(fmt(i.liquidity, 6) + ' SOLC for the pool')
    if (i.action === 'pair') list.push('0.01 SOLC for Classic fees and rent')
    if (i.fund)
      list.push('Buy ' + fmt(i.fund.units, 6) + ' SOLC for up to ' + fmt(String(i.fund.maxLamports)) + ' SOL')
    const classic = i.action === 'return' || i.action === 'seed'
    list.push(
      'Estimated wallet debit, including rent and fees ' +
        fmt(String(t.maxCost)) +
        (classic ? ' SOLC' : ' SOL'),
    )
    if (i.action === 'seed')
      list.push('Both reserves are permanently locked. There is no liquidity withdrawal.')
    if (i.action === 'pair')
      list.push('Both assets go to the same address on Classic. Opening the pool needs a separate signature.')
    return list
  }
  async function submit(t: Ticket) {
    if (!owner || lock.current || pending || !q?.active) return
    lock.current = true
    working('Waiting for wallet…')
    fail('')
    show(undefined)
    const { i, head, id } = t
    let persisted = false
    try {
      function guard() {
        if (
          currentOwner.current !== i.owner ||
          owner !== i.owner ||
          Date.now() >= t.expires * 1000 ||
          (!local &&
            (!choice ||
              choice.account.address !== i.owner ||
              !choice.wallet.accounts.some((a) => a.address === i.owner)))
        )
          throw Error('Wallet changed or review expired. Review again.')
        if (localStorage.getItem(storage)) throw Error('A previous receipt is still pending.')
      }
      guard()
      const { wire } = pairWire(i, head),
        bytes = Uint8Array.from(wire)
      const native = i.action === 'return' || i.action === 'seed'
      let signed: Uint8Array
      if (local)
        signed = await authorize(
          titles[i.action],
          (native ? 'Classic' : 'Solana') + ' · ' + details(t).join(' · ') + ' · Mint ' + origin,
          bytes,
          { dual: i, head },
        )
      else {
        const signer = choice!.wallet.features['solana:signTransaction'] as {
          supportedTransactionVersions?: readonly (number | string)[]
          signTransaction: (p: unknown) => Promise<{ signedTransaction: Uint8Array }[]>
        }
        if (i.fund && signer.supportedTransactionVersions && !signer.supportedTransactionVersions.includes(1))
          throw Error(
            'This wallet cannot sign the combined SOL purchase. Use a v1 wallet or bring SOLC on Solana.',
          )
        const [result] = await signer.signTransaction({
          account: choice!.account,
          transaction: bytes,
          ...(native
            ? choice!.account.chains.includes('solana:classic')
              ? { chain: 'solana:classic' }
              : {}
            : { chain: 'solana:mainnet' }),
        })
        if (!result) throw Error('Signature cancelled.')
        signed = result.signedTransaction
      }
      const verified = await verifyPair(i, head, signed)
      guard()
      const r: Pending = {
        id,
        signature: signatureText(verified.signature),
        action: i.action,
        liquidity: i.liquidity,
      }
      localStorage.setItem(storage, JSON.stringify(r))
      persisted = true
      working('Submitting…')
      try {
        await request('paired-send', { id, signed: Buffer.from(verified.raw).toString('base64') })
      } catch (e) {
        if (e instanceof Rejected) {
          localStorage.removeItem(storage)
          persisted = false
          throw e
        }
      }
      save(r)
    } catch (e) {
      fail(persisted ? 'Check your receipt before retrying.' : reason(e))
    } finally {
      working('')
      lock.current = false
    }
  }
  if (pending) {
    const done = state?.state === 'complete',
      failed = state?.state === 'failed'
    return (
      <div className="dp-note" role="status">
        <strong>
          {titles[pending.action]} · {done ? 'Finalized' : failed ? 'Failed' : 'Checking finality'}
        </strong>
        {state?.legs?.map((l, x) => (
          <p key={x}>
            {x ? 'SOLC' : symbol} · {l.state}
            {l.signature && <Copy label="Copy receipt" value={l.signature} />}
          </p>
        ))}
        <Copy label="Copy source signature" value={pending.signature} />
        {done && pending.action === 'pair' && (
          <p>
            Both assets arrived. Refresh the opening price and review the final amounts before locking
            liquidity.
          </p>
        )}
        {done || failed ? (
          <button onClick={clear}>Continue</button>
        ) : (
          <p>Keep this receipt. Check both balances before trying again.</p>
        )}
        {!done && !failed && ['expired', 'unknown', 'unsigned'].includes(state?.state || '') && (
          <button className="text" onClick={clear}>
            I checked the signature and both balances
          </button>
        )}
      </div>
    )
  }
  if (!q?.active || !owner) return null
  const needsFees = back && BigInt(q.native ?? 0) < 3000000n
  return (
    <div className="dp-ticket">
      {missing > 0n && (
        <p role="alert">
          Your wallet needs {fmt(missing)} more SOL to cover the purchase ceiling, plus fees and rent. Reduce
          the SOLC amount or add SOL.
        </p>
      )}
      {!bridgeOnly && isOwner && !q.live && (!q.resume || q.canSeed) && (
        <button
          disabled={!!busy || missing > 0n || (!q.canPair && !q.canSeed)}
          onClick={() => prepare(q.canSeed ? 'seed' : 'pair')}
        >
          {q.canSeed ? 'Review and lock liquidity' : 'Review both transfers'}
        </button>
      )}
      {!bridgeOnly && q.canSeed && isOwner && !q.live && (
        <p>The Classic wallet has both reserves. Opening the pool locks them permanently.</p>
      )}
      <h3>Bridge {symbol}</h3>
      <div className="dp-amount">
        {['To Classic', 'To Solana'].map((label, k) => (
          <button
            key={k}
            aria-pressed={back === !!k}
            disabled={!!busy}
            onClick={() => {
              change(!!k)
              set('')
              fail('')
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <label>
        {fmt(available, 6)} {symbol} available
        <input
          inputMode="decimal"
          value={value}
          maxLength={22}
          onChange={(e) => set(e.target.value.replace(',', '.'))}
        />
      </label>
      <button
        disabled={!!busy || !bridgeAmount || bridgeAmount > available || needsFees}
        onClick={() => prepare(back ? 'return' : 'lock')}
      >
        Review transfer
      </button>
      {needsFees && (
        <p>
          Keep 0.003 native SOLC for return fees and receipt rent. <a href="/bridge">Bridge SOLC</a>
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      {review && (
        <Modal title={titles[review.i.action]} close={() => show(undefined)}>
          {details(review).map((s) => (
            <p key={s}>{s}</p>
          ))}
          <code>{origin}</code>
          <button onClick={() => submit(review)} disabled={!!busy}>
            {review.i.action === 'seed' ? 'Sign and lock permanently' : 'Sign in wallet'}
          </button>
        </Modal>
      )}
    </div>
  )
}
