import { direction, palette, pricePlot, type View } from './price-plot'
import type { Bar, History } from './pair-history'

const intervals = new Map([[60,'1m'],[300,'5m'],[3600,'1h']])
const time = (t:number) => new Date(t*1000).toISOString().slice(11,16)
const date = (t:number) => new Date(t*1000).toLocaleDateString('en-GB',{
  timeZone:'UTC',day:'numeric',month:'short',year:'numeric',
})
const price = (v:number) => v.toLocaleString('en-US',{maximumSignificantDigits:6})
const volume = (n:bigint) => (Number(n)/1e9).toLocaleString('en-US',{maximumSignificantDigits:6})

// Only the public, visible bars go to the renderer. No account, transaction
// signatures, page URL, hover cursor or wallet state enters an export.
export function chartCard(h:History|undefined, span:number, bars:Bar[], source:string, now=Date.now(),view:View='candles'){
  const first=bars[0], last=bars.at(-1), interval=intervals.get(span)
  if(!h || !h.market || !interval || !first || !last || !h.entries.length ||
      now-h.checkedAt*1000>=45000 || h.checkedAt*1000-now>10000) return
  // The public tape rolls off after 500. At that point share only the visible
  // fill series and identify it as a sample, never as a reconstructed pool path.
  const sample=h.partial && h.entries.length===500 && h.total>500 && source==='fills'
  if(!sample && (source!=='pool' || h.partial || h.entries.length!==h.total))return
  let previous=h.checkedAt+10, count=0, raw=0n, from=0, to=0
  for(const f of h.entries){
    if(!f.time || f.time>previous)return
    previous=f.time
    if(f.time>=first.time && f.time<last.time+span){
      if(count===0)to=f.time
      from=f.time
      raw+=BigInt(f.native)
      count++
    }
  }
  if(!count || raw!==bars.reduce((sum,b)=>sum+b.buy+b.sell,0n))return
  const delta=100*(last.close/first.open-1)
  const change=Math.abs(delta)<0.005?'0.00%':(delta>0?'+':'−')+Math.abs(delta).toLocaleString('en-US',
    {minimumFractionDigits:2,maximumFractionDigits:2})+'%'
  const stamp=date(h.checkedAt)+' · '+time(h.checkedAt)+' UTC'
  const crossed=date(from)!==date(to)
  const tick=(t:number)=>(crossed?date(t).slice(0,-5)+' ':'')+time(t)
  const range=tick(from)+(tick(from)===tick(to)?'':'–'+tick(to))+' UTC'
  const period=interval+' '+view
  const total=volume(raw)+' SOLC'
  const trades=count.toLocaleString('en-US')+(count===1?' swap':' swaps')
  const basis=sample?'Fill prices · Sample':'Pool price'
  const close=price(last.close)+' SOL'
  const summary='SOLC / SOL on Solana Classic. '+period+'. '+basis+' at the last trade '+close+
    ' per SOLC. '+change+' ('+range+'). '+trades+', '+total+' in volume. Snapshot '+stamp+'.'
  const name='SOLC-SOL-'+interval+(view==='line'?'-line-':'-')+new Date(h.checkedAt*1000).toISOString().replace(/[-:]/g,'').slice(0,15)+'Z.png'
  return {bars,span,view,period,change,delta,stamp,range,trades,total,close,sample,basis,summary,name}
}
export type Card = NonNullable<ReturnType<typeof chartCard>>

const ink='#10362c', paper='#f5f2e9', muted='#50645a', up='#0a6b4b', down='#ad432e', grid='#dce1d8'
const serif='"Times New Roman", Times, serif', sans='Geist, Arial, sans-serif', mono='Mono, monospace'

export async function renderChart(card:Card):Promise<Blob>{
  const canvas=document.createElement('canvas')
  canvas.width=1600
  canvas.height=900
  const c=canvas.getContext('2d')
  if(!c)throw Error('Canvas unavailable')
  const art=new Image()
  art.src='/monument.png'
  // The artwork is optional on a slow connection. Price data never depends on it.
  const fonts=document.fonts
  await Promise.race([Promise.allSettled([art.decode(),fonts?.load('500 30px Mono'),fonts?.load('600 32px Geist')]),
    new Promise<void>(resolve=>setTimeout(resolve,3500))])
  function fill(x:number,y:number,w:number,h:number,color:string){
    c!.fillStyle=color
    c!.fillRect(x,y,w,h)
  }
  function print(s:string,x:number,y:number,font:string,color=ink,align:CanvasTextAlign='left',limit=1490,spacing=0){
    const ctx=c!
    ctx.font=font
    ctx.fillStyle=color
    ctx.textAlign=align
    ctx.letterSpacing=spacing+'px'
    ctx.fillText(s,x,y,limit)
    return Math.min(limit,ctx.measureText(s).width)
  }
  function rule(from:number,to:number,y:number,color:string,pattern:number[]=[]){
    c!.beginPath()
    c!.moveTo(from,y)
    c!.lineTo(to,y)
    c!.lineWidth=2
    c!.setLineDash(pattern)
    c!.strokeStyle=color
    c!.stroke()
  }
  const {bars,span,delta}=card
  const first=bars[0]!,last=bars[bars.length-1]!
  const accent=delta>0?up:delta<0?down:ink
  fill(0,0,1600,900,paper)
  if(art.complete && art.naturalWidth){
    c.save()
    c.beginPath()
    c.rect(686,99,914,228)
    c.clip()
    c.drawImage(art,766,62,834,347)
    const fade=c.createLinearGradient(760,0,1130,0)
    fade.addColorStop(0,paper)
    fade.addColorStop(1,'rgba(245,242,233,0)')
    c.fillStyle=fade
    c.fillRect(758,94,375,240)
    c.restore()
  }
  // Same mark and typography as the masthead.
  c.save()
  c.translate(61,29)
  c.scale(1.28,1.28)
  c.fillStyle=ink
  c.fill(new Path2D('M8 1h29l-7 8H1zm-7 11h29l7 8H8zm7 11h29l-7 8H1z'))
  c.strokeStyle=paper
  c.lineWidth=.8
  c.stroke(new Path2D('M5 7h24l4-4M5 14l4 4h24M5 29h24l4-4'))
  c.restore()
  print('Solana Classic',124,65,'49px '+serif,ink,'left',500,-2.7)
  print(card.stamp,1538,60,'500 28px '+mono,ink,'right',710,-.7)
  rule(62,1538,92,ink)
  fill(62,98,1476,1,ink)
  print('SOLC / SOL',55,222,'134px '+serif,ink,'left',735,-7)
  const cw=print(card.close,63,291,'550 39px '+mono,ink,'left',462,-1.8)
  const cx=63+cw+32
  const dw=print(card.change,cx,291,'650 40px '+sans,accent,'left',235,-1.5)
  print(card.range,cx+dw+23,289,'500 26px '+sans,muted,'left',1060-cx-dw-23)
  rule(0,1600,327,ink)

  const plot=pricePlot(bars,span,card.view,!card.sample)
  const {steps}=plot
  const left=64,right=1295,top=359,height=297
  const rise=(v:number)=>top+height*plot.y(v)/100
  const pixel=(pct:number)=>left+(right-left)*pct/100
  const width=Math.max(2,Math.round(plot.width*(right-left)/100/2)*2)
  const maxVol=Math.max(...bars.map(b=>Number(b.buy+b.sell)))
  const ly=rise(last.close)
  const line=card.view==='line'
  const tag=line?palette.line:direction(last)
  for(const tick of plot.ticks){
    const y=Math.round(rise(tick))
    if(Math.abs(y-ly)>13)rule(left,right,y,grid)
    if(Math.abs(y-ly)>39)
      print(plot.tickLabel(tick),1537,y+9,'500 24px '+mono,muted,'right',218,-.6)
  }
  rule(left,right,ly,tag+'85',[7,7])
  for(const hold of plot.holds)
    rule(pixel(hold.from),pixel(hold.to),Math.round(top+height*hold.level/100),'#839e91')
  if(line){
    const path=new Path2D()
    const base=top+height
    for(const [i,pt] of plot.points.entries()){
      const x=pixel(pt[0]),y=top+height*pt[1]/100
      if(!i)path.moveTo(x,y)
      else path.lineTo(x,y)
    }
    const area=new Path2D(path)
    const endX=pixel(plot.x(bars.length-1))
    area.lineTo(endX,base)
    area.lineTo(pixel(plot.points[0]![0]),base)
    area.closePath()
    const wash=c.createLinearGradient(0,top,0,base)
    wash.addColorStop(0,tag+'42')
    wash.addColorStop(1,tag+'02')
    c.save()
    c.fillStyle=wash
    c.fill(area)
    c.lineJoin='round'
    c.lineCap='round'
    c.setLineDash([])
    c.lineWidth=6
    c.strokeStyle=tag
    c.stroke(path)
    c.beginPath()
    c.arc(endX,ly,10,0,Math.PI*2)
    c.fillStyle=tag
    c.fill()
    c.strokeStyle=paper
    c.lineWidth=4
    c.stroke()
    c.restore()
  }
  for(const [i,b] of bars.entries()){
    const x=Math.round(pixel(plot.x(i)))
    if(!line){
      const high=Math.round(rise(b.high)),low=Math.round(rise(b.low))
      const open=Math.round(rise(b.open)),close=Math.round(rise(b.close))
      const body=Math.abs(open-close),color=direction(b)
      fill(x-1,high,2,low-high,color)
      fill(x-width/2,Math.min(open,close)-(body===0?1:0),width,Math.max(2,body),color)
    }
    const buys=Number(b.buy)*60/maxVol,sells=Number(b.sell)*60/maxVol
    fill(x-width/2,740-sells,width,sells,'#df9285')
    fill(x-width/2,740-sells-buys,width,buys,'#73b29d')
  }
  c.beginPath()
  if(c.roundRect)c.roundRect(1312,ly-22,226,44,6)
  else c.rect(1312,ly-22,226,44)
  c.fillStyle=tag
  c.fill()
  print(price(last.close),1425,ly+9,'600 26px '+mono,'#fff','center',210,-.8)
  rule(left,right,742,grid)
  const long=date(last.time)!==date(first.time)
  const ticks=steps===0?[0]:steps<4?[0,steps]:steps<10||long?[0,Math.floor(steps/2),steps]:[0,1,2,3,4].map(i=>Math.round(steps*i/4))
  for(const n of ticks){
    const stamp=first.time+n*span
    const t=(long?date(stamp).slice(0,-5)+' ':'')+time(stamp)
    const align=steps===0?'center':steps<6&&long&&steps===1?n===0?'right':'left':steps<6?'center':n===0?'left':n===steps?'right':'center'
    print(t,pixel(plot.position(stamp)),780,'500 24px '+mono,muted,align)
  }
  print('UTC',1538,780,'500 25px '+mono,muted,'right')
  fill(0,813,1600,87,ink)
  print('solanaclassic.io',62,869,'600 37px '+sans,paper,'left',343,-1.4)
  const stats=card.period+'   /   '+card.trades+'   /   '+card.total+' volume'
  print((card.sample?'Sample · Fill prices   /   ':'')+stats,1538,867,'500 30px '+sans,paper,'right',1110,-.4)
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG unavailable')),'image/png'))
}
