import { useEffect, useState, useRef } from 'react'
import { Transaction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import {
  amount,
  fmt,
  CLASSIC_GENESIS,
  publicKey,
  signatureText,
  type Head,
} from '../../../../packages/chain/src/classic-market'
import { nativeTransfer, type Transfer } from '../../../../packages/chain/src/native-send'
import { request, snapshot, Rejected } from './market-client'
import { useClassic } from './WalletSession'
import { solPairRelease } from './sol-pair-release'
import { BackedSolBalance } from './BackedSolBalance'
import { Backup, Setup } from './WalletSetup'
import { Copy, Icon, Modal } from './ui'
import { shortAddress } from './api'
import { lookupName, NameError, parseRecipient, type Resolution } from './classic-names'

type Review = { order: Transfer; head: Head; fee: string; at: number; resolved?: Resolution }
type Pending = { signature: string; lastValidBlockHeight: number }
type Account = {
  address: string
  native: string
  slot: number
  entries: { signature: string; slot: number; status: string }[]
  holdings: { mint: string; amount: string }[]
}
const pendingKey = (address: string) => 'classic.native.send.' + address
function getPending(address: string): Pending | undefined {
  try {
    return JSON.parse(localStorage.getItem(pendingKey(address)) || 'null') ?? undefined
  } catch {
    return undefined
  }
}
function Send({
  address,
  balance,
  close,
  track,
}: {
  address: string
  balance: string
  close: () => void
  track: (r: Pending) => void
}) {
  const { local, choice, authorize } = useClassic()
  const [input, edit] = useState(''),
    [recipient, to] = useState(''),
    [busy, work] = useState(false),
    [error, fail] = useState(''),
    [review, set] = useState<Review>()
  const lock = useRef(false)
  const mounted = useRef(true)
  const [resolved, resolve] = useState<Resolution>()
  const [problem, warn] = useState<NameError>()
  const [attempt, retry] = useState(0)
  const n = amount(input)
  const parsed = parseRecipient(recipient)
  const name = parsed.kind === 'name' ? parsed.name : undefined
  const match = name && resolved?.name === name ? resolved : undefined
  const ready = parsed.kind === 'address' ? !!parsed.address : !!match
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!name) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await lookupName(name, undefined, controller.signal)
        if (!controller.signal.aborted) resolve(result)
      } catch (e) {
        if (!controller.signal.aborted) warn(e instanceof NameError ? e : new NameError())
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [recipient, attempt])
  function resetLookup() {
    resolve(undefined)
    warn(undefined)
    fail('')
  }
  function showError(e: unknown, fallback: string) {
    if (e instanceof NameError) {
      resolve(undefined)
      warn(e)
    } else fail(e instanceof Error ? e.message : fallback)
  }
  async function check() {
    if (lock.current || !ready) return
    work(true)
    lock.current = true
    fail('')
    try {
      if (!n || n >= BigInt(balance))
        throw Error('Enter a positive amount and leave SOLC for the network fee.')
      const verified = match ? await lookupName(match.name, match) : undefined
      const destination = verified?.address ?? publicKey(recipient.trim()).toBase58()
      if (destination === address) throw Error('Choose a different recipient.')
      const order = {
        owner: address,
        recipient: destination,
        amount: n.toString(),
        genesis: CLASSIC_GENESIS,
      }
      const { blockhash, lastValidBlockHeight } = await snapshot()
      const head = { blockhash, lastValidBlockHeight }
      nativeTransfer(order, head)
      const result = await request('check', { order, head })
      if (result.genesis !== CLASSIC_GENESIS || n + BigInt(result.fee) > BigInt(balance))
        throw Error('Check your balance and network.')
      if (verified) resolve(verified)
      set({ head, order, fee: result.fee, at: Date.now(), resolved: verified })
    } catch (e) {
      showError(e, 'Cannot verify transfer.')
    } finally {
      work(false)
      lock.current = false
    }
  }
  async function send() {
    if (lock.current || !review) return
    lock.current = true
    work(true)
    fail('')
    let pending: Pending | undefined
    try {
      const { order, head, fee, at, resolved: reviewed } = review
      const tx = nativeTransfer(order, head)
      const serialized = new Uint8Array(tx.serialize({ requireAllSignatures: false }))
      const valid = () => {
        if (!mounted.current) throw Error('Wallet closed.')
        if (at + 48000 < Date.now()) throw Error('Review expired. Refresh before signing.')
        if (!local && !choice?.wallet.accounts.some((a) => a.address === address))
          throw Error('Reconnect your wallet.')
        if (getPending(address)) throw Error('Check the pending transaction first.')
      }
      valid()
      const verified = reviewed ? await lookupName(reviewed.name, reviewed) : undefined
      if (verified) {
        if (verified.address !== order.recipient) throw new NameError()
        valid()
      }
      let bytes: Uint8Array
      if (local)
        bytes = await authorize(
          'Send SOLC',
          'Send ' +
            fmt(order.amount) +
            ' native SOLC to ' +
            (verified ? verified.name + ' at ' : '') +
            order.recipient +
            ' on Classic. Fee ' +
            fmt(fee) +
            ' SOLC. Sending from',
          serialized,
        )
      else {
        const { wallet, account } = choice!
        const feature = wallet.features['solana:signTransaction'] as {
          signTransaction(input: unknown): Promise<{ signedTransaction: Uint8Array }[]>
        }
        const [result] = await feature.signTransaction({
          account,
          transaction: serialized,
          ...(account.chains.includes('solana:classic') ? { chain: 'solana:classic' } : {}),
        })
        if (!result) throw Error('Signing cancelled.')
        bytes = result.signedTransaction
      }
      valid()
      const signed = Transaction.from(bytes)
      if (
        !signed.signature ||
        !signed.verifySignatures() ||
        !signed.serializeMessage().equals(tx.serializeMessage())
      )
        throw Error('Transfer changed. Nothing sent.')
      if (verified) {
        await lookupName(verified.name, verified)
        valid()
      }
      const record = {
        signature: signatureText(signed.signature),
        lastValidBlockHeight: head.lastValidBlockHeight,
      }
      localStorage.setItem(pendingKey(address), JSON.stringify(record))
      pending = record
      const result = await request('send', { order, head, signed: signed.serialize().toString('base64') })
      if (result.signature !== record.signature) throw Error()
      track(record)
    } catch (e) {
      if (pending && !(e instanceof Rejected)) {
        track(pending)
        return
      }
      if (pending) localStorage.removeItem(pendingKey(address))
      showError(e, 'Check your receipt before retrying.')
      set(undefined)
    } finally {
      work(false)
      lock.current = false
    }
  }
  return (
    <Modal
      title={review ? 'Review transfer' : 'Send SOLC'}
      close={() => {
        if (!busy) close()
      }}
    >
      <p>Classic mainnet only. Use the bridge to move between Classic and Solana.</p>
      {review ? (
        <>
          <p>Recipient {review.resolved && <strong>{review.resolved.name}</strong>}</p>
          <code>{review.order.recipient}</code>
          <p>
            Amount <strong>{fmt(review.order.amount)} SOLC</strong>
          </p>
          <p>Network fee {fmt(review.fee)} SOLC</p>
          <p>
            Total <strong>{fmt(BigInt(review.order.amount) + BigInt(review.fee))} SOLC</strong>
          </p>
          <button className="text" disabled={busy} onClick={() => set(undefined)}>
            Edit
          </button>
        </>
      ) : (
        <>
          <label className="cw-field">
            Classic recipient
            <input
              value={recipient}
              disabled={busy}
              autoCapitalize="none"
              aria-describedby={parsed.kind !== 'address' ? 'cw-lookup' : undefined}
              aria-invalid={parsed.kind === 'invalid' || !!problem}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                resetLookup()
                to(e.target.value)
              }}
              placeholder="Wallet address or .solc name"
            />
          </label>
          {parsed.kind !== 'address' && (
            <div className="cw-lookup" role="status" id="cw-lookup">
              {parsed.kind === 'invalid' ? (
                'Enter a wallet address or a name ending in .solc.'
              ) : problem ? (
                <>
                  <span className="bad">{problem.message}</span>
                  {problem.retryable && (
                    <button
                      className="text"
                      onClick={() => {
                        resetLookup()
                        retry((a) => a + 1)
                      }}
                    >
                      Check again
                    </button>
                  )}
                </>
              ) : match ? (
                <>
                  <strong>{match.name}</strong> resolves to
                  <code>{match.address}</code>
                </>
              ) : (
                'Checking the .solc registry…'
              )}
            </div>
          )}
          <label className="cw-field">
            Amount in SOLC
            <input
              inputMode="decimal"
              disabled={busy}
              value={input}
              onChange={(e) => edit(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <p>Available {fmt(balance)} SOLC. Keep at least 0.005 SOLC if you plan to bridge back.</p>
        </>
      )}
      {error && (
        <p role="alert" className="bad">
          {error}
        </p>
      )}
      <button className="primary cw-fill" disabled={busy || !ready || !n} onClick={review ? send : check}>
        {busy ? 'Checking…' : review ? 'Confirm transfer' : 'Review transfer'}
      </button>
    </Modal>
  )
}
function Balance({ address }: { address: string }) {
  const { local, choice, open, disconnect } = useClassic()
  const [record, show] = useState<Account>(),
    [error, fail] = useState(false),
    [mode, set] = useState(''),
    [revision, update] = useState(0),
    [pending, track] = useState(() => getPending(address)),
    [result, report] = useState('')
  const [coins, market] = useState<Record<string, string>>({})
  useEffect(() => {
    let active = true,
      loading = false
    async function read() {
      if (document.hidden || loading) return
      loading = true
      try {
        const info = await request('account', { address, assets: true })
        if (info.genesis !== CLASSIC_GENESIS || info.address !== address) throw Error()
        if (active) {
          show(info)
          fail(false)
        }
        if (info.holdings.length) {
          const data = await snapshot()
          if (active) market(Object.fromEntries(data.pools.map((p) => [p.mint, p.symbol])))
        }
      } catch {
        if (active) fail(true)
      } finally {
        loading = false
      }
    }
    void read()
    const t = setInterval(read, 18000)
    document.addEventListener('visibilitychange', read)
    return () => {
      active = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', read)
    }
  }, [address, revision])
  useEffect(() => {
    if (!pending) return
    let active = true,
      id: number
    const r = pending
    async function watch() {
      try {
        const status = await request('receipt', { signature: r.signature })
        if (!active) return
        if (
          ['failed', 'finalized'].includes(status.state) ||
          (status.state === 'pending' && status.height > r.lastValidBlockHeight + 32)
        ) {
          if (getPending(address)?.signature === r.signature) localStorage.removeItem(pendingKey(address))
          track(undefined)
          update((n) => n + 1)
          report(
            status.state === 'finalized'
              ? 'Transfer finalized at slot ' + status.slot
              : status.state === 'failed'
                ? 'Transfer failed. Check the receipt.'
                : 'No finalized receipt found before expiry. Check your balance before retrying.',
          )
          return
        }
      } catch {}
      if (active) id = window.setTimeout(watch, 3000)
    }
    void watch()
    return () => {
      active = false
      clearTimeout(id)
    }
  }, [pending, address])
  return (
    <>
      <div className="cw-heading">
        <div>
          <small>Classic mainnet · {local ? 'Saved in this browser' : choice?.wallet.name}</small>
          <h1>Wallet</h1>
        </div>
        <div className="actions">
          <button onClick={open}>Change wallet</button>
          <button className="text" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      </div>
      <section className="cw-columns">
        <div>
          <section className="cw-bank">
            <div className="cw-between">
              <span>Native balance</span>
              <button className="text" onClick={() => update((n) => n + 1)}>
                Refresh
              </button>
            </div>
            <div className="cw-value">
              {record ? fmt(record.native) : error ? 'Unavailable' : '…'} <em>SOLC</em>
            </div>
            <code>{address}</code>
            <Copy value={address} />
            <div className="cw-actions">
              <button className="primary" onClick={() => set('receive')}>
                Receive
              </button>
              <button
                disabled={!record || error || !!pending || record.native === '0'}
                onClick={() => set('send')}
              >
                Send
              </button>
              <a className="button" href="/bridge">
                Bridge SOLC
              </a>
              <a className="button" href="/bridge?asset=sol">
                Withdraw SOL
              </a>
            </div>
          </section>
          {error && (
            <p className="bad" role="alert">
              Balance unavailable or stale. Sending is disabled until Classic responds.
            </p>
          )}
          {pending && (
            <p role="status">
              Awaiting finality. <a href={'/explorer/tx/' + pending.signature}>View transfer</a>. Do not send
              again.
            </p>
          )}
          {result && <p role="status">{result}</p>}
          <section className="cw-holdings">
            <div className="cw-between">
              <h2>Coins</h2>
              <a href="/markets">Markets</a>
            </div>
            {solPairRelease && <BackedSolBalance key={address} owner={address} release={solPairRelease} />}
            {record?.holdings.map((h) => (
              <a key={h.mint} className="cw-asset" href={'/markets?mint=' + h.mint}>
                <span>
                  {coins[h.mint] || 'Classic coin'}
                  <small>{shortAddress(h.mint)}</small>
                </span>
                <strong>{fmt(h.amount, 6)}</strong>
              </a>
            ))}
            {record && !record.holdings.length && !solPairRelease && (
              <p>Coins you buy on Classic will appear here.</p>
            )}
          </section>
          <div className="cw-access">
            <h2>Recovery</h2>
            {local ? (
              <>
                <p>
                  Your backup restores this address if browser storage is cleared. Only the encrypted wallet
                  is saved on this device.
                </p>
                <button onClick={() => set('backup')}>View backup or export key</button>
              </>
            ) : (
              <p>
                {choice?.wallet.name} manages this wallet. Back it up there. Never enter its recovery phrase
                on this site.
              </p>
            )}
          </div>
        </div>
        <section className="cw-history">
          <div className="cw-between">
            <h2>Activity</h2>
            <a href={'/explorer/address/' + address}>Explorer</a>
          </div>
          {record && !record.entries.length && (
            <p>
              No finalized transactions yet. <a href="/bridge">Bridge SOLC</a> to this address to get started.
            </p>
          )}
          {record?.entries.map((r) => (
            <a className="cw-asset" key={r.signature} href={'/explorer/tx/' + r.signature}>
              <span>
                {shortAddress(r.signature)}
                <small>Slot {r.slot.toLocaleString('en-US')}</small>
              </span>
              <span>{r.status} ›</span>
            </a>
          ))}
        </section>
      </section>
      {mode === 'receive' && (
        <Modal title="Receive SOLC" close={() => set('')}>
          <p>Use this address to receive native SOLC on Classic mainnet.</p>
          <code>{address}</code>
          <Copy value={address} />
          <p>
            For SOLC on Solana,{' '}
            <a href="/bridge" onClick={() => set('')}>
              use the bridge
            </a>
            . Sending on Solana alone leaves tokens on Solana.
          </p>
        </Modal>
      )}
      {mode === 'send' && record && (
        <Send
          address={address}
          balance={record.native}
          close={() => set('')}
          track={(r) => {
            track(r)
            set('')
            report('')
          }}
        />
      )}
      {mode === 'backup' && local && <Backup close={() => set('')} />}
    </>
  )
}
export default function NativeWallet() {
  const { active, open, vault, problem, useLocal } = useClassic()
  const [mode, set] = useState('')
  if (active)
    return (
      <div className="cw">
        <Balance key={active} address={active} />
      </div>
    )
  return (
    <div className="cw cw-start">
      <section>
        <small>Classic mainnet · Early access</small>
        <h1>Classic Wallet</h1>
        <p>
          Keep your Solana address. Bridge SOLC, send it to another Classic wallet or use it in the markets.{' '}
          <a href="/bridge?asset=sol">Withdraw SOL</a> to the same address on Solana.
        </p>
        <button className="primary cw-fill" onClick={open}>
          <Icon name="wallet" size={18} />
          Connect Solana wallet
        </button>
        {vault ? (
          <button className="cw-fill" onClick={useLocal}>
            Open saved wallet · {shortAddress(vault.address)}
          </button>
        ) : (
          <>
            <button disabled={!!problem} className="cw-fill" onClick={() => set('create')}>
              Create Classic wallet
            </button>
            <button disabled={!!problem} className="text" onClick={() => set('restore')}>
              Restore from a Classic backup
            </button>
          </>
        )}
        {problem && <p className="bad">{problem}</p>}
        <p className="cw-fine">
          This early access wallet is unaudited. One operator runs both validators.{' '}
          <a href="/devnet/wallet">Open your test wallet</a> for Classic Credits.
        </p>
      </section>
      <aside aria-hidden="true">
        <div className="cw-print">
          <img src="/mark.svg" alt="" />
          <span>Solana Classic</span>
          <small>Native SOLC</small>
        </div>
      </aside>
      {(mode === 'restore' || mode === 'create') && (
        <Setup restore={mode === 'restore'} close={() => set('')} />
      )}
    </div>
  )
}
