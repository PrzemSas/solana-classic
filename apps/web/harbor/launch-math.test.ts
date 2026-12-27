import assert from 'node:assert/strict'
import test from 'node:test'
import { launchFunding, launchNetworkFee, retainedNative } from './src/launch-funding'
test('native fee, minimum liquidity, optional logo and two signatures',()=>{
  assert.equal(launchNetworkFee,10000n)
  assert.equal(retainedNative,890880n)
  const base = 100000000n + 100000000n + 5470560n
  assert.equal(launchFunding(base,0n).topUp,206372n)
  assert.equal(launchFunding(base+1503360n,0n).topUp,207875n)
  assert.equal(launchFunding(5_105_470_560n,0n).topUp,5_106_372n)
  assert.equal(launchFunding(5_105_470_560n,1_000_000_000n).topUp,4_106_372n)
})
test('minimum bridge amount and six-decimal rounding never underfund or transfer when funded',()=>{
 const cost=5_105_470_560n
 const total=5_106_371_440n
 for(const gap of [-10n,0n,1n,555n,9_999_999n,10_000_000n,10_000_001n,10_001_000n,total]){
  const {missing,topUp,required}=launchFunding(cost,total-gap)
  assert.equal(required,total)
  if(gap<=0n){assert.equal(topUp,0n);assert.equal(missing,0n);continue}
  assert.equal(missing,gap)
  assert(topUp>=10000n && topUp*1000n>=gap)
  assert(topUp===10000n || (topUp-1n)*1000n<gap)
 }
})
