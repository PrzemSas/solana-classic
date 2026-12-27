import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pricePlot, direction, palette} from './src/price-plot'
const first={time:60,open:1,high:1.4,low:.9,close:1.2,buy:100n,sell:30n}
const second={...first,time:180,open:1.2,close:1}
const last={...first,time:3060,open:1,close:1}
test('Time axis, volume positions, unchanged OHLC extremes and neutral doji',()=>{
  const rows=[first,second,last]
  const before=structuredClone(rows)
  for(const mode of ['candles','line'] as const){
    const p=pricePlot(rows,60,mode,true)
    assert(Math.abs((p.x(1)-p.x(0))*25-(p.x(2)-p.x(0)))<1e-8)
    assert(p.width<2 && p.width>0)
    assert.equal(p.points.length,mode==='line'?6:0)
    if(mode==='candles')assert(p.y(first.high)>0 && p.y(first.low)<100)
    if(mode==='line')assert.deepEqual(p.points.map(pt=>pt[1]),[1,1.2,1.2,1,1,1].map(p.y))
    assert(p.ticks.length>=3 && p.ticks.length<=6)
  }
  assert.deepEqual(rows,before)
  assert.equal(direction(first),palette.up)
  assert.equal(direction(second),palette.down)
  assert.equal(direction(last),palette.flat)
})
test('Fill line uses observed closes only. Single unchanging price has finite geometry',()=>{
  const line=pricePlot([first,last],60,'line',false)
  assert.deepEqual(line.points,[[line.x(0),line.y(first.close)],[line.x(1),line.y(last.close)]])
  const flat=pricePlot([last],60,'line',false)
  assert(Math.abs(flat.y(last.close)-50)<.0001)
  assert.equal(new Set(flat.ticks.map(flat.tickLabel)).size,flat.ticks.length)
  assert.equal(flat.x(0),50)
})
test('only verified unchanged pool prices can bridge quiet periods on the chart',()=>{
  const rows=[first,second,last]
  const plot=pricePlot(rows,60,'candles',true)
  assert.equal(plot.holds.length,2)
  for(const [i,hold] of plot.holds.entries()){
    assert.equal(hold.from,plot.x(i)+plot.width/2)
    assert.equal(hold.to,plot.x(i+1)-plot.width/2)
    assert.equal(hold.level,plot.y(rows[i]!.close))
    assert(hold.from<hold.to)
  }
  assert.equal(plot.bucketAt(plot.position(120)),120)
  assert.equal(plot.bucketAt(0),first.time)
  assert.equal(plot.bucketAt(100),last.time)
  for(const [i,b] of rows.entries())assert.equal(plot.bucketAt(plot.x(i)),b.time)
  assert.equal(pricePlot(rows,60,'candles',false).holds.length,0)
  assert.equal(pricePlot(rows,60,'line',true).holds.length,0)
  assert.equal(pricePlot([first,{...second,time:120}],60,'candles',true).holds.length,0)
  assert.equal(pricePlot([first,{...second,open:1.21}],60,'candles',true).holds.length,0)
})
