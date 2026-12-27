// Standalone proxy. No fallback to the existing SOLC bridge or market origin.
const releaseHeader = 'x-classic-sol-pair-release'
const paths = new Set(['state', 'review', 'unsigned', 'submit', 'status'])
export default async function solPair(req, res) {
  const send = (status, value = {}) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(value))
  }
  const url = new URL(req.url, 'https://solanaclassic.io')
  const path = url.searchParams.get('path')
  if (req.method !== 'POST' || [...url.searchParams].length !== 1 || !paths.has(path)) return send(404)
  if (
    req.headers.origin !== 'https://solanaclassic.io' ||
    req.headers['sec-fetch-site'] === 'cross-site' ||
    !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
  )
    return send(403)
  const unavailable = () => send(503, { message: 'SOL pair unavailable. Keep any pending receipt.' })
  const {
    CLASSIC_SOL_PAIR_RELEASE: release,
    CLASSIC_SOL_PAIR_ORIGIN: origin,
    CLASSIC_SOL_PAIR_TOKEN: token,
  } = process.env
  if (
    !release ||
    !/^v2:[a-f0-9]{64}:[a-f0-9]{64}$/.test(release) ||
    release.slice(3, 67) === release.slice(68) ||
    req.headers[releaseHeader] !== release ||
    !origin ||
    !token ||
    !/^[-_A-Za-z0-9]{43,128}$/.test(token)
  )
    return unavailable()
  try {
    const target = new URL(origin)
    if (
      target.protocol !== 'https:' ||
      target.origin !== origin ||
      target.username ||
      target.password ||
      target.origin === 'https://solanaclassic.io'
    )
      return unavailable()
    let body
    if (req.body !== undefined) body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    else {
      const chunks = []
      let size = 0
      for await (const bytes of req) {
        size += Buffer.byteLength(bytes)
        if (size > 4096) return send(413)
        chunks.push(Buffer.from(bytes))
      }
      body = Buffer.concat(chunks).toString()
    }
    if (Buffer.byteLength(body) > 4096) return send(413)
    const response = await fetch(origin + '/api/sol-pair/' + path, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', [releaseHeader]: release },
      body,
      signal: AbortSignal.timeout(18000),
    })
    if (!response.ok)
      return [400, 403, 404, 409, 429].includes(response.status) ? send(response.status) : unavailable()
    if (response.headers.get(releaseHeader) !== release) return unavailable()
    const data = await response.json()
    if (
      path === 'state' &&
      (data.version !== 2 || release !== 'v2:' + data.solanaProgramData + ':' + data.classicProgramData)
    )
      return unavailable()
    res.setHeader(releaseHeader, release)
    return send(200, data)
  } catch {
    return unavailable()
  }
}
