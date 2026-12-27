import { useEffect, useState } from 'react'
import { solTrade } from '../../../../packages/chain/src/sol-pair'
import { sellsSolc } from './sol-pair-funding'
import { PairDesk } from './PairDesk'
import { labels, readPublicPool, show, toRaw, type PublicPool } from './sol-pair-wallet'
import type { PairRelease } from './sol-pair-release'

export function canTrade(s: PublicPool) {
  return !!s.market && !s.closed && s.mode !== 'paused' && !(s.classicFlags & 4) &&
    (s.mode !== 'public' || s.workerReady === true)
}
export function canReturn(s: PublicPool) {
  return s.mode !== 'paused' && !(s.classicFlags & 1) && !(s.solanaFlags & 2) &&
    BigInt(s.returnCapacity) > 0n
}
export function TransferNotice({ state: s }: { state: PublicPool }) {
  const unavailable = (s.solanaFlags & 1) || (s.classicFlags & 2)
  const returns = (s.classicFlags & 1) || (s.solanaFlags & 2)
  if (s.closed || s.mode === 'paused' || (canTrade(s) && !unavailable && !returns)) return null
  return <div className="pair-transfer" role="status">
    {!canTrade(s) && <strong>{s.classicFlags & 4 ? 'Swaps are paused.' : 'Swaps are waiting for relay verification.'}</strong>}
    {!!unavailable && <p>New SOL deposits are paused.</p>}
    {!!returns && <p>Returns to Solana are currently unavailable.</p>}
  </div>
}
export type Draft = {bridge?:'lock'|'return';buy:boolean;amount:string;bps:number}
export function SwapAmount({state,buy,amount,enter,bps,slip,maxSolc}:{maxSolc?:bigint;state:PublicPool;buy:boolean;amount:string;enter:(value:string)=>void;bps:number;slip:(value:number)=>void}) {
  const input=buy?'SOLC':'SOL'
  let quote
  try {
    if(state.market && amount && canTrade(state))quote=solTrade(BigInt(state.market.native),BigInt(state.market.tokens),BigInt(toRaw(amount)),buy,bps)
  } catch { /* no preview for invalid input */ }
  const output=buy?'backed SOL':'SOLC'
  return <>
    <div className="ps-pay">
      <div className="ps-caption"><label htmlFor="sc-size">You pay</label>
        {buy && maxSolc !== undefined && maxSolc > 0n &&
          <button type="button" className="text" onClick={()=>enter(show(String(maxSolc)).replaceAll(',',''))}>Max</button>}
        {!buy && 'held' in state && typeof state.held==='string' && state.held!=='0' &&
          <button type="button" className="text" onClick={()=>enter(show(String(state.held)).replaceAll(',',''))}>Max</button>}
      </div>
      <div className="ps-size"><input id="sc-size" aria-label={'Amount ('+input+')'} inputMode="decimal" autoComplete="off" maxLength={21} placeholder="0.00"
       value={amount} onChange={e=>enter(e.target.value.trim().replace(',','.'))}/><b>{input}</b></div>
    </div>
    <div className="ps-output" aria-live="polite">
      <small>Estimated receive</small>
      <div className="ps-size"><output>{quote?show(String(quote.received)):'0.00'}</output><b>{output}</b></div>
    </div>
    {amount&&!quote&&<small role="status">Enter an amount large enough to cover the fee and minimum output.</small>}
    <div className="ps-slip"><span>Slippage</span>
      <div role="group" aria-label="Maximum slippage">{[50,100].map(n=><button key={n} aria-pressed={n===bps} onClick={()=>slip(n)}>{n/100}%</button>)}</div>
    </div>
    {quote&&<dl className="mk-rows pair-quote">
      <div><dt>Minimum receive</dt><dd>{show(String(quote.minimum))} {output}</dd></div>
      <div><dt>Pool fee included</dt><dd>{show(String(quote.fee))} {buy?'SOLC':'backed SOL'}</dd></div>
    </dl>}
  </>
}
export function PairOverview({ release, connect }: { release: PairRelease; connect: (draft:Draft) => void }) {
  const [state, setState] = useState<PublicPool>()
  const [buy, setBuy] = useState(sellsSolc)
  const [amount, setAmount] = useState('')
  const [bps, setBps] = useState(50)
  const [error, setError] = useState(false)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true, busy = false
    async function load() {
      if (busy || !live || document.hidden) return
      busy = true
      try {
        const s = await readPublicPool(release)
        if (live) { setState(s); setError(false) }
      } catch {
        if (live) { setState(undefined); setError(true) }
      } finally { busy = false }
    }
    void load()
    const timer = window.setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => {
      live = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [release, revision])
  const market = state?.market
  const inbound = state && state.mode === 'public' && !state.closed && !!market && state.workerReady &&
    !(state.solanaFlags & 1) && !(state.classicFlags & 2) && BigInt(state.lockCapacity) > 0n
  const outbound = state && canReturn(state)
  return (
    <PairDesk state={state} enabled>
      <section>
        {state && canTrade(state) ? (
          <div className="dp-ticket">
            <div className="mk-switch" role="group" aria-label="Choose action">
              {[false, true].map((side) => (
                <button key={String(side)} aria-pressed={side === buy} onClick={() => { setBuy(side); setAmount('') }}>
                  {labels[side ? 'buy' : 'sell']}
                </button>
              ))}
            </div>
            <SwapAmount state={state} buy={buy} amount={amount} enter={setAmount} bps={bps} slip={setBps}/>
            <button className="primary" onClick={()=>connect({buy,amount,bps})}>Connect to trade</button>
            <small className="ps-note">{buy ? 'Receive SOL on Classic. Return it to Solana separately.' : 'Pay with SOL on Classic. Bridge SOL first if needed.'} The 1% pool fee is included.</small>
            <TransferNotice state={state} />
          </div>
        ) : state ? (
          <h2>{state.closed ? 'Trading closed' : state.mode === 'paused' || (state.classicFlags & 4) ? 'Trading paused' : 'Waiting for the relay'}</h2>
        ) : error ? (
          <p role="alert">Pool balances could not be verified. Trading is unavailable.</p>
        ) : <p role="status">Checking reserves on both networks…</p>}
      </section>
      <section>
        <div id="bridge-sol" tabIndex={-1} className="sc-bridge">
          <h2>Bridge SOL</h2>
          <p>Move SOL between Solana and Classic. Your wallet needs a little SOLC on Classic for fees.</p>
          {inbound && <button onClick={()=>connect({bridge:'lock',buy:true,amount:'',bps:50})}>Connect to bridge SOL</button>}
          {outbound && <button onClick={()=>connect({bridge:'return',buy:true,amount:'',bps:50})}>Connect to return SOL</button>}
          {!inbound && !outbound && <p role="status">{state || error ? 'SOL transfers are currently unavailable.' : 'Checking SOL transfers…'}</p>}
        </div>
        <h2>Pool reserves</h2>
        {market && <dl className="mk-rows">
          <div><dt>Native SOLC</dt><dd>{show(market.native)} SOLC</dd></div>
          <div><dt>Backed SOL</dt><dd>{show(market.tokens)} SOL</dd></div>
        </dl>}
        {state && !canTrade(state) && <TransferNotice state={state} />}
        {(state || error) && <button onClick={() => { setState(undefined); setError(false); refresh(n => n + 1) }}>Refresh pool</button>}
        <p>Backed SOL trades on Classic. To receive native SOL on Solana, return it through the bridge. A single operator controls settlement.</p>
      </section>
    </PairDesk>
  )
}
