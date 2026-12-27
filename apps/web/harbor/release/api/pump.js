// Only call after verifying the exact mint and its launch slot in the SOLC/Pump catalog.
import { createHash } from 'node:crypto'
import { catalogMint as mintKey, catalogReady } from '../lib/pump-catalog.js'
const mediaGateways = ['https://ipfs.filebase.io/ipfs/', 'https://gateway.pinata.cloud/ipfs/', 'https://pump.mypinata.cloud/ipfs/']
const mediaCache = new Map()

function mediaCid(value) {
  if (typeof value !== 'string' || value.length > 128 || /\s/.test(value)) return null
  const match = /^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/(?:ipfs\.io|[a-z0-9-]{1,63}\.mypinata\.cloud|gateway\.pinata\.cloud|ipfs\.filebase\.io)\/ipfs\/)(Qm[1-9A-HJ-NP-Za-km-z]{44}|b(?:afybei|afkrei)[a-z2-7]{52})$/.exec(value)
  return match?.[1] ?? null
}

function mediaSource(value, issuer, mint) {
  if (typeof value !== 'string' || value.length > 180 || /\s/.test(value)) return null
  if (issuer?.classic) {
    const asset = 'https://solanaclassic.io/uploaded-assets/assets/' + issuer.classic + '/image.png'
    return value === asset ? { urls: [asset] } : null
  }
  if (issuer?.digest) {
    const asset = /^https:\/\/lampos\.xyz\/coin\/([a-f0-9]{64})$/.exec(value)
    return asset ? { urls: ['https://lampos.xyz/coin/' + asset[1]], digest: asset[1] } : null
  }
  if (issuer?.fast) {
    const file = /^https:\/\/fast-ipfs\.com\/async\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.jpg$/.exec(value)
    return file ? { urls: ['https://fast-ipfs.com/async/' + file[1] + '.jpg'], fast: true } : null
  }
  if (issuer?.uxento) {
    const edge = /^https:\/\/edge\.uxento\.io\/image\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(value)
    if (edge) return { urls: ['https://edge.uxento.io/image/' + edge[1]] }
    const ipfs = /^https:\/\/meta\.uxento\.io\/ipfs\/([a-zA-Z0-9]+)$/.exec(value)
    if (ipfs && mediaCid('ipfs://' + ipfs[1]))
      return { urls: ['https://meta.uxento.io/ipfs/' + ipfs[1], ...mediaGateways.slice(0, 2).map(g => g + ipfs[1])] }
    const filebase = /^https:\/\/[a-z0-9-]{1,63}\.myfilebase\.com\/ipfs\/([a-zA-Z0-9]+)$/.exec(value)
    if (filebase) value = 'ipfs://' + filebase[1]
  }
  if (issuer?.rapid) {
    // Recognize only the literal IPFS envelope. Never visit or decode a proxy URL.
    const wrapped = /^https:\/\/image\.solanatracker\.io\/proxy\?url=https%3A%2F%2Fipfs-forward\.solanatracker\.io%2Fipfs%2F([a-zA-Z0-9]+)$/.exec(value)
    if (wrapped) value = 'ipfs://' + wrapped[1]
  }
  const cid = mediaCid(value)
  if (cid) return { urls: mediaGateways.map(g => g + cid), ipfs: true }
  if (issuer?.ipfs && /^https:\/\/j7m\.io\/images\/[0-9a-f]{16}$/.test(value))
    return { urls: [value] }
  if ((issuer?.j7 || issuer?.ipfs) && /^https:\/\/pbs\.twimg\.com\/media\/[A-Za-z0-9_-]{10,32}\.(?:jpg|png|webp)$/.test(value))
    return { urls: [value] }
  if (!issuer) {
    const classic = /^https:\/\/solanaclassic\.io\/uploaded-assets\/assets\/([a-f0-9]{64})\/metadata\.json$/.exec(value)
    if (classic) return { urls: ['https://solanaclassic.io/uploaded-assets/assets/' + classic[1] + '/metadata.json'], classic: classic[1] }
    const fast = 'https://fast-ipfs.com/async/' + mint + '.json'
    if (value === fast) return { urls: [fast], fast: true }
    const uxento = /^https:\/\/meta\.uxento\.io\/data\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(value)
    if (uxento) return { urls: ['https://meta.uxento.io/data/' + uxento[1]], uxento: true }
    const rapid = /^https:\/\/m\.rapidlaunch\.io\/m\/([A-Za-z0-9_-]{9})$/.exec(value)
    if (rapid) return { urls: ['https://m.rapidlaunch.io/m/' + rapid[1]], rapid: true }
    const j7 = /^https:\/\/j7m\.io\/metadata\/([a-f0-9]{16})\.json$/.exec(value)
    if (j7) return { urls: ['https://j7m.io/metadata/' + j7[1] + '.json'], j7: j7[1] }
    const lampos = /^https:\/\/lampos\.xyz\/coin\/([a-f0-9]{64})\.json$/.exec(value)
    if (lampos) return { urls: ['https://lampos.xyz/coin/' + lampos[1] + '.json'], digest: lampos[1] }
  } else if (issuer.j7 || issuer.uxento || issuer.rapid) {
    const direct = 'https://j7m.io/images/' + issuer.j7
    if (issuer.j7 && value === direct) return { urls: [direct] }
    const axiom = /^https:\/\/axiom-sol-v2\.sfo3\.cdn\.digitaloceanspaces\.com\/((?:144\/)?[1-9A-HJ-NP-Za-km-z]{32,44})\.webp$/.exec(value)
    if (axiom) return { urls: ['https://axiom-sol-v2.sfo3.cdn.digitaloceanspaces.com/' + axiom[1] + '.webp'] }
  }
  return null
}

async function mediaAsset(source, picture = false) {
  if (!source) return null
  for (const url of source.urls) {
    try {
      const result = await mediaRead(url, null, picture, source)
      if (result) return result
    } catch { /* A gateway miss may be available on the next fixed origin. */ }
  }
  return null
}

async function mediaRead(url, rpcBody = null, picture = false, source = {}) {
  // Never send a caller-supplied URL, follow a redirect or pass an incoming header.
  const res = await fetch(url, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(rpcBody ? 4000 : picture ? 3200 : 2500),
    ...(rpcBody ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rpcBody) }
      : { method: 'GET' }),
  })
  const max = picture ? 1500000 : 65536
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const binary = !type || type === 'application/octet-stream' || type === 'binary/octet-stream'
  const valid = binary || (picture ? ['image/png', 'image/jpeg', 'image/webp'] : ['application/json', 'text/plain']).includes(type)
  if (res.status !== 200 || res.redirected || !res.body || !valid || Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel()
    throw Error('Unavailable metadata')
  }
  let size = 0
  const chunks = []
  for await (const part of res.body) {
    size += part.byteLength
    if (size > max) throw Error('Media too large')
    chunks.push(part)
  }
  const bytes = Buffer.concat(chunks, size)
  if (source.digest && createHash('sha256').update(bytes).digest('hex') !== source.digest) return null
  if (!picture) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const detected = mediaType(bytes)
  // Fast's UUID.jpg objects are sometimes static WebP served with the JPEG header.
  const mislabeledWebp = source.fast && type === 'image/jpeg' && detected === 'image/webp'
  return detected && (binary || detected === type || mislabeledWebp) ? { bytes, type: detected } : null
}

function mediaType(b) {
  const size = (w, h) => w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 16777216
  const tag = i => b.toString('latin1', i, i + 4)
  if (b.length < 24) return null
  if (b.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    if (b.readUInt32BE(8) !== 13 || tag(12) !== 'IHDR' || !size(b.readUInt32BE(16), b.readUInt32BE(20))) return null
    let pixels = false
    for (let i = 33, n = 0; i + 12 <= b.length && n < 2048; n++) {
      const len = b.readUInt32BE(i), type = tag(i + 4)
      if (type === 'IHDR' || type === 'acTL') return null
      if (type === 'IDAT' && len) pixels = true
      i += len + 12
      if (type === 'IEND') return pixels && !len && i === b.length ? 'image/png' : null
    }
  } else if (b.readUInt16BE(0) === 0xffd8 && b.readUInt16BE(b.length - 2) === 0xffd9) {
    let frame = false
    for (let i = 2, n = 0; i + 4 <= b.length && n < 1024; n++) {
      if (b[i++] !== 0xff) return null
      while (b[i] === 0xff) i++
      const marker = b[i++], len = b.readUInt16BE(i)
      if (len < 2 || i + len > b.length - 2) return null
      if (marker === 0xda) return frame && len >= 6 && i + len < b.length - 2 ? 'image/jpeg' : null
      if (marker >= 0xc0 && marker <= 0xc3) {
        if (frame || len < 8 || !size(b.readUInt16BE(i + 5), b.readUInt16BE(i + 3))) return null
        frame = true
      }
      i += len
    }
  } else if (tag(0) === 'RIFF' && tag(8) === 'WEBP' && b.readUInt32LE(4) === b.length - 8) {
    let frame = false, canvas
    for (let i = 12, n = 0; i + 8 <= b.length && n < 256; n++) {
      const type = tag(i), len = b.readUInt32LE(i + 4), start = i + 8
      i = start + len + (len & 1)
      if (i > b.length || type === 'ANIM' || type === 'ANMF') return null
      if (type === 'VP8X') {
        if (start !== 20 || len !== 10 || (b[start] & 2)) return null
        canvas = [1 + b.readUIntLE(start + 4, 3), 1 + b.readUIntLE(start + 7, 3)]
        if (!size(...canvas)) return null
      } else if (type === 'VP8 ' || type === 'VP8L') {
        if (frame) return null
        let w, h
        if (type === 'VP8 ') {
          if (len <= 10 || b.toString('hex', start + 3, start + 6) !== '9d012a') return null
          w = b.readUInt16LE(start + 6) & 16383
          h = b.readUInt16LE(start + 8) & 16383
        } else {
          if (len <= 5 || b[start] !== 0x2f) return null
          const bits = b.readUInt32LE(start + 1)
          w = 1 + (bits & 16383)
          h = 1 + ((bits >>> 14) & 16383)
        }
        if (!size(w, h) || (canvas && (canvas[0] !== w || canvas[1] !== h))) return null
        frame = true
      }
      if (i === b.length && frame) return 'image/webp'
    }
  }
  return null
}

async function mediaMetadata(mint, slot) {
  const j = await mediaRead('https://api.mainnet-beta.solana.com', {
    jsonrpc: '2.0', id: 1, method: 'getAccountInfo',
    params: [mint, { commitment: 'finalized', minContextSlot: slot, encoding: 'jsonParsed' }],
  })
  const observed = j?.result?.context?.slot, account = j?.result?.value
  if (j?.id !== 1 || j.jsonrpc !== '2.0' || j.error || !Number.isSafeInteger(observed) || observed < slot) return null
  return accountMetadata(mint, account)
}

async function accountMetadata(mint, account) {
  const parsed = account?.data?.parsed, info = parsed?.info, list = info?.extensions
  if (!mintKey(mint) || account?.owner !== 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' || account.executable !== false ||
    parsed?.type !== 'mint' || info?.isInitialized !== true || info.decimals !== 6 ||
    info.mintAuthority !== null || info.freezeAuthority !== null || !Array.isArray(list)) return null
  const pointers = list.filter(x => x?.extension === 'metadataPointer')
  const metadata = list.filter(x => x?.extension === 'tokenMetadata')
  const meta = metadata[0]?.state
  if (pointers.length !== 1 || pointers[0].state?.metadataAddress !== mint ||
    metadata.length !== 1 || meta?.mint !== mint) return null
  const source = mediaSource(meta.uri, null, mint)
  if (!source) return null
  const result = { uri: meta.uri, description: '', picture: null }
  try {
    const doc = await mediaAsset(source)
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) ||
      (!source.ipfs && (typeof doc.name !== 'string' || typeof doc.symbol !== 'string')) ||
      (doc.mint !== undefined && doc.mint !== mint) ||
      (doc.name !== undefined && doc.name !== meta.name) ||
      (doc.symbol !== undefined && doc.symbol !== meta.symbol)) return result
    if (typeof doc.description === 'string') {
      result.description = Array.from(doc.description.normalize('NFC').replace(/\s+/gu, ' ')
        .replace(/[\p{Cc}\p{Cf}\p{Cs}<>]/gu, '').trim()).slice(0, 1000).join('')
    }
    result.picture = mediaSource(doc.image, source)
  } catch { /* Keep the on-chain URI when the fixed gateway is offline. */ }
  return result
}

// Batch callers supply the finalized, jsonParsed account for a verified listing.
export async function resolveMintPicture(mint, accountInfo) {
  try {
    const data = await accountMetadata(mint, accountInfo)
    return await mediaAsset(data?.picture, true)
  } catch { return null }
}

export async function pumpMedia(mint, slot, image) {
  if (!mintKey(mint) ||
    !Number.isSafeInteger(slot) || slot <= 0 || typeof image !== 'boolean') return null
  try {
    const key = mint + ':' + slot
    let cached = mediaCache.get(key)
    if (!cached || cached.until <= Date.now()) {
      if (mediaCache.size >= 128) mediaCache.delete(mediaCache.keys().next().value)
      cached = { until: Date.now() + 60000, promise: mediaMetadata(mint, slot).catch(() => null) }
      mediaCache.set(key, cached)
    }
    const data = await cached.promise
    if (!data) return null
    if (image) return await mediaAsset(data.picture, true)
    return { uri: data.uri, description: data.description, hasImage: !!data.picture }
  } catch {
    return null
  }
}
// Only send public launch identifiers to the configured index. The index checks
// the finalized transaction and pair before it can report a listing.
function launchSignature(value) {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value)) return false
  let n = 0n
  for (const c of value) n = n * 58n + BigInt(alphabet.indexOf(c))
  return n > 0n && value.match(/^1*/)[0].length + Math.ceil(n.toString(2).length / 8) === 64
}

async function register(req, res, json) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Max-Age', '600')
    res.statusCode = 204
    return res.end()
  }
  const invalid = () => json(400, {error:'Send only the Pump.fun mint and launch signature as JSON.'})
  const large = () => json(413, {error:'Registration exceeds 512 bytes.'})
  if (req.method !== 'POST' || !/^\/api\/pump\/?$/.test(req.url)) return invalid()
  const headers = req.headers
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(headers['content-type'] || '') ||
      headers['content-encoding']) return json(415, {error:'Use application/json with UTF-8.'})
  const length = headers['content-length']
  if (headers['transfer-encoding'] || (length !== undefined && !/^\d+$/.test(length))) return invalid()
  if (Number(length) > 512) return large()
  let payload
  try {
    let raw = req.body
    if (raw === undefined) {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk)
        if (size > 512) return large()
        chunks.push(Buffer.from(chunk))
      }
      raw = Buffer.concat(chunks)
    }
    if (Buffer.isBuffer(raw)) {
      if (raw.length > 512) return large()
      raw = raw.toString('utf8')
    }
    // Vercel may already have parsed the body. Also bound the original wire size above.
    if (typeof raw !== 'string') raw = JSON.stringify(raw)
    if (Buffer.byteLength(raw) > 512) return large()
    // Both allowed values are base58. Any extra colon indicates an extra or duplicate field.
    if (raw.split(':').length !== 3) return invalid()
    payload = JSON.parse(raw)
  } catch { return invalid() }
  if (!payload || Array.isArray(payload) || Object.keys(payload).length !== 2 ||
      !Object.hasOwn(payload, 'mint') || !Object.hasOwn(payload, 'signature') ||
      !mintKey(payload.mint) || !launchSignature(payload.signature)) return invalid()

  const {mint, signature} = payload
  const codes = {listed:200, pending:202, invalid:422, limited:429, unavailable:503}
  const send = status => {
    const body = {status, listed:status === 'listed', mint, signature, quoteMint}
    if (status === 'listed' || status === 'pending') body.marketUrl = 'https://solanaclassic.io/markets?pump=' + mint
    if (status === 'pending' || status === 'limited' || status === 'unavailable') {
      body.retryAfterSeconds = status === 'pending' ? 3 : 60
      res.setHeader('Retry-After', String(body.retryAfterSeconds))
    }
    return json(codes[status], body)
  }
  try {
    const origin = process.env.CLASSIC_BRIDGE_ORIGIN
    if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin) return send('unavailable')
    const response = await fetch(origin + '/classic-discovery/solc-pairs/register', {
      method:'POST', credentials:'omit', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(12000),
      headers:{'content-type':'application/json'}, body:JSON.stringify({mint, signature}),
    })
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (response.redirected || !response.body || type !== 'application/json' ||
        Number(response.headers.get('content-length')) > 1024) {
      await response.body?.cancel()
      return send('unavailable')
    }
    let size = 0
    const chunks = []
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 1024) return send('unavailable')
      chunks.push(chunk)
    }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (result?.mint !== mint || result.signature !== signature || typeof result.status !== 'string' ||
        !Object.hasOwn(codes, result.status) || codes[result.status] !== response.status) return send('unavailable')
    return send(result.status)
  } catch { return send('unavailable') }
}
// Launch lookup and registration. Never accept uploaded metadata, a wallet or a transaction.
const directory = 'https://solanaclassic.io/api/markets/pump-stats'
const quoteMint = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
const solana = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
let boardCache
async function readDirectory() {
  // Use the same filtered, merged list as Markets so direct and third-party launches agree.
  const response = await fetch(directory, {
    method:'GET', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(6500),
  })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > 4000000)
    throw Error('Market list unavailable')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 4000000) throw Error('Market list too large')
    chunks.push(chunk)
  }
  const catalog = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const age = Math.floor(Date.now()/1000) - catalog.asOf
  if (catalog.genesis !== solana || catalog.quote !== quoteMint || !Array.isArray(catalog.entries) ||
      !catalog.entries.length || !Number.isSafeInteger(catalog.slotChecked) || catalog.slotChecked <= 0 ||
      !Number.isSafeInteger(catalog.asOf) || age < -60 || age > 600) throw Error('Market list incomplete')
  const rows = new Map()
  for (const row of catalog.entries) {
    if (typeof row?.mint !== 'string' || rows.has(row.mint)) throw Error('Malformed market list')
    rows.set(row.mint, row)
  }
  return {rows, partial:catalog.discoveryPartial !== false, checkedAt:catalog.asOf, slot:catalog.slotChecked}
}
function freshDirectory() {
  if (!boardCache || boardCache.until <= Date.now())
    boardCache = { until:Date.now()+15000, request:readDirectory() }
  return boardCache.request
}
// A new proof can land before a cached leaderboard is refreshed.
// Consult the single-record index directly on misses. Never cache a negative lookup.
async function registered(mint) {
  const origin = typeof process === 'undefined' ? '' : process.env.CLASSIC_BRIDGE_ORIGIN
  if (!origin) return null
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin) throw Error('Unknown index')
  const r=await fetch(origin+'/classic-discovery/solc-pairs?registered='+mint,{
    method:'GET',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(3000)})
  if (r.status === 404) { await r.body?.cancel(); return null }
  if (!r.ok || !r.body || Number(r.headers.get('content-length')) > 16384) throw Error('Index unavailable')
  const chunks=[]
  let size=0
  for await (const c of r.body) {
    size+=c.length
    if(size>16384)throw Error('Oversized index response')
    chunks.push(c)
  }
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (value.genesis!==solana || value.quote!==quoteMint || !Number.isSafeInteger(value.asOf) ||
      Math.abs(Date.now()/1000-value.asOf)>600 || !Number.isSafeInteger(value.slotChecked) ||
      value.entry?.mint!==mint || !value.entry.discoveryOnly || !value.entry.external) throw Error('Bad market record')
  return value.entry
}
export default async function handler(req,res) {
  res.setHeader('Access-Control-Allow-Origin','*')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cache-Control','no-store')
  const json = (code, body, ttl=0) => {
    res.statusCode = code
    res.setHeader('Content-Type','application/json; charset=utf-8')
    if (ttl) res.setHeader('Cache-Control','public, max-age=0, s-maxage='+ttl)
    return res.end(JSON.stringify(body))
  }
  if (!catalogReady && (req.method === 'GET' || req.method === 'POST'))
    return json(503, {error:'Market status unavailable.'})
  if (req.method === 'OPTIONS' || req.method === 'POST') return register(req,res,json)
  const invalid = () => json(400, {error:'Expected one Solana token mint. Optional image or metadata flag must be 1.'})
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET, POST, OPTIONS')
    return json(405, {error:'Use GET for market details or POST for launch registration.'})
  }
  if (req.url.length > 240 || req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) !== 0) return invalid()
  const params = new URL(req.url, 'https://solanaclassic.io').searchParams
  const mint = params.get('mint')
  const image = params.get('image') === '1'
  const metadata = params.get('metadata') === '1'
  if (!mintKey(mint) || (image && metadata) || params.size !== (image || metadata ? 2 : 1)) return invalid()
  try {
    const board = await freshDirectory()
    const remaining = () => board.checkedAt + 600 - Math.floor(Date.now()/1000)
    if (remaining() < 0) throw Error('Stale markets')
    const row = board.rows.get(mint) || await registered(mint)
    const base = {mint, quoteMint, network:'solana-mainnet', checkedAt:board.checkedAt, slotChecked:board.slot}
    if (!row) {
      if (board.partial) throw Error('Incomplete markets')
      if (image) return json(404,{error:'Image unavailable.'})
      res.setHeader('Retry-After','60')
      return json(200,{...base, listed:false, status:'not_found', retryAfterSeconds:60})
    }
    if (row.mint !== mint || !Number.isSafeInteger(row.slot) || row.slot < 1 ||
        typeof row.name !== 'string' || !row.name || typeof row.symbol !== 'string' || !row.symbol ||
        (row.quote !== undefined && row.quote !== quoteMint) ||
        typeof row.signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(row.signature)) throw Error('Invalid market')
    const pinned = typeof row.imageHash === 'string' && /^[a-f0-9]{64}$/.test(row.imageHash) && /[1-9a-f]/.test(row.imageHash)
    if (image) {
      const media = await pumpMedia(mint,row.slot,true).catch(()=>null)
      if (!media) return json(404,{error:'Image unavailable.'},30)
      res.statusCode = 200
      res.setHeader('Content-Type',media.type)
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox")
      res.setHeader('Cache-Control','public, max-age=300, s-maxage=3600')
      return res.end(media.bytes)
    }
    const output = {...base, listed:true, status:'listed', name:row.name, symbol:row.symbol,
      launchSlot:row.slot, launchSignature:row.signature,
      marketUrl:'https://solanaclassic.io/markets?pump='+mint,
      imageUrl:pinned ? 'https://solanaclassic.io/api/markets/image/'+row.imageHash : 'https://solanaclassic.io/api/pump?mint='+mint+'&image=1'}
    if (metadata) output.metadata = await pumpMedia(mint,row.slot,false).catch(()=>null)
    if (remaining() < 0) throw Error('Stale markets')
    return json(200,output,Math.min(metadata ? 120 : 20, remaining()))
  } catch {
    res.setHeader('Retry-After','60')
    return json(503,{error:'Market status unavailable. Retry in one minute.'})
  }
}
