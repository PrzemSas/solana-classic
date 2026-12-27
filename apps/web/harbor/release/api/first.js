import { createHash } from 'node:crypto'

export default async function first(req, res) {
  const site = 'https://solanaclassic.io'
  const send = (status, data) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(data))
  }
  const write = req.method === 'POST'
  if (!write && req.method !== 'GET') return send(405, { message: 'Unsupported method.' })
  const search = new URL(req.url, site).searchParams
  if (
    search.size > (write ? 0 : 1) ||
    [...search].some(([k, v]) =>
      k === 'name' ? v.length > 64 : !['before', 'entry'].includes(k) || !/^[1-9]\d{0,6}$/.test(v),
    )
  )
    return send(400, { message: 'Check the name or receipt number.' })
  const preview = !process.env.VERCEL && process.env.CLASSIC_ROLL_LOCAL === '1'
  let body
  const headers = {}
  if (write) {
    if (
      (preview
        ? !/^http:\/\/127\.0\.0\.1:\d+$/.test(req.headers.origin || '')
        : req.headers.origin !== site) ||
      req.headers['x-classic-roll'] !== '1' ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['content-type'] !== 'application/json' ||
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length']) > 384
    )
      return send(403, { message: 'Add your name from solanaclassic.io/first.' })
    try {
      let data = req.body
      if (data === undefined) {
        let buf = ''
        for await (const chunk of req) {
          buf += chunk
          if (buf.length > 384) throw Error()
        }
        data = buf
      }
      if (typeof data === 'string' || Buffer.isBuffer(data)) data = JSON.parse(String(data))
      if (!data || typeof data.name !== 'string' || Object.keys(data).length !== 1 || data.name.length > 64)
        throw Error()
      body = JSON.stringify({ name: data.name })
    } catch {
      return send(400, { message: 'Submit only a short public name.' })
    }
    const address = preview
      ? 'local'
      : req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.headers['x-forwarded-for']
    if (typeof address !== 'string') return send(403, { message: 'Please try again from Classic.' })
    headers['Content-Type'] = 'application/json'
    headers['X-Roll-Bucket'] = createHash('sha256')
      .update('first/' + Math.floor(Date.now() / 86400000) + '/' + address.split(',')[0].trim())
      .digest('hex')
      .slice(0, 32)
  }
  try {
    const origin = preview ? 'http://127.0.0.1:14628' : process.env.CLASSIC_BRIDGE_ORIGIN
    if (!origin || new URL(origin).origin !== origin || (!preview && !origin.startsWith('https://')))
      throw Error()
    const response = await fetch(origin + '/classic-roll' + (search.size ? '?' + search : ''), {
      method: req.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(6500),
    })
    if (response.status === 429)
      return send(429, { message: 'Too many requests. Try again in a few minutes.' })
    if (![200, 201, 400, 404, 409].includes(response.status)) throw Error()
    const data = await response.json()
    if (response.status === 200 && !search.size)
      res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=3')
    return send(response.status, data)
  } catch {
    return send(503, { message: 'The register is unavailable. Please retry shortly.' })
  }
}
