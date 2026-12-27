// Market data only. No credentials, transaction bodies or user-controlled origins.
const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const quote = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
const key = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
// Only the server knows which mint is excluded. Missing or malformed
// policy disables lookups, including the fallback to the older catalog.
const hidden = process.env.CLASSIC_EXCLUDED_MINT
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function mintAddress(value) {
  if (!key(value)) return false
  let n = 0n
  for (const char of value) n = n * 58n + BigInt(alphabet.indexOf(char))
  return n > 0n && value.match(/^1*/)[0].length + Math.ceil(n.toString(2).length / 8) === 32
}
export const catalogReady = mintAddress(hidden) && hidden !== quote
export const catalogMint = value => catalogReady && value !== hidden && value !== quote && mintAddress(value)
const domain = x => x?.genesis === genesis && x.quote === quote
const valid = x => x?.external === true && x.discoveryOnly === true && catalogMint(x.mint) &&
  key(x.owner) && Number.isSafeInteger(x.slot) && x.slot>0 &&
  /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x.signature) && typeof x.symbol === 'string' &&
  typeof x.name === 'string' && ['curve','amm','migrating','unavailable'].includes(x.venue) &&
  (x.venue==='curve'||x.venue==='amm' ? key(x.pool) && (x.price===null || (Number.isFinite(x.price) && x.price>0)) : x.pool===null)
const now=()=>Math.floor(Date.now()/1000)
const path='/classic-discovery/solc-pairs'
async function query(origin,mode,mint){
  if (!catalogReady || !origin || new URL(origin).origin!==origin || !origin.startsWith('https://')) return null
  if(mode && (!['has','mint'].includes(mode)||!catalogMint(mint)))return null
  const r=await fetch(origin+path+(mode?'?'+mode+'='+mint:''),{
    method:'GET',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(mode==='mint'?9500:3600)})
  if(!r.ok || Number(r.headers.get('content-length'))>3800000)return null
  const payload=await r.json()
  if(!domain(payload)||!Number.isSafeInteger(payload.slotChecked)||
    !Number.isSafeInteger(payload.asOf)||payload.asOf>now()+60||payload.asOf<now()-3600)return null
  return payload
}
let cache
export async function catalog(origin){
  if(cache?.origin===origin&&cache.until>Date.now())return cache.request
  const request=query(origin).then(j=>{
    if(!Array.isArray(j?.entries)||!j.entries.length||!j.entries.every(valid))return null
    return j
  }).catch(()=>null)
  cache={origin,request,until:Date.now()+16000}
  return request
}
export function merge(data,board){
  if (!catalogReady) return null
  const legacy=domain(data)&&Array.isArray(data.entries)
  const allowed = row => catalogMint(row?.mint)
  if(!board||!domain(board))return legacy?{...data,entries:data.entries.filter(allowed),discoveryPartial:true}:null
  // Preserve the relay's original entries, including their special trade and receipt behavior.
  const rows=new Map(board.entries.filter(allowed).map(x=>[x.mint,x]))
  if(legacy)for(const r of data.entries){
    if(!allowed(r))continue
    rows.set(r.mint,r)
  }
  const entries=[...rows.values()].sort((x,y)=>y.slot-x.slot||x.mint.localeCompare(y.mint))
  return {genesis,quote,entries,slotChecked:board.slotChecked,asOf:board.asOf,discoveryPartial:!!board.partial||!legacy}
}
export async function detail(origin,body){
  try{
    const q=JSON.parse(body)
    if(!q||Object.keys(q).length!==1||!key(q.mint))return null
    const j=await query(origin,'mint',q.mint)
    if(!valid(j)||j.mint!==q.mint||!Array.isArray(j.trades)||!Array.isArray(j.chart))return null
    return j
  }catch{return null}
}
export async function tracking(origin,mint,row){
  if(!catalogMint(mint))return null
  if(row?.mint!==mint||row.tracked!==false||row.state!=='review')return row
  try{
    const j=await query(origin,'has',mint)
    if(j?.mint===mint && j.tracked===true)return {...row,tracked:true}
  }catch{}
  return row
}
