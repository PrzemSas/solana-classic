import { site, genesis, urls, lookup, recent, issuance, signature, key, hash, problem } from '../lib/gallery.js'
const routes = new Map([
  ['api/network', 'GET'],
  ['api/status', 'GET'],
  ['api/transactions', 'GET'],
  ['api/address-transactions', 'GET'],
  ['api/gallery', 'GET'],
  ['api/rpc', 'POST'],
  ['api/faucet', 'POST'],
  ['api/upload-assets', 'POST'],
  ['api/upload-gallery', 'POST'],
])
const artwork = /^uploaded-assets\/assets\/([a-f0-9]{64})\/(image\.png|metadata\.json)$/
const safeRead = new Set([
  'getGenesisHash',
  'getHealth',
  'getSlot',
  'getVersion',
  'getBlockHeight',
  'getLatestBlockhash',
])
export function validate(req) {
  const url = new URL(req.url, site)
  const params = url.searchParams
  if (params.getAll('path').length !== 1) problem(404, 'Unknown route.')
  const path = params.get('path')
  params.delete('path')
  const special = artwork.test(path) || /^api\/gallery\/[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(path)
  if ((special ? 'GET' : routes.get(path)) !== req.method) problem(404, 'Unknown route.')
  for (const [k, v] of params) {
    const allowed =
      (path === 'api/gallery' &&
        ((k === 'cursor' && signature.test(v)) || (k === 'limit' && /^\d{1,2}$/.test(v)))) ||
      (path === 'api/transactions' && k === 'cursor' && /^\d{1,10}:\d{1,4}$/.test(v)) ||
      (path === 'api/address-transactions' &&
        ((k === 'address' && key.test(v)) || (k === 'before' && signature.test(v))))
    if (!allowed || params.getAll(k).length !== 1) problem(400, 'Invalid query.')
  }
  const origin = req.headers.origin,
    host = req.headers.host
  const expected = host === '127.0.0.1:4277' ? 'http://' + host : 'https://' + host
  if (
    !artwork.test(path) &&
    ((origin && origin !== expected) || req.headers['sec-fetch-site'] === 'cross-site')
  )
    problem(403, 'Use this site’s network endpoint.')
  if (req.method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    problem(415, 'JSON required.')
  return { path, params }
}
async function read(stream, limit) {
  let size = 0
  const parts = []
  for await (const buf of stream) {
    size += buf.length
    if (size > limit) problem(413, 'Size limit exceeded.')
    parts.push(Buffer.from(buf))
  }
  return Buffer.concat(parts)
}
async function input(req, path) {
  if (req.method !== 'POST') return
  const limit = path === 'api/upload-assets' ? 1500000 : 32768
  let body = req.body
  if (body === undefined) body = await read(req, limit)
  const text = typeof body === 'string' || Buffer.isBuffer(body) ? body.toString() : JSON.stringify(body)
  if (Buffer.byteLength(text) > limit) problem(413, 'Request exceeds network limit.')
  try {
    body = JSON.parse(text)
  } catch {
    problem(400, 'Valid JSON required.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) problem(400, 'Invalid request.')
  if (!req.headers.origin && (path !== 'api/rpc' || !safeRead.has(body.method)))
    problem(403, 'Same origin required.')
  return body
}
function client() {
  const base = process.env.CLASSIC_DEVNET_ORIGIN
  const token = process.env.CLASSIC_DEVNET_TOKEN
  if (!base || !base.startsWith('https://') || new URL(base).origin !== base || base === site ||
      !token || !/^[a-f0-9]{64}$/.test(token))
    problem(503, 'Devnet connection unavailable.')
  async function fetchData(path, body, image = false) {
    const res = await fetch(base + '/classic-studio/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(11500),
    })
    if (!res.ok)
      problem(
        res.status,
        res.status === 429
          ? path === 'api/faucet'
            ? 'Classic Credits are limited to 1,000 requests per wallet per UTC day. If you are below that limit, the shared faucet may be busy. Retry shortly.'
            : 'Devnet is busy. Try again shortly.'
          : res.status === 404
            ? 'Record unavailable.'
            : 'The devnet could not process the request.',
      )
    if (!res.headers.get('content-type')?.includes(image ? 'image/png' : 'application/json'))
      problem(502, 'Invalid devnet response.')
    const bytes = await read(res.body, 2097152)
    if (image) {
      if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
        problem(502, 'Invalid image.')
      return bytes
    }
    return JSON.parse(bytes.toString('utf8'))
  }
  const json = (path, body) => fetchData(path, body)
  async function rpc(method, params = []) {
    const reply = await json('api/rpc', { jsonrpc: '2.0', id: 1, method, params })
    if (reply.error || reply.id !== 1 || reply.jsonrpc !== '2.0')
      problem(503, 'Unable to verify devnet record.')
    return reply.result
  }
  async function file(h, name) {
    const image = name === 'image.png'
    const value = await fetchData('assets/' + h + '/' + name, undefined, image)
    if (image) return value
    // Historical artwork may have an earlier canonical host. Never fetch a metadata URL.
    const source = new URL(value.image)
    if (source.protocol !== 'https:' || source.pathname !== new URL(urls(h).image).pathname ||
        source.username || source.password || source.search || source.hash)
      problem(502, 'Artwork identity mismatch.')
    return {
      name: value.name,
      symbol: value.symbol,
      description: value.description,
      attributes: value.attributes,
      image: urls(h).image,
      properties: { files: [{ uri: urls(h).image, type: 'image/png' }] },
    }
  }
  return { json, rpc, file, base }
}
export default async function network(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  try {
    const { path, params } = validate(req)
    const body = await input(req, path)
    const gateway = client()
    const file = artwork.exec(path)
    let data
    if (file) {
      const [, h, name] = file
      if (
        new Set([
          'ba9b1d3b4fa780f1322258326fdd9b635d1419269e1d26d26da5138f4101aa7d',
          '4a8b18af6a0b64cb1c9515a3023188ecb82a3a7cb6b2d675b3a2c20df8c3bfbf',
        ]).has(h)
      )
        problem(404, 'Artwork unavailable.')
      data = await gateway.file(h, name)
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      if (name === 'image.png') {
        res.setHeader('Cache-Control', 'public,max-age=31536000,immutable')
        res.setHeader('Content-Type', 'image/png')
        return res.end(data)
      }
    } else if (path === 'api/gallery') {
      data = await recent(params, gateway)
      res.setHeader('Cache-Control', 'public, max-age=3, s-maxage=5')
    } else if (path.startsWith('api/gallery/') || path === 'api/upload-gallery') {
      if ((await gateway.rpc('getGenesisHash')) !== genesis) problem(503, 'Network identity mismatch.')
      if (path === 'api/upload-gallery') {
        if (!key.test(body.mint) || !hash.test(body.contentHash) || !signature.test(body.issuanceSignature))
          problem(400, 'Invalid mint receipt.')
        data = await issuance(body.issuanceSignature, gateway, body)
        if (!data) problem(409, 'Mint receipt not verified yet. Check the receipt again.')
      } else data = await lookup(path.split('/')[2], gateway)
    } else {
      data = await gateway.json(path + (params.size ? '?' + params : ''), body)
      if (path === 'api/upload-assets') {
        const h = data.contentHash
        if (
          !hash.test(h) ||
          data.uri !== urls(h).uri ||
          data.image !== urls(h).image ||
          data.mint !== body.mint
        )
          problem(502, 'Asset identity mismatch.')
        data = { ...data, ...urls(h) }
      }
      if (path === 'api/network') {
        if (data.expectedGenesisHash !== genesis || data.hasMonetaryValue !== false)
          problem(503, 'Network identity mismatch.')
        data = { ...data, name: 'Solana Classic devnet' }
      }
      if (['api/transactions', 'api/address-transactions'].includes(path) && data.genesis !== genesis)
        problem(503, 'Network identity mismatch.')
    }
    const text = JSON.stringify(data)
    if (
      text.includes(gateway.base) ||
      /https?:\/\/(?:[a-z0-9.-]+\.)?(?:github\.com|twitter\.com|x\.com|railway\.app)\b/i.test(text)
    )
      problem(404, 'Record unavailable on this site.')
    res.end(text)
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store')
    res.statusCode = e.publicMessage ? e.status : 503
    res.end(JSON.stringify({ error: { message: e.publicMessage ?? 'Devnet temporarily unavailable.' } }))
  }
}
