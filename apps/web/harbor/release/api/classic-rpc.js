import { gateway } from '../lib/gateway.js'
// Public Classic JSON-RPC. A single request with at most two bounded status reads.
// Never forward caller headers, access the validator socket or retry a submission here.
import {isIP} from 'node:net'
import {randomInt} from 'node:crypto'
const actions=new Set([
 'getHealth','getGenesisHash','getSlot','getBlockHeight','getLatestBlockhash','isBlockhashValid',
 'getMinimumBalanceForRentExemption','getBalance','getAccountInfo','getMultipleAccounts',
 'getTokenAccountBalance','getTokenSupply','getSignatureStatuses','getSignaturesForAddress',
 'getTransaction','getFeeForMessage','simulateTransaction','sendTransaction'
])
const bodyCap=16384, statusCap=25*1024, resultCap=1024*1024
const noArgs=new Set(['getHealth','getGenesisHash','getSlot','getBlockHeight','getLatestBlockhash'])
function signature(s){
 if(typeof s!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s))return false
 let n=0n
 for(const v of s)n=n*58n+BigInt('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'.indexOf(v))
 return (s.match(/^1*/)[0].length)+(n===0n?0:Math.ceil(n.toString(2).length/8))===64
}
function statusParams(p){
 if(!Array.isArray(p)||p.length<1||p.length>2||!Array.isArray(p[0])||
    p[0].length<1||p[0].length>256||!p[0].every(signature))return false
 const cfg=p[1]
 if(p[0].length>128&&cfg?.searchTransactionHistory===true)return false
 return p.length===1||!!cfg&&typeof cfg==='object'&&!Array.isArray(cfg)&&
  Object.keys(cfg).every(k=>k==='searchTransactionHistory'&&typeof cfg[k]==='boolean')
}
function checkedStatuses(r,n){
 const slot=r?.context?.slot
 return Number.isSafeInteger(slot)&&slot>0&&Array.isArray(r.value)&&r.value.length===n&&
  r.value.every(row=>row===null||row?.confirmationStatus==='finalized'&&
   Number.isSafeInteger(row.slot)&&row.slot>0&&row.slot<=slot&&row.confirmations===null&&
   Object.hasOwn(row,'err'))
}
const isId=x=>typeof x==='string' ? /^[A-Za-z0-9_.:-]{1,64}$/.test(x) : Number.isSafeInteger(x)&&x>=0
function clientIP(headers){
 const v=headers['x-vercel-forwarded-for']||headers['x-real-ip']
 return typeof v==='string'&&v.length<64&&!v.includes('%')&&isIP(v)?v:null
}
export default async function handler(req,res){
 res.setHeader('Content-Type','application/json; charset=utf-8')
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Access-Control-Allow-Origin','*')
 res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')
 res.setHeader('Access-Control-Allow-Headers','Content-Type, Solana-Client')
 res.setHeader('Access-Control-Expose-Headers','Retry-After')
 res.setHeader('Access-Control-Max-Age','600')
 let id=null
 function reply(status,body){res.statusCode=status; res.end(body)}
 function reject(code,message,status=200){
  return reply(status,JSON.stringify({jsonrpc:'2.0',id,error:{code,message}}))
 }
 if(req.method==='OPTIONS')return reply(204)
 if(req.method!=='POST'){
  res.setHeader('Allow','POST, OPTIONS')
  return reject(-32600,'Use HTTP POST with a JSON-RPC 2.0 request. See https://solanaclassic.io/docs#rpc',405)
 }
 if(new URL(req.url,'https://solanaclassic.io').search||req.headers['content-encoding']||
    !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return reject(-32600,'Expected application/json.',415)
 const declared=Number(req.headers['content-length']||0)
 if(declared>statusCap)return reject(-32600,'Request too large.',413)
 let payload,body,size
 try{
  const b=req.body
  if(b===undefined){
   let n=0
   const chunks=[]
   for await (const c of req){n+=c.length;if(n>statusCap)return reject(-32600,'Request too large.',413);chunks.push(c)}
   body=Buffer.concat(chunks).toString('utf8')
  }else body=typeof b==='string'?b:Buffer.isBuffer(b)?b.toString('utf8'):JSON.stringify(b)
  size=Buffer.byteLength(body)
  if(size>statusCap)return reject(-32600,'Request too large.',413)
  payload=JSON.parse(body)
 }catch{return reject(-32700,'Invalid JSON.')}
 const statuses=payload?.method==='getSignatureStatuses'
 if((declared>bodyCap||size>bodyCap)&&!statuses)return reject(-32600,'Request too large.',413)
 if(!payload||Array.isArray(payload)||payload.jsonrpc!=='2.0'||!isId(payload.id)||
    typeof payload.method!=='string'||Object.keys(payload).some(k=>!['jsonrpc','id','method','params'].includes(k)))
   return reject(-32600,'Expected a single JSON-RPC 2.0 request with an id.')
 id=payload.id
 if(!actions.has(payload.method))return reject(-32601,'Method not available on Classic public RPC.')
 if(payload.params===null&&noArgs.has(payload.method))payload.params=[]
 if(payload.params!==undefined&&!Array.isArray(payload.params))return reject(-32602,'Expected positional parameters.')
 if(statuses&&!statusParams(payload.params))return reject(-32602,'Expected 1 to 256 signatures and optional searchTransactionHistory.')
 const params=payload.params||[]
 // Both halves must remain in the bounded deployment status path (>8).
 const mid=statuses&&params[0].length>128?Math.ceil(params[0].length/2):0
 const groups=mid?[[params[0].slice(0,mid),...params.slice(1)],[params[0].slice(mid),...params.slice(1)]]:[params]
 const token=process.env.CLASSIC_PUBLIC_RPC_TOKEN,ip=clientIP(req.headers)
 const unavailable=()=>reject(-32005,payload.method==='sendTransaction'?
  'Submission status uncertain. Check the original signature before retrying.':'Classic RPC is temporarily unavailable.',503)
 if(!ip||typeof token!=='string'||!/^[a-zA-Z0-9_-]{64}$/.test(token))return unavailable()
 try{
  const signal=AbortSignal.timeout(14000)
  const partsByGroup=[]
  for(const group of groups){
   const request=JSON.stringify({jsonrpc:'2.0',id,method:payload.method,params:group})
   if(Buffer.byteLength(request)>bodyCap)return reject(-32600,'Request too large.',413)
   const response=await fetch(gateway() + '/rpc',{method:'POST',redirect:'error',credentials:'omit',
    signal,cache:'no-store',
    headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-classic-client-ip':ip},
    body:request})
   if(response.status===429){
    await response.body?.cancel()
    const wait=Number(response.headers.get('retry-after'))
    const fallback=payload.method==='sendTransaction'?randomInt(1,9):2
    res.setHeader('Retry-After',String(Number.isSafeInteger(wait)&&wait>0&&wait<=60?wait:fallback))
    return reject(-32009,'Classic RPC rate limit reached.',429)
   }
   if(response.status!==200||!/^application\/json\b/i.test(response.headers.get('content-type')||'')||
      Number(response.headers.get('content-length')||0)>resultCap) {await response.body?.cancel();return unavailable()}
   const parts=[]
   let n=0
   for await(const part of response.body){n+=part.length;if(n>resultCap)throw Error();parts.push(part)}
   const text=Buffer.concat(parts).toString('utf8')
   const out=JSON.parse(text)
   if(out.jsonrpc!=='2.0'||out.id!==id||('result'in out)===('error'in out)||text.includes(token))return unavailable()
   // Return the original decimal integers, including balances above JS safe integer range.
   if(groups.length===1||'error'in out)return reply(200,text)
   if(!checkedStatuses(out.result,group[0].length))return unavailable()
   partsByGroup.push(out.result)
  }
  // Never claim that an earlier negative lookup was checked through a later slot.
  const slot=Math.min(...partsByGroup.map(r=>r.context.slot))
  const value=partsByGroup.flatMap(r=>r.value.map(row=>row&&row.slot>slot?null:row))
  const combined=JSON.stringify({jsonrpc:'2.0',id,result:{context:{slot},value}})
  if(Buffer.byteLength(combined)>resultCap||combined.includes(token))return unavailable()
  return reply(200,combined)
 }catch{return unavailable()}
}
