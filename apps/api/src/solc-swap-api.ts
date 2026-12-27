import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CLASSIC_GENESIS, publicKey, signatureText, type Head } from '../../../packages/chain/src/classic-market.js'
import { SOLANA_MAINNET, SOLC_MINT_ADDRESS } from '../../../packages/config/src/bridge.js'
import { buyback } from '../../../packages/chain/src/solc-pump.js'
import { swapMin } from '../../../packages/chain/src/pump-swap.js'
import { solcOrder, units, type Trade } from '../../../packages/chain/src/solc-swap.js'

const site = 'https://solanaclassic.io'
const chain = 'https://api.mainnet-beta.solana.com'
const confirmed = {commitment:'confirmed'}
const stale = 'Quote changed or expired. Refresh the price.'
const invalid = 'Check the swap details and refresh.'
class Failure extends Error {
  constructor(message:string, readonly status=409){super(message)}
}
function ensure(ok:unknown,message=invalid,code=409): asserts ok {
  if(!ok) throw new Failure(message,code)
}
const natural=(n:number)=>Number.isSafeInteger(n)&&n>=0
const decimal=(s:unknown):s is string=>typeof s==='string' && /^(0|[1-9]\d{0,19})$/.test(s)&&BigInt(s)<=0xffffffffffffffffn
function shape(obj:unknown,fields:string) {
  ensure(obj && typeof obj==='object' && !Array.isArray(obj) &&
    Object.keys(obj).sort().join(',')===fields.split(' ').sort().join(','),invalid,400)
}
async function body(req:IncomingMessage & { body?: unknown }) {
  const limit=4096
  let text=''
  if(req.body!==undefined)text=typeof req.body==='string'?req.body:JSON.stringify(req.body)
  else {
    const chunks:Buffer[]=[]
    let size=0
    for await(const buf of req){size+=buf.length;ensure(size<=limit,invalid,413);chunks.push(Buffer.from(buf))}
    text=Buffer.concat(chunks).toString()
  }
  ensure(Buffer.byteLength(text)<=limit,invalid,413)
  try{return JSON.parse(text)}catch{throw new Failure(invalid,400)}
}
async function post(url:string,data:unknown,token?:string) {
  const res=await fetch(url,{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',
    headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
    signal:AbortSignal.timeout(5400),body:JSON.stringify(data)})
  if(res.status===429)throw new Failure('Trading is busy. Try again shortly.',429)
  ensure(res.ok,'Could not verify this market or wallet. Try again.',503)
  return res.json()
}
async function rpc(method:string,params:unknown[]=[]) {
  const r=await post(chain,{jsonrpc:'2.0',id:1,method,params})
  ensure(!r.error&&r.result!=null,'Solana could not confirm this request. Refresh the price.',503)
  return r.result
}
let verifiedUntil=0,wrap=0,active=0
async function verifyNetwork() {
  if(Date.now()<verifiedUntil)return wrap
  const [genesis,rent]=await Promise.all([rpc('getGenesisHash'),rpc('getMinimumBalanceForRentExemption',[165,confirmed])])
  ensure(genesis===SOLANA_MAINNET && natural(rent)&&rent>0&&rent<=3000000)
  wrap=rent;verifiedUntil=Date.now()+30000
  return wrap
}
// The existing authenticated balance endpoint applies the server's exclusions
// to the owner and derived SOLC account before any user-specific RPC reads.
async function eligible(owner:string,origin:string,token:string) {
  try{publicKey(owner)}catch{throw new Failure('Check the Solana address.',400)}
  ensure(owner!==SOLC_MINT_ADDRESS)
  const b=await post(origin+'/classic-solc/balance',{owner,back:false},token)
  ensure(b.owner===owner&&b.mint===SOLC_MINT_ADDRESS&&b.genesis===SOLANA_MAINNET&&decimal(b.units))
  return b.units
}
type Row={accountIndex:number;owner:string;mint:string;uiTokenAmount:{amount:string;decimals:number}}
type Trace={err:unknown;fee:number;preBalances:number[];postBalances:number[];
  preTokenBalances:Row[];postTokenBalances:Row[];logs?:string[]}
type Order=ReturnType<typeof solcOrder>
function results(v:Trace,i:Trade,{tx,swap}:Order) {
  if(v.err){
    if(v.err==='AccountNotFound'||v.logs?.some(s=>/insufficient (funds|lamports)|rent.exempt/i.test(s)))
      throw new Failure('Check your balance and keep SOL for fees and account rent.')
    throw new Failure('This trade could not fill. Refresh the price or reduce the amount.')
  }
  const keys=tx.compileMessage().accountKeys
  const idx=swap.map(k=>keys.findIndex(x=>x.equals(k)))
  const index=(n:number)=>idx[n]!
  ensure(v.err===null&&idx.every(j=>j>=0)&&index(1)===0&&new Set(idx).size===idx.length&&
    v.preBalances.length===keys.length&&v.postBalances.length===keys.length&&
    v.preBalances[index(6)]===0&&v.postBalances[index(6)]===0)
  const delta=(n:number,mint:number,owner:string,create=false)=>{
    const j=index(n)
    function value(rows:Row[],pre:boolean){
      const matches=rows.filter(x=>x.accountIndex===j)
      if(pre&&create&&matches.length===0&&v.preBalances[j]===0)return 0n
      const r=matches[0]
      ensure(matches.length===1&&r&&r.mint===swap[mint]!.toBase58()&&r.owner===owner&&
        r.uiTokenAmount.decimals===(mint===3?6:9)&&decimal(r.uiTokenAmount.amount))
      return BigInt(r.uiTokenAmount.amount)
    }
    return value(v.postTokenBalances,false)-value(v.preTokenBalances,true)
  }
  const buy=i.side==='buy',pool=swap[0]!.toBase58()
  const base=delta(5,3,i.owner,buy),quote=delta(8,4,pool),bb=delta(14,4,buyback.toBase58(),true)
  const exchange=quote+bb,output=buy?base:-exchange,input=buy?exchange:-base
  ensure(delta(7,3,pool)===-base&&bb>=0n&&(buy?quote>0n:quote<0n)&&input>0n&&
    (buy?input<=units(i.amount):input===units(i.amount))&&output>=units(i.minimum),stale)
  // Wrapped SOL transfers move native lamports too. Separate those transfers
  // from rent and never charge the user for an unrelated account.
  let rent=0
  for(let j=1;j<keys.length;j++){
    const before=v.preBalances[j]!,after=v.postBalances[j]!
    if(before===after&&j!==index(8)&&j!==index(14))continue
    ensure(natural(before)&&natural(after))
    const moved=j===index(8)?quote:j===index(14)?bb:0n
    const extra=BigInt(after)-BigInt(before)-moved
    if(!extra)continue
    ensure(extra>0n&&extra<10000000n&&(j===index(12)||(j===index(5)&&buy)||(j===index(14)&&before===0)))
    rent+=Number(extra)
  }
  ensure(natural(v.fee)&&v.fee>0&&rent+v.fee<=10000000&&natural(v.preBalances[0]!)&&natural(v.postBalances[0]!)&&
    BigInt(v.preBalances[0]!)-BigInt(v.postBalances[0]!)===exchange+BigInt(v.fee+rent))
  return {expected:String(output),fee:v.fee,rent}
}
type Quote=Trade&{sol:string;solc:string;mint:string;genesis:string;bps:number;head:Head;issuedAt:number;
  expected:string;fee:number;rent:number}
function ticket(q:Quote,token:string) {
  return createHmac('sha256',token).update('classic:solc-market:v1\0').update(JSON.stringify([
    q.owner,q.mint,q.genesis,q.side,q.amount,q.bps,q.minimum,q.expected,q.sol,q.solc,q.fee,q.rent,
    q.wrapRent,q.head.blockhash,q.head.lastValidBlockHeight,q.issuedAt,
  ])).digest()
}
async function simulate(raw:string,verify:boolean,i:Trade,order:Order){
  const sim=await rpc('simulateTransaction',[raw,{encoding:'base64',sigVerify:verify,...confirmed}])
  return results(sim.value,i,order)
}
function fresh(q:Quote){
  ensure(natural(q.issuedAt)&&Date.now()>=q.issuedAt-2000&&Date.now()-q.issuedAt<30000,stale)
}
async function handle(req:IncomingMessage & {body?:unknown}){
  const {CLASSIC_BRIDGE_ORIGIN:origin,CLASSIC_BRIDGE_TOKEN:token,CLASSIC_BRIDGE_RELEASE:release}=process.env
  ensure(origin&&token&&release===CLASSIC_GENESIS&&/^[-_A-Za-z0-9]{43,128}$/.test(token)&&
    new URL(origin).origin===origin&&origin.startsWith('https://'),'Markets unavailable.',503)
  const data=await body(req)
  if(data?.action==='review'){
    const price=data.amount!==undefined
    shape(data,price?'action owner side amount bps':'action owner')
    const {side,owner,amount,bps}=data
    if(price)ensure((side==='buy'||side==='sell')&&decimal(amount)&&amount!=='0'&&[10,50,100].includes(bps),invalid,400)
    const solc=await eligible(owner,origin,token)
    const [wrapRent,balance,block]=await Promise.all([verifyNetwork(),rpc('getBalance',[owner,confirmed]),
      price?rpc('getLatestBlockhash',[confirmed]):null])
    ensure(natural(balance.value))
    const b={owner,mint:SOLC_MINT_ADDRESS,genesis:SOLANA_MAINNET,sol:String(balance.value),solc}
    if(!price)return b
    const spend=side==='buy'?units(amount):0n
    ensure(side==='buy'||BigInt(solc)>=units(amount),'Insufficient SOLC on Solana.')
    ensure(BigInt(b.sol)>=spend+BigInt(wrapRent+5000),'Insufficient SOL for this trade, fees and account rent.')
    const {blockhash,lastValidBlockHeight}=block.value,head={blockhash,lastValidBlockHeight}
    const trade:Trade={owner,side,amount,minimum:'1',wrapRent}
    const order=solcOrder(trade,head)
    const raw=order.tx.serialize({requireAllSignatures:false}).toString('base64')
    const result=await simulate(raw,false,trade,order)
    ensure(BigInt(b.sol)>=spend+BigInt(wrapRent+result.fee+result.rent),'Keep more SOL for fees and account rent.')
    const minimum=String(swapMin(BigInt(result.expected),bps))
    const q={...b,...trade,...result,minimum,bps,head,issuedAt:Date.now()}
    return {...q,ticket:ticket(q,token).toString('hex')}
  }
  ensure(data?.action==='send',invalid,400)
  shape(data,'action quote signed')
  const {quote:q,signed}=data
  shape(q,'owner mint genesis side amount bps minimum expected sol solc fee rent wrapRent head issuedAt ticket')
  shape(q.head,'blockhash lastValidBlockHeight')
  ensure(typeof q.ticket==='string'&&/^[a-f0-9]{64}$/.test(q.ticket)&&
    timingSafeEqual(Buffer.from(q.ticket,'hex'),ticket(q,token)),stale)
  fresh(q)
  ensure(typeof signed==='string'&&signed.length<=1644)
  const order=solcOrder(q,q.head)
  const wire=Buffer.from(signed,'base64')
  // Only accept a signature over the exact locally constructed message.
  ensure(wire[0]===1&&wire.toString('base64')===signed&&wire.subarray(65).equals(order.tx.serializeMessage()))
  const sig=wire.subarray(1,65)
  order.tx.addSignature(publicKey(q.owner),sig)
  ensure(order.tx.verifySignatures()&&wire.equals(order.tx.serialize()),'Invalid wallet signature.')
  const signature=signatureText(sig)
  const solc=await eligible(q.owner,origin,token)
  ensure(q.side==='buy'||BigInt(solc)>=units(q.amount),'Insufficient SOLC on Solana.')
  ensure(await verifyNetwork()===q.wrapRent,stale)
  const result=await simulate(signed,true,q,order)
  ensure(result.fee<=q.fee&&result.rent<=q.rent,stale)
  fresh(q)
  // Once sent, a timeout is ambiguous. Always recover by the signed ID.
  try{
    const id=await rpc('sendTransaction',[signed,{encoding:'base64',skipPreflight:false,preflightCommitment:'confirmed',maxRetries:3}])
    if(id===signature)return {signature}
  }catch{}
  return {signature,checking:true}
}
export default async function handler(req:IncomingMessage & {body?:unknown},res:ServerResponse) {
  const respond=(status:number,value:unknown)=>{
    res.statusCode=status
    res.setHeader('content-type','application/json')
    res.setHeader('cache-control','private, no-store')
    res.end(JSON.stringify(value))
  }
  if(req.method!=='POST'||req.headers.origin!==site||req.headers['sec-fetch-site']==='cross-site'||
      !/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))
    return respond(403,{message:'Use the SOLC market.',submitted:false})
  if(active>=12)return respond(429,{message:'Trading is busy. Try again shortly.',submitted:false})
  active++
  try{
    const value=await handle(req)
    return respond(200,value)
  }catch(error){
    const f=error instanceof Failure?error:new Failure('Could not verify this order. Refresh the price.',503)
    return respond(f.status,{message:f.message,submitted:false})
  }finally{active--}
}
