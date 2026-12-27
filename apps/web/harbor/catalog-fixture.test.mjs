// Run with node --test catalog-fixture.test.mjs. All mints under test are generated locally.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Worker, workerData } from 'node:worker_threads'

const catalogUrl = new URL('./release/lib/pump-catalog.js', import.meta.url)
const source = readFileSync(catalogUrl, 'utf8')
const bridgeSource = readFileSync(new URL('./release/api/bridge.js', import.meta.url), 'utf8')
const quote = source.match(/const quote = '([^']+)'/)[1]
const genesis = source.match(/const genesis = '([^']+)'/)[1]
const generated = digit => '1'.repeat(31) + digit
const hidden = generated('2'), open = generated('3')
const origin = 'https://example.invalid'
const site = 'https://solanaclassic.io'
const board = { genesis, quote, entries: [{ mint: hidden, slot: 1 }, { mint: open, slot: 2 }] }
const calls = []
let mock
globalThis.fetch = async (url, init) => {
  calls.push({ url, init })
  if (!url.startsWith(origin + '/') || !mock) throw Error('Unexpected upstream request')
  const [body, status = 200] = mock(url, init)
  return Response.json(body, { status })
}
delete process.env.CLASSIC_EXCLUDED_MINT
process.env.CLASSIC_BRIDGE_ORIGIN = origin
process.env.CLASSIC_BRIDGE_TOKEN = 'x'.repeat(48)
process.env.CLASSIC_BRIDGE_RELEASE = bridgeSource.match(/release !== '([^']+)'/)[1]

async function request(handler, url, method = 'GET', body) {
  const headers = { origin: site, 'content-type': 'application/json', 'x-classic-list': '1' }
  const res = { setHeader() {}, end(text) { this.data = JSON.parse(text) } }
  await handler({ method, url, headers, body }, res)
  return { status: res.statusCode, data: res.data }
}
async function routes() {
  const { default: listings } = await import('./release/api/listings.js')
  const { default: bridge } = await import('./release/api/bridge.js')
  const { default: book } = await import('./release/api/arbitrage.js')
  return {
    listing: (mint, method) => request(listings, '/api/listings?mint=' + mint, method),
    detail: body => request(bridge, '/api/bridge?path=markets/pump-detail', 'POST', body),
    market: path => request(bridge, '/api/bridge?path=markets/' + path),
    quotes: () => request(book, '/api/arbitrage?size=1000'),
  }
}

if (workerData === 'missing-policy') {
  // Use a separate module cache to exercise the same imports as a fresh server.
  const { listing, detail, market, quotes } = await routes()
  const { default: pump } = await import('./release/api/pump.js')
  assert.equal((await request(pump, '/api/pump?mint=' + open)).status, 503)
  for (const method of ['GET', 'POST']) assert.equal((await listing(open, method)).status, 503)
  assert.equal((await detail({ mint: open })).status, 503)
  for (const path of ['pump-list', 'pump-stats']) assert.equal((await market(path)).status, 503)
  assert.equal(calls.length, 0)
  mock = () => [{ mint: quote, state: 'native' }]
  assert.equal((await listing(quote)).data.state, 'native')
  mock = () => [{ pairs: [] }]
  assert.deepEqual((await quotes()).data, { pairs: [] })
  mock = () => [{ entries: [] }]
  assert.deepEqual((await market('feed')).data, { entries: [] })
  assert.equal(calls.length, 3)
} else {
  test('a missing policy disables third-party discovery only, before either upstream', async () => {
    await new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: 'missing-policy', env: {} })
      worker.once('error', reject)
      worker.once('exit', code => code === 0 ? resolve() : reject(Error('Fixture failed')))
    })
  })

  test('missing, invalid, zero and quote policies fail closed', async () => {
    for (const [i, policy] of [undefined, 'invalid', '1'.repeat(32), quote, 'a'.repeat(32)].entries()) {
      if (policy !== undefined) process.env.CLASSIC_EXCLUDED_MINT = policy
      const api = await import(catalogUrl.href + '?case=' + i)
      assert.equal(api.catalogReady, false)
      assert.equal(api.catalogMint(open), false)
      assert.equal(await api.catalog(origin), null)
      assert.equal(api.merge(board, board), null)
      assert.equal(api.merge(board, null), null)
      assert.equal(await api.detail(origin, JSON.stringify({ mint: open })), null)
      assert.equal(await api.tracking(origin, open, board.entries[1]), null)
    }
    assert.equal(calls.length, 0)
  })

  test('valid policy protects both catalogs, fallback, lookup, tracking and registration', async () => {
    process.env.CLASSIC_EXCLUDED_MINT = hidden
    const api = await import(catalogUrl.href)
    assert.equal(api.catalogReady, true)
    assert.equal(api.catalogMint(hidden), false)
    assert.equal(api.catalogMint(open), true)
    assert.equal(api.catalogMint(quote), false)
    assert.equal(api.catalogMint('1' + open), false)
    assert.deepEqual(api.merge(board, board).entries, [board.entries[1]])
    assert.deepEqual(api.merge(board, null).entries, [board.entries[1]])
    assert.equal(await api.detail(origin, JSON.stringify({ mint: hidden })), null)
    assert.equal(await api.tracking(origin, hidden, board.entries[0]), null)
    const { default: pump, pumpMedia } = await import('./release/api/pump.js')
    const { listing, detail } = await routes()
    for (const method of ['GET', 'POST']) {
      const url = '/api/pump' + (method === 'GET' ? '?mint=' + hidden : '')
      const body = { mint: hidden, signature: '1'.repeat(63) + '2' }
      assert.equal((await request(pump, url, method, body)).status, 400)
      assert.equal((await listing(hidden, method)).status, 400)
      assert.equal((await listing(open + '&mint=' + hidden, method)).status, 400)
    }
    for (const body of [{ mint: hidden }, { mint: quote }, { mint: open, other: hidden }, {}])
      assert.equal((await detail(body)).status, 400)
    assert.equal(await pumpMedia(hidden, 12, true), null)
    assert.equal(calls.length, 0)
  })

  test('direct listing and detail bind both successful and error responses to the allowed mint', async () => {
    process.env.CLASSIC_EXCLUDED_MINT = hidden
    const { listing, detail } = await routes()
    const requests = [() => listing(open), () => listing(open, 'POST'), () => detail({ mint: open })]
    for (const call of requests) {
      mock = () => [{ mint: open, tracked: true }]
      assert.equal((await call()).data.mint, open)
      mock = () => [{ mint: hidden }]
      assert.equal((await call()).status, 503)
      mock = () => [{ mint: hidden }, 400]
      assert.equal((await call()).status, 503)
      mock = () => [{}]
      assert.equal((await call()).status, 503)
    }
  })

  test('legacy list and stats remain filtered when discovery is offline', async () => {
    process.env.CLASSIC_EXCLUDED_MINT = hidden
    const { market } = await routes()
    mock = url => url.includes('/classic-discovery/') ? [{}, 503] : [board]
    for (const path of ['pump-list', 'pump-stats']) {
      const { status, data } = await market(path)
      assert.equal(status, 200)
      assert.deepEqual(data.entries, [board.entries[1]])
      assert.equal(data.discoveryPartial, true)
    }
  })
}
