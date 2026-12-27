import { useEffect, useId, useMemo, useState, type ReactNode, type PointerEvent } from 'react'
import { candleSeries, checkHistory, initialInterval, rate, solcSide, type History, type Reserves, type Fill } from './pair-history'
import { ClassicPoolAddress } from './TokenAddresses'
import { chartCard, type Card } from './chart-card'
import { direction, palette, pricePlot, type View } from './price-plot'
import { ShareChart } from './ShareChart'
import { show, type PublicPool } from './sol-pair-wallet'
import { capDollars, compactCap, readSolcCap, type SolcCap } from './solc-cap'
import './PumpMarkets.css'
import './PumpSwap.css'
import './PairDesk.css'

const price = (v: number) => v.toLocaleString('en-US',{maximumSignificantDigits:6})
const short = (v: number) => v.toLocaleString('en-US',{maximumSignificantDigits:5})
const compact = (v: string) => (Number(v)/1e9).toLocaleString('en-US',{maximumSignificantDigits:6})
const utc = (t: number,day=false) => new Date(t*1000).toISOString().slice(day?5:11,16).replace('T',' ')
function useHistory(enabled:boolean,slot?:number) {
  const [history,set]=useState<History>(),[failed,fail]=useState(false)
  useEffect(()=>{
    if (!enabled) return
    let live=true,busy=false
    const read=async()=>{
      if(busy || !live || document.hidden) return
      busy=true
      try{
        const r=await fetch('/api/sol-pair-history',{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(14500)})
        if(!r.ok)throw Error()
        const h=checkHistory(await r.json())
        if(live){set(prev=>prev && prev.slot>h.slot?prev:h);fail(false)}
      }catch{if(live)fail(true)}finally{busy=false}
    }
    void read()
    const timer=setInterval(read,16000)
    document.addEventListener('visibilitychange',read)
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',read)}
  },[enabled,slot])
  return {history,failed}
}
function Chart({history:h,failed,market}:{history?:History;failed:boolean;market?:Reserves}){
  const [chosen,interval]=useState<number>(),[cursor,select]=useState<number>()
  const span=chosen??(h?initialInterval(h):60)
  useEffect(()=>{
    if(!chosen && h?.entries.some(f=>f.time))interval(span)
  },[chosen,h,span])
  const [view,changeView]=useState<View>('candles')
  const gradient=useId()
  const [snapshot,preview]=useState<Card>()
  const {bars:series,source}=useMemo(()=>h?candleSeries(h,span):{bars:[],source:'fills'},[h,span])
  const [expired,expire]=useState(false)
  useEffect(()=>{
    if(!h)return
    const ttl=h.checkedAt*1000+45000-Date.now()
    expire(ttl<=0)
    if(ttl>0){
      const timer=setTimeout(()=>expire(true),Math.min(ttl,60000))
      return ()=>clearTimeout(timer)
    }
  },[h])
  const spot=market?rate(market):undefined
  const seed=h?.seed?rate(h.seed):undefined
  const reference=spot??(!series.length?seed:undefined)
  const {steps,x,y,width,ticks,timestamps,start,position,points,holds,bucketAt,alignTick,tickLabel}=pricePlot(series,span,view,source==='pool',reference)
  const path=points.map(([a,b],i)=>(i?'L':'M')+a*8+' '+b*2.4).join(' ')
  const last=series.at(-1)
  const guide=last && source==='pool' && spot===last.close && view==='candles'?direction(last):palette.line
  const selected=series.findIndex(b=>b.time===cursor)
  const gap=cursor!==undefined && view==='candles' && selected<0 && series.length>1 &&
    cursor>start && cursor<last!.time ? cursor : undefined
  const following=gap===undefined?-1:series.findIndex(b=>b.time>gap)
  const prior=series[following-1]
  const held=source==='pool' && prior && prior.close===series[following]?.open?prior.close:undefined
  const index=gap!==undefined?following-1:selected<0?series.length-1:selected
  const current=series[index]
  const exportCard=()=>failed||expired?undefined:chartCard(h,span,series,source,Date.now(),view)
  const ready=!!exportCard()
  const volume=Math.max(...series.map(b=>Number(b.buy+b.sell)),1)
  const mark=gap!==undefined?held:current&&selected>=0?current.close:spot??current?.close??seed
  const pick=(i:number)=>select(series[i]?.time)
  const hit=(e:PointerEvent<HTMLDivElement>)=>{
    const rect=e.currentTarget.getBoundingClientRect()
    const p=100*(e.clientX-rect.left)/rect.width
    if(view==='candles'){ select(bucketAt(p));return }
    let nearest=0
    for(let i=1;i<series.length;i++)if(Math.abs(p-x(i))<Math.abs(p-x(nearest)))nearest=i
    pick(nearest)
  }
  const interact=series.length?{
    role:'slider',tabIndex:0,'aria-valuemin':1,'aria-valuemax':series.length,'aria-valuenow':index+1,
    'aria-valuetext':gap!==undefined?utc(gap,true)+' UTC · No swaps':current?utc(current.time,true)+' UTC · close '+price(current.close)+' SOL per SOLC':'',
    onPointerDown:hit,onPointerMove:hit,onPointerLeave:(e:PointerEvent<HTMLDivElement>)=>{if(e.pointerType!=='touch')select(undefined)},
    onBlur:()=>select(undefined),onKeyDown:(e:React.KeyboardEvent)=>{
      if(!['ArrowLeft','ArrowRight','End','Home','Escape'].includes(e.key))return
      e.preventDefault()
      if(e.key==='Escape')select(undefined)
      else if(gap!==undefined && e.key==='ArrowLeft')pick(index)
      else pick(e.key==='Home'?0:e.key==='End'?series.length-1:Math.max(0,Math.min(series.length-1,index+(e.key==='ArrowLeft'?-1:1))))
    }
  }:{role:'img'}
  return <figure className="pm-chart sc-chart" aria-label="Classic price chart" data-source={source}>
    <div className="pm-title">
      <div className="pm-read">
        <small>{gap!==undefined?'No swaps':current&&selected>=0?view==='line'?'Interval close':'Candle close':spot?'Pool price':current?source==='pool'?'Last close':'Last fill':'Opening price'} · SOL per SOLC</small>
        <strong>{mark?price(mark):'—'}</strong>
      </div>
      <div className="mk-switch sc-view" role="group" aria-label="Chart style">
        <button type="button" aria-pressed={view==='candles'} onClick={()=>{select(undefined);changeView('candles')}}>
          <svg width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden="true">
            <path d="M5.5 5v12M14.5 2v13"/><path fill="currentColor" d="M3.5 8h4v6h-4zM12.5 5h4v5h-4z"/>
          </svg>Candles</button>
        <button type="button" aria-pressed={view==='line'} onClick={()=>{select(undefined);changeView('line')}}>
          <svg width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" fill="none" aria-hidden="true">
            <path d="M1 15 7 8l4 3 8-8" strokeLinejoin="round"/>
          </svg>Line</button>
      </div>
      <div className="mk-switch pm-period" role="group" aria-label="Candle interval">
        {[[60,'1m'],[300,'5m'],[3600,'1h']].map(([size,label])=>
          <button key={size} aria-pressed={span===size} onClick={()=>{select(undefined);interval(Number(size))}}>{label}</button>)}
      </div>
    </div>
    {gap!==undefined?<div className="sc-ohlc sc-quiet" aria-live="polite">
      {utc(gap,true)} UTC · {held?'Pool price unchanged':'No trades in this interval'}
    </div>:current?<div className="sc-ohlc" aria-live="polite">
      {(['open','high','low','close'] as const).map(k=><span key={k} title={k+' '+current[k]}>{k[0]!.toUpperCase()} <b>{price(current[k])}</b></span>)}
    </div>:<small className="sc-ohlc">{h?.seed?'Opening price · '+price(rate(h.seed))+' SOL per SOLC':'Classic pool · Finalized reserves'}</small>}
    {series.length||reference?<div className={'pm-plot'+(!series.length?' sc-mark':'')} {...interact}
      aria-label={view==='line'?'Closing price line in SOL per SOLC':'Candlestick chart in SOL per SOLC'}>
      {ticks.filter(value=>!spot||Math.abs(y(spot)-y(value))>5).map(value=><div className="pm-tick" key={value} style={{top:y(value)+'%'}}>
        {(!spot||Math.abs(y(spot)-y(value))>14)&&<span>{tickLabel(value)}</span>}
      </div>)}
      {spot&&<div className="sc-guide" style={{top:y(spot)+'%',color:guide}}><b style={{background:guide}}>{price(spot)}</b></div>}
      {!series.length&&seed&&<i className="pm-point sc-seed" style={{left:'0%',top:y(seed)+'%'}}/>}
      {series.length>0&&<>
        <svg viewBox="0 0 800 240" preserveAspectRatio="none" aria-hidden="true">
          {holds.map(h=><line key={h.from} className="sc-hold" x1={h.from*8} x2={h.to*8}
            y1={h.level*2.4} y2={h.level*2.4} stroke="#839e91" strokeWidth="1.25" vectorEffect="non-scaling-stroke"/>)}
          {view==='line'?<>
            <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={palette.line} stopOpacity=".22"/>
              <stop offset="100%" stopColor={palette.line} stopOpacity=".015"/>
            </linearGradient></defs>
            <path d={path+'L'+x(series.length-1)*8+' 240L'+points[0]![0]*8+' 240Z'} fill={'url(#'+gradient+')'}/>
            <path className="sc-price-line" d={path} fill="none" stroke={palette.line} strokeWidth="2.3"
              strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
          </>:series.map((b,i)=>{
            const color=direction(b),px=x(i)*8,top=y(Math.max(b.open,b.close))*2.4
            const height=Math.abs(y(b.open)-y(b.close))*2.4
            return <g key={b.time} className="sc-candle" data-time={b.time} data-open={b.open} data-close={b.close} opacity={selected<0||i===index?1:.55}>
              <line x1={px} x2={px} y1={y(b.high)*2.4} y2={y(b.low)*2.4} stroke={color} strokeWidth="1.4" vectorEffect="non-scaling-stroke"/>
              <rect x={px-width*4} y={top-Math.max(0,2-height)/2} width={width*8} height={Math.max(2,height)} fill={color}/>
            </g>
          })}
        </svg>
        {view==='line'&&current&&<i className="pm-point" style={{left:x(index)+'%',top:y(current.close)+'%',color:palette.line}}/>}
        {(selected>=0||gap!==undefined)&&<i className="pm-x" style={{left:(gap!==undefined?position(gap):x(index))+'%'}}/>}
        <div className="pm-bars" aria-hidden="true">{series.map((b,i)=><span key={b.time}
          style={{left:x(i)+'%',width:width+'%',transform:'translateX(-50%)',height:100*Number(b.buy+b.sell)/volume+'%'}}>
          <span style={{height:100*Number(b.buy)/Number(b.buy+b.sell)+'%'}}/></span>)}</div>
      </>}
      {!series.length&&<span className="sc-reference">Pool price</span>}
    </div>:<div className="pm-empty">{failed?'Price history unavailable.':'Checking the Classic pool…'}</div>}
    <div className={'pm-axis'+(current?' sc-times':'')}>
      {current?<>{timestamps.map(step=>
        <span key={step} style={{left:position(start+step*span)+'%',transform:'translateX(-'+
          alignTick(step)+'%)'}}>
          {utc(start+step*span,steps*span>=86400)}
        </span>)}</>:
      <><span>{h?.seed?.time?utc(h.seed.time,true)+' UTC':h?.seed?'Slot '+h.seed.slot:'Opening'}</span><span>Current reserve ratio</span></>}
    </div>
    <figcaption>
      {current?<><span><i/> SOLC buys <i/> SOLC sells</span>
        <span className="sc-candle-info">{gap!==undefined?'No swaps · '+utc(gap,true)+' UTC · Vol 0 SOLC':<>{source==='pool'?'Pool price':'Fill prices'}{view==='line'?' · Close':''} · {utc(current.time,true)} UTC · Vol {compact(String(current.buy+current.sell))} SOLC</>}</span></>:
       <span>{failed?'Trade history unavailable. Showing the verified pool price.':!h?'Checking finalized swaps…':h.total===0?'Candles begin with the first finalized swap.':'No timed fills in this sample.'}</span>}
      <a className="sc-api" href="/docs#rpc">Bot API</a>
      <button type="button" className="sc-share" aria-haspopup="dialog" disabled={!ready}
        title={ready?'Save or share the visible chart':'Waiting for verified candles'}
        onClick={()=>preview(exportCard())}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 6l4-4 4 4M10 2v11M4 9H2.5v9h15V9H16"/>
        </svg>Share chart
      </button>
      {current&&(failed||expired)&&<span className="sc-delay" role="status">Chart delayed. Showing the last available swaps.</span>}
    </figcaption>
    {snapshot&&<ShareChart card={snapshot} close={()=>preview(undefined)}/>}
  </figure>
}
function Recent({history:h,failed}:{history?:History;failed:boolean}){
  const [all,expand]=useState(false)
  const entries=h?.entries??[]
  return <section className="pm-fills sc-fills">
    <div className="pm-title"><h2>Recent swaps</h2><small>{h?h.total.toLocaleString('en-US')+' finalized':'Classic'}</small></div>
    {failed&&<small role="status">{h?'Showing earlier fills. The latest refresh failed.':'Swap history is unavailable. Retrying.'}</small>}
    {h?.partial&&<small>Only the available portion of history is shown.</small>}
    {entries.length?<><div className="pm-fill pm-labels"><span>Time (UTC)</span><span>Side</span><span>SOLC</span><span>SOL</span><span>SOL per SOLC</span><span>Tx</span></div>
      {entries.slice(0,all?entries.length:8).map((f:Fill)=><a className="pm-fill" key={f.signature}
        href={'/explorer/tx/'+f.signature} title={'Classic transaction '+f.signature}>
        <span>{f.time?utc(f.time):'Slot '+f.slot}{f.time&&<small>{utc(f.time,true).slice(0,5)}</small>}</span>
        <b className={solcSide(f)==='buy'?'pm-gain':'pm-loss'}>{solcSide(f)==='buy'?'Buy SOLC':'Sell SOLC'}</b>
        <span title={show(f.native)}>{compact(f.native)}</span>
        <span title={show(f.tokens)}>{compact(f.tokens)}</span>
        <span>{short(rate(f))}</span><svg role="img" aria-label="View transaction" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M10.5 3H17v6.5M17 3 8 12M7 4H3v13h13v-4" />
        </svg>
      </a>)}
      {entries.length>8&&<button className="text" onClick={()=>expand(!all)}>{all?'Show fewer':'Show '+entries.length+' swaps'}</button>}
    </>:!failed&&<p className="pm-empty">{!h?'Reading finalized swaps…':h.total?'Recent swaps unavailable.':'No swaps yet. The opening deposit is excluded from trade volume.'}</p>}
  </section>
}
function SolcMarketCap() {
  const [cap, update] = useState<SolcCap>()
  useEffect(() => {
    const controller = new AbortController()
    let loading = false, expiry: number | undefined
    async function refresh() {
      if (loading || document.hidden || controller.signal.aborted) return
      loading = true
      try {
        const response = await fetch('/api/caps', { credentials: 'omit', redirect: 'error', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) })
        const quote = response.ok ? readSolcCap(await response.json()) : undefined
        if (controller.signal.aborted) return
        clearTimeout(expiry)
        update(quote)
        if (quote) expiry = window.setTimeout(() => update(undefined), Math.max(0, quote.expires - Date.now()))
      } catch {
        if (!controller.signal.aborted) update(undefined)
      } finally { loading = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      clearTimeout(expiry)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const full = cap && capDollars.format(cap.usd)
  const note = cap
    ? full + ' estimated from the Solana SOLC mint supply and USD pool price · ' + cap.source + ' · ' +
      new Date(cap.at * 1000).toISOString().slice(11,16) + ' UTC'
    : 'Current SOLC market cap unavailable'
  return <div className="sc-cap" title={note}>
    <span>Market cap · USD</span>
    <b aria-label={note}>{cap ? cap.usd >= 10000000 ? compactCap.format(cap.usd) : full : '—'}</b>
  </div>
}
export function PairDesk({state,enabled,children,heading='Swap',caption='Classic mainnet'}:{state?:PublicPool;enabled:boolean;heading?:string;caption?:string;children:[ReactNode,ReactNode]}){
  const {history:h,failed}=useHistory(enabled,state?.classicSlot)
  const [card,balances]=children
  const market=state?.closed?undefined:h?.market && h.slot>(state?.classicSlot??0)?h.market:state?.market??h?.market??undefined
  const volume=h?.entries.reduce((v,f)=>v+BigInt(f.native),0n)
  return <div className="pair-overview">
    {enabled&&<div className="pm-stats sc-stats">
      <SolcMarketCap />
      <div><span>SOLC reserve</span><b title={market&&show(market.native)}>{market?(BigInt(market.native)/1000000000n).toLocaleString('en-US'):'—'}</b></div>
      <div><span>Backed SOL</span><b>{market?compact(market.tokens):'—'}</b></div>
      <div><span>{h?.partial?'Sample volume':'Volume'} · SOLC</span><b>{volume===undefined?'—':compact(String(volume))}</b></div>
      <div><span>Swaps</span><b>{h?h.total.toLocaleString('en-US'):'—'}</b></div>
      <div><span>Pool fee</span><b>1%</b></div>
    </div>}
    <div className={enabled?'pm-body sc-layout':'dp-grid'}>
      {enabled&&<div className="pm-pricing"><Chart history={h} failed={failed} market={market}/><Recent history={h} failed={failed}/></div>}
      {enabled?<aside><div id="swap" tabIndex={-1} className="ps-swap sc-swap" aria-label={heading === 'Swap' ? 'SOLC and backed SOL swap' : heading}>
        <div className="ps-top"><b>{heading}</b><span>{caption}</span></div>{card}
      </div><div className="sc-balances">{balances}<ClassicPoolAddress/></div></aside>:<>{card}{balances}</>}
    </div>
  </div>
}
