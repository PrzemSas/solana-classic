import { TokenAddresses } from './TokenAddresses'
import { useEffect, useImperativeHandle, useRef, useState, type MouseEvent, type Ref, type ReactNode } from 'react'
import { exitBps } from './sol-pair-exit'
import { lockWalletIssue } from './sol-lock-wallet'
import { funding, nativeBalance, sellsSolc, lockEstimate } from './sol-pair-funding'
import { PairDesk } from './PairDesk'
import { PairOverview, SwapAmount, type Draft, TransferNotice, canTrade, canReturn } from './PairOverview'
import { useClassic } from './WalletSession'
import type { PairRelease } from './sol-pair-release'
import {
  adapter,
  jupiterPairSigner,
  liquidityAction,
  expiry,
  labels,
  nextNonce,
  openingBacking,
  openingPolicy,
  openingStage,
  redemptions,
  pairClient,
  show,
  summary,
  toRaw,
  type Action,
  type Ticket,
  type PairState,
  type Pending,
  type Order,
  type PairClient,
  type Outcome,
} from './sol-pair-wallet'
import './DualPool.css'
import './sol-pair-market.css'
import './sol-withdraw.css'

const checkingNetworks = 'Checking both networks…'
const fees = {
  lock: '0.0011',
  return: '0.003',
  buy: '0.0021',
  sell: '0.000005',
  seed: '0.00372',
  withdraw: '0.0021',
}
const explain = {
  lock: 'Move SOL to the same wallet on Classic, 1:1. Leave extra SOL on Solana for fees and rent.',
  return:
    'Burn SOL on Classic to receive the same amount of native SOL on Solana.',
  seed: 'You are the only provider. Withdrawals pay your share of the current reserves. Trades can change the amount of each asset you get back.',
  withdraw:
    'Withdraw a percentage of both current reserves to your Classic wallet. Withdrawing 100% closes trading for everyone. Returning backed SOL to Solana requires a separate burn and release.',
  buy: 'Receive backed SOL on Classic. Return it to Solana separately. The 1% pool fee is included.',
  sell: 'Pay with SOL on Classic and receive native SOLC. The 1% pool fee is included.',
}
function Rows({ items }: { items: [string, string][] }) {
  return (
    <dl className="mk-rows">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function Amount({ label, value, set }: { label: string; value: string; set: (value: string) => void }) {
  return (
    <label>
      {label}
      <input
        type="text"
        inputMode="decimal"
        maxLength={21}
        autoComplete="off"
        value={value}
        onChange={(e) => set(e.target.value.trim().replace(',', '.'))}
      />
    </label>
  )
}
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'Could not verify the order. Check your receipt.'
type Panel = 'swap' | 'bridge-sol'
type SelectPanel = (panel: Panel) => boolean
function focusPanel(panel: Panel) {
  const target = document.getElementById(panel)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}
function linkedPanel(): Panel | undefined {
  return location.hash === '#bridge-sol' ? 'bridge-sol' : location.hash === '#swap' ? 'swap' : undefined
}
export default function SolPairMarket({ release }: { release: PairRelease }) {
  const { active, open } = useClassic()
  const [draft, setDraft] = useState<Draft>()
  const choose = useRef<SelectPanel | null>(null)
  useEffect(() => { if (active) setDraft(undefined) }, [active])
  function jump(e: MouseEvent<HTMLAnchorElement>, panel: Panel) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    // A repeated click on the same hash must work even after using the in-form controls.
    if (choose.current?.(panel) === false) {
      focusPanel('swap')
      return
    }
    if (!active) setDraft(undefined)
    if (location.hash !== '#' + panel) history.pushState(history.state, '', '#' + panel)
    focusPanel(panel)
  }
  useEffect(() => {
    if (release.mode !== 'public') return
    // On connect, respect the explicit trade or transfer the guest was reviewing.
    const initial = active && draft ? (draft.bridge ? 'bridge-sol' : 'swap') : linkedPanel()
    const frame = requestAnimationFrame(() => { if (initial) focusPanel(initial) })
    function goToPanel() {
      const panel = linkedPanel()
      if (panel) focusPanel(choose.current?.(panel) === false ? 'swap' : panel)
    }
    window.addEventListener('hashchange', goToPanel)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('hashchange', goToPanel) }
  }, [active, release.mode])
  const [lpInfo, setLpInfo] = useState(false)
  return (
    <div className="mk dp pm-detail sol-pair">
      <div className="dp-nav">
        <a href="/markets">All markets</a>
        <a className="sc-arb" href="/arbitrage?pair=solc-sol">Arbitrage</a>
        <button onClick={open}>{active ? 'Change wallet' : 'Connect wallet'}</button>
      </div>
      <header className="mk-top">
        <div>
          <div className="mk-kicker">Classic mainnet</div>
          <div className="pair-title">
            <h1>SOLC / SOL</h1>
            {release.profile === 'flex' && (
              <span className="pair-lp">
                <button type="button" title="Classic LP not locked" aria-label="Classic LP not locked"
                  aria-expanded={lpInfo} aria-controls="pair-lp-info"
                  onClick={() => setLpInfo(v => !v)} onBlur={() => setLpInfo(false)}
                  onKeyDown={e => { if (e.key === 'Escape') setLpInfo(false) }}>
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3.5" y="10.5" width="16" height="11" rx="2.5" />
                    <path d="M7.5 10.5v-4a5 5 0 0 1 9.7-1.7M11.5 15v2" />
                  </svg>
                </button>
                <span id="pair-lp-info" hidden={!lpInfo}>The Classic provider can withdraw liquidity. A full withdrawal closes this pool.</span>
              </span>
            )}
          </div>
        </div>
        {release.mode === 'public' && <div className="pair-shortcuts">
          <a className="button primary" href="#swap" onClick={e => jump(e, 'swap')}>Swap</a>
          <a className="button" href="#bridge-sol" onClick={e => jump(e, 'bridge-sol')}>Bridge SOL</a>
        </div>}
      </header>
      {release.mode==='public' && <TokenAddresses pair />}
      {active ? (
        <Connected owner={active} release={release} key={active} draft={draft} choose={choose} />
      ) : release.mode === 'public' ? (
        <PairOverview release={release} connect={next=>{setDraft(next);open()}} />
      ) : (
        <p>Connect a wallet to check your backed SOL, pending receipts and available transfers.</p>
      )}
    </div>
  )
}
type AssetPicker = (disabled: boolean) => ReactNode
export function SolTransfers({release,assets}:{release:PairRelease;assets:AssetPicker}) {
  const wallet = useClassic()
  if (release.mode !== 'public') return null
  if (wallet.active) return <Connected owner={wallet.active} key={wallet.active} release={release}
    assets={assets} choose={null} />
  return <>
    {assets(false)}
    <div className="bridge-ticket sol-direct">
      <div className="sol-direction">Classic to Solana</div>
      <p>Connect to see how much SOL you can withdraw or check a pending receipt.</p>
      <button type="button" className="primary" onClick={wallet.open}>Connect wallet</button>
    </div>
  </>
}
function Connected({ owner, release, draft, choose, assets }: {
  owner: string; release: PairRelease; draft?: Draft; choose: Ref<SelectPanel>; assets?: AssetPicker
}) {
  const wallet = useClassic()
  const latest = useRef(wallet)
  latest.current = wallet
  const live = useRef(true),
    running = useRef(false)
  const [loaded] = useState(() => {
    try {
      return { client: pairClient(release, owner) }
    } catch (e) {
      return { error: errorText(e) }
    }
  })
  const client = loaded.client
  const [state, view] = useState<PairState>(),
    [receipt, save] = useState<Pending | null>(),
    [ticket, review] = useState<Ticket>(),
    [result, done] = useState<Outcome>()
  const initial: Action = assets ? 'return' : release.mode !== 'public' ? 'lock'
    : draft ? draft.bridge ?? (draft.buy ? 'buy' : 'sell')
    : linkedPanel() === 'bridge-sol' ? 'lock' : sellsSolc() ? 'buy' : 'sell'
  const [action, select] = useState<Action>(initial),
    [amount, enter] = useState(draft?.amount ?? ''),
    [bps, slip] = useState(draft?.bps??50)
  const [fee, setFee] = useState(fees[initial]),
    [keep, reserve] = useState(initial === 'buy' ? '0.003853880' : initial === 'sell' || initial === 'return' ? '0.000890880' : '0.000329600'),
    [liquidity, consent] = useState(false)
  const [busy, work] = useState(''),
    [error, fail] = useState(''),
    [now, tick] = useState(Date.now)
  const unit = action === 'lock' ? 'SOL' : 'SOLC',
    trade = action === 'buy' || action === 'sell'
  const walletIssue = () => client && action === 'lock' && release.mode === 'public'
    ? lockWalletIssue(owner, wallet.local, wallet.choice) : undefined
  const remaining = ticket ? Math.max(0, Math.ceil((expiry(ticket) - now) / 1000)) : 0
  function change(a: Action) {
    if (assets && a !== 'return') return
    client?.cancel()
    awaitingFunds.current = false
    select(a)
    review(undefined)
    done(undefined)
    consent(false)
    fail('')
    enter('')
    setFee(fees[a])
    // Reserve a provider exit, a replacement holding and 45 burns for the opening match.
    reserve(
      a === 'lock'
        ? '0.000329600'
        : a === 'seed'
          ? '0.136270160'
          : a === 'buy'
            ? '0.003853880'
            : '0.000890880',
    )
  }
  useImperativeHandle(choose, () => panel => {
    // Keep pending receipts and reviews in place. Changing tabs never invokes an order.
    if (receipt || ticket || (running.current && busy !== checkingNetworks)) return false
    if (panel === 'bridge-sol' && action !== 'lock') change('lock')
    if (panel === 'swap' && !trade) change(sellsSolc() ? 'buy' : 'sell')
    return true
  })
  function loadReceipt(c: PairClient) {
    const found = c.pending()
    save(found)
    if (found) review(undefined)
    return found
  }
  async function run(label: string, fn: (c: PairClient) => Promise<void>) {
    if (running.current || !client) return
    running.current = true
    work(label)
    fail('')
    try {
      await fn(client)
    } catch (e) {
      if (live.current) fail(errorText(e))
    } finally {
      if (live.current) {
        try {
          loadReceipt(client)
        } catch (e) {
          save(undefined)
          fail(errorText(e))
        }
        work('')
      }
      running.current = false
    }
  }
  function refresh() {
    return run(checkingNetworks, async (c) => {
      c.cancel()
      review(undefined)
      view(undefined)
      if (loadReceipt(c)) return
      const snapshot = await c.state()
      if (live.current) view(snapshot)
    })
  }
  useEffect(() => {
    live.current = true
    void refresh()
    const update = () => {
      client?.cancel()
      review(undefined)
      void refresh()
    }
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === 'classic.sol-pair.v2.' + owner) update()
    }
    window.addEventListener('storage', sync)
    window.addEventListener('popstate', update)
    return () => {
      live.current = false
      client?.cancel()
      window.removeEventListener('storage', sync)
      window.removeEventListener('popstate', update)
    }
  }, [client, owner])
  useEffect(() => {
    if (!ticket) return
    const timer = window.setInterval(() => tick(Date.now()), 250)
    return () => clearInterval(timer)
  }, [ticket])
  const prepare = () =>
    run(assets ? 'Checking withdrawal…' : 'Simulating order…', async (c) => {
      if (!state) return
      // The public SOL tab can resume any historical receipt but only start a return.
      if (assets && (action !== 'return' || !visible.includes('return') || receipt !== null)) return
      review(undefined)
      done(undefined)
      consent(false)
      // Wallet accounts and the adapter registry can change between renders.
      if (walletIssue()) return
      const fixed = openingStage(state) && (action === 'lock' || action === 'seed')
      const n = fixed && state.opening
        ? action === 'seed' ? state.opening.native : openingBacking
        : action === 'withdraw' ? exitBps(amount) : toRaw(amount)
      const common = { owner, amount: n, keepNative: toRaw(keep), maxRentAndFee: toRaw(fee) }
      const order: Order =
        action === 'withdraw'
          ? { ...common, action }
          : action === 'seed'
            ? { ...common, action, maxBackedSol: openingBacking, openingPolicy }
            : action === 'lock' || action === 'return'
              ? { ...common, action, nonce: nextNonce(state, action, n), ...(fixed ? { openingPolicy } : {}) }
              : { ...common, action, slippageBps: bps }
      const next = await c.review(order)
      if (live.current) {
        tick(Date.now())
        review(next)
      }
    })
  async function finish(c: PairClient, r: Outcome) {
    if (!live.current) return
    done(r)
    if (r.state !== 'pending') {
      view(undefined)
      enter('')
      consent(false)
      const snapshot = await c.state()
      if (live.current) view(snapshot)
    }
  }
  const confirm = () =>
    run('Waiting for approval…', async (c) => {
      if (!ticket || (assets && ticket.order.action !== 'return')) return
      const active = () =>
        live.current &&
        !document.hidden &&
        latest.current.active === owner &&
        latest.current.choice === wallet.choice &&
        latest.current.local === wallet.local
      const signer = adapter(wallet.choice, wallet.local ? wallet.authorize : undefined)
      try {
        await finish(c, await c.confirm(ticket, liquidity, signer, active))
      } finally {
        review(undefined)
        consent(false)
      }
    })
  const resume = () => run('Checking finality…', async (c) => finish(c, await c.resume()))
  const cancel = () => {
    client?.cancel()
    consent(false)
    review(undefined)
  }
  const [funds, setFunds] = useState<{snapshot:PairState; balance?:bigint}>()
  useEffect(() => {
    if (!state || state.mode !== 'public' || receipt !== null || ticket) return
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 6500)
    let active = true
    nativeBalance(state,ctl.signal).then(balance => {
      if (active) setFunds({snapshot:state,balance})
    }).catch(() => { if (active) setFunds({snapshot:state}) })
    return () => { active = false; clearTimeout(timer); ctl.abort() }
  }, [state, receipt, ticket])
  const balance = funds && funds.snapshot === state ? funds.balance : undefined
  const checking = state?.mode === 'public' && state !== funds?.snapshot && action !== 'withdraw'
  const hint = state?.mode === 'public' ? funding(action,amount,keep,state.held,balance) : undefined
  // Recheck after a top-up in the other tab. Never repeat a review or a signature.
  const awaitingFunds = useRef(false)
  useEffect(() => {
    function returned() {
      if (!awaitingFunds.current || document.hidden || ticket || receipt || running.current || !hint?.topUp) return
      awaitingFunds.current = false
      void refresh()
    }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  })
  const provider = !assets && state?.profile === 'flex' && state.creator === owner
  const opening = !assets && state && openingStage(state)
  const fixed = opening && (action === 'lock' || action === 'seed')
  const nextReturn = state && BigInt(state.held) > 0n && BigInt(state.returnCapacity) > 0n
    ? BigInt(state.held) > BigInt(state.returnCapacity) ? state.returnCapacity : state.held
    : undefined
  const visible: Action[] = []
  if (state) {
    if (state.mode !== 'paused') {
      if (!assets && canTrade(state)) visible.push('sell', 'buy')
      if (
        !assets && !state.closed &&
        !(state.solanaFlags & 1) &&
        !(state.classicFlags & 2) &&
        ((state.mode === 'public' && state.workerReady && state.market && BigInt(state.lockCapacity) > 0n) ||
          (opening && state.opening && state.held === '0' &&
            BigInt(state.startCapacity ?? '0') >= BigInt(openingBacking)))
      )
        visible.push('lock')
      if (opening && state.opening && state.held === openingBacking) visible.push('seed')
      if (nextReturn && canReturn(state) && (!assets || state.closed || state.market)) visible.push('return')
    }
    if (!assets && provider && state.market && !state.closed) visible.push('withdraw')
  }
  const balances: [string, string][] = []
  if (state) {
    balances.push(
      ['Your backed SOL', show(state.held) + ' SOL'],
      ...(balance === undefined ? [] : [['Your native SOLC',show(String(balance)) + ' SOLC'] as [string,string]]),
    )
    if (opening && state.opening)
      balances.push(
        ['Opening match', show(state.opening.native) + ' SOLC'],
        ['Backing required', '90 SOL'],
        ['Solana reference slot', state.opening.spotSlot.toLocaleString('en-US')],
      )
    if (!assets && action==='return' && state.profile === 'flex' && nextReturn)
      balances.push(['Returns at current capacity', redemptions(state.held, nextReturn)])
    if (assets && visible.includes('return') && nextReturn && BigInt(nextReturn) < BigInt(state.held))
      balances.push(['Withdrawals at current limit', redemptions(state.held, nextReturn)])
    if (!assets && state.market)
      balances.push(
        ['Native reserve', show(state.market.native) + ' SOLC'],
        ['Backed reserve', show(state.market.tokens) + ' SOL'],
      )
  }
  const maximum = !fixed && state && (action==='lock'||action==='return') ?
    (action==='lock'?state.lockCapacity:nextReturn) : undefined
  const overLimit = (()=>{try{return !!maximum&&!!amount&&BigInt(toRaw(amount))>BigInt(maximum)}catch{return false}})()
  const sig = receipt?.signature ?? result?.signature
  const selected = receipt?.action ?? action
  const heading = assets && !receipt ? 'Withdraw SOL' : selected === 'buy' || selected === 'sell' ? 'Swap' : labels[selected]
  const caption = selected === 'lock' ? 'Solana to Classic' : selected === 'return' ? 'Classic to Solana' : undefined
  const issue = !ticket && receipt === null && visible.includes(action) ? walletIssue() : undefined
  const unavailable = state && release.mode === 'public' && receipt === null && !ticket &&
    !visible.includes(action) && (assets || state.mode !== 'paused') && (
      assets ? (state.held === '0'
        ? 'This wallet has no backed SOL on Classic to withdraw.'
        : 'Withdrawals to Solana are currently unavailable.')
      : action === 'return' ? (state.held === '0'
        ? 'This wallet has no backed SOL on Classic to return.'
        : 'Returns to Solana are currently unavailable.')
      : action === 'lock' ? (!state.workerReady ? 'The relay is checking both networks. Refresh availability in a moment.' : state.lockCapacity === '0' && !state.closed
        ? 'SOL deposits are unavailable. There is no remaining bridge capacity.'
        : 'SOL deposits from Solana to Classic are currently unavailable.')
      : trade ? 'Swaps are currently unavailable.' : undefined
    )
  const form = (
      <section id="bridge-sol" tabIndex={-1} aria-label={heading} data-transfer={selected === 'lock' || selected === 'return' ? 'true' : undefined}>
        {opening && (
          <div className="dp-note" role="note">
            <strong>90 SOL provider opening</strong>
            {state.opening ? (
              <p>
                The one-time lock requires 90 SOL. After settlement, review the matching SOLC amount at
                the latest Solana price. Each step needs its own approval. A price change may require more
                SOLC or a separate return of backed SOL.
              </p>
            ) : (
              <p>The price or liquidity checks are unavailable. Refresh before reviewing the opening.</p>
            )}
          </div>
        )}
        {!assets && state?.closed && (
          <div className="dp-note">
            <strong>Trading closed</strong>
            <p>
              The provider withdrew the pool. Holders can still return their own backed SOL when transfers are
              available.
            </p>
          </div>
        )}
        {state?.mode === 'paused' && provider && state.market && (
          <p role="status">Transfers and trading are paused. Provider withdrawals remain available.</p>
        )}

        {receipt ? (
          <div className="dp-note">
            <h2>{labels[receipt.action]} pending</h2>
            {result?.signature === receipt.signature && result.reconciliation ? (
              <p role="alert">
                This receipt needs reconciliation. Keep the signature and ask the operator to verify finality.
                Do not submit again.
              </p>
            ) : (
              <p>
                Keep this receipt and check finality before submitting anything else. A delay can outlast the
                wallet prompt.
              </p>
            )}
            <button disabled={!!busy} onClick={resume}>
              Check receipt
            </button>
          </div>
        ) : ticket ? (
          <div className="dp-ticket">
            <h2>{assets ? 'Review withdrawal' : 'Review order'}</h2>
            <Rows items={summary(ticket)} />
            <p>{explain[action]}</p>
            {ticket.quote.chain === 'classic' && jupiterPairSigner(wallet.choice) && (
              <p role="note">This transaction runs on Classic. Jupiter may omit the network label. Verify the amount and account before signing. Reject any unexpected warning.</p>
            )}
            {liquidityAction(action) && (
              <label className="sol-confirm">
                <input
                  type="checkbox"
                  disabled={!!busy}
                  checked={liquidity}
                  onChange={(e) => consent(e.target.checked)}
                />
                {action === 'seed'
                  ? 'I approve this withdrawable deposit.'
                  : ticket.order.amount === '10000'
                    ? 'I approve withdrawing all reserves and closing trading.'
                    : 'I approve this withdrawal from current reserves.'}
              </label>
            )}
            <strong>{remaining ? 'Review expires in ' + remaining + 's' : 'Review expired'}</strong>
            <div className="dp-amount">
              {remaining ? (
                <button
                  className="primary"
                  disabled={!!busy || (liquidityAction(action) && !liquidity)}
                  onClick={confirm}
                >
                  Approve in wallet
                </button>
              ) : (
                <button disabled={!!busy} onClick={prepare}>
                  Refresh review
                </button>
              )}
              <button onClick={cancel} disabled={!!busy}>
                Cancel
              </button>
            </div>
          </div>
        ) : state && visible.length > 0 && receipt === null ? (
          <div className="dp-ticket">
            {visible.includes('buy') && <div className="mk-switch" role="group" aria-label="Swap direction">
              {(['sell','buy'] as const).map(a=><button disabled={!!busy} aria-pressed={a===action} key={a} onClick={()=>change(a)}>{labels[a]}</button>)}
            </div>}
            {(!assets || visible.length > 1 || !visible.includes(action)) && visible.some(a=>a!=='buy'&&a!=='sell')&&<div className="dp-amount sc-actions" role="group" aria-label="Transfers and liquidity">
              {visible.filter(a=>a!=='buy'&&a!=='sell').map(a=><button disabled={!!busy} aria-pressed={a===action} key={a} onClick={()=>change(a)}>{labels[a]}</button>)}
            </div>}
            {issue ? (
              <div className="dp-note sol-wallet-help">
                <strong>{issue === 'account' ? 'Reconnect your account' : 'Use a wallet that supports Classic'}</strong>
                <p role="status">{issue === 'account'
                  ? 'The connected account changed. Reconnect the same address before bridging SOL.'
                  : 'To spend or return SOL, the same address must sign on both networks. Connect it with Jupiter Wallet or a wallet that supports Solana and Classic.'}</p>
                <button type="button" className="primary" disabled={!!busy} onClick={wallet.open}>Change wallet</button>
              </div>
            ) : visible.includes(action) && (
              <>
                <fieldset disabled={!!busy}>
                  {assets && nextReturn ? (
                    <div className="sol-withdraw-amount">
                      <div className="bridge-funds">
                        <label htmlFor="withdraw-sol">Amount (SOL)</label>
                        <button type="button" onClick={() => enter(show(nextReturn).replaceAll(',', ''))}>Max</button>
                      </div>
                      <input id="withdraw-sol" type="text" inputMode="decimal" autoComplete="off"
                        maxLength={21} placeholder="0.00" value={amount} aria-describedby="withdraw-limit"
                        onChange={e => enter(e.target.value.trim().replace(',', '.'))} />
                      <small id="withdraw-limit">Available now · {show(nextReturn)} SOL</small>
                    </div>
                  ) : trade ? <SwapAmount maxSolc={hint?.max} state={state} buy={action==='buy'} amount={amount} enter={enter} bps={bps} slip={slip}/> : fixed && state.opening ? (
                    <Rows items={action === 'lock'
                      ? [['Lock on Solana', '90 SOL']]
                      : [['Native deposit', show(state.opening.native) + ' SOLC'], ['Backed deposit', '90 SOL']]} />
                  ) : (
                    <Amount
                      label={action === 'withdraw'
                        ? 'Share of current reserves (%)'
                        : 'Amount (' + (action === 'seed' ? 'SOLC' : 'SOL') + ')'}
                      value={amount}
                      set={enter}
                    />
                  )}
                  {action === 'lock' && !fixed && <small className="sol-needed" aria-live="polite">{lockEstimate(amount, keep)}</small>}
                  {maximum && !assets && <small>Maximum available now · {show(maximum)} SOL</small>}
                  {overLimit && <small role="alert">Amount exceeds current transfer capacity.</small>}
                  {!assets && action === 'return' && nextReturn && (
                    <button type="button" onClick={() => enter(show(nextReturn).replaceAll(',', ''))}>
                      Fill next return · {show(nextReturn)} SOL
                    </button>
                  )}
                  {action === 'withdraw' && (
                    <div className="dp-amount" aria-label="Withdrawal presets">
                      {['25', '50', '75', '100'].map((n) => (
                        <button type="button" key={n} aria-pressed={amount === n} onClick={() => enter(n)}>
                          {n}%
                        </button>
                      ))}
                    </div>
                  )}
                  <details>
                    <summary>Fee limits and reserves</summary>
                    {hint?.gap && <p>Additional SOLC needed on Classic · {show(String(hint.gap))}</p>}
                    <Amount label={'Maximum rent and fee (' + unit + ')'} value={fee} set={setFee} />
                    <Amount label={'Keep at least (' + unit + ')'} value={keep} set={reserve} />
                  </details>
                </fieldset>
                {state.mode === 'public' && action !== 'withdraw' && (
                  <div className="sc-funds">
                    {assets ? (checking ? <span>Checking SOLC balance…</span>
                      : balance === undefined ? <p role="status">SOLC balance unavailable. The review will check your fees.</p>
                      : null) : <div><span>{checking ? 'Checking balance…' : balance === undefined
                      ? 'SOLC balance unavailable'
                      : action === 'sell' || action === 'return'
                        ? show(state.held) + ' SOL on Classic'
                        : show(String(balance)) + ' SOLC on Classic'}</span>
                      <button className="text" type="button" disabled={!!busy} onClick={refresh}>Refresh</button>
                    </div>}
                    {hint?.message && !checking && <p role="status">{hint.message}</p>}
                  </div>
                )}
                {!checking && hint?.topUp ? <>
                  <a className="button primary" onClick={() => { awaitingFunds.current = true }} href={hint.topUp === 'setup' ? '/bridge?setup=sol' : '/bridge'} target="_blank" rel="noopener noreferrer">
                    {hint.topUp === 'setup' ? 'Bridge 0.01 SOLC' : 'Bridge SOLC'}
                  </a>
                  <small>Use the same wallet. Come back here when the transfer completes.</small>
                </> : !checking && hint?.bridge && visible.includes('lock') ?
                  <button className="primary" disabled={!!busy} onClick={() => change('lock')}>Bridge SOL to Classic</button> :
                <>
                  {!assets && <small>{explain[action]}</small>}
                  <button className="primary" disabled={!!busy || !!checking || !!hint?.message || overLimit || (!fixed && !amount)}
                    onClick={prepare}>{assets ? 'Review withdrawal' : 'Review order'}</button>
                </>}
              </>
            )}
          </div>
        ) : !assets && state?.mode === 'paused' ? (
          <h2>Route paused</h2>
        ) : null}
        {unavailable && <p className="pair-unavailable" role="status">{unavailable}</p>}
        {!assets && state && !ticket && !receipt && state.mode === 'public' && !state.workerReady &&
          <button type="button" disabled={!!busy} onClick={refresh}>Refresh availability</button>}
        {!assets && state && release.mode === 'public' && <TransferNotice state={state} />}
        {busy && <p role="status">{busy}</p>}
        {(error || loaded.error) && <p role="alert">{error || loaded.error}</p>}
        {!receipt && result && (
          <p role="status">
            {result.state === 'settled'
              ? 'Finalized.'
              : result.state === 'failed'
                ? 'Transaction failed. Request a fresh review.'
                : 'Checking finality.'}
          </p>
        )}
        {sig && (
          <>
            <h3>Transaction signature</h3>
            <code>{sig}</code>
          </>
        )}
      </section>
  )
  const balancesPanel = (
      <section>
        <h2>{provider ? 'Provider wallet' : 'Connected wallet'}</h2>
        {client && <code>{owner}</code>}
        {state && <Rows items={balances} />}
        {client && !ticket && !receipt && (
          <button disabled={!!busy} onClick={refresh}>
            {opening ? 'Refresh price and balances' : 'Refresh balances'}
          </button>
        )}
        {state && BigInt(state.held) > 0n && !assets && (
          <p>
            Every return needs a separate approval and finalized receipt. Keep native SOLC for fees.
            Available capacity can change between releases.
          </p>
        )}
        {!assets && <p>
          Both networks use the same wallet address. Settlement depends on a committee controlled by one
          operator. The Classic pool and Solana market trade separately.
        </p>}
      </section>
  )
  if (assets) return <>
    {assets(!!busy || !!ticket || !!receipt)}
    <div className="mk dp sol-pair sol-direct">
      <div className="bridge-ticket sc-swap">
        <div className="sol-direction">{caption ?? heading}</div>
        {form}
      </div>
      <div className="sc-balances">{balancesPanel}</div>
      <button type="button" className="text" disabled={!!busy || !!ticket || !!receipt} onClick={wallet.open}>Change wallet</button>
    </div>
  </>
  return <PairDesk state={state} enabled={release.mode==='public'} heading={heading} caption={caption}>
    {form}{balancesPanel}
  </PairDesk>
}
