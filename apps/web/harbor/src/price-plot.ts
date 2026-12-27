import type { Bar } from './pair-history'

export type View = 'candles' | 'line'
export const palette={ up:'#078365',down:'#ce4c3e',flat:'#60776e',line:'#08765b' }
export const direction=(b:Bar)=>b.close>b.open?palette.up:b.close<b.open?palette.down:palette.flat

// Keep both renderers on the same elapsed-time scale. All geometry is in
// percentages of the plot, so the PNG and the responsive SVG agree.
export function pricePlot(bars:Bar[],span:number,view:View,pool:boolean,reference?:number){
  const first=bars[0],last=bars.at(-1)
  const start=first?.time??0,end=last?.time??start
  const steps=(end-start)/span
  const line=view==='line'
  const lead=line && pool && first?1:0
  const pitch=100/Math.max(steps+lead+2, line?3:7)
  const position=(t:number)=>50+((t-start)/span-(steps-lead)/2)*pitch
  const x=(i:number)=>position(bars[i]!.time)
  const width=Math.min(5,pitch*.68)
  const prices=bars.flatMap(b=>line?[b.close]:[b.low,b.high])
  if(lead)prices.push(first!.open)
  if(reference)prices.push(reference)
  const max=prices.length?Math.max(...prices):1,min=prices.length?Math.min(...prices):1
  const pad=min===max?max*.0025:Math.max((max-min)*.105,max*.000025)
  const hi=max+pad,lo=Math.max(0,min-pad)
  const y=(value:number)=>100*(hi-value)/(hi-lo)
  const raw=(hi-lo)/4,unit=10**Math.floor(Math.log10(raw))
  const step=[1,1.5,2,2.5,3,4,5,6,8,10].map(n=>n*unit)
    .reduce((a,b)=>Math.abs(raw-a)<Math.abs(raw-b)?a:b)
  const ticks=Array.from({length:7},(_,i)=>(Math.ceil(lo/step)+i)*step).filter(t=>t<=hi)
  // A line joins the opening pool price and actual bucket closes. Across
  // empty intervals the pool stays at its last value. No synthetic bar,
  // high/low, volume, cursor target or observed fill is added.
  const points:[number,number][]=[]
  if(line){
    if(lead)points.push([position(start-span),y(first!.open)])
    bars.forEach((b,i)=>{
      if(pool && i && b.time-bars[i-1]!.time>span)points.push([position(b.time-span),y(b.open)])
      points.push([x(i),y(b.close)])
    })
  }
  // The verified pool stayed at the same reserve ratio between swaps.
  // These are annotations, never extra candles, cursor targets, or volume.
  const holds:{from:number;to:number;level:number}[]=[]
  if(pool && !line)bars.forEach((b,i)=>{
    const prev=bars[i-1]
    if(prev && b.time-prev.time>span && prev.close===b.open)
      holds.push({from:x(i-1)+width/2,to:x(i)-width/2,level:y(prev.close)})
  })
  // On the elapsed-time scale a pointer may be inside an interval with
  // no swaps. Keep that space distinct from the nearest traded interval.
  function bucketAt(percent:number) {
    const n=Math.min(steps,Math.max(0,Math.round((percent-position(start))/pitch)))
    return start+n*span
  }
  const digits=Math.max(0,Math.min(16,Math.ceil(-Math.log10(step))+1))
  const tickLabel=(value:number)=>value.toFixed(digits)
  const timestamps=steps===0?[0]:steps<6?[0,steps]:[0,Math.floor(steps/2),steps]
  function alignTick(n:number){
    if(!steps || steps>=3 && steps<6 || n>0 && n<steps)return 50
    if(steps<3)return n===0?100:0
    return n===0?0:100
  }
  return {start,end,steps,x,y,width,position,ticks,points,holds,bucketAt,timestamps,alignTick,tickLabel}
}
