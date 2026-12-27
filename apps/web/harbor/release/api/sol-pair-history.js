import { gateway } from '../lib/gateway.js'
// Only fixed public, read-only endpoints. No wallet credentials or query passthrough.
const history = '/api/sol-pair-history'
const expected='HxUW7XH54HrJkCNjd296b2rHeuWMTS24opV9qo9uxv5W'
async function load(url, max){
  const r=await fetch(url,{method:'GET',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(7000)})
  if(!r.ok)throw Error()
  const s=await r.text()
  if(Buffer.byteLength(s)>max)throw Error()
  const d=JSON.parse(s)
  const age=Date.now()/1000-d.checkedAt
  if(!Number.isSafeInteger(d.slot)||d.slot<=0||!Number.isFinite(age)||age< -10||age>40)throw Error()
  return d
}
export default async function handler(req,res) {
  const reply=(code,data)=>{
    res.statusCode=code
    res.setHeader('Content-Type','application/json')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cache-Control',code===200?'public,max-age=0,s-maxage=2':'no-store')
    res.setHeader('Access-Control-Allow-Origin','*')
    res.end(JSON.stringify(data))
  }
  if(req.method!=='GET')return reply(405,{})
  const url=new URL(req.url,'https://solanaclassic.io')
  if(url.search&&url.search!=='?book=1')return reply(400,{})
  try{
    const [classic,solana]=await Promise.all([load(gateway()+history,550000),url.search?load(gateway() + '/api/sol-pair-origin',2400):null])
    if(classic.pool!==expected||classic.program!=='G6eSSkKxZmxuxRweMbGnSc77QfyzNmr8ZQyDeELSV2kB'||classic.genesis!=='DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd'||!Array.isArray(classic.entries))throw Error()
    if(!solana)return reply(200,classic)
    if(solana.pool!=='3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC'||solana.genesis!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'||!classic.market)throw Error()
    const asOf=1000*Math.min(classic.checkedAt,solana.checkedAt)
    if(asOf+30000<=Date.now())throw Error()
    return reply(200,{asOf,expiresAt:asOf+30000,solana,classic:{pool:classic.pool,slot:classic.slot,native:classic.market.native,tokens:classic.market.tokens}})
  }catch{return reply(503,{message:'Finalized pool data is temporarily unavailable.'})}
}
