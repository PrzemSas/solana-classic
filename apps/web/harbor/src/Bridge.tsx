import { lazy, useState, useEffect, useRef, type ReactNode } from 'react'
import { useClassic } from './WalletSession'
import type { Wallet, WalletAccount } from '@wallet-standard/base'
import {
  approvedBridge,
  SOLC_MINT_ADDRESS,
  type BridgeStatus,
  type BridgeReceipt,
} from '../../../../packages/config/src/bridge'
import { decimal, units, reviewPacket, type Intent } from './bridge-intent'
import { Copy, Icon } from './ui'
import programs from '../public/bridge-programs.json'
import './bridge.css'
import { solPairRelease } from './sol-pair-release'
const SolTransfers = lazy(() => import('./SolPairMarket').then(m => ({ default: m.SolTransfers })))
import { SOLANA_MAINNET } from '../../../../packages/config/src/bridge'
import { CLASSIC_GENESIS } from '../../../../packages/chain/src/classic-market'
import {
  spendable,
  inboundBatch,
  inboundProfile,
  transferTerms,
  bridgeNotice,
  requireInbound,
  advance,
  idRE,
  maxBatch,
  parts,
  planKey,
  readPlan,
  receiptMatches,
  type Plan,
} from './transfer-plan'
import { dollars, useSolcUsd } from './valuation'

export const last = 'classic.bridge.receipt.v1'
type Choice = { wallet: Wallet; account: WalletAccount }
type Features = {
  'standard:connect': { connect(): Promise<{ accounts: readonly WalletAccount[] }> }
  'solana:signTransaction': {
    signTransaction(input: {
      account: WalletAccount
      chain?: string
      transaction: Uint8Array
    }): Promise<{ signedTransaction: Uint8Array }[]>
  }
}
async function call(path: string, payload?: unknown) {
  const response = await fetch('/api/bridge/' + path, {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    ...(payload
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
      : {}),
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.message ?? 'Unable to check the transfer.')
  return value
}
function Network({ classic }: { classic: boolean }) {
  return (
    <span className="bridge-chain">
      {classic ? (
        <img src="/mark.svg" width="23" height="21" alt="" />
      ) : (
        <svg width="23" height="21" viewBox="0 0 38 32" aria-hidden="true">
          <defs>
            <linearGradient id="sol-shade" x2="0" y2="1">
              <stop stopColor="#049b79" />
              <stop offset="1" stopColor="#8a52ec" />
            </linearGradient>
          </defs>
          <path fill="url(#sol-shade)" d="M8 1h29l-7 8H1zm-7 11h29l7 8H8zm7 11h29l-7 8H1z" />
        </svg>
      )}
      {classic ? 'Solana Classic' : 'Solana'}
    </span>
  )
}
export function currentReceipt() {
  try {
    const id = localStorage.getItem(last)
    if (id && idRE.test(id)) return id
    return readPlan()?.pending ?? null
  } catch {
    return null
  }
}
type Inline = {
  launchAmount?: bigint
  value: string
  back: boolean
  owner?: string
  finished: (r: BridgeReceipt) => void
  close: () => void
}
type AssetPicker = (disabled: boolean) => ReactNode
function savedSolcTransfer() {
  try { return !!currentReceipt() || !!readPlan() } catch { return true }
}
export default function Bridge({ inline }: { inline?: Inline } = {}) {
  const available = !inline && solPairRelease?.mode === 'public'
  const [sol, select] = useState(() => available && new URLSearchParams(location.search).get('asset') === 'sol' && !savedSolcTransfer())
  if (!available || !solPairRelease) return <SolcTransfers inline={inline} />
  function change(next: boolean) {
    if (next === sol || (next && savedSolcTransfer())) return
    history.replaceState(history.state,'',next ? '/bridge?asset=sol' : '/bridge')
    select(next)
    window.dispatchEvent(new Event('classic-market-route'))
  }
  const assets: AssetPicker = (disabled) => (
    <div className="bridge-assets" role="group" aria-label="Bridge asset">
      <button type="button" disabled={disabled} aria-pressed={!sol} onClick={() => change(false)}>SOLC</button>
      <button type="button" disabled={disabled} aria-pressed={sol} onClick={() => change(true)}>SOL</button>
    </div>
  )
  if (!sol) return <SolcTransfers assets={assets} />
  return (
    <section className="bridge-page bridge-sol-page">
      <div className="bridge-copy">
        <h1>Withdraw SOL</h1>
        <p className="bridge-intro">Redeem backed SOL on Classic for native SOL on Solana at a 1:1 rate.</p>
        <div className="bridge-rule" />
        <h2>Same wallet, both networks</h2>
        <p>Connect the wallet holding your backed SOL. Your native SOL goes to the same address on Solana.</p>
        <p>Keep a little SOLC on Classic for fees and rent. Use the SOLC tab if you need to top up.</p>
        <p>One operator controls settlement. If a withdrawal is pending, check its receipt before starting another.</p>
      </div>
      <div className="bridge-column">
        <SolTransfers release={solPairRelease} assets={assets} />
      </div>
    </section>
  )
}
function SolcTransfers({ inline, assets }: { inline?: Inline; assets?: AssetPicker }) {
  const usd = useSolcUsd()
  const [plan, save] = useState<Plan | undefined>(() => {
    try {
      return readPlan()
    } catch {
      return undefined
    }
  })
  const [setup] = useState(() => !inline && !plan && !currentReceipt() &&
    new URLSearchParams(location.search).get('setup') === 'sol')
  const [blocked, setBlocked] = useState(false)
  const [checked, setChecked] = useState(false)
  const [status, setStatus] = useState<BridgeStatus | null>(null),
    [back, reverse] = useState(plan?.back ?? inline?.back ?? false),
    [value, edit] = useState(plan ? decimal(BigInt(plan.total)).replaceAll(',', '') : (inline?.value ?? (setup ? '0.01' : ''))),
    [error, report] = useState(''),
    [busy, setBusy] = useState(false),
    [receiptId, track] = useState(currentReceipt),
    [receipt, setReceipt] = useState<BridgeReceipt | null>(null)
  const { choice, active: owner, local, authorize, open } = useClassic()
  const locked = useRef(false)
  const requestScope = useRef(0)
  useEffect(
    () => () => {
      requestScope.current++
    },
    [owner, back],
  )

  const chain = 'solana:mainnet'
  const terms = transferTerms(status, back, plan)
  const ready = !!terms
  const notice = bridgeNotice(status, checked, back)
  const expanded = plan ? plan.version === 2 : terms?.expanded === true
  const maximum = expanded ? inboundBatch : maxBatch
  const total = units(value)
  const amounts = parts(total, expanded)
  const index = plan?.ids.length ?? 0
  const n = amounts[index] ?? 0n
  const remaining = amounts.slice(index).reduce((a, b) => a + b, 0n)
  const capacity = terms?.capacity ?? 0n
  const limit = terms?.limit ?? 0n
  const [funds, remember] = useState<{ owner: string; back: boolean; units: bigint | null }>()
  const [refreshBalance, reloadFunds] = useState(0)
  const balance = funds?.owner === owner && funds?.back === back ? funds?.units : undefined
  const max = typeof balance === 'bigint' ? spendable(balance, back, maximum, expanded) : 0n
  const availableNow = typeof balance === 'bigint' ? spendable(balance, back, capacity, expanded) : 0n
  const launchTopUp = !plan && !receiptId && inline?.launchAmount !== undefined
  const changedTopUp = launchTopUp && inline?.launchAmount !== total
  const feeReserve = back ? BigInt(amounts.length) * 5000n : 0n
  const missing = ready && !plan && !receiptId && !changedTopUp && owner && typeof balance === 'bigint' &&
    total >= (back ? 1n : 10000n) && total <= maximum && total > max && total + feeReserve > balance
    ? total + feeReserve - balance : 0n
  function refreshFunds() {
    remember(undefined)
    reloadFunds(v => v + 1)
  }
  function fillAmount(amount: bigint) {
    edit(decimal(amount).replaceAll(',', ''))
    report('')
  }
  useEffect(() => {
    let active = true, checking = false
    if (!owner || receiptId || (plan && plan.version !== 2)) return
    async function check() {
      if (!owner || document.hidden || checking) return
      checking = true
      try {
        const d = await call('balance', { owner, back })
        if (
          d.owner !== owner ||
          d.genesis !== (back ? CLASSIC_GENESIS : SOLANA_MAINNET) ||
          d.mint !== SOLC_MINT_ADDRESS ||
          typeof d.units !== 'string' ||
          !/^\d{1,20}$/.test(d.units)
        )
          throw Error()
        if (active) remember({ owner, back, units: BigInt(d.units) })
      } catch {
        if (active) remember({ owner, back, units: null })
      } finally {
        checking = false
      }
    }
    void check()
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, 30000)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [owner, back, receiptId, !!plan, refreshBalance])
  const valid =
    !blocked &&
    !changedTopUp &&
    (!launchTopUp || (typeof balance === 'bigint' && !back && total <= capacity)) &&
    (!plan || plan.owner === owner) &&
    (!inline || !inline.owner || inline.owner === owner) &&
    n >= (back ? 1n : 10000n) &&
    n <= limit &&
    (expanded
      ? typeof balance === 'bigint' && remaining <= max
      : plan || (typeof balance === 'bigint' && total <= max))
  useEffect(() => {
    let alive = true
    let checking = false
    const refresh = async () => {
      if (checking) return
      checking = true
      try {
        const s = await call('status')
        if (alive) setStatus(s?.state === 'unavailable' || approvedBridge(s) ? s : null)
      } catch {
        if (alive) setStatus(null)
      } finally {
        checking = false
        if (alive) setChecked(true)
      }
    }
    void refresh()
    const id = setInterval(refresh, 15000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [index, receiptId])
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (e.key === last || e.key === planKey || !e.key) {
        setBlocked(true)
        report('Transfer changed in another tab. Refresh to check its status.')
      }
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])
  useEffect(() => {
    if (!receiptId) return
    let alive = true,
      timer: number
    const watch = async () => {
      try {
        const item: BridgeReceipt = await call('receipts/' + receiptId)
        if (!alive) return
        if (item.id !== receiptId) throw Error('Receipt mismatch.')
        setReceipt(item)
        if (!blocked) report('')
        if (['complete', 'failed'].includes(item.state)) return
      } catch {
        if (alive) report('Receipt unavailable. Keep this ID and check again before sending.')
      }
      if (alive) timer = window.setTimeout(watch, 4000)
    }
    void watch()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [receiptId, blocked])
  function finish(r: BridgeReceipt) {
    try {
      if (currentReceipt() !== r.id || blocked) throw Error('Check your receipt in the active tab.')
      const stored = readPlan()
      let next: Plan | undefined
      if (stored) {
        if (!receiptMatches(stored, r)) throw Error('Check your saved transfer details before continuing.')
        if (r.state === 'complete') next = advance(stored, r)
        else if (r.state === 'failed' && stored.ids.length) next = { ...stored, pending: undefined }
        if (next) localStorage.setItem(planKey, JSON.stringify(next))
        else localStorage.removeItem(planKey)
      }
      localStorage.removeItem(last)
      window.dispatchEvent(new Event('classic-bridge-change'))
      save(next)
      setReceipt(null)
      track(null)
      report('')
      setStatus(null)
      if (!next) {
        edit('')
        inline?.finished(r)
      }
    } catch (e) {
      report(e instanceof Error ? e.message : 'Check your saved receipt.')
    }
  }
  function stopPlan() {
    if (receiptId || currentReceipt() || busy || blocked || !plan || readPlan()?.pending) return
    localStorage.removeItem(planKey)
    save(undefined)
    edit('')
    report('')
    window.dispatchEvent(new Event('classic-bridge-change'))
    inline?.close()
  }
  async function send() {
    if (locked.current || !owner || !valid || !status || !ready || receiptId) return
    locked.current = true
    setBusy(true)
    report('')
    let submitted = false
    try {
      const stamp = requestScope.current
      const previous = currentReceipt()
      if (previous) {
        track(previous)
        return
      }
      if (JSON.stringify(readPlan()) !== JSON.stringify(plan))
        throw Error('Refresh to review the current transfer.')
      if (plan) {
        const previousParts = await Promise.all(plan.ids.map((id) => call('receipts/' + id)))
        previousParts.forEach((r, i) => {
          if (
            !receiptMatches({ ...plan, ids: plan.ids.slice(0, i), pending: plan.ids[i] }, r) ||
            r.state !== 'complete' ||
            !r.sourceSignature ||
            !r.destinationSignature
          )
            throw Error('Earlier settlement could not be verified.')
        })
      }
      const intent: Intent = {
        sender: owner,
        recipient: owner,
        amount: String(n),
        direction: back ? 'to-solana' : 'to-native',
      }
      const packet = await call('prepare', intent)
      if (expanded) requireInbound(await call('status'), n)
      const verified = reviewPacket(status, intent, packet)
      if (stamp !== requestScope.current) return
      let transaction: string
      if (local) {
        const signed = await authorize(
          'Bridge SOLC',
          (back
            ? 'Return ' + decimal(n) + ' SOLC from Classic to Solana. Fees are paid in SOLC.'
            : 'Lock ' +
              decimal(n) +
              ' SOLC on Solana and receive native SOLC on Classic. You need SOL in this address for Solana fees.') +
            ' Both networks use the following address.',
          verified.unsigned,
        )
        transaction = verified.verify(signed)
      } else {
        if (!choice) throw Error('Reconnect your wallet.')
        const { wallet, account } = choice
        if (!wallet.accounts.some((a) => a.address === account.address && a.chains.includes(chain)))
          throw new Error('Wallet changed. Reconnect and review the amount.')
        const [answer] = await (wallet.features as unknown as Features)[
          'solana:signTransaction'
        ].signTransaction({
          account,
          ...(back
            ? account.chains.includes('solana:classic')
              ? { chain: 'solana:classic' }
              : {}
            : { chain }),
          transaction: verified.unsigned,
        })
        if (!answer) throw new Error('Signature cancelled.')
        transaction = verified.verify(answer.signedTransaction)
      }
      if (expanded) requireInbound(await call('status'), n)
      if (stamp !== requestScope.current) return
      if (currentReceipt() || JSON.stringify(readPlan()) !== JSON.stringify(plan))
        throw Error('Check the previous receipt before sending.')
      if (amounts.length > 1 || expanded) {
        const next: Plan = {
          owner,
          back,
          total: String(total),
          ids: plan?.ids ?? [],
          pending: packet.receipt.id,
          ...(expanded ? { version: 2 as const, profile: inboundProfile } : {}),
        }
        localStorage.setItem(planKey, JSON.stringify(next))
        save(next)
      }
      localStorage.setItem(last, packet.receipt.id)
      window.dispatchEvent(new Event('classic-bridge-change'))
      track(packet.receipt.id)
      submitted = true
      await call('submit/' + packet.receipt.id, { transaction })
    } catch (e) {
      report(
        submitted
          ? 'Waiting for the transfer receipt. Do not send again.'
          : e instanceof Error
            ? e.message
            : 'Transfer cancelled.',
      )
    } finally {
      setBusy(false)
      locked.current = false
    }
  }
  return (
    <section className={inline ? 'bridge-page inline-route' : 'bridge-page'}>
      {!inline && (
        <>
          <div className="bridge-copy">
            <a className="bridge-back" href="/token">
              ← SOLC
            </a>
            <h1>Bridge SOLC</h1>
            <p className="bridge-intro">Move SOLC between Solana and Classic at a 1:1 rate.</p>
            <div className="bridge-rule" />
            <h2>{back ? 'Returning to Solana' : 'Moving to Classic'}</h2>
            <p>
              {back
                ? 'Return native SOLC to the Classic reserve. After finality, the bridge releases the same amount of SOLC from escrow on Solana.'
                : 'Lock SOLC in escrow on Solana. After finality, the bridge releases the same amount of native SOLC on Classic.'}
            </p>
            <p>
              One operator runs both validators and controls all five bridge keys. Three signatures authorize each
              release. Fees are paid in {back ? 'native SOLC' : 'SOL'}.
            </p>
            <p>
              Early access. Settlement depends on a single relay and may stop if it disconnects. This bridge
              is unaudited. Only use a wallet that can sign transactions on both networks.
            </p>
            <p>
              <a href="/markets">Trade native SOLC</a> or <a href="/launchpad">launch a coin</a> on Classic.{' '}
              <a href="/devnet/network">Classic Credits</a> are for devnet only and cannot be bridged.
            </p>
            <details className="bridge-programs" id="programs">
              <summary>Program IDs and deployment records</summary>
              <p>These are program identifiers. Never send tokens directly to them.</p>
              <small>Solana mainnet · Escrow</small>
              <code>{programs.solana.escrowProgram}</code>
              <a
                href={'https://solscan.io/account/' + programs.solana.escrowProgram}
                target="_blank"
                rel="noopener noreferrer"
              >
                Inspect on Solscan
              </a>
              <span> · </span>
              <a
                href={'https://solscan.io/tx/' + programs.solana.deploySignature}
                target="_blank"
                rel="noopener noreferrer"
              >
                Deployment
              </a>
              <small>Classic · Native bridge</small>
              <code>{programs.classic.bridgeProgram}</code>
              <small>Classic · Launchpad and AMM</small>
              <code>{programs.classic.launchpadAmmProgram}</code>
              <small>Classic · Genesis hash</small>
              <code>{programs.classic.genesis}</code>
              <small>First round trip · 0.01 SOLC</small>
              <p>31 SOLC locked at setup. The first test returned the full 0.01 SOLC to Solana.</p>
              <a
                href={'https://solscan.io/tx/' + programs.calibration.signatures.backing}
                target="_blank"
                rel="noopener noreferrer"
              >
                Backing
              </a>
              <span> · </span>
              <a
                href={'https://solscan.io/tx/' + programs.calibration.signatures.deposit}
                target="_blank"
                rel="noopener noreferrer"
              >
                Lock
              </a>
              <span> · </span>
              <a
                href={'https://solscan.io/tx/' + programs.calibration.signatures.unlock}
                target="_blank"
                rel="noopener noreferrer"
              >
                Unlock
              </a>
              <br />
              <a href="/bridge-programs.json" target="_blank" rel="noopener noreferrer">
                Program IDs and checksums (JSON)
              </a>
            </details>
          </div>
        </>
      )}
      <div className="bridge-column">
        {assets?.(busy || !!receiptId || !!plan || blocked)}
        <div className="bridge-ticket">
          <div className="bridge-route">
            <div>
              <small>From</small>
              <Network classic={receipt?.direction ? receipt.direction === 'to-solana' : back} />
            </div>
            {inline ? (
              <span aria-hidden="true">→</span>
            ) : (
              <button
                disabled={busy || !!receiptId || !!plan}
                title="Reverse direction"
                aria-label="Reverse direction"
                onClick={() => {
                  remember(undefined)
                  edit('')
                  reverse(!back)
                  report('')
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  width="21"
                  height="21"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="M3 8h17m-5-5 5 5-5 5M21 16H4m5-5-5 5 5 5" />
                </svg>
              </button>
            )}
            <div>
              <small>To</small>
              <Network classic={receipt?.direction ? receipt.direction === 'to-native' : !back} />
            </div>
          </div>
          {amounts.length > 1 && (
            <div className="part-info">
              <strong>
                Part {index + 1} of {amounts.length} · {decimal(n)} SOLC
              </strong>
              <p>
                {decimal(total)} SOLC total. Each part needs a separate approval and fee. We wait for
                settlement before continuing. Completed parts cannot be undone.
              </p>
              {plan && plan.owner !== owner && <p role="alert">Reconnect the original wallet to continue.</p>}
              {ready && remaining > capacity && (
                <p>
                  Shared capacity remaining is {decimal(capacity)} SOLC. The daily limit resets at 00:00 UTC.{' '}
                  If a part won’t fit, resume in this browser when capacity is available.
                </p>
              )}
              {expanded && plan && typeof balance === 'bigint' && remaining > max && (
                <p role="alert">You need {decimal(remaining - balance)} more SOLC on Solana to finish this transfer.</p>
              )}
              {!!plan?.ids.length && (
                <details>
                  <summary>Settled receipts · {index}</summary>
                  {plan.ids.map((id) => (
                    <code key={id}>{id}</code>
                  ))}
                </details>
              )}
              {plan && !receiptId && (
                <button type="button" className="text" disabled={busy || blocked} onClick={stopPlan}>
                  Stop remaining transfers
                </button>
              )}
            </div>
          )}
          {receiptId ? (
            <div className="bridge-receipt" role="status">
              <h2>
                {receipt?.state === 'complete'
                  ? 'Transfer complete'
                  : receipt?.state === 'failed'
                    ? 'Transfer stopped'
                    : 'Transfer receipt'}
              </h2>
              <p>{receipt?.message ?? 'Checking settlement…'}</p>
              <code>{receiptId}</code>
              <Copy value={receiptId} label="Copy receipt ID" />
              {receipt && (
                <>
                  <p>{decimal(BigInt(receipt.amount))} SOLC to</p>
                  <code>{receipt.recipient}</code>
                </>
              )}
              {receipt?.sourceSignature && (
                <>
                  <p>Source transaction</p>
                  <code>{receipt.sourceSignature}</code>
                </>
              )}
              {receipt?.destinationSignature && (
                <>
                  <p>Destination transaction</p>
                  <code>{receipt.destinationSignature}</code>
                </>
              )}
              {receipt && ['complete', 'failed'].includes(receipt.state) && (
                <button disabled={blocked || busy} onClick={() => finish(receipt)}>
                  {plan && index + 1 < amounts.length && receipt.state === 'complete'
                    ? 'Review next part'
                    : inline &&
                        receipt.state === 'complete' &&
                        receipt.direction === 'to-native' &&
                        receipt.recipient === owner
                      ? 'Return to fresh quote'
                      : 'Done'}
                </button>
              )}
            </div>
          ) : (
            <>
              {setup && !back && value === '0.01' && (
                <p>The minimum bridge transfer is 0.01 SOLC. This funds Classic fees in the same wallet. Any unused SOLC stays yours.</p>
              )}
              <div className="bridge-funds">
                <label htmlFor="solc-units">{ready ? 'Send' : 'Amount'}</label>
                {!plan && (
                  <div>
                    {owner && typeof balance === 'bigint' && (
                      <span>{back ? 'Classic' : 'Solana'} balance {decimal(balance)} SOLC</span>
                    )}
                    {!inline && (!owner || (typeof balance === 'bigint' && balance >= maximum)) && (
                      <button
                        type="button"
                        title={expanded ? 'Enter 100,000,000 SOLC' : 'Enter 10,000,000 SOLC'}
                        disabled={busy || blocked}
                        onClick={() => fillAmount(maximum)}
                      >
                        {expanded ? '100M' : '10M'}
                      </button>
                    )}
                    {owner &&
                      (typeof balance === 'bigint' ? (!launchTopUp &&
                        <button
                          type="button"
                          disabled={busy || blocked || !ready || !(expanded ? availableNow : max)}
                          onClick={() => fillAmount(expanded ? availableNow : max)}
                        >
                          Max
                        </button>
                      ) : balance === null ? (
                        <button type="button" onClick={refreshFunds}>
                          Retry balance
                        </button>
                      ) : (
                        <span>Checking balance…</span>
                      ))}
                  </div>
                )}
              </div>
              <div className="bridge-amount">
                <input
                  id="solc-units"
                  readOnly={launchTopUp}
                  aria-describedby={missing > 0n ? 'bridge-balance-help' : undefined}
                  disabled={busy || !!plan}
                  autoComplete="off"
                  value={value}
                  placeholder="0"
                  onChange={(e) => {
                    edit(e.currentTarget.value)
                    report('')
                  }}
                  inputMode="decimal"
                  maxLength={20}
                />
                <strong>SOLC</strong>
              </div>
              {changedTopUp ? (
                <p role="alert">Your launch quote changed. Close this window and review the updated amount.</p>
              ) : missing > 0n && typeof balance === 'bigint' ? (
                <div className="bridge-shortfall" id="bridge-balance-help">
                  <strong role="status">
                    You need {decimal(missing)} more SOLC on {back ? 'Classic' : 'Solana'}.
                  </strong>
                  {back ? (
                    <p>
                      Keep {decimal(feeReserve)} SOLC for fees and receipt rent.{' '}
                      {max > 0n ? 'Use Max to send ' + decimal(max) + ' SOLC.' : 'Top up this wallet on Classic first.'}
                    </p>
                  ) : (
                    <p>
                      {balance === 0n
                        ? 'Get SOLC in this wallet first. Keep some SOL for network fees.'
                        : 'Top up this Solana wallet and keep some SOL for network fees.'}
                    </p>
                  )}
                  <div>
                    {!back && <a href={'/markets?pump=' + SOLC_MINT_ADDRESS}>
                      Buy SOLC with SOL
                    </a>}
                    <button type="button" disabled={busy || blocked} onClick={refreshFunds}>Refresh balance</button>
                  </div>
                  {!inline && !back && (
                    <p>Already on Classic? <a href="/launchpad">Launch on Classic</a></p>
                  )}
                </div>
              ) : !plan && ready && back && max > 0n && max === total ? (
                <p>Reserved {decimal(feeReserve)} SOLC for fees and receipt rent. Unused SOLC stays in your wallet.</p>
              ) : null}
              {launchTopUp && ready && total > capacity && (
                <p role="alert">The bridge cannot cover this top-up yet. Wait for capacity or reduce the opening liquidity.</p>
              )}
              {ready && owner && !plan && !launchTopUp && total > capacity && availableNow > 0n && (
                <button
                  className="text"
                  type="button"
                  disabled={blocked || busy}
                  onClick={() => fillAmount(availableNow)}
                >
                  Use current capacity · {decimal(availableNow)} SOLC
                </button>
              )}
              <div className="bridge-quote">
                <span>{ready ? 'Receive' : 'Equivalent'}</span>
                <strong>
                  {decimal(total)} SOLC{!expanded && dollars(Number(total) / 1e6, usd)}
                </strong>
              </div>
              {total > maximum ? (
                <p role="alert">
                  {expanded ? 'Enter up to 100,000,000 SOLC.' : 'Enter up to 10,000,000 SOLC.'}
                </p>
              ) : (
                value && !n ? <p role="alert">Use a positive amount with up to six decimal places.</p> :
                  !back && total > 0n && total < 10000n && <p role="alert">Enter at least 0.01 SOLC.</p>
              )}
              {checked && expanded && plan && !ready && (
                <p role="alert">
                  A saved transfer needs the original inbound route. Keep the settled receipts.
                </p>
              )}
              {!ready ? (
                <div className="bridge-closed" role="status">
                  <svg
                    viewBox="0 0 24 24"
                    width="21"
                    height="21"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect x="5" y="10" width="14" height="11" rx="2" />
                    <path d="M8 10V7a4 4 0 1 1 8 0v3" />
                  </svg>
                  <div>
                    <strong>{notice.title}</strong>
                    <p>{notice.detail}</p>
                  </div>
                </div>
              ) : (
                <>
                  {inline && (
                    <p>
                      {back
                        ? 'Return available SOLC to your Solana account.'
                        : launchTopUp
                          ? 'This only tops up your Classic balance. Review the launch after the transfer completes.'
                          : 'This approval only transfers SOLC. The price can change. You approve the trade separately after finality.'}{' '}
                      One operator controls the bridge. Settlement can stop.
                    </p>
                  )}
                  {launchTopUp ? (
                    <p>Keep some SOL on Solana for network fees. You’ll receive SOLC at the same address on Classic.</p>
                  ) : <p>
                    {back ? 'Leave 0.005 SOLC per transfer for fees and receipt rent.' : 'Minimum 0.01 SOLC.'}{' '}
                    {expanded
                      ? 'Up to 20,000,000 SOLC per transfer and 100,000,000 SOLC per UTC day across all users. Current shared capacity ' +
                        decimal(capacity) +
                        ' SOLC.'
                      : 'Up to 10,000,000 SOLC in parts. Current capacity per part ' +
                        decimal(limit) +
                        ' SOLC.'}{' '}
                    Both networks use the same wallet address.
                  </p>}
                  {!launchTopUp && value && n > limit && (
                    <p role="alert">
                      Only {decimal(limit)} SOLC fits right now. Wait for capacity before approving.
                    </p>
                  )}
                  {owner ? (
                    <>
                      <p>
                        {back ? 'Return from Classic to Solana' : 'Lock on Solana and receive on Classic'}
                      </p>
                      <code>{owner}</code>
                      {local && !back && (
                        <p>
                          Use SOLC and SOL in this Classic wallet’s Solana address. To bridge from another
                          wallet, change account.
                        </p>
                      )}
                      {inline?.owner && inline.owner !== owner && (
                        <p role="alert">Wallet changed. Reopen your order.</p>
                      )}
                      <button className="text" disabled={busy} onClick={open}>
                        Change account
                      </button>
                      <button className="primary" disabled={busy || !valid} onClick={send}>
                        {busy
                          ? 'Waiting for wallet…'
                          : amounts.length > 1
                            ? 'Review ' + decimal(n) + ' SOLC in wallet'
                            : 'Review in wallet'}
                      </button>
                    </>
                  ) : (
                    <button className="primary" onClick={open} disabled={busy}>
                      <Icon name="wallet" />
                      Connect wallet
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {error && (
            <p className="bridge-error" role="alert">
              {error}
            </p>
          )}
        </div>
        {!inline && (
          <div className="bridge-mint">
            <small>Official mint on Solana</small>
            <code>{SOLC_MINT_ADDRESS}</code>
            <Copy value={SOLC_MINT_ADDRESS} label="Copy address" />{' '}
            <a
              href={'https://solscan.io/token/' + SOLC_MINT_ADDRESS}
              target="_blank"
              rel="noopener noreferrer"
            >
              Solscan
            </a>
          </div>
        )}
      </div>
    </section>
  )
}
