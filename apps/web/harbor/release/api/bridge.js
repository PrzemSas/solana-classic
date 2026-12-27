import { catalog, catalogMint, catalogReady, merge, detail } from '../lib/pump-catalog.js'
const mint = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
const closed = {
  state: 'unavailable',
  mode: 'production',
  mint,
  rate: '1:1',
  decimals: 6,
  depositsEnabled: false,
  returnsEnabled: false,
  availableNativeUnits: '0',
  availableOriginUnits: '0',
  maxAmount: '0',
  bridge: null,
  sourceGenesis: null,
  destinationGenesis: null,
  sourceProgram: null,
  destinationProgram: null,
  reason: 'BRIDGE_CHECKS',
  message: 'Bridge checks pending. Try again shortly.',
}
// Keep infrastructure details private. Only fixed public messages leave this proxy.
const notices = {
  BRIDGE_CHECKS: closed.message,
  BRIDGE_CLOSED: closed.message,
  BRIDGE_RPC: 'Network check delayed. Try again shortly.',
  BRIDGE_FEES: 'The bridge needs more funds for network fees. The operator handles this.',
  BRIDGE_HOLD: 'Bridge maintenance. Keep any pending receipt.',
  DEPOSITS_PAUSED: 'New deposits to Classic are paused.',
  RETURNS_PAUSED: 'Returns to Solana are paused.',
}
const errors = {
  ...notices,
  BRIDGE_BUSY: 'The bridge queue is full. Try again shortly.',
  RATE_LIMITED: 'Too many requests. Try again shortly.',
  BRIDGE_LIMIT: 'Amount exceeds the bridge limit.',
  RESERVE_CAPACITY: 'Bridge capacity changed. Review the amount again.',
  RECIPIENT: 'Use the same wallet on both networks and deposit at least 0.01 SOLC.',
  INVALID_RECIPIENT: 'The destination must be a wallet.',
  RECIPIENT_RENT: 'The amount is too small to create the destination account.',
  INSUFFICIENT_SOLC: 'Not enough SOLC. For returns, leave 0.005 SOLC per transfer for fees and receipt rent.',
  BRIDGE_EXPIRED: 'The prepared transfer expired.',
  BRIDGE_SIGNATURE: 'The signature could not be verified.',
  BRIDGE_RECEIPT_NOT_FOUND: 'Bridge receipt not found.',
}
function publicCode(value, allowed) {
  const code = value?.reason ?? value?.code ?? value?.error?.code
  return typeof code === 'string' && Object.hasOwn(allowed, code) ? code : undefined
}
function unavailable(reason = 'BRIDGE_CHECKS') {
  return { ...closed, reason, maintenance: reason === 'BRIDGE_HOLD', message: notices[reason] }
}
function statusView(s, release, ok) {
  if (s?.mode !== 'production' || s.mint !== mint || s.destinationGenesis !== release) return closed
  const reason = s.maintenance === true ? 'BRIDGE_HOLD' : publicCode(s, notices)
  if (!ok || s.state !== 'ready' || ['BRIDGE_HOLD', 'BRIDGE_RPC', 'BRIDGE_CLOSED', 'BRIDGE_CHECKS'].includes(reason))
    return unavailable(reason)
  if (s.maintenance !== undefined && s.maintenance !== false) return closed
  if (s.rate !== '1:1' || s.decimals !== 6 ||
      s.sourceGenesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' ||
      s.bridge !== '8nfaLjomTj1YqqN8cx7uuxWZG8bC8mwiqM1DwchFRjRD' ||
      s.sourceProgram !== 'ER7JZoX3nuP72N5UUxz9ngnvzBkhgAcBEzY2TJZx89zh' ||
      s.destinationProgram !== '8hdupv9KSkH1kLLeaUGPRMVrANnva9BGHY7RBxU4pPg7') return closed
  // The legacy relay omitted returnsEnabled. Never infer an open route from a fee warning.
  const depositsEnabled = s.depositsEnabled === true && reason !== 'DEPOSITS_PAUSED'
  const returnsEnabled = (s.returnsEnabled === true || (s.returnsEnabled === undefined && reason !== 'BRIDGE_FEES')) &&
    reason !== 'RETURNS_PAUSED'
  if (reason === 'BRIDGE_FEES' && depositsEnabled && returnsEnabled) return unavailable(reason)
  if (!depositsEnabled && !returnsEnabled) return unavailable(reason)
  const units = v => typeof v === 'string' && /^(0|[1-9]\d{0,19})$/.test(v)
  if (!units(s.maxAmount) || (depositsEnabled && !units(s.availableNativeUnits)) ||
      (returnsEnabled && !units(s.availableOriginUnits))) return closed
  const expanded = s.solcCapacity !== undefined || s.maxReturnAmount !== undefined
  if (expanded && (s.solcCapacity !== 'inbound-20m-100m' || s.maxAmount !== '20000000000000' ||
      s.maxReturnAmount !== '1000000000000')) return closed
  const pause = reason ?? (!depositsEnabled ? 'DEPOSITS_PAUSED' : !returnsEnabled ? 'RETURNS_PAUSED' : undefined)
  return {
    state: 'ready', mode: 'production', mint, rate: '1:1', decimals: 6,
    bridge: s.bridge, sourceGenesis: s.sourceGenesis, destinationGenesis: release,
    sourceProgram: s.sourceProgram, destinationProgram: s.destinationProgram,
    depositsEnabled, returnsEnabled, maintenance: false, reason: pause,
    // Old clients rely on capacity rather than the new direction flags.
    availableNativeUnits: depositsEnabled ? s.availableNativeUnits : '0',
    availableOriginUnits: returnsEnabled ? s.availableOriginUnits : '0',
    maxAmount: s.maxAmount, maxReturnAmount: s.maxReturnAmount, solcCapacity: s.solcCapacity,
    message: pause ? notices[pause] : 'SOLC bridge online in both directions.',
  }
}
const id = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const read = new RegExp('^(status|receipts/' + id + ')$'),
  write = new RegExp('^(balance|prepare|submit/' + id + ')$')
export default async function bridge(req, res) {
  const url = new URL(req.url, 'https://solanaclassic.io')
  const send = (status, data) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(data))
  }
  const path = url.searchParams.get('path') ?? ''
  const image = req.method === 'GET' && /^markets\/image\/[a-f0-9]{64}$/.test(path)
  const uploading = path === 'markets/logo'
  const limit = uploading ? 900000 : 4096
  const market =
    image ||
    (req.method === 'GET' && ['markets/snapshot', 'markets/pump-list', 'markets/pump-stats', 'markets/feed'].includes(path)) ||
    (req.method === 'POST' &&
      /^markets\/(snapshot|simulate|submit|receipt|transaction|check|send|account|trades|logo|pump-(?:receipt|review|send|detail|swap-(?:review|send|status))|paired-(?:quote|send|status|review))$/.test(
        path,
      ))
  if (
    [...url.searchParams].length !== 1 ||
    !(market || (req.method === 'GET' && read.test(path)) || (req.method === 'POST' && write.test(path)))
  )
    return send(404, { message: 'Unknown route.' })
  if (
    req.method === 'POST' &&
    (req.headers.origin !== 'https://solanaclassic.io' ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
  )
    return send(403, { message: 'Use the Classic bridge.' })
  const offline = () =>
    market
      ? send(503, { message: 'Markets unavailable. Check any pending receipt before retrying.' })
      : path === 'status'
        ? send(200, closed)
        : path === 'prepare'
          ? send(503, { code: 'BRIDGE_CHECKS', message: 'Could not prepare the transfer. Try again shortly.' })
          : send(503, { message: 'Bridge unavailable. Check your receipt before retrying.' })
  const {
    CLASSIC_BRIDGE_ORIGIN: origin,
    CLASSIC_BRIDGE_TOKEN: token,
    CLASSIC_BRIDGE_RELEASE: release,
  } = process.env
  if (!origin || !token || release !== 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd') return offline()
  try {
    const target = new URL(origin)
    if (
      target.origin !== origin ||
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      !/^[-_A-Za-z0-9]{43,128}$/.test(token)
    )
      return offline()
    let body
    if (req.method === 'POST') {
      if (req.body !== undefined) {
        body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
      } else {
        const chunks = []
        let size = 0
        for await (const buf of req) {
          size += buf.length
          if (size > limit) return send(413, {})
          chunks.push(Buffer.from(buf))
        }
        body = Buffer.concat(chunks).toString()
      }
      if (Buffer.byteLength(body) > limit) return send(413, {})
      if (path === 'markets/simulate' || path === 'markets/submit') {
        const intent = JSON.parse(body)?.intent
        if (intent?.action === 'launch' && intent.curve !== false)
          return send(409, {
            message: 'New launches use direct AMM pools. Refresh Launchpad and enter the starting liquidity.',
          })
      }
    }
    const listing = path === 'markets/pump-list' || path === 'markets/pump-stats'
    const lookup = path === 'markets/pump-detail'
    if ((listing || lookup) && !catalogReady) return offline()
    let requestedMint
    if (lookup) {
      // Check before contacting either the original relay or the discovery fallback.
      const query = JSON.parse(body)
      if (!catalogMint(query?.mint) || Object.keys(query).length !== 1)
        return send(400, { message: 'Invalid mint.' })
      requestedMint = query.mint
      body = JSON.stringify({ mint: requestedMint })
    }
    const board = listing ? catalog(origin) : null
    const r = await fetch(origin + '/classic-solc/' + path, {
      method: req.method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(listing ? 8000 : 18000),
    }).catch(error => {
      if (listing) return null
      throw error
    })
    if (board) {
      const merged=merge(r?.ok ? await r.json().catch(()=>null) : null, await board)
      return merged ? send(200,merged) : offline()
    }
    if (lookup && r.status === 404) {
      const coin=await detail(origin,body)
      if(coin)return send(200,coin)
    }
    if (path === 'status') {
      const json = await r.json()
      if (!r.ok && !json?.state) return send(200, unavailable(publicCode(json, notices)))
      return send(200, statusView(json, release, r.ok))
    }
    if (!market && !r.ok) {
      const code = publicCode(await r.json(), errors)
      if (![400, 404, 409, 429, 503].includes(r.status)) return offline()
      if (!code) {
        if (r.status === 503) return offline()
        return send(r.status, { message: 'Could not verify the transfer. Check any pending receipt.' })
      }
      const caution = path.startsWith('submit/') ? ' Check your receipt before retrying.' : ''
      return send(r.status, { code, message: errors[code] + caution })
    }
    if (!r.ok && ![400, 404, 409, 429].includes(r.status)) return offline()
    const json = await r.json()
    if (lookup && (r.ok || json?.mint !== undefined) && json?.mint !== requestedMint) return offline()
    if (image && r.ok) {
      const bytes = Buffer.from(json.png, 'base64')
      const { createHash } = await import('node:crypto')
      if (
        bytes.length > 660000 ||
        createHash('sha256').update(bytes).digest('hex') !== path.split('/')[2] ||
        bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
      )
        return offline()
      res.setHeader('Content-Type', 'image/png')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      return res.end(bytes)
    }
    if (r.ok && path === 'markets/snapshot' && json.genesis !== release) return offline()
    return send(r.status, json)
  } catch {
    return offline()
  }
}
