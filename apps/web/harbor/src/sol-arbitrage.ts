import { NATIVE_MINT } from '../../../../packages/chain/src/native-mint'
import { solMint } from '../../../../packages/chain/src/sol-pair'
import {type Book, type VenueName, decimal, route as ordinaryRoute, price as ordinaryPrice, other} from '../../../../packages/chain/src/arb-math'
import {SOLC_MINT_ADDRESS} from '../../../../packages/config/src/bridge'
export const solLink = 'https://pump.fun/coin/' + SOLC_MINT_ADDRESS
const wrapped = NATIVE_MINT.toBase58()
const backed = solMint.toBase58()
export const solPair = (b: Book) => b.origin === wrapped && b.mint === backed
const max = (1n<<64n)-1n
type Feed = {
  asOf:number;expiresAt:number
  classic:{slot:number;pool:string;native:string;tokens:string}
  solana:{slot:number;pool:string;base:string;actual:string;effective:string;feesBps:number[]}
}
export function solBook({asOf,expiresAt,classic:c,solana:p}:Feed) {
  if(c.pool!=='HxUW7XH54HrJkCNjd296b2rHeuWMTS24opV9qo9uxv5W' ||
     p.pool!=='3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC' ||
     !Number.isSafeInteger(asOf)||asOf>Date.now()+10000||expiresAt!==asOf+30000||expiresAt<=Date.now()||
     ![p.slot,c.slot].every(x=>Number.isSafeInteger(x)&&x>0)||
     ![c.native,c.tokens,p.base,p.actual,p.effective].every(x=>typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x)&&BigInt(x)<=max)||
     !Array.isArray(p.feesBps)||p.feesBps.length!==3||!p.feesBps.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000))
    throw Error('Invalid SOLC/SOL reserves')
  const pair:Book & {pricingSol:string}={
    origin:wrapped,mint:backed,symbol:'SOL',name:'Backed SOL on Classic · SOL on Solana',imageHash:'',active:false,
    classic:{slot:c.slot,pool:c.pool,coin:c.tokens,solc:c.native,pricingSolc:c.native,feesBps:[100]},
    solana:{slot:p.slot,pool:p.pool,coin:p.actual,solc:p.base,pricingSolc:p.base,feesBps:p.feesBps},
    pricingSol:p.effective
  }
  return {asOf,expiresAt,pairs:[pair],unavailable:0}
}
const adjusted = (b:Book)=>BigInt((b as Book&{pricingSol:string}).pricingSol)
export const price = (b:Book,v:VenueName)=>!solPair(b)?ordinaryPrice(b,v):v==='classic'
  ? Number(b.classic.solc)/Number(b.classic.coin)
  : Number(b.solana.solc)*1000/Number(adjusted(b))
export function route(b:Book,buy:VenueName,input:bigint){
  if(!solPair(b))return ordinaryRoute(b,buy,input)
  // SOLC uses micros on PumpSwap and nanos on Classic. Both SOL legs use lamports.
  const native=BigInt(b.classic.solc),tokens=BigInt(b.classic.coin)
  const base=BigInt(b.solana.solc),reserve=adjusted(b),actual=BigInt(b.solana.coin)
  const fees=b.solana.feesBps
  const fee=(n:bigint)=>fees.reduce((a,bps)=>a+(n*BigInt(bps)+9999n)/10000n,0n)
  const cost=input*1000n
  if(input<=0n||cost>max)return null
  let sol,out
  if(buy==='classic'){
    if(native+cost>max)return null
    const pay=cost-(cost+99n)/100n
    sol=tokens*pay/(native+pay)
    if(sol<=0n||sol+actual>max||sol+reserve>max)return null
    let net=sol*10000n/(10000n+BigInt(fees.reduce((a,n)=>a+n,0)))
    while(net>0n&&net+fee(net)>sol)net--
    out=(base*net/(reserve+net))*1000n
  }else{
    if(base+input>max)return null
    const gross=input*reserve/(base+input)
    if(gross>actual)return null
    sol=gross-fee(gross)
    if(sol<=0n||tokens+sol>max)return null
    const pay=sol-(sol+99n)/100n
    out=native*pay/(tokens+pay)
  }
  if(out<=0n)return null
  return {buy,sell:other(buy),sizeSolc:decimal(input),coins:decimal(sol,9),outputSolc:decimal(out,9),
    netSolc:decimal(out-cost,9),netPct:Number(out-cost)/Number(input)/10}
}
