import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@solana/web3.js'
import { amount, fmt, signatureText, type Head } from '../../../../packages/chain/src/classic-market'
import type { PumpListing } from '../../../../packages/chain/src/solc-pump'
import {
  expectedPumpSwap,
  swapMin,
  type SwapIntent,
  type Venue,
} from '../../../../packages/chain/src/pump-swap'
import { SOLANA_MAINNET } from '../../../../packages/config/src/bridge'
import { useClassic } from './WalletSession'
import { shortAddress } from './api'
import { request, Rejected } from './market-client'
import { dollars, figure, useSolcUsd } from './valuation'
import './PumpSwap.css'

type Props = { listing: PumpListing & { price?: number | null } }
type Receipt = { signature: string; height: number }
type Market = {
  base: string
  solc: string
  sol: string
  venue: Venue
  owner: string
  mint: string
  genesis: string
}
type Quote = Market & {
  head: Head
  amount: string
  side: SwapIntent['side']
  minimum: string
  expected: string
  total: number
  fee: number
  rent: number
  at: number
}
const sig = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/
const show = (raw: string) => figure(Number(raw) / 1e6)
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Market unavailable. Try again.')
const read = (slot: string) => {
  const raw = localStorage.getItem(slot)
  if (!raw) return
  const r = JSON.parse(raw)
  if (!sig.test(r.signature) || !Number.isSafeInteger(r.height) || r.height <= 0)
    throw Error('Check your last swap before continuing.')
  return r as Receipt
}
function market(r: Market, owner: string, mint: string) {
  if (
    r.genesis !== SOLANA_MAINNET ||
    r.owner !== owner ||
    r.mint !== mint ||
    !['curve', 'pool'].includes(r.venue) ||
    ![r.base, r.solc, r.sol].every((n) => typeof n === 'string' && /^\d{1,20}$/.test(n))
  )
    throw Error('Unable to verify this market.')
}
export function PumpSwap({ listing }: Props) {
  const { active } = useClassic()
  return <Ticket key={listing.mint + ':' + active} listing={listing} />
}
function Ticket({ listing }: Props) {
  const { active: owner, local, authorize, choice, open } = useClassic()
  const { mint, symbol } = listing
  const usd = useSolcUsd()
  const slot = 'classic.swap.1.' + mint + '.' + owner
  const ticketQuery = new URLSearchParams(location.search)
  const requested = ticketQuery.get('amount') || ''
  const [side, setSide] = useState<'buy' | 'sell'>(ticketQuery.get('side')==='sell'?'sell':'buy'),
    [raw, fill] = useState(amount(requested,6)?requested:''),
    [bps, setSlip] = useState(50)
  const [balance, setBalance] = useState<Market>(),
    [review, setReview] = useState<Quote>(),
    [state, setState] = useState(''),
    [problem, fail] = useState('')
  const [busy, work] = useState(''),
    [pending, track] = useState<Receipt>(),
    [result, complete] = useState<{ label: string; signature: string }>()
  const [counter, update] = useState(0),
    [reading, lookup] = useState(false)
  const alive = useRef(true),
    lock = useRef(false)
  const buy = side === 'buy',
    pay = buy ? 'SOLC' : symbol,
    receive = buy ? symbol : 'SOLC',
    units = amount(raw, 6)
  const held = buy ? balance?.solc : balance?.base
  const invalid = raw && !units ? 'Enter a positive amount with up to six decimals.' : ''
  const disabled = !!busy || !!pending
  function change(value: string) {
    fill(value)
    fail('')
    complete(undefined)
    setReview(undefined)
    setState('')
  }
  function refresh() {
    fail('')
    setReview(undefined)
    update((n) => n + 1)
  }
  useEffect(() => {
    alive.current = true
    const sync = () => {
      try {
        track(read(slot))
      } catch (e) {
        fail(errorText(e))
      }
    }
    sync()
    window.addEventListener('storage', sync)
    return () => {
      alive.current = false
      window.removeEventListener('storage', sync)
    }
  }, [slot])
  useEffect(() => {
    if (!pending) return
    let stopped = false,
      timer: number
    const r = pending
    async function poll() {
      try {
        const answer = await request('pump-swap-status', { signature: r.signature })
        if (stopped) return
        if (answer.signature !== r.signature || !Number.isSafeInteger(answer.height)) throw Error()
        let label = ''
        if (answer.state === 'finalized') label = 'Finalized on Solana'
        else if (answer.state === 'failed') label = 'Swap failed. Network fees may apply.'
        else if (answer.state === 'pending' && answer.height > r.height + 32)
          label = 'No confirmation by expiry. Check Solscan before retrying.'
        if (label) {
          if (read(slot)?.signature === r.signature) localStorage.removeItem(slot)
          track(undefined)
          complete({ label, signature: r.signature })
          fill('')
          refresh()
          setState('')
          return
        }
        setState('Waiting for finality')
      } catch {
        if (!stopped) setState('Checking your receipt. Do not resubmit.')
      }
      if (!stopped) timer = window.setTimeout(poll, 3600)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [pending, slot])
  useEffect(() => {
    if (!owner || disabled || invalid) return
    const wallet = owner
    let stopped = false,
      expiry: number
    async function load() {
      lookup(true)
      if (units) fail('')
      const at = Date.now()
      try {
        const data = await request('pump-swap-review', {
          mint,
          owner: wallet,
          ...(units ? { side, amount: String(units), bps } : {}),
        })
        if (stopped) return
        market(data, wallet, mint)
        setBalance(data)
        if (!units) return
        if (
          data.side !== side ||
          data.amount !== String(units) ||
          !/^[1-9]\d{0,19}$/.test(data.expected) ||
          String(swapMin(BigInt(data.expected), bps)) !== data.minimum ||
          ![data.total, data.fee, data.rent].every(Number.isSafeInteger) ||
          data.total !== data.rent + data.fee ||
          data.rent < 0 ||
          data.fee <= 0 ||
          data.total > 10000000 ||
          Date.now() - at > 23000
        )
          throw Error('Quote unavailable. Refresh before trading.')
        expectedPumpSwap({ ...data, owner: wallet, side, mint }, data.head)
        setReview({ ...data, at })
        expiry = window.setTimeout(
          () => {
            setReview(undefined)
            fail('Quote expired. Refresh to check the price.')
          },
          Math.max(1, 26000 - (Date.now() - at)),
        )
      } catch (e) {
        if (!stopped) fail(errorText(e))
      } finally {
        if (!stopped) lookup(false)
      }
    }
    const timer = window.setTimeout(load, units ? 460 : 80)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(expiry)
      lookup(false)
    }
  }, [owner, mint, units, side, bps, counter, disabled, invalid, raw])
  async function submit() {
    if (
      lock.current ||
      !owner ||
      disabled ||
      !review ||
      review.amount !== String(units) ||
      review.side !== side
    )
      return
    lock.current = true
    work('Waiting for signature…')
    fail('')
    complete(undefined)
    let receipt: Receipt | undefined
    const intent: SwapIntent = {
      owner,
      mint,
      side,
      amount: String(units),
      minimum: review.minimum,
      venue: review.venue,
    }
    const head = review.head
    function guard() {
      if (
        !alive.current ||
        document.hidden ||
        read(slot) ||
        Date.now() - review!.at > 31000 ||
        (!local &&
          (!choice ||
            choice.account.address !== owner ||
            !choice.wallet.accounts.some((a) => a.address === owner && a.chains.includes('solana:mainnet'))))
      )
        throw Error('Quote expired or wallet changed. Review again.')
    }
    try {
      guard()
      const tx = expectedPumpSwap(intent, head)
      const expected = tx.serializeMessage()
      const bytes = new Uint8Array(tx.serialize({ requireAllSignatures: false }))
      let signed: Uint8Array
      if (local) {
        signed = await authorize(
          (buy ? 'Buy ' : 'Sell ') + symbol,
          'Solana mainnet · Pay up to ' +
            fmt(units, 6) +
            ' ' +
            pay +
            ' · Minimum ' +
            fmt(intent.minimum, 6) +
            ' ' +
            receive +
            ' · Network fee and rent ' +
            fmt(String(review.total)) +
            ' SOL · Mint ' +
            mint,
          bytes,
        )
      } else {
        const signer = choice!.wallet.features['solana:signTransaction'] as {
          signTransaction: (i: unknown) => Promise<{ signedTransaction: Uint8Array }[]>
        }
        const [answer] = await signer.signTransaction({
          account: choice!.account,
          chain: 'solana:mainnet',
          transaction: bytes,
        })
        if (!answer) throw Error('Signature cancelled.')
        signed = answer.signedTransaction
      }
      guard()
      const authorized = Transaction.from(signed)
      if (
        !expected.equals(authorized.serializeMessage()) ||
        !authorized.signature ||
        !authorized.verifySignatures()
      )
        throw Error('The wallet changed the order. Nothing submitted.')
      const signature = signatureText(authorized.signature)
      const raw = authorized.serialize().toString('base64')
      const r = { signature, height: head.lastValidBlockHeight }
      localStorage.setItem(slot, JSON.stringify(r))
      receipt = r
      work('Submitting…')
      const response = await request('pump-swap-send', { intent, head, signed: raw })
      if (response.signature !== signature) throw Error('Checking signature.')
      track(r)
    } catch (e) {
      if (receipt && !(e instanceof Rejected)) track(receipt)
      else {
        if (receipt && read(slot)?.signature === receipt.signature) localStorage.removeItem(slot)
        fail(errorText(e))
        fill('')
      }
    } finally {
      lock.current = false
      setReview(undefined)
      work('')
    }
  }
  const price = review
    ? buy
      ? Number(units) / Number(review.expected)
      : Number(review.expected) / Number(units)
    : 0
  const effect =
    listing.price && price ? (buy ? price / listing.price - 1 : 1 - price / listing.price) * 100 : null
  return (
    <section className="ps-swap" aria-label={symbol + ' and SOLC swap'}>
      <div className="ps-top">
        <b>Swap</b>
        {owner ? (
          <button className="text" onClick={open} disabled={disabled}>
            {shortAddress(owner)}
          </button>
        ) : (
          <span>Solana mainnet</span>
        )}
      </div>
      <div className="mk-switch" role="group" aria-label="Swap direction">
        {(['buy', 'sell'] as const).map((s) => (
          <button
            key={s}
            aria-pressed={side === s}
            disabled={disabled}
            onClick={() => {
              if (s !== side) {
                setSide(s)
                change('')
              }
            }}
          >
            {s === 'buy' ? 'Buy' : 'Sell'} {symbol}
          </button>
        ))}
      </div>
      <div className="ps-pay">
        <div className="ps-caption">
          <label htmlFor="ps-size">You pay</label>
          {held !== undefined && (
            <button
              className="text"
              disabled={disabled || held === '0'}
              onClick={() => change(fmt(held, 6))}
              title={fmt(held, 6) + ' ' + pay}
            >
              {show(held)} · Max
            </button>
          )}
        </div>
        <div className="ps-size">
          <input
            id="ps-size"
            autoComplete="off"
            disabled={disabled}
            value={raw}
            inputMode="decimal"
            placeholder="0.00"
            onChange={(e) => change(e.target.value.trim())}
            maxLength={21}
          />
          <b>{pay}</b>
        </div>
        {buy && !!units && usd && <small>{dollars(Number(units) / 1e6, usd)}</small>}
      </div>
      <div className="ps-output" aria-live="polite">
        <small>Estimated receive</small>
        <div className="ps-size">
          <output>{review ? show(review.expected) : reading && units > 0n ? '…' : '0.00'}</output>
          <b>{receive}</b>
        </div>
        {!buy && review && usd && <small>{dollars(Number(review.expected) / 1e6, usd)}</small>}
      </div>
      <div className="ps-slip">
        <span>Slippage</span>
        <div role="group" aria-label="Maximum slippage">
          {[10, 50, 100].map((s) => (
            <button
              key={s}
              aria-pressed={bps === s}
              disabled={disabled}
              onClick={() => {
                if (s !== bps) {
                  setSlip(s)
                  change(raw)
                }
              }}
            >
              {s / 100}%
            </button>
          ))}
        </div>
      </div>
      {review && (
        <dl className="mk-rows">
          <div>
            <dt>Minimum receive</dt>
            <dd>
              {fmt(review.minimum, 6)} {receive}
            </dd>
          </div>
          <div>
            <dt>Price incl. fees</dt>
            <dd>{figure(price)} SOLC</dd>
          </div>
          {effect !== null && Number.isFinite(effect) && (
            <div>
              <dt>vs. last spot</dt>
              <dd className={effect >= 5 ? 'mk-error' : ''}>
                {effect > 0 ? '−' : effect < 0 ? '+' : ''}
                {Math.abs(effect).toFixed(2)}%
              </dd>
            </div>
          )}
          <div>
            <dt>Solana fee</dt>
            <dd>{fmt(String(review.fee))} SOL</dd>
          </div>
          {review.rent > 0 && (
            <div>
              <dt>Account rent</dt>
              <dd>{fmt(String(review.rent))} SOL</dd>
            </div>
          )}
        </dl>
      )}
      {(invalid || problem) && (
        <p role="alert" className="mk-error">
          {invalid || problem}
        </p>
      )}
      {pending || result ? (
        <p className="ps-receipt" role="status">
          {pending ? state || 'Confirming on Solana' : result!.label}{' '}
          <a
            href={'https://solscan.io/tx/' + (pending ?? result)!.signature}
            target="_blank"
            rel="noopener noreferrer"
          >
            View transaction
          </a>
        </p>
      ) : null}
      <button
        className="primary mk-send"
        disabled={disabled || !!(owner && (reading || invalid || (!review && !problem)))}
        onClick={() => (!owner ? open() : review ? void submit() : refresh())}
      >
        {busy ||
          (pending
            ? 'Confirming…'
            : !owner
              ? 'Connect wallet'
              : reading
                ? 'Checking price…'
                : review
                  ? (buy ? 'Buy ' : 'Sell ') + symbol
                  : problem
                    ? 'Refresh quote'
                    : 'Enter amount')}
      </button>
      <small className="ps-note">
        {balance && (balance.venue === 'pool' ? 'PumpSwap · ' : 'Pump.fun · ')}Use SOLC on Solana and keep SOL
        for fees.
      </small>
    </section>
  )
}
