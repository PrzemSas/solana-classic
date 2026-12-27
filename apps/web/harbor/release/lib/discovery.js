import { catalogMint, catalogReady, tracking } from './pump-catalog.js'
const site = 'https://solanaclassic.io'
const solc = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
export async function proxy(req, res, mode) {
  const book = mode === 'book'
  const submit = req.method === 'POST'
  const send = (code, obj) => {
    res.statusCode = code
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    if (book) res.setHeader('Access-Control-Allow-Origin', '*')
    res.end(JSON.stringify(obj))
  }
  if (req.method !== 'GET' && !(submit && !book)) return send(405, { message: 'Method unavailable.' })
  const search = new URL(req.url, site).searchParams,
    key = book ? 'size' : 'mint'
  if ([...search.keys()].some((k) => k !== key) || search.getAll(key).length > 1)
    return send(400, { message: 'Unexpected query.' })
  const value = search.get(key) ?? (book ? '1000' : '')
  // The native profile and existing trading quotes are independent of Pump discovery.
  const thirdParty = !book && value !== solc
  if (thirdParty && !catalogReady)
    return send(503, { message: 'Mint lookup unavailable. Try again shortly.' })
  if (
    book
      ? !/^(0|[1-9]\d{0,10})(\.\d{1,6})?$/.test(value) ||
        Number(value) <= 0 ||
        Number(value) > 18446744073.70955
      : thirdParty && !catalogMint(value)
  )
    return send(400, {
      message: book ? 'Enter a positive SOLC size with up to six decimals.' : 'Invalid mint.',
    })
  if (
    submit &&
    (req.headers.origin !== site ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['x-classic-list'] !== '1' ||
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length'] || 0) !== 0)
  )
    return send(403, { message: 'Request a listing on Solana Classic.' })
  try {
    const origin = process.env.CLASSIC_BRIDGE_ORIGIN
    if (!origin || new URL(origin).origin !== origin || !origin.startsWith('https://')) throw Error()
    // The discovery service is public. Never forward credentials, cookies or request bodies.
    const upstream = await fetch(
      origin + '/classic-discovery/' + mode + '?' + key + '=' + encodeURIComponent(value),
      {
        method: req.method,
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(16500),
        headers: submit ? { 'X-Classic-List': '1', Origin: site } : {},
      },
    )
    if (![200, 400, 404, 409, 422, 429].includes(upstream.status)) throw Error()
    const data = await upstream.json()
    if (!book && (upstream.ok || data?.mint !== undefined) && data?.mint !== value) throw Error()
    return send(upstream.status, thirdParty && !submit && upstream.ok ? await tracking(origin, value, data) : data)
  } catch {
    return send(503, {
      message: book ? 'Quotes unavailable.' : 'Mint lookup unavailable. Try again shortly.',
    })
  }
}
