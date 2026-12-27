import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readSolcCap, capDollars, compactCap} from './src/solc-cap'
const at=1797861385
const data={id:'solc',points:[[at-60,930000],[at,828511]],supplyVerified:true,source:'DEX Screener'}
const check=(changes={},age=0)=>readSolcCap({asOf:at,coins:[{id:'etc'}, {...data,...changes}]},(at+age)*1000)
test('SOLC USD cap selects only the latest SOLC point and keeps dollar units',()=>{
  assert.equal(check()?.usd,828511)
  assert.equal(capDollars.format(828511),'$828,511')
  assert.equal(compactCap.format(20250000),'$20.25M')
  assert.equal(check({source:'GeckoTerminal',points:[[at-500,888222]]})?.usd,888222)
})
test('invalid cap, missing source, duplicate SOLC row or stale supply is unavailable',()=>{
  for (const bad of [{id:'etc'}, {points:[]}, {points:[[at,-1]]}, {points:[[at,0]]}, {points:[[at,'1000']]}, {points:[[at+5,500]]}, {supplyVerified:false}, {source:'other'}, {source:null}]) assert.equal(check(bad),undefined)
  assert.equal(readSolcCap({asOf:at,coins:[data,data]},at*1000),undefined)
  assert.equal(check({},181),undefined)
  assert.equal(check({},-65),undefined)
  assert.equal(check({source:'GeckoTerminal',points:[[at-1200,1000]]}),undefined)
})
