import { TokenAddresses } from './TokenAddresses'
import { useEffect, useState, useRef } from 'react'
import { Keypair } from '@solana/web3.js'
import { useClassic } from './WalletSession'
import {
  pad,
  amount,
  fmt,
  marketTransaction,
  type Board,
  type Intent,
} from '../../../../packages/chain/src/classic-market'
import { MIN_LIQUIDITY, LAUNCH_FEE } from '../../../../packages/chain/src/launchpad'
import { snapshot, request, sign, receiptKey, Rejected, type Review, type Receipt } from './market-client'
import { Icon, Modal, Copy } from './ui'
import { shortAddress } from './api'
import './markets.css'
import Bridge, { currentReceipt } from './Bridge'
import { maxBatch, readPlan, transferTerms } from './transfer-plan'
import { saveLogo } from './coin-logo'
import { TradeTape } from './TradeTape'
import { useSolcUsd, dollars, fundingUnits } from './valuation'
import { SOLC_MINT_ADDRESS, type BridgeReceipt } from '../../../../packages/config/src/bridge'

import { MarketSeal, PumpCoin, SolcMarket } from './PumpMarkets'
import { DualPool } from './DualPool'
import { PumpLaunch, PumpList, pumpKey } from './PumpLaunch'
import { launchFunding, launchNetworkFee, retainedNative } from './launch-funding'
import { Launchpad } from './Launchpad'
import { MarketBoard } from './MarketBoard'
import { Seal } from './CoinSeal'
const digits = (n: bigint, d = 9) => {
  const [whole, fraction] = fmt(n, d).split('.')
  return BigInt(whole!).toLocaleString('en-US') + (fraction ? '.' + fraction : '')
}

const err = (e: unknown) => (e instanceof Error ? e.message : 'Classic did not respond. Try again.')
function getReceipt(): Receipt | undefined {
  try {
    return JSON.parse(localStorage.getItem(receiptKey) || 'null') || undefined
  } catch {
    return undefined
  }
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
export default function Markets({ path, selected }: { path: string; selected: string }) {
  const query = new URLSearchParams(location.search)
  const listing = query.get('pump')
  if (path === '/markets' && (listing || selected) === SOLC_MINT_ADDRESS) return <SolcMarket />
  if (path === '/markets' && listing) return <PumpCoin key={listing} mint={listing} />
  const origin = query.get('pool')
  if (path === '/launchpad' && origin) return <DualPool key={origin} origin={origin} />
  return <MarketHome path={path} selected={selected} />
}
function MarketHome({ path, selected }: { path: string; selected: string }) {
  const { active: owner, local, choice, open, authorize } = useClassic()
  const creating = path === '/launchpad'
  const usd = useSolcUsd()
  const sol = (n: string | bigint) => digits(BigInt(n)) + ' SOLC' + dollars(Number(n) / 1e9, usd)
  const [logo, setLogo] = useState(''),
    [reading, readingLogo] = useState(false)
  const [route, bridge] = useState<{ value: string; back: boolean; owner?: string; launch?: boolean }>()
  const [source, fund] = useState<'solana' | 'classic' | undefined>()
  const [pending, notice] = useState<BridgeReceipt | null>()
  const [pendingId, watch] = useState(currentReceipt)
  const [sale, setSale] = useState('')
  const [resume, continuePlan] = useState(false)
  const [usePump, venue] = useState(() => {
    if (creating && new URLSearchParams(window.location.search).get('venue') === 'pump') return true
    try {
      return !!localStorage.getItem(pumpKey)
    } catch {
      return false
    }
  })
  const curve = false
  const [creatorShare, setCreatorShare] = useState('0'),
    [creatorRate, setCreatorRate] = useState('0.30')
  const [name, setName] = useState(''),
    [symbol, setSymbol] = useState(''),
    [art, setArt] = useState(0),
    [seed, setSeed] = useState('')
  const [buy, setBuy] = useState(true),
    [input, enter] = useState(''),
    [slip, limit] = useState(100)
  const [state, setState] = useState<{ data: Board; owner?: string; mint?: string }>(),
    [revision, update] = useState(0),
    [unavailable, offline] = useState(false)
  const [review, show] = useState<Review>(),
    [busy, work] = useState(''),
    [error, report] = useState(''),
    [receipt, track] = useState(getReceipt)
  const [done, result] = useState<{ text: string; signature: string; mint: string }>(),
    [pendingMsg, inform] = useState('')
  const lock = useRef(false)
  const screen = useRef(0)
  const ticket = useRef<HTMLElement>(null)
  const data = state?.data
  const pool = !creating && selected ? data?.pools.find((p) => p.mint === selected) : undefined
  const mint = pool?.mint
  const balance =
    owner && state?.owner === owner && state.mint === mint && data?.native !== undefined
      ? BigInt(data.native)
      : undefined
  const held = balance !== undefined && data?.held !== undefined ? BigInt(data.held) : undefined
  const locked = !!busy || !!receipt || reading || !!route
  useEffect(() => {
    function refresh() {
      watch(currentReceipt())
      try {
        continuePlan(!!readPlan())
      } catch {
        continuePlan(true)
      }
    }
    refresh()
    window.addEventListener('classic-bridge-change', refresh)
    window.addEventListener('storage', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('classic-bridge-change', refresh)
      window.removeEventListener('storage', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  useEffect(() => {
    notice(undefined)
    if (!pendingId) return
    let active = true,
      timer: number
    async function poll() {
      try {
        const r = await fetch('/api/bridge/receipts/' + pendingId, {
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        })
        const record = await r.json()
        if (!active) return
        if (!r.ok || record.id !== pendingId) throw Error()
        notice(record)
        if (['complete', 'failed'].includes(record.state)) {
          update((n) => n + 1)
          return
        }
      } catch {
        if (active) notice(null)
      }
      if (active) timer = window.setTimeout(poll, 4000)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [pendingId, owner])
  const transferring = !!pendingId && (!pending || !['complete', 'failed'].includes(pending.state))
  function showBridge(value = '', back = false) {
    bridge({ owner, value, back })
  }
  function finished(r: BridgeReceipt) {
    bridge(undefined)
    update((n) => n + 1)
    if (r.state === 'complete' && r.recipient === owner && r.direction === 'to-native') fund('classic')
  }
  function navigate(to: string) {
    const url = '/markets?mint=' + encodeURIComponent(to)
    if (location.pathname + location.search !== url) history.pushState({}, '', url)
    window.dispatchEvent(new Event('classic-market-route'))
    setBuy(true)
    enter('')
    report('')
    show(undefined)
    if (window.innerWidth < 900)
      requestAnimationFrame(() => ticket.current?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    show(undefined)
    fund(undefined)
    setSale('')
    const ticketQuery = new URLSearchParams(location.search)
    const requested = ticketQuery.get('amount') || ''
    enter(selected && amount(requested, 6) ? requested : '')
    setBuy(!selected || ticketQuery.get('side') !== 'sell')
    report('')
    return () => {
      screen.current += 1
    }
  }, [path, selected, owner])
  useEffect(() => {
    let active = true,
      running = false
    async function refresh() {
      if (document.hidden || running) return
      running = true
      try {
        const value = await snapshot(owner, mint)
        if (active) {
          setState({ data: value, owner, mint })
          offline(false)
        }
      } catch {
        if (active) offline(true)
      } finally {
        running = false
      }
    }
    void refresh()
    const t = setInterval(refresh, 8000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [owner, mint, revision, creating])
  useEffect(() => {
    if (!receipt) return
    const r = receipt
    let active = true,
      timer: number
    async function poll() {
      try {
        const status = await request('receipt', { signature: r.signature })
        if (!active) return
        if (
          status.state === 'finalized' ||
          status.state === 'failed' ||
          (status.state === 'pending' && status.height > r.lastValidBlockHeight + 32)
        ) {
          if (getReceipt()?.signature === r.signature) localStorage.removeItem(receiptKey)
          track(undefined)
          inform('')
          update((n) => n + 1)
          if (status.state === 'finalized') {
            navigate(r.mint)
            result({
              text: r.label + ' finalized at slot ' + status.slot.toLocaleString('en-US'),
              signature: r.signature,
              mint: r.mint,
            })
            if (r.label.startsWith('Sell ') && owner === r.owner) setSale(r.mint)
            setLogo('')
            setSeed('')
            setName('')
            setSymbol('')
          } else {
            result({
              text:
                status.state === 'failed'
                  ? 'Transaction failed on Classic. Network fees may apply.'
                  : 'Transaction expired without a confirmed receipt. Check your balance before retrying.',
              signature: r.signature,
              mint: r.mint,
            })
          }
          return
        }
        inform('Awaiting finality on Classic. You can return to this page to check the receipt.')
      } catch {
        if (active) inform('Reconnecting to Classic. Do not submit again.')
      }
      if (active) timer = window.setTimeout(poll, 2500)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [receipt])
  const n = amount(input, buy ? 9 : 6),
    liquidity = curve ? 0n : amount(seed)
  let quote: ReturnType<typeof pad.quoteLaunchpadTrade> | undefined,
    problem = ''
  const coin = pool?.symbol || 'coin'
  const receive = (v: bigint) => (buy ? digits(v, 6) + ' ' + coin : sol(v))
  const rent = BigInt(
    creating
      ? BigInt(data?.launchRent ?? 0) + (logo ? BigInt(data?.logoRent ?? 0) : 0n)
      : buy && !data?.hasAccount
        ? (data?.holdingRent ?? 0)
        : 0,
  )
  if (creating) {
    if (!name.trim() || !symbol) problem = 'Enter a name and ticker.'
    else if (new TextEncoder().encode(name.trim()).length > 32)
      problem = 'The name can use up to 32 UTF-8 bytes.'
    else if (logo && [...name.trim()].length > 24) problem = 'Logo uploads support names up to 24 characters.'
    else if (logo && !data?.logoRent) problem = 'Waiting for the logo account rent quote.'
    else if (['SOLC', 'BTC', 'USDC', 'USDT', 'SOL'].includes(symbol)) problem = 'Choose a different ticker.'
    else if (!curve && liquidity < MIN_LIQUIDITY) problem = 'Enter at least 0.1 SOLC.'
  } else if (pool && data) {
    try {
      if (!n) problem = 'Enter an amount with up to ' + (buy ? 9 : 6) + ' decimal places.'
      else if (buy && pool.curve && data.targetExpiry && data.time > data.targetExpiry)
        problem = 'Curve pricing has expired.'
      else quote = pad.quoteLaunchpadTrade(pool, n, buy, data.target ? BigInt(data.target) : undefined)
    } catch (e) {
      problem = err(e)
    }
  } else problem = 'Select a listed coin.'
  const minimum = quote ? (quote.received * BigInt(10000 - slip) + 9999n) / 10000n : 0n
  const need = (creating ? LAUNCH_FEE + liquidity : buy ? n : 0n) + rent
  const launchFunds = launchFunding(need, balance ?? 0n)
  const required = creating ? launchFunds.required : need + 5000n
  const fromSolana =
    (creating || buy) &&
    !!owner &&
    balance !== undefined &&
    (creating
      ? source !== 'classic' && launchFunds.missing > 0n
      : source === 'solana' || (source === undefined && balance < required))
  const bridgeAmount = !fromSolana ? 0n : creating
    ? launchFunds.topUp
    : fundingUnits(need, source === 'solana' ? 0n : (balance ?? 0n))
  const exceedsLegacy = fromSolana && bridgeAmount > maxBatch
  const [capacity, setCapacity] = useState<bigint | null>(null)
  useEffect(() => {
    if (!exceedsLegacy) {
      setCapacity(null)
      return
    }
    let active = true
    async function inspect() {
      try {
        const r = await fetch('/api/bridge/status', {
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        })
        const terms = r.ok ? transferTerms(await r.json(), false) : null
        if (active) setCapacity(terms?.expanded ? terms.capacity : null)
      } catch {
        if (active) setCapacity(null)
      }
    }
    void inspect()
    const timer = setInterval(inspect, 15000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [exceedsLegacy])
  if (!problem && exceedsLegacy && (capacity === null || bridgeAmount > capacity))
    problem =
      capacity === null
        ? 'This order needs over 10 million SOLC. Fund your Classic wallet first.'
        : 'Insufficient shared bridge capacity for this order.'
  if (!problem && !fromSolana && balance !== undefined && balance < required)
    problem = creating
      ? 'You need ' + digits(launchFunds.missing) + ' more SOLC on Classic. Select Solana to top up.'
      : 'Add native SOLC to cover this order and network fees.'
  if (!problem && !creating && !buy && (held ?? 0n) < n && owner)
    problem = 'Amount exceeds your coin balance.'
  async function prepare() {
    if (!owner || !data || balance === undefined || problem || lock.current || locked || unavailable) return
    if (fromSolana) {
      bridge({owner, value: fmt(bridgeAmount, 6), back: false, launch: creating && !pendingId && !resume})
      return
    }
    lock.current = true
    work('Simulating…')
    report('')
    result(undefined)
    try {
      const atScreen = screen.current
      const at = Date.now(),
        mintKey = creating ? Keypair.generate() : undefined
      let imageHash: string | undefined
      if (mintKey && logo) {
        work('Verifying logo…')
        imageHash = (await saveLogo(name.trim(), symbol, logo)).imageHash
        if (screen.current !== atScreen) return
        work('Simulating…')
      }
      const intent: Intent = mintKey
        ? {
            action: 'launch',
            ...(imageHash ? { imageHash } : {}),
            mint: mintKey.publicKey.toBase58(),
            owner,
            name: name.trim(),
            symbol,
            art,
            curve,
            liquidity: String(liquidity),
          }
        : {
            action: buy ? 'buy' : 'sell',
            owner,
            mint: pool!.mint,
            ...(pool?.origin ? { origin: pool.origin } : {}),
            amount: String(n),
            minimum: String(minimum),
            deadline: data.time + 75,
          }
      const head = { blockhash: data.blockhash, lastValidBlockHeight: data.lastValidBlockHeight }
      marketTransaction(intent, head)
      const { fee } = await request('simulate', { intent, head })
      if (screen.current !== atScreen) return
      if (balance < need + BigInt(fee) + (creating ? retainedNative : 0n))
        throw Error('The network fee changed. Refresh your balance and review the amount again.')
      const label = creating ? 'Launch ' + symbol : (buy ? 'Buy ' : 'Sell ') + coin
      const details: [string, string][] = creating
        ? [
            ['Coin', name.trim() + ' (' + symbol + ')'],
            ['Supply', '1,000,000,000'],
            ['Market', 'Direct AMM'],
            ...(imageHash ? [['Logo', 'Public · content ID recorded'] as [string, string]] : []),
            ['Launch fee', sol(LAUNCH_FEE)],
            ...(!curve ? [['Locked liquidity', sol(liquidity)] as [string, string]] : []),
          ]
        : [
            [buy ? 'Maximum spend' : 'You sell', buy ? sol(n) : digits(n, 6) + ' ' + coin],
            ['Estimated output', receive(quote!.received)],
            ['Minimum output', receive(minimum)],
            ['Trading fee included', sol(quote!.fee)],
          ]
      if (rent) details.push(['Account rent', sol(rent)])
      details.push(['Network fee', sol(fee)], ['SOLC spend limit', sol(need + BigInt(fee))])
      show({ head, intent, fee, label, details, mintKey, at })
    } catch (e) {
      report(err(e))
    } finally {
      work('')
      lock.current = false
    }
  }
  async function approve() {
    if (!review || !owner || review.intent.owner !== owner || (!choice && !local) || lock.current || receipt)
      return
    lock.current = true
    work('Waiting for wallet…')
    report('')
    let submitted: Receipt | undefined
    try {
      const { signed, receipt: r } = await sign(choice, review, local ? authorize : undefined)
      if (getReceipt() || !signed) throw Error('Check your pending transaction first.')
      localStorage.setItem(receiptKey, JSON.stringify(r))
      submitted = r
      work('Submitting…')
      const res = await request('submit', { head: review.head, intent: review.intent, signed })
      if (res.signature !== r.signature) throw Error('Checking your signature.')
      track(r)
    } catch (e) {
      if (submitted && !(e instanceof Rejected)) track(submitted)
      else {
        if (submitted) localStorage.removeItem(receiptKey)
        report(err(e))
      }
    } finally {
      show(undefined)
      work('')
      lock.current = false
    }
  }
  const warn = problem && (creating ? name && symbol : input)
  const actions = (
    <>
      {owner && (creating || buy) && balance !== undefined && (
        <div className="mk-funding">
          <label className="mk-key">
            Pay from
            <span className="market-choice network-choice" data-chain={fromSolana ? 'solana' : 'classic'}>
              {fromSolana ? (
                <svg aria-hidden="true" viewBox="0 0 24 24">
                  <defs>
                    <linearGradient id="solana-ink" gradientTransform="rotate(60 .5 .5)">
                      <stop stopColor="#12c68c" />
                      <stop offset="1" stopColor="#8744ed" />
                    </linearGradient>
                  </defs>
                  <path fill="url(#solana-ink)" d="M5 3h18l-4 4H1zm-4 7h18l4 4H5zm4 7h18l-4 4H1z" />
                </svg>
              ) : (
                <img src="/mark.svg" alt="" />
              )}
              <select
                aria-label="Pay from"
                value={fromSolana ? 'solana' : 'classic'}
                disabled={locked}
                onChange={(e) => fund(e.target.value as 'solana' | 'classic')}
              >
                <option value="classic">Classic</option>
                <option value="solana" disabled={creating && !launchFunds.missing}>Solana</option>
              </select>
            </span>
          </label>
          {fromSolana && !problem && !unavailable && (creating ? (
            <p>
              You have {digits(balance)} SOLC on Classic. <strong>Top up {digits(bridgeAmount, 6)} SOLC from Solana.</strong>{' '}
              {launchFunds.missing < 10_000_000n && 'The bridge minimum is 0.01 SOLC. Any extra stays in your wallet. '}
              Review the launch separately after the transfer.
            </p>
          ) : (
            <p>
              Bridge {digits(bridgeAmount, 6)} SOLC{dollars(Number(bridgeAmount) / 1e6, usd)} to this address,
              including a fee buffer. Approve the trade separately after settlement. Unspent SOLC stays on Classic.
            </p>
          ))}
        </div>
      )}
      {warn && <p className="mk-error">{problem}</p>}
      {error && (
        <p className="mk-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="primary mk-send"
        disabled={locked || !!(owner && (!data || problem || unavailable || balance === undefined))}
        onClick={() => (owner ? void prepare() : open())}
      >
        {busy ||
          (receipt
            ? 'Awaiting finality'
            : !owner
              ? 'Connect wallet'
              : fromSolana
                ? pendingId || resume
                  ? 'Check bridge receipt'
                  : 'Review bridge'
                : creating
                  ? 'Review launch'
                  : buy
                    ? 'Review buy'
                    : 'Review sale')}
      </button>
      <p className="mk-risk">
        Trades use real SOLC. One operator runs both validators. Coins are unverified and can lose all value. Devnet credits cannot be
        used here.
      </p>
    </>
  )
  return (
    <div className="mk">
      <div className="mk-top">
        <div>
          <div className="mk-kicker">
            {creating && usePump ? 'Solana mainnet · Pump.fun' : 'Classic mainnet · Early access'}
          </div>
          <h1>{creating ? 'Launchpad' : 'Markets'}</h1>
          {!creating && !selected && (
            <a className="market-jump" href="/bridge?asset=sol">
              Withdraw SOL <Icon name="right" size={14} />
            </a>
          )}
          {!selected && (
            <a className="market-jump" href="/list">
              List a coin <Icon name="right" size={14} />
            </a>
          )}
          {!creating && (
            <a
              className="market-jump"
              href={pool?.origin && selected ? '/arbitrage?mint=' + pool.origin : '/arbitrage'}
            >
              Arbitrage <Icon name="right" size={14} />
            </a>
          )}
          {!creating && !selected && (
            <a className="market-jump" href="#mk-coins">
              Native markets <Icon name="right" size={14} />
            </a>
          )}
          {!creating && !!pool && (
            <a href="#mk-coins" className="mk-browse">
              Browse coins
            </a>
          )}
        </div>
        <div className="mk-account">
          {owner && !(creating && usePump) && (
            <div>
              <strong>
                {balance === undefined || unavailable
                  ? 'Checking…'
                  : transferring && balance === 0n
                    ? 'Settlement pending'
                    : sol(balance)}
              </strong>
              <small>Native balance</small>
            </div>
          )}
          <button className="button" disabled={locked} onClick={() => showBridge()}>
            Bridge SOLC
          </button>
          <button className="primary" disabled={!!busy} onClick={() => open()}>
            <Icon name="wallet" size={17} />
            {owner ? shortAddress(owner) : 'Connect wallet'}
          </button>
        </div>
      </div>
      {(transferring || resume || pending?.state === 'failed') && (
        <div className="mk-note" role="status">
          <strong>
            {pending?.state === 'failed'
              ? 'Transfer stopped'
              : transferring
                ? 'Bridge pending'
                : 'Transfer in parts'}
          </strong>{' '}
          {pending?.message ??
            (transferring
              ? 'Checking your receipt. Do not send again.'
              : 'Review the remaining amount.')}{' '}
          <button className="text" onClick={() => showBridge()}>
            View receipt
          </button>
        </div>
      )}
      {unavailable && !(creating && usePump) && (
        <div className="mk-note" role="alert">
          Unable to verify Classic. Native orders are disabled.{' '}
          <button className="text" onClick={() => update((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {(receipt || done) && (
        <div className="mk-note" role="status">
          <strong>{receipt ? receipt.label + ' submitted' : done?.text}</strong> {receipt && pendingMsg}
          <code>{(receipt || done)?.signature}</code>
          <Copy value={(receipt || done)!.signature} label="Copy signature" />
          {done && <a href={'/explorer/tx/' + done.signature}>View receipt</a>}{' '}
          {done && sale === done.mint && balance !== undefined && balance > 5_000_000n && (
            <button className="text" onClick={() => showBridge('', true)}>
              Return SOLC to Solana
            </button>
          )}
          {done && (
            <button className="text" onClick={() => result(undefined)}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {!creating && !selected && <PumpList />}
      {creating ? (
        <>
          <div className="venue" role="group" aria-label="Launch destination">
            <button
              aria-pressed={!usePump}
              disabled={locked || !!review}
              onClick={() => {
                venue(false)
                report('')
              }}
            >
              Native<small>Classic · Direct AMM</small>
            </button>
            <button
              aria-pressed={usePump}
              disabled={locked || !!review}
              onClick={() => {
                venue(true)
                report('')
              }}
            >
              Pump.fun on Solana<small>SOLC pair</small>
            </button>
          </div>
          <Launchpad
            pump={usePump}
            creatorShare={creatorShare}
            creatorRate={creatorRate}
            setCreatorShare={setCreatorShare}
            setCreatorRate={setCreatorRate}
            name={name}
            symbol={symbol}
            art={art}
            seed={seed}
            logo={logo}
            setLogo={setLogo}
            reading={readingLogo}
            disabled={locked || !!review}
            usd={usd}
            setName={setName}
            setSymbol={setSymbol}
            setArt={setArt}
            setSeed={setSeed}
          >
            <>
              {usePump ? (
                <PumpLaunch
                  creatorShare={creatorShare}
                  creatorRate={creatorRate}
                  name={name}
                  symbol={symbol}
                  logo={logo}
                  disabled={locked}
                  usd={usd}
                  work={work}
                  clear={() => {
                    setCreatorShare('0')
                    setCreatorRate('0.30')
                    setName('')
                    setSymbol('')
                    setLogo('')
                    setSeed('')
                  }}
                />
              ) : (
                <>
                  <Rows
                    items={[
                      ['Launch fee', sol(LAUNCH_FEE)],
                      ...(!curve
                        ? [
                            [
                              'Locked liquidity',
                              liquidity >= MIN_LIQUIDITY ? sol(liquidity) : 'Minimum 0.1 SOLC',
                            ] as [string, string],
                          ]
                        : []),
                      ['Account rent', data && !unavailable ? sol(rent) : 'Checking…'],
                      ['Estimated network fee', sol(launchNetworkFee)],
                      ['Kept in your wallet', sol(retainedNative)],
                      [
                        'Needed on Classic',
                        !curve && liquidity < MIN_LIQUIDITY
                          ? 'Enter liquidity'
                          : data && !unavailable
                            ? sol(launchFunds.required)
                            : 'Checking…',
                      ],
                    ]}
                  />

                  {actions}
                </>
              )}
            </>
          </Launchpad>
        </>
      ) : (
        <div className={selected ? 'mk-layout' : 'mk-overview'}>
          {pool && <TradeTape key={pool.mint} pool={pool} usd={usd} />}
          {selected && (
            <section ref={ticket} className="mk-ticket" aria-label="Trade">
              <div className="mk-key">
                <a href="/markets">All markets</a>
                {pool && <a href={'/explorer/address/' + pool.address}>Inspect pool</a>}
              </div>
              {pool ? (
                <>
                  <div className="mk-title">
                    <MarketSeal mint={pool.origin} art={pool.art} symbol={pool.symbol} hash={pool.metadata?.imageHash} />
                    <div>
                      <div className="mk-kicker">{pool.curve ? 'Bonding curve' : 'AMM'}</div>
                      <h2>{pool.symbol} / SOLC</h2>
                    </div>
                  </div>
                  <div className="mk-key">
                    <span>{pool.name}</span>
                  </div>
                  <TokenAddresses classic={pool.mint} origin={pool.origin} />
                  {pool.origin && (
                    <div className="mk-key">
                      <a href={'/markets?pump=' + pool.origin}>Solana market</a>
                      <a href={'/launchpad?venue=pump&pool=' + pool.origin + '&action=bridge'}>
                        Bridge {pool.symbol}
                      </a>
                    </div>
                  )}
                  <div className="mk-switch">
                    <button
                      aria-pressed={buy}
                      onClick={() => {
                        setBuy(true)
                        enter('')
                        report('')
                      }}
                    >
                      Buy
                    </button>
                    <button
                      aria-pressed={!buy}
                      onClick={() => {
                        setBuy(false)
                        enter('')
                        report('')
                      }}
                    >
                      Sell
                    </button>
                  </div>
                  <label className="mk-amount">
                    You pay <span>{buy ? 'SOLC' : coin}</span>
                    <input
                      inputMode="decimal"
                      value={input}
                      placeholder="0.00"
                      onChange={(e) => enter(e.target.value)}
                    />
                  </label>
                  {buy && n > 0n && usd && <small>Estimated value{dollars(Number(n) / 1e9, usd)}</small>}
                  {held !== undefined && !unavailable && (
                    <div className="mk-key">
                      Holding {digits(held, 6)} {coin}
                      {!buy && held > 0n && (
                        <button className="text" onClick={() => enter(fmt(held, 6))}>
                          Sell all
                        </button>
                      )}
                    </div>
                  )}
                  <div className="mk-output">
                    Estimated receive
                    <strong>{quote ? receive(quote.received) : '0 ' + (buy ? coin : 'SOLC')}</strong>
                  </div>
                  <label className="mk-key">
                    Slippage limit
                    <span className="market-choice limit-choice">
                      <select
                        aria-label="Slippage limit"
                        value={slip}
                        onChange={(e) => limit(Number(e.target.value))}
                      >
                        {[50, 100, 200].map((v) => (
                          <option key={v} value={v}>
                            {v / 100}%
                          </option>
                        ))}
                      </select>
                    </span>
                  </label>
                  <Rows
                    items={[
                      ['Minimum received', quote ? receive(minimum) : 'Enter amount'],
                      ['Trading fee included', quote ? sol(quote.fee) : '1%'],
                      ...(rent ? [['First buy rent', sol(rent)] as [string, string]] : []),
                      ['Pool reserve', sol(pool.nativeReserve)],
                    ]}
                  />
                  <details>
                    <summary>Market details</summary>
                    <p>Classic mint</p>
                    <code>{pool.mint}</code>
                    <Copy value={pool.mint} />
                    <p>Classic liquidity pool</p>
                    <code>{pool.address}</code>
                    <p>Creator</p>
                    <code>{pool.creator}</code>
                  </details>

                  {actions}
                </>
              ) : (
                <p role="status">
                  {unavailable
                    ? 'Market data unavailable.'
                    : !data
                      ? 'Reading the pool…'
                      : done?.mint === selected && done.text.includes('finalized')
                        ? 'Waiting for the finalized pool to appear…'
                        : 'This mint hasn’t appeared in the finalized pool list. Check the address or refresh.'}
                  {data && (
                    <button type="button" className="text" onClick={() => update((n) => n + 1)}>
                      Refresh markets
                    </button>
                  )}
                </p>
              )}
            </section>
          )}
          <MarketBoard
            usd={usd}
            data={data}
            selected={selected}
            unavailable={unavailable}
            locked={locked}
            pick={navigate}
            refresh={() => update((n) => n + 1)}
          />
        </div>
      )}
      {route && (
        <Modal
          title={pendingId ? 'Bridge receipt' : route.back ? 'Return SOLC' : 'Bridge SOLC'}
          close={() => bridge(undefined)}
        >
          <Bridge inline={{
            ...route,
            launchAmount: route.launch ? (unavailable || problem || balance === undefined ? 0n : launchFunds.topUp) : undefined,
            close: () => bridge(undefined),
            finished,
          }} />
        </Modal>
      )}
      {review && (
        <Modal
          title={review.label}
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <p>Classic mainnet · Real SOLC</p>
          <Rows items={review.details} />
          {review.intent.action === 'launch' && review.intent.imageHash && (
            <Seal symbol={review.intent.symbol} art={review.intent.art} hash={review.intent.imageHash} />
          )}
          <p>Mint</p>
          <code>{review.intent.mint}</code>
          {review.intent.action === 'launch' && !review.intent.curve && (
            <p>Initial liquidity is locked permanently.</p>
          )}
          <p>Check the mint and totals. The transaction cannot be reversed.</p>
          <button className="primary mk-send" disabled={!!busy} onClick={approve}>
            {busy || (local ? 'Unlock to sign' : 'Sign in wallet')}
          </button>
        </Modal>
      )}
    </div>
  )
}
