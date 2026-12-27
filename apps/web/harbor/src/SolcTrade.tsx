import { useEffect, useRef, useState } from 'react'
import { Transaction } from '@solana/web3.js'
import { amount, fmt, signatureText, type Head } from '../../../../packages/chain/src/classic-market'
import { solcOrder, type Trade } from '../../../../packages/chain/src/solc-swap'
import { swapMin } from '../../../../packages/chain/src/pump-swap'
import { SOLANA_MAINNET, SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
import { useClassic } from './WalletSession'
import { shortAddress } from './api'
import { request, Rejected } from './market-client'
import './PumpSwap.css'

type Balances = { sol: string; solc: string; mint: string; genesis: string; owner: string }
type Quote = Trade & Balances & {
  head: Head; bps: number; expected: string; fee: number; rent: number; issuedAt: number
}
type Receipt = { signature: string; height: number }
const expiry = 30000
const valid = (value:string) => typeof value === 'string' && /^(0|[1-9]\d{0,19})$/.test(value) && BigInt(value) <= 0xffffffffffffffffn
function stored(slot:string):Receipt|undefined {
  const raw = localStorage.getItem(slot)
  if (!raw) return
  const r = JSON.parse(raw)
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r.signature) || !Number.isSafeInteger(r.height) || r.height < 1)
    throw Error('Check your last receipt before continuing.')
  return r
}
async function api(input:unknown) {
  const response = await fetch('/api/solc-swap', {
    method:'POST', body:JSON.stringify(input), credentials:'omit', redirect:'error',
    headers:{'content-type':'application/json'}, signal:AbortSignal.timeout(19500),
  })
  const data = await response.json()
  if (!response.ok) {
    const message = data.message || 'Price unavailable. Try again.'
    if (data.submitted === false) throw new Rejected(message)
    throw Error(message)
  }
  return data
}
function asset(symbol:string) {
  return <b>{symbol === 'SOLC' && <img src="/solc-token.png" alt="" />}{symbol}</b>
}
export function SolcTrade() {
  const {active, local} = useClassic()
  return <Ticket key={String(local)+active} />
}
function Ticket() {
  const {active: owner, local, authorize, choice, open} = useClassic()
  const slot = 'classic.solc-swap.v1.' + owner
  const [side, select] = useState<Trade['side']>(()=>new URLSearchParams(location.search).get('side')==='sell'?'sell':'buy')
  const buy = side === 'buy', pay = buy ? 'SOL' : 'SOLC', receive = buy ? 'SOLC' : 'SOL'
  const decimals = buy ? 9 : 6, outDecimals = buy ? 6 : 9
  const [raw, fill] = useState(''), [bps, slip] = useState(50), [tick, bump] = useState(0)
  const [balance, setBalance] = useState<Balances>(), [quote, setQuote] = useState<Quote>()
  const [busy, work] = useState(''), [reading, load] = useState(false), [error, fail] = useState('')
  const [pending, track] = useState<Receipt>(), [done, finish] = useState<{label:string;signature:string}>()
  const alive=useRef(true), locked=useRef(false)
  const disabled=!!busy||!!pending, units=amount(raw,decimals)
  const invalid=raw && !units ? 'Enter a positive amount with up to '+decimals+' decimals.' : ''
  const held=balance && (buy?balance.sol:balance.solc)
  const keep=buy? 12000000n : 0n
  const max=held && BigInt(held)>keep ? BigInt(held)-keep : 0n
  function edit(v:string){
    fill(v); fail(''); finish(undefined); setQuote(undefined)
  }
  function refresh(){
    setQuote(undefined); fail(''); bump(n=>n+1)
  }
  useEffect(()=>{
    alive.current=true
    const sync=()=>{
      try { track(stored(slot)) } catch { fail('Enable receipt storage before trading.') }
    }
    if(owner)sync()
    window.addEventListener('storage',sync)
    return ()=>{alive.current=false;window.removeEventListener('storage',sync)}
  },[owner,slot])
  useEffect(()=>{
    if(!pending)return
    const receipt=pending
    let stopped=false, timer:number
    async function poll(){
      try {
        const r=await request('pump-swap-status',{signature:receipt.signature})
        if(stopped)return
        if(r.signature!==receipt.signature||!Number.isSafeInteger(r.height))throw Error()
        const label=r.state==='finalized'?'Finalized on Solana':r.state==='failed'?'Swap failed. Network fees may apply.':
          r.state==='pending' && r.height>receipt.height+32?'Unconfirmed at expiry. Check Solscan before retrying.':''
        if(label){
          if(stored(slot)?.signature===receipt.signature)localStorage.removeItem(slot)
          track(undefined);finish({signature:receipt.signature,label});fill('');refresh();return
        }
      } catch { /* An uncertain submission must not trigger a second order. */ }
      if(!stopped)timer=window.setTimeout(poll,3200)
    }
    void poll()
    return ()=>{stopped=true;clearTimeout(timer)}
  },[pending,slot])
  useEffect(()=>{
    if (!owner||disabled||invalid)return
    let stopped=false, expiryTimer:number
    async function read(){
      load(true)
      const start=Date.now()
      try {
        const data:Quote=await api({action:'review',owner,...(units?{side,amount:String(units),bps}:{})})
        if(stopped)return
        if(data.owner!==owner||data.genesis!==SOLANA_MAINNET||data.mint!==SOLC_MINT_ADDRESS||!valid(data.sol)||!valid(data.solc))
          throw Error('Could not verify the SOLC market.')
        setBalance(data)
        if(!units)return
        if(data.side!==side||data.bps!==bps||data.amount!==String(units)||!valid(data.expected)||data.expected==='0'||
            data.minimum!==String(swapMin(BigInt(data.expected),bps))||
            ![data.fee,data.rent,data.issuedAt].every(Number.isSafeInteger)||data.fee<=0||data.rent<0||
            data.fee+data.rent>10000000||data.issuedAt>start+15000||Date.now()-data.issuedAt>=expiry||
            BigInt(data.sol)<BigInt(data.rent+data.fee+data.wrapRent)+(buy?units:0n)||(!buy&&BigInt(data.solc)<units))
          throw Error('Quote unavailable or expired. Refresh the price.')
        solcOrder(data,data.head)
        setQuote(data)
        expiryTimer=window.setTimeout(()=>{setQuote(undefined);fail('Quote expired. Refresh the price.')},
          Math.max(1,Math.min(data.issuedAt,start)+expiry-Date.now()))
      }catch(e){if(!stopped)fail(e instanceof Error?e.message:'Unable to read the pool.')}
      finally{if(!stopped)load(false)}
    }
    const timer=window.setTimeout(read,units?350:60)
    return ()=>{stopped=true;clearTimeout(timer);clearTimeout(expiryTimer);load(false)}
  },[owner,raw,side,bps,disabled,invalid,tick,units,buy])
  async function submit(){
    if(!owner||locked.current||disabled||!quote||quote.amount!==String(units)||quote.side!==side||bps!==quote.bps)return
    const q=quote, wallet=owner
    const trade:Trade={owner,side,amount:String(units),minimum:q.minimum,wrapRent:q.wrapRent}
    const guard=()=>{
      if(!alive.current||document.hidden||stored(slot)||Date.now()-q.issuedAt>=expiry||
        (!local&&(!choice||choice.account.address!==wallet||!choice.wallet.accounts.some(
          a=>a.address===wallet&&a.chains.includes('solana:mainnet')))))
        throw Error('Wallet changed or quote expired. Review again.')
    }
    locked.current=true; work('Waiting for signature…');fail('');finish(undefined)
    let receipt:Receipt|undefined
    try {
      guard()
      const {tx}=solcOrder(trade,q.head), expected=tx.serializeMessage()
      const bytes=new Uint8Array(tx.serialize({requireAllSignatures:false}))
      let signed:Uint8Array
      if(local){
        signed=await authorize(buy?'Buy SOLC':'Sell SOLC',
          'Solana mainnet · Pay up to '+fmt(units,decimals)+' '+pay+' · Minimum '+fmt(q.minimum,outDecimals)+' '+receive+
          ' · Fee and account rent '+fmt(String(q.fee+q.rent))+' SOL · Temporary rent '+fmt(String(q.wrapRent))+
          ' SOL returned in this transaction · Mint '+SOLC_MINT_ADDRESS,
          bytes,{solcTrade:trade,head:q.head})
      }else{
        const signer=choice!.wallet.features['solana:signTransaction'] as {
          signTransaction:(i:unknown)=>Promise<{signedTransaction:Uint8Array}[]>
        }
        const [answer]=await signer.signTransaction({account:choice!.account,chain:'solana:mainnet',transaction:bytes})
        if(!answer)throw Error('Signing cancelled.')
        signed=answer.signedTransaction
      }
      guard()
      const authorized=Transaction.from(signed)
      if(!expected.equals(authorized.serializeMessage())||!authorized.signature||!authorized.verifySignatures())
        throw Error('Signature or order changed. Nothing submitted.')
      const signature=signatureText(authorized.signature)
      const record={signature,height:q.head.lastValidBlockHeight}
      localStorage.setItem(slot,JSON.stringify(record))
      receipt=record;work('Submitting…')
      const result=await api({action:'send',quote:q,signed:authorized.serialize().toString('base64')})
      if(result.signature!==signature)throw Error()
      track(record)
    }catch(e){
      if(receipt&&!(e instanceof Rejected))track(receipt)
      else{
        if(receipt&&stored(slot)?.signature===receipt.signature)localStorage.removeItem(slot)
        fail(e instanceof Error?e.message:'Swap cancelled.');fill('')
      }
    }finally{locked.current=false;setQuote(undefined);work('')}
  }
  return <section className="ps-swap" aria-label="Trade SOLC for SOL">
    <div className="ps-top"><b>Trade</b>{owner?<button className="text" onClick={open} disabled={disabled}>{shortAddress(owner)}</button>:<span>Solana mainnet</span>}</div>
    <div className="mk-switch" role="group" aria-label="Swap direction">
      {(['buy','sell'] as const).map(s=><button key={s} disabled={disabled} aria-pressed={s===side}
        onClick={()=>{if(s!==side){select(s);edit('')}}}>{s==='buy'?'Buy':'Sell'} SOLC</button>)}
    </div>
    <div className="ps-pay">
      <div className="ps-caption">
        <label htmlFor="ps-size">You pay</label>
        {held!==undefined&&<button className="text" disabled={disabled||max===0n} onClick={()=>edit(fmt(max,decimals))}
          title={buy?'Leaves 0.012 SOL for fees and account rent':'Use available SOLC'}>{fmt(held,decimals)} · Max</button>}
      </div>
      <div className="ps-size">
        <input id="ps-size" disabled={disabled} inputMode="decimal" autoComplete="off" placeholder="0.00"
          value={raw} onChange={e=>edit(e.target.value.trim())} maxLength={24}/>
        {asset(pay)}
      </div>
    </div>
    <div className="ps-output" aria-live="polite">
      <small>Estimated receive</small>
      <div className="ps-size"><output>{quote?fmt(quote.expected,outDecimals):reading&&units?'…':'0.00'}</output>{asset(receive)}</div>
    </div>
    <div className="ps-slip"><span>Slippage</span><div role="group" aria-label="Maximum slippage">
      {[10,50,100].map(n=><button key={n} disabled={disabled} aria-pressed={n===bps} onClick={()=>{if(n!==bps){slip(n);edit(raw)}}}>{n/100}%</button>)}
    </div></div>
    {quote&&<dl className="mk-rows">
      <div><dt>Minimum receive</dt><dd>{fmt(quote.minimum,outDecimals)} {receive}</dd></div>
      <div><dt>Network fee</dt><dd>{fmt(String(quote.fee))} SOL</dd></div>
      {quote.rent>0&&<div><dt>Account rent</dt><dd>{fmt(String(quote.rent))} SOL</dd></div>}
      <div><dt>Refundable rent</dt><dd>{fmt(String(quote.wrapRent))} SOL</dd></div>
    </dl>}
    {(invalid||error)&&<p className="mk-error" role="alert">{invalid||error}</p>}
    {(pending||done)&&<p className="ps-receipt" role="status">{pending?'Confirming on Solana…':done!.label}
      <a href={'https://solscan.io/tx/'+(pending??done)!.signature} target="_blank" rel="noopener noreferrer">View transaction</a>
    </p>}
    <button className="primary mk-send" disabled={disabled||!!(owner&&(reading||invalid||(!quote&&!error)))}
      onClick={()=>!owner?open():quote?void submit():refresh()}>
      {busy||(pending?'Confirming…':!owner?'Connect wallet':reading?'Checking price…':quote?(buy?'Buy SOLC':'Sell SOLC'):error?'Refresh quote':'Enter amount')}
    </button>
    <small className="ps-note">PumpSwap on Solana · {quote?'Temporary rent returns in this trade.':'Keep SOL for fees and rent.'}</small>
  </section>
}
