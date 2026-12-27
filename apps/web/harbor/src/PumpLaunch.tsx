import { useState, useEffect, useRef } from 'react'
import { Buffer } from 'buffer'
import { Keypair, Transaction, VersionedTransaction } from '@solana/web3.js'
import { type Head, amount, fmt, signatureText } from '../../../../packages/chain/src/classic-market'
import {
  type PumpOrder,
  pumpCreate,
  pumpBuy,
  pinUri,
  percentBps,
  pct,
  allocation,
  minFee,
  maxFee,
  maxAllocation,
} from '../../../../packages/chain/src/solc-pump'
import { SOLANA_MAINNET, SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
import { request, Rejected } from './market-client'
import { useClassic } from './WalletSession'
import { buildFunded, signPart } from '../../../../packages/launch-tools/funded'
import { saveLogo } from './coin-logo'
import { Modal, Copy } from './ui'
import { figure, dollars } from './valuation'
export const pumpKey = 'classic.pump.pending.v1'
const openCoin = (mint: string) => 'https://pump.fun/coin/' + encodeURIComponent(mint)
const solscan = (id: string) => 'https://solscan.io/tx/' + encodeURIComponent(id)
type Pending = { signature: string; mint: string; at: number }
type Review = {
  intent: PumpOrder
  head: Head
  cost: number
  fee: number
  rent: number
  fdv: string
  at: number
  protocolBps?: number
  exchange?: number
  solc?: string
  poolTokens?: string
  pair: Keypair
}
function saved(): Pending | undefined {
  const raw = localStorage.getItem(pumpKey)
  if (!raw) return
  const r = JSON.parse(raw)
  if (
    !/^[1-9A-HJ-NP-Za-km-z]{80,88}$/.test(r?.signature) ||
    !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r?.mint) ||
    !Number.isFinite(r?.at)
  )
    throw Error('Check your saved launch receipt.')
  return r
}
const lamports = (v: number) => fmt(BigInt(v)) + ' SOL'
const txt = (e: unknown) => (e instanceof Error ? e.message : 'Request unavailable.')
export function PumpLaunch({
  name,
  symbol,
  creatorShare,
  creatorRate,
  logo,
  disabled,
  usd,
  work,
  clear,
}: {
  name: string
  symbol: string
  creatorShare: string
  creatorRate: string
  logo: string
  disabled: boolean
  usd?: number
  work: (msg: string) => void
  clear: () => void
}) {
  const { active: owner, local, open, choice, authorize } = useClassic()
  const [busy, set] = useState(''),
    [error, fail] = useState(''),
    [review, show] = useState<Review>()
  const [pending, track] = useState<Pending | undefined>(() => {
    try {
      return saved()
    } catch {
      return undefined
    }
  })
  const [result, done] = useState<Pending>(),
    [unknown, check] = useState(false)
  const lock = useRef(false),
    scope = useRef(0)
  const allocationBps = percentBps(creatorShare),
    creatorFeeBps = percentBps(creatorRate)
  const [poolSize, setPoolSize] = useState('')
  const planned = poolSize.trim() ? amount(poolSize, 6) : 0n
  const problem =
    poolSize.trim() && (!allocationBps || planned < 100000n || planned > 999999990000n)
      ? 'Choose a creator buy and between 0.1 and 999,999.99 SOLC for Classic. Clear the amount for a Solana launch.'
      : allocationBps < 0 || allocationBps > maxAllocation
        ? 'Choose 0% to 79.30% of the supply, with up to two decimal places.'
        : creatorFeeBps < minFee || creatorFeeBps > maxFee
          ? 'Choose a creator fee from 0.30% to 1.00%, with up to two decimal places.'
          : !name.trim() || !symbol
            ? 'Enter a name and ticker.'
            : !logo
              ? 'Upload a logo for Pump.fun.'
              : undefined
  useEffect(() => {
    show(undefined)
    return () => {
      scope.current++
    }
  }, [owner, creatorRate, creatorShare, name, symbol, logo, poolSize])
  useEffect(() => {
    if (!pending) return
    let active = true,
      timer: number
    const r = pending
    async function refresh() {
      try {
        const state = await request('pump-receipt', { id: r.signature })
        if (!active) return
        if (state.signature !== r.signature || state.mint !== r.mint) throw Error()
        if (['finalized', 'failed', 'expired'].includes(state.state)) {
          if (saved()?.signature === r.signature) localStorage.removeItem(pumpKey)
          track(undefined)
          if (state.state === 'finalized') {
            done(r)
            clear()
            fail('')
          } else
            fail(
              state.state === 'failed'
                ? 'Launch failed on Solana. Network fees may apply.'
                : 'Receipt expired. Check Solscan before retrying.',
            )
          return
        }
        check(false)
      } catch {
        if (active) check(true)
      }
      if (active) timer = window.setTimeout(refresh, 4000)
    }
    void refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [pending])
  function start(msg: string) {
    set(msg)
    work(msg)
  }
  async function prepare() {
    if (lock.current || disabled || pending || problem || !owner) return
    lock.current = true
    const stamp = scope.current
    start('Checking logo…')
    fail('')
    try {
      if (saved()) {
        track(saved())
        return
      }
      const pair = Keypair.generate(),
        mint = pair.publicKey.toBase58()
      const { imageHash, metadataCid } = await saveLogo(name.trim(), symbol, logo)
      if (stamp !== scope.current) return
      start('Simulating on Solana…')
      const at = Date.now(),
        intent: PumpOrder = {
          owner,
          mint,
          name: name.trim(),
          symbol,
          imageHash,
          metadataCid,
          allocationBps,
          creatorFeeBps,
          paySol: !!allocationBps,
          ...(planned ? { poolSolc: String(planned) } : {}),
        }
      const {
        genesis,
        quote,
        head,
        fee,
        rent,
        total,
        fdv,
        creatorFeeBps: rate,
        maxSolc,
        solc,
        tokens,
        protocolBps,
        fund,
        exchange,
        poolTokens,
        poolSolc,
      } = await request('pump-review', { intent })
      if (stamp !== scope.current) return
      if (
        rate !== creatorFeeBps ||
        genesis !== SOLANA_MAINNET ||
        quote !== SOLC_MINT_ADDRESS ||
        ![fee, rent, total].every(Number.isSafeInteger) ||
        fee <= 0 ||
        rent <= 0 ||
        total !== fee + rent ||
        total > 20000000 ||
        !/^\d{1,20}$/.test(fdv)
      )
        throw Error('Launch estimate unavailable.')
      if (allocationBps) {
        if (
          typeof maxSolc !== 'string' ||
          !/^[1-9]\d{0,19}$/.test(maxSolc) ||
          !/^[1-9]\d{0,19}$/.test(solc) ||
          BigInt(solc) > BigInt(maxSolc) ||
          tokens !== String(allocation(allocationBps)) ||
          !Number.isInteger(protocolBps) ||
          protocolBps < 0 ||
          protocolBps > 10000
        )
          throw Error('Invalid first buy quote.')
        intent.maxSolc = maxSolc
        if (fund) {
          if (
            !Number.isSafeInteger(exchange) ||
            exchange <= 0 ||
            exchange > fund.maxLamports ||
            !Number.isSafeInteger(fund.maxLamports + total + fund.wrapRent)
          )
            throw Error('Invalid SOL quote.')
          intent.fund = { units: fund.units, maxLamports: fund.maxLamports, wrapRent: fund.wrapRent }
          buildFunded(intent, head)
        } else pumpBuy(intent, head)
      } else {
        if (maxSolc !== undefined) throw Error('Unexpected purchase.')
        pumpCreate(intent, head)
      }
      if (
        intent.poolSolc !== poolSolc ||
        (planned && (!/^[1-9]\d*$/.test(poolTokens) || BigInt(poolTokens) > allocation(allocationBps)))
      )
        throw Error('Classic liquidity quote changed.')
      show({ intent, head, fee, rent, cost: total, fdv, at, pair, protocolBps, exchange, solc, poolTokens })
    } catch (e) {
      fail(txt(e))
    } finally {
      lock.current = false
      start('')
    }
  }
  async function submit() {
    if (!review || pending || lock.current || owner !== review.intent.owner) return
    lock.current = true
    start('Waiting for wallet…')
    const stamp = scope.current
    const { intent, head, at, pair, cost } = review
    let receipt: Pending | undefined
    const guard = () => {
      if (
        stamp !== scope.current ||
        saved() ||
        Date.now() - at > 45000 ||
        (!local &&
          !choice?.wallet.accounts.some((a) => a.address === owner && a.chains.includes('solana:mainnet')))
      )
        throw Error('Account or launch changed. Review it again.')
    }
    try {
      guard()
      const buy = intent.allocationBps ? pumpBuy(intent, head).wire : undefined
      const tx = buy ? undefined : pumpCreate(intent, head)
      if (buy) buy.sign([pair])
      else tx!.partialSign(pair)
      const message = Buffer.from(buy ? buy.message.serialize() : tx!.serializeMessage())
      const bundle = intent.fund ? buildFunded(intent, head) : undefined
      const bytes = bundle
        ? await signPart(bundle, bundle.wire, 1, pair.secretKey)
        : buy
          ? buy.serialize()
          : new Uint8Array(tx!.serialize({ requireAllSignatures: false }))
      let signed: Uint8Array
      if (local)
        signed = await authorize(
          'Create on Pump.fun',
          'Solana mainnet · ' +
            intent.name +
            ' (' +
            intent.symbol +
            ') / SOLC · ' +
            lamports(cost) +
            ' rent and fees · Creator fee ' +
            pct(intent.creatorFeeBps!) +
            (buy
              ? ' · Buy ' + pct(intent.allocationBps!) + ' for up to ' + fmt(intent.maxSolc!, 6) + ' SOLC'
              : ' · No creator buy') +
            (intent.fund
              ? ' · Buy ' +
                fmt(intent.fund.units, 6) +
                ' SOLC with up to ' +
                lamports(intent.fund.maxLamports) +
                ' · Total up to ' +
                lamports(cost + intent.fund.maxLamports)
              : '') +
            (intent.poolSolc
              ? ' · Includes ' +
                fmt(intent.poolSolc, 6) +
                ' SOLC plus 0.01 SOLC for fees in your Solana wallet. Pool funding is separate.'
              : '') +
            ' · Mint ' +
            intent.mint,
          bytes,
          buy ? { intent, head } : undefined,
        )
      else {
        const signer = choice!.wallet.features['solana:signTransaction'] as {
          signTransaction: (i: unknown) => Promise<Array<{ signedTransaction: Uint8Array }>>
        }
        const versions = (signer as { supportedTransactionVersions?: readonly (number | string)[] })
          .supportedTransactionVersions
        if (bundle && versions && !versions.includes(1))
          throw Error(
            'This wallet cannot sign Solana v1. Use the Classic wallet or a v1 wallet for SOL funding. Nothing was sent.',
          )
        const [answer] = await signer.signTransaction({
          account: choice!.account,
          chain: 'solana:mainnet',
          transaction: bytes,
        })
        if (!answer) throw Error('Signature cancelled.')
        signed = answer.signedTransaction
      }
      guard()
      let wire: string, signature: string
      if (bundle) {
        const checked = await signPart(bundle, signed, 1, pair.secretKey)
        const userSig = checked.slice(bundle.message.length, bundle.message.length + 64)
        if (!userSig.some(Boolean)) throw Error('Missing wallet signature.')
        wire = Buffer.from(checked).toString('base64')
        signature = signatureText(userSig)
      } else if (buy) {
        const authorized = VersionedTransaction.deserialize(signed)
        if (
          !message.equals(Buffer.from(authorized.message.serialize())) ||
          !authorized.signatures[0]?.some(Boolean)
        )
          throw Error('Launch changed. Nothing sent.')
        authorized.sign([pair])
        wire = Buffer.from(authorized.serialize()).toString('base64')
        signature = signatureText(authorized.signatures[0]!)
      } else {
        const authorized = Transaction.from(signed)
        if (!message.equals(authorized.serializeMessage())) throw Error('Launch changed. Nothing sent.')
        authorized.partialSign(pair)
        if (!authorized.verifySignatures() || !authorized.signature) throw Error('Incomplete signature.')
        wire = authorized.serialize().toString('base64')
        signature = signatureText(authorized.signature)
      }
      const r = { signature, mint: intent.mint, at: Date.now() }
      localStorage.setItem(pumpKey, JSON.stringify(r))
      receipt = r
      start('Submitting…')
      const answer = await request('pump-send', { intent, head, limit: cost, signed: wire })
      if (answer.signature !== r.signature) throw Error()
      track(r)
    } catch (e) {
      if (receipt && !(e instanceof Rejected)) track(receipt)
      else {
        if (receipt && saved()?.signature === receipt.signature) localStorage.removeItem(pumpKey)
        fail(txt(e))
      }
    } finally {
      lock.current = false
      start('')
      show(undefined)
    }
  }
  if (result)
    return (
      <div className="mk-note">
        <strong>Finalized on Solana</strong>
        <code>{result.mint}</code>
        <Copy value={result.mint} />{' '}
        <a href={openCoin(result.mint)} target="_blank" rel="noopener noreferrer">
          Open on Pump.fun
        </a>{' '}
        ·{' '}
        <a href={solscan(result.signature)} target="_blank" rel="noopener noreferrer">
          Receipt
        </a>
        <a href={'/launchpad?venue=pump&pool=' + result.mint + (planned ? '&solc=' + fmt(planned, 6) : '')}>
          Review Classic liquidity
        </a>
        <button className="text" onClick={() => done(undefined)}>
          Dismiss
        </button>
      </div>
    )
  if (pending)
    return (
      <div className="mk-note" role="status">
        <strong>{unknown ? 'Check Solana before retrying' : 'Waiting for Solana finality'}</strong>
        <p>Keep this receipt. Do not launch a second time.</p>
        <a href={solscan(pending.signature)} target="_blank" rel="noopener noreferrer">
          Check on Solscan
        </a>
        {unknown && Date.now() - pending.at > 180000 && (
          <button
            className="text"
            onClick={() => {
              if (saved()?.signature === pending.signature) localStorage.removeItem(pumpKey)
              track(undefined)
            }}
          >
            I checked the receipt. Clear this notice
          </button>
        )}
      </div>
    )
  return (
    <>
      {allocationBps > 0 && (
        <div className="pair-input">
          <label>
            Extra SOLC for Classic liquidity
            <input
              disabled={disabled}
              inputMode="decimal"
              autoComplete="off"
              value={poolSize}
              onChange={(e) => setPoolSize(e.target.value.replace(',', '.'))}
              placeholder="Optional amount in SOLC"
            />
          </label>
          <small>
            {planned
              ? figure(Number(planned) / 1e6) + ' SOLC' + dollars(Number(planned) / 1e6, usd) + ' · '
              : ''}
            The launch buys any SOLC shortfall, including 0.01 SOLC for Classic rent and fees. The SOLC stays in
            your wallet. The Classic pool requires a separate escrow and creator approval. This launch opens
            trading on Solana only.
          </small>
        </div>
      )}
      <dl className="mk-rows">
        <div>
          <dt>First buy</dt>
          <dd>
            {allocationBps === 0
              ? 'None'
              : allocationBps > 0 && allocationBps <= maxAllocation
                ? pct(allocationBps) + ' · SOLC or SOL'
                : 'Check allocation'}
          </dd>
        </div>
        <div>
          <dt>Account rent and network fee</dt>
          <dd>Quoted in SOL on review</dd>
        </div>
      </dl>
      {error && (
        <p className="mk-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="primary mk-send"
        disabled={disabled || !!(owner && problem)}
        onClick={() => (owner ? void prepare() : open())}
      >
        {busy || (!owner ? 'Connect wallet' : 'Review Pump launch')}
      </button>
      {problem &&
        (owner ||
          allocationBps < 0 ||
          allocationBps > maxAllocation ||
          creatorFeeBps < minFee ||
          creatorFeeBps > maxFee) && <p>{problem}</p>}
      {review && (
        <Modal
          title={'Launch ' + review.intent.symbol + ' on Pump.fun'}
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <p>Solana mainnet · {review.intent.name} / SOLC</p>
          <p>
            One billion coins on Pump.fun. Trading opens on Solana. The creator wallet receives the creator
            fees.
          </p>
          <dl className="mk-rows">
            <div>
              <dt>Creator fee</dt>
              <dd>{pct(review.intent.creatorFeeBps!)}</dd>
            </div>
            <div>
              <dt>Creator allocation</dt>
              <dd>
                {pct(review.intent.allocationBps!)} ·{' '}
                {figure(Number(allocation(review.intent.allocationBps)) / 1e6)} {review.intent.symbol}
              </dd>
            </div>
            {review.intent.maxSolc && (
              <>
                <div>
                  <dt>Pump protocol fee</dt>
                  <dd>{pct(review.protocolBps!)}</dd>
                </div>
                {review.solc && review.solc !== review.intent.maxSolc && (
                  <div>
                    <dt>Quoted first buy</dt>
                    <dd>{fmt(review.solc, 6)} SOLC</dd>
                  </div>
                )}
                <div>
                  <dt>Max first buy, fees included</dt>
                  <dd>
                    {fmt(review.intent.maxSolc, 6)} SOLC{dollars(Number(review.intent.maxSolc) / 1e6, usd)}
                  </dd>
                </div>
              </>
            )}
            {review.intent.fund && (
              <>
                <div>
                  <dt>Buy on PumpSwap</dt>
                  <dd>{fmt(review.intent.fund.units, 6)} SOLC</dd>
                </div>
                <div>
                  <dt>Estimated swap</dt>
                  <dd>{lamports(review.exchange!)}</dd>
                </div>
                <div>
                  <dt>Maximum SOL for swap</dt>
                  <dd>{lamports(review.intent.fund.maxLamports)}</dd>
                </div>
                <div>
                  <dt>Temporary rent, returned</dt>
                  <dd>{lamports(review.intent.fund.wrapRent)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Estimated opening FDV</dt>
              <dd>
                {figure(Number(review.fdv) / 1e6)} SOLC{dollars(Number(review.fdv) / 1e6, usd)}
              </dd>
            </div>
            <div>
              <dt>Account rent</dt>
              <dd>{lamports(review.rent)}</dd>
            </div>
            <div>
              <dt>Network fee</dt>
              <dd>{lamports(review.fee)}</dd>
            </div>
            <div>
              <dt>{review.intent.fund ? 'Maximum total SOL cost' : 'Estimated SOL cost'}</dt>
              <dd>{lamports(review.cost + (review.intent.fund?.maxLamports ?? 0))}</dd>
            </div>
          </dl>
          {review.intent.poolSolc && (
            <p>
              <strong>Classic funding estimate</strong>
              <br />
              {figure(Number(review.intent.poolSolc) / 1e6)} SOLC
              {dollars(Number(review.intent.poolSolc) / 1e6, usd)} paired with about{' '}
              {figure(Number(review.poolTokens) / 1e6)} {symbol} from the first buy. Both remain in your wallet,
              alongside 0.01 SOLC for Classic rent and fees. This signature opens trading on Solana only.
              Classic needs a separate bridge and pool signature after activation.
            </p>
          )}
          {review.intent.fund && (
            <p>
              This transaction uses your SOLC first and buys the shortfall with SOL. It includes a small buffer
              for price changes. Unused SOLC stays in your wallet. The purchase and launch succeed or fail
              together.
            </p>
          )}
          {review.intent.metadataCid && (
            <p>
              <a target="_blank" rel="noopener noreferrer" href={pinUri(review.intent.metadataCid)}>
                View IPFS metadata
              </a>
            </p>
          )}
          <small>Creator</small>
          <code>{review.intent.owner}</code>
          <small>New mint</small>
          <code>{review.intent.mint}</code>
          <small>SOLC on Solana</small>
          <code>{SOLC_MINT_ADDRESS}</code>
          <p>
            {review.intent.maxSolc
              ? 'Your wallet buys these tokens in the launch transaction. If the SOLC cost rises above the maximum, the launch fails. Network fees may still apply.'
              : 'No first buy. Opening price may change before confirmation.'}
          </p>
          <button className="primary mk-send" disabled={!!busy} onClick={submit}>
            {busy || (local ? 'Unlock to sign' : 'Sign in wallet')}
          </button>
        </Modal>
      )}
    </>
  )
}
export { PumpList } from './PumpMarkets'
