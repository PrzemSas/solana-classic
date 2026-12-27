import { TokenAddresses } from './TokenAddresses'
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { SOLANA_MAINNET, SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
import { type PumpListing } from '../../../../packages/chain/src/solc-pump'
import { request, snapshot } from './market-client'
import { shortAddress } from './api'
import { useClassic } from './WalletSession'
import { Copy, Icon } from './ui'
import { Seal } from './CoinSeal'
import { ecosystemLogo } from './ecosystem'
import { marketThumb } from './market-thumbs'
import { figure, money, useSolcUsd } from './valuation'
import { PumpSwap } from './PumpSwap'
import { SolcTrade } from './SolcTrade'
import { leadingCoins, type Ranking } from './leading-coins'
import { Chart as CapChart, type CapSeries } from './MarketCaps'
import { compactCap, readSolcCap } from './solc-cap'
import './PumpMarkets.css'

type Quote = number | null
type Point = { time: number; price: number }
type Fill = Point & { side: 'buy' | 'sell'; signature: string; tokens: number; solc: number }
type Market = PumpListing & {
  discoveryOnly?: boolean
  venue: 'curve' | 'amm' | 'migrating' | 'unavailable'
  pool: string | null
  price: Quote
  marketCap: Quote
  liquidity: Quote
  holders: Quote
  tradeCount: Quote
  volume: Quote
  volumeUsd: Quote
  reserveSolc: Quote
  reserveTokens: Quote
  change: Quote
  supply: Quote
  updatedAt: number
  window: 'recent' | '24h' | null
}
type Detail = Market & { chart: Point[]; trades: Fill[] }
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
// Only the original Solana mint identifies a Pump image. Tickers can be shared.
export const MarketSeal = memo(function MarketSeal({
  mint, hash, symbol, art = 0,
}: { mint?: string; hash?: string; symbol: string; art?: number }) {
  if (mint === SOLC_MINT_ADDRESS) return <Seal art={0} symbol="SOLC" preview="/solc-token.png" />
  const fallbacks: string[] = []
  if (typeof mint === 'string' && address.test(mint)) {
    const logo = ecosystemLogo(mint)
    const thumb = marketThumb(mint)
    if (logo) fallbacks.push(logo)
    if (thumb && thumb !== logo) fallbacks.push(thumb)
    fallbacks.push('/api/pump?mint=' + mint + '&image=1')
  }
  return <Seal hash={hash} art={art} symbol={symbol} fallbacks={fallbacks} />
})
const signature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/
const mainnet = (data: any) => data?.genesis === SOLANA_MAINNET && data.quote === SOLC_MINT_ADDRESS
const valid = (row: Market) =>
  row &&
  address.test(row.mint) &&
  address.test(row.owner) &&
  signature.test(row.signature) &&
  typeof row.symbol === 'string' &&
  typeof row.name === 'string'
const has = (v?: Quote): v is number => typeof v === 'number' && Number.isFinite(v)
const validTime = (time: number) => has(time) && time > 0 && time < 1e11
const timeText = (t: number, date = false) =>
  new Date(t * 1000)
    .toISOString()
    .slice(date ? 5 : 11, 19)
    .replace('T', ' ')
const coinUrl = (mint: string) => '/markets?pump=' + encodeURIComponent(mint)
const onPump = (mint: string) => 'https://pump.fun/coin/' + encodeURIComponent(mint)
const scan = (id: string, type = 'account') => 'https://solscan.io/' + type + '/' + encodeURIComponent(id)
const external = { target: '_blank', rel: 'noopener noreferrer' }
const venue = (m: Market) =>
  ({ amm: 'PumpSwap', curve: 'Pump.fun curve', migrating: 'Migrating to PumpSwap', unavailable: 'Pump.fun' })[
    m.venue
  ] || 'Pump.fun'
const compact = (n: number) =>
  Math.abs(n) < 1e3
    ? n.toLocaleString('en-US', { maximumSignificantDigits: 5 })
    : n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })
const count = (n: Quote) => (has(n) ? n.toLocaleString('en-US') : 'N/A')
const period = (m: Market) => (m.window === '24h' ? '24h' : m.window === 'recent' ? 'Recent' : '')
const weight = (n: number) => (n > 0 ? 'pm-gain' : n < 0 ? 'pm-loss' : '')
const unitPrice = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 6 })
const rank = {
  slot: 'Newest',
  marketCap: 'Market cap',
  volume: 'Volume',
  liquidity: 'Liquidity',
  holders: 'Holders',
  tradeCount: 'Trades',
}
function Delta({ row }: { row: Market }) {
  if (!has(row.change)) return null
  return (
    <small className={weight(row.change)}>
      {row.change > 0 ? '+' : ''}
      {compact(row.change)}% {period(row)}
    </small>
  )
}
function Value({ n, usd, price = false }: { n: Quote; usd?: number; price?: boolean }) {
  if (!has(n))
    return (
      <span className="pm-null" title="Unavailable">
        N/A
      </span>
    )
  const exact = unitPrice(n) + ' SOLC'
  return (
    <span className="pm-value" title={figure(n) + ' SOLC' + (usd ? ' (≈' + money(n * usd) + ')' : '')}>
      {price ? exact : usd ? '$' + compact(n * usd) : compact(n) + ' SOLC'}
      {usd && <small>{price ? '≈' + money(n * usd) : compact(n) + ' SOLC'}</small>}
    </span>
  )
}
function Volume({ m, usd }: { m: Market; usd?: number }) {
  return has(m.volumeUsd) ? (
    <span className="pm-value" title={money(m.volumeUsd)}>
      {'$' + compact(m.volumeUsd)}
      {has(m.volume) && <small>{compact(m.volume)} SOLC</small>}
    </span>
  ) : (
    <Value n={m.volume} usd={usd} />
  )
}
type Leader = Pick<Market, 'mint' | 'name' | 'symbol' | 'imageHash' | 'venue' | 'slot' | 'marketCap' | 'volumeUsd' | 'window' | 'change'>
const TopCoins = memo(function TopCoins({ markets, usd, cap }: { markets?: Market[]; usd?: number; cap?: number }) {
  const [metric, select] = useState<Ranking>('marketCap')
  const title = useId()
  if (!markets) return null
  // The list ranks in SOLC. The network token's verified cap arrives in USD.
  const candidates: Leader[] = metric === 'marketCap' && cap && usd ? [...markets, {
    mint: SOLC_MINT_ADDRESS, name: 'Solana Classic', symbol: 'SOLC', imageHash: '', venue: 'amm',
    slot: 0, marketCap: cap / usd, volumeUsd: null, window: null, change: null,
  }] : markets
  const leaders = leadingCoins(candidates, metric)
  const best = leaders[0]?.score
  return (
    <section className="pm-leaders" aria-labelledby={title}>
      <div className="pm-leaders-head">
        <h2 id={title}>Top coins</h2>
        <div role="group" aria-label="Rank Pump.fun coins by">
          {(['marketCap', 'volume'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={metric === key} onClick={() => select(key)}>
              {key === 'volume' ? '24h volume' : 'Market cap'}
            </button>
          ))}
        </div>
      </div>
      {best ? (
        <ol aria-label={metric === 'volume' ? 'Pump.fun coins by 24h volume' : 'Pump.fun coins by market cap'}>
          {leaders.map(({ coin, score }, i) => {
            const dollars = metric === 'volume' ? score : usd ? score * usd : null
            const delta = coin.window === '24h' && has(coin.change) ? coin.change : null
            return (
              <li key={coin.mint}>
                <a href={coinUrl(coin.mint)} title={coin.name + ' · ' + coin.mint}>
                  <span className="pm-medal">
                    <MarketSeal mint={coin.mint} hash={coin.imageHash} symbol={coin.symbol} />
                    <span aria-hidden="true">{i + 1}</span>
                  </span>
                  <span className="pm-leader-name">
                    <bdi>{coin.symbol}</bdi>
                    <small>{shortAddress(coin.mint)}</small>
                  </span>
                  <span className="pm-leader-result">
                    <span className="pm-leader-label">{metric === 'marketCap' ? 'Market cap' : '24h volume'}</span>
                    <strong title={dollars !== null ? money(dollars) : figure(score) + ' SOLC'}>
                      {dollars !== null ? '$' + compact(dollars) : compact(score) + ' SOLC'}
                    </strong>
                    {delta !== null && (
                      <span className={weight(delta)} title={delta.toLocaleString('en-US') + '% price change in 24h'}>
                        {delta > 0 ? '+' : ''}{delta.toLocaleString('en-US', { maximumFractionDigits: 2, notation: 'compact' })}% <span className="pm-period">24h</span>
                      </span>
                    )}
                  </span>
                  <span className="pm-leader-bar" aria-hidden="true">
                    <span style={{ width: (100 * score) / best + '%' }} />
                  </span>
                </a>
              </li>
            )
          })}
        </ol>
      ) : (
        <p role="status">{metric === 'volume' ? 'No reported 24h volume. Try market cap.' : 'Market caps are unavailable.'}</p>
      )}
    </section>
  )
})
function useFeed<T>(read: () => Promise<T>, delay: number, enabled = true) {
  const [current, setCurrent] = useState<T>()
  const [error, setError] = useState(false)
  const [tick, reload] = useState(0)
  const [loading, toggle] = useState(true)
  useEffect(() => {
    if (!enabled) return
    let active = true,
      busy = false
    async function poll() {
      if (document.hidden || busy) return
      busy = true
      if (active) toggle(true)
      try {
        const result = await read()
        if (active) {
          setCurrent(result)
          setError(false)
        }
      } catch {
        if (active) setError(true)
      } finally {
        busy = false
        if (active) toggle(false)
      }
    }
    void poll()
    const timer = setInterval(poll, delay)
    document.addEventListener('visibilitychange', poll)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [tick, delay, enabled])
  return { current, error, loading, refresh: () => reload((n) => n + 1) }
}
const networkMint = SOLC_MINT_ADDRESS
const solanaPool = '3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC'
async function readNetwork() {
  const response = await fetch('/api/caps', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error()
  const data = await response.json()
  const cap = readSolcCap(data)
  if (!cap) return
  const series: CapSeries = data.coins.find((c: CapSeries) => c.id === 'solc')
  const point = (p: number[]) => Array.isArray(p) && p.length === 2 && validTime(p[0]!) && has(p[1]) && p[1] > 0
  if (!point(series.high) || !series.points.every(point)) return
  return { cap, series }
}
function useNetwork() {
  const { current, error, loading, refresh } = useFeed(readNetwork, 60000)
  const [expired, expire] = useState(0)
  const until = current?.cap.expires
  useEffect(() => {
    if (!until) return
    const timer = setTimeout(() => expire(until), Math.max(0, until - Date.now()))
    return () => clearTimeout(timer)
  }, [until])
  const data = until && until > Math.max(expired, Date.now()) && !error ? current : undefined
  return { data, loading, refresh }
}
function NetworkLine({ data, usd }: { data: ReturnType<typeof useNetwork>['data']; usd?: number }) {
  const points = data?.series.points
  const last = points?.at(-1)
  const spark = last && points && points.length > 1 && last[0] > points[0]![0]
    ? points.map(([t, v]) => [
        (180 * (t - points[0]![0]) / (last[0] - points[0]![0])).toFixed(2),
        (36 - 33 * v / data!.series.high[1]).toFixed(2),
      ].join(',')).join(' ')
    : null
  return (
    <a className="pm-network" href={coinUrl(networkMint)} title={'Solana Classic · ' + networkMint}>
      <span className="pm-network-name">
        <MarketSeal mint={networkMint} symbol="SOLC" />
        <span><b>SOLC / SOL</b> <small>Solana Classic · {shortAddress(networkMint)}</small></span>
      </span>
      <span className="pm-network-graph" aria-hidden="true">
        {spark && <svg viewBox="0 0 180 38" preserveAspectRatio="none">
          <polygon points={'0,38 ' + spark + ' 180,38'} fill="currentColor" opacity=".09" />
          <polyline points={spark} stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" fill="none" />
        </svg>}
      </span>
      <span><small>Price</small>{usd ? money(usd) : 'Unavailable'}</span>
      <span><small>Est. market cap</small>{data ? compactCap.format(data.cap.usd) : 'Unavailable'}</span>
      <span className="pm-network-open">Trade <Icon name="right" size={15} /></span>
    </a>
  )
}
export function SolcMarket() {
  const { data, loading, refresh } = useNetwork()
  const usd = useSolcUsd()
  useEffect(() => {
    const old = document.title
    document.title = 'SOLC / SOL | Solana Classic'
    return () => { document.title = old }
  }, [])
  return (
    <div className="mk pm-detail">
      <div className="pm-title pm-nav">
        <a href="/markets"><Icon name="right" size={15} />All markets</a>
        <span>
          {data && 'Updated ' + timeText(data.cap.at) + ' UTC'}
          <button className="text" onClick={refresh} disabled={loading}>{loading ? 'Reading…' : 'Refresh'}</button>
        </span>
      </div>
      <div className="pm-title pm-identity">
        <div className="pm-id">
          <MarketSeal mint={networkMint} symbol="SOLC" />
          <div>
            <h1>SOLC<span> / SOL</span></h1>
            <p><bdi>Solana Classic</bdi> · PumpSwap on Solana</p>
          </div>
        </div>
        <div className="pm-links">
          <Copy label="Copy market link" value={'https://solanaclassic.io' + coinUrl(networkMint)} />
          <a className="button" href="/bridge">Bridge SOLC</a>

        </div>
      </div>
      <div className="pm-body pm-solc-body">
        <section className="pm-solc-plot">
          <h2 className="mk-kicker">Estimated market cap · USD</h2>
          {data ? <CapChart market={data.series} standalone /> :
            <p className="pm-empty" role="status">{loading ? 'Reading market cap…' : 'Market cap unavailable. Try refreshing.'}</p>}
        </section>
        <aside>
          <SolcTrade />
          <section className="pm-details">
            <h2>Market details</h2>
            <div>Price per SOLC <strong>{usd ? money(usd) : 'Unavailable'}</strong></div>
            <div>Quote asset <strong>SOL</strong></div>
            <div>Pool <a href={'https://dexscreener.com/solana/' + solanaPool} {...external}>DEX Screener <External /></a></div>
            <div>Network token <a href="/token">About SOLC <Icon name="right" size={14} /></a></div>
          </section>
          <TokenAddresses origin={networkMint} />
        </aside>
      </div>
    </div>
  )
}

async function loadList() {
  const stats = await request('pump-stats').catch(() => null)
  const fallback = !mainnet(stats) || !Array.isArray(stats.entries)
  const data = fallback ? await request('pump-list') : stats
  if (!mainnet(data) || !Array.isArray(data.entries)) throw Error()
  return { rows: (data.entries as Market[]).filter((m) => valid(m) && m.mint !== networkMint), fallback, partial: data.discoveryPartial === true }
}
function External() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="M10.5 3H17v6.5M17 3 8 12M7 4H3v13h13v-4" />
    </svg>
  )
}
const pageSize = 25
function MarketPages({ page, total, go }: { page: number; total: number; go: (page: number) => void }) {
  if (total <= pageSize) return null
  const pages = Math.ceil(total / pageSize)
  return (
    <div className="pm-pages" role="group" aria-label="Pump.fun market pages">
      <span>{page * pageSize + 1}–{Math.min(total, (page + 1) * pageSize)} of {count(total)}</span>
      <button type="button" disabled={!page} aria-label="Previous page" onClick={() => go(page - 1)}>
        <Icon name="right" size={17} />
      </button>
      <span className="market-choice">
        <select value={page} aria-label="Market page" onChange={(e) => go(Number(e.target.value))}>
          {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>Page {i + 1}</option>)}
        </select>
      </span>
      <button type="button" disabled={page + 1 === pages} aria-label="Next page" onClick={() => go(page + 1)}>
        <Icon name="right" size={17} />
      </button>
    </div>
  )
}
export function PumpList() {
  const { current, loading, refresh, error } = useFeed(loadList, 25000)
  const usd = useSolcUsd()
  const network = useNetwork()
  const [query, search] = useState('')
  const [sort, order] = useState<keyof typeof rank>('slot')
  const [requestedPage, go] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const term = /^(?:https:\/\/)?(?:www\.)?pump\.fun\/coin\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?(?:[?#].*)?$/i.exec(query.trim())?.[1] || query.trim()
  const rows = useMemo(() => {
    const needle = term.toLowerCase()
    const metric = (row: Market) =>
      sort === 'volume'
        ? (row.volumeUsd ?? (has(row.volume) ? row.volume * (usd ?? 1) : -1))
        : (row[sort] ?? -1)
    return (current?.rows || [])
      .filter(
        (m) =>
          !term ||
          (term.length >= 32
            ? m.mint === term
            : m.mint.includes(term) || m.name.toLowerCase().includes(needle) || m.symbol.toLowerCase().includes(needle)),
      )
      .sort((a, b) => metric(b) - metric(a) || b.slot - a.slot)
  }, [current, term, sort, usd])
  const page = Math.max(0, Math.min(requestedPage, Math.ceil(rows.length / pageSize) - 1))
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize)
  const matchesNetwork = term.length >= 32 ? term === networkMint :
    networkMint.includes(term) || 'solana classic solc/sol'.includes(term.toLowerCase().replace(/\s*\/\s*/g, '/'))
  const total = rows.length + Number(matchesNetwork)
  function changeSearch(value: string) {
    search(value)
    go(0)
  }
  function goFromBottom(next: number) {
    go(next)
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <section className="pm-book" aria-label="Coin markets" id="pump-markets">
      <TopCoins markets={!error && current && !current.fallback && !current.partial && current.rows.length ? current.rows : undefined} usd={usd} cap={network.data?.cap.usd} />
      <div className="pm-title">
        <h2 ref={heading} tabIndex={-1}>Pump.fun markets</h2>
        <div className="pm-tools">
          <label className="mk-search">
            <Icon name="search" size={17} />
            <input
              type="search"
              value={query}
              aria-label="Search Pump.fun markets"
              placeholder="Coin or mint"
              title="Search by name, mint or Pump.fun coin link"
              onChange={(e) => changeSearch(e.target.value)}
            />
          </label>
          <span className="market-choice sort-choice">
            <select
              value={sort}
              aria-label="Sort Pump.fun markets"
              onChange={(e) => {
                order(e.target.value as keyof typeof rank)
                go(0)
              }}
            >
              {Object.entries(rank).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </span>
        </div>
      </div>
      {error || current?.fallback || current?.partial ? (
        <p className="pm-warning" role="status">
          {error ? 'Could not refresh markets.' : current?.partial ? 'Some markets are still updating. The list may be incomplete.' : 'Market stats unavailable. Showing finalized listings.'}{' '}
          <button className="text" onClick={refresh} disabled={loading}>
            Retry
          </button>
        </p>
      ) : null}
      {page === 0 && matchesNetwork && <NetworkLine data={network.data} usd={usd} />}
      <MarketPages page={page} total={rows.length} go={go} />
      {!!visible.length && <div className="pm-columns pm-fields" aria-hidden="true">
        {['Coin on Solana', 'Price', 'Market cap', 'Liquidity', 'Volume', 'Trades', 'Holders'].map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>}
      {visible.map((m) => (
        <div className="pm-line" key={m.mint}>
          <a
            className="pm-fields pm-row"
            href={coinUrl(m.mint)}
            aria-label={'View ' + m.name + ' market, ' + m.symbol + ' mint ' + shortAddress(m.mint)}
          >
            <span className="pm-coin">
              <MarketSeal mint={m.mint} hash={m.imageHash} symbol={m.symbol} />
              <span>
                <b>{m.symbol}</b>
                <Icon name="right" size={13} />{' '}
                <span className="pm-long" dir="auto">
                  {m.name}
                </span>
                <small>
                  {shortAddress(m.mint)}
                  {(m.external || m.discoveryOnly) && (
                    <span className="pm-external">{m.discoveryOnly ? 'Pump.fun' : 'External'}</span>
                  )}
                </small>
              </span>
            </span>
            <span className="pm-spot">
              {has(m.price) ? unitPrice(m.price) + ' SOLC' : venue(m)}
              <Delta row={m} />
            </span>
            <span className="pm-cap">
              <span className="pm-mobile">Market cap</span>
              <Value n={m.marketCap} usd={usd} />
            </span>
            <span className="pm-liq">
              <span className="pm-mobile">Liquidity</span>
              <Value n={m.liquidity} usd={usd} />
            </span>
            <span className="pm-volume">
              <span className="pm-mobile">Volume</span>
              <Volume m={m} usd={usd} />
            </span>
            <span className="pm-trades">
              <span className="pm-mobile">Trades</span>
              {count(m.tradeCount)}
              <small>{period(m)}</small>
            </span>
            <span className="pm-holders">
              <span className="pm-mobile">Holders</span>
              {count(m.holders)}
            </span>
            <span className="pm-view">
              {m.discoveryOnly ? 'View' : 'Trade'} <Icon name="right" size={14} />
            </span>
          </a>
          <a
            className="pm-send"
            href={onPump(m.mint)}
            aria-label="Trade on Pump.fun"
            title="Trade on Pump.fun"
            {...external}
          >
            <External />
          </a>
        </div>
      ))}
      {!total && !error && (
        <p className="pm-empty" role="status">
          {!current ? 'Reading Solana markets…' : term ? 'No listings found.' : 'No finalized launches yet.'}{' '}
          {current && address.test(term) && <a href={'/list?mint=' + term}>Check mint</a>}{' '}
          {term && (
            <button className="text" onClick={() => changeSearch('')}>
              Clear search
            </button>
          )}
        </p>
      )}
      <MarketPages page={page} total={rows.length} go={goFromBottom} />
      <div className="mk-foot">
        <span>
          {current
            ? total.toLocaleString('en-US') + ' ' + (total === 1 ? 'market' : 'markets')
            : ''}{' '}
          {current && !current.fallback ? '· Volume and trades are per pair. Holder counts from Jupiter.' : ''}
        </span>
        <button className="text" disabled={loading} onClick={() => { refresh(); network.refresh() }}>
          {loading ? 'Reading…' : 'Refresh'}
        </button>
      </div>
    </section>
  )
}

function Chart({ detail, usd }: { detail: Detail; usd?: number }) {
  const [range, setRange] = useState(0)
  const [cursor, move] = useState<number>()
  const gradient = useId().replace(/:/g, '')
  const ordered = detail.chart
    .filter((e) => validTime(e.time) && has(e.price) && e.price > 0)
    .sort((a, b) => a.time - b.time)
  const last = ordered.at(-1)
  if (!last)
    return (
      <div className="pm-empty">
        <p>
          {detail.tradeCount === 0
            ? 'Waiting for the first recorded trade.'
            : 'Price history unavailable for this pool.'}
        </p>
        <a href={onPump(detail.mint)} {...external}>
          Inspect on Pump.fun
        </a>
      </div>
    )
  const series = range ? ordered.filter((p) => p.time >= last.time - range) : ordered
  const first = series[0]!
  const values = series.map((p) => p.price)
  const low = Math.min(...values),
    high = Math.max(...values)
  const span = last.time - first.time
  const floor = low === high ? Math.max(0, low * 0.99) : low
  const ceil = low === high ? high * 1.01 : high
  // Solana can produce many trades with the same timestamp. Space them within the
  // second so each fill remains reachable on a touch screen or with a mouse.
  const times = series.map((p) => p.time)
  if (span) {
    for (let start = 0; start < series.length;) {
      let end = start + 1
      while (end < series.length && series[end]!.time === series[start]!.time) end++
      const final = end === series.length
      for (let j = start; j < end; j++)
        times[j] = series[start]!.time + ((final ? j - end + 1 : j - start) / (end - start)) * 0.48
      start = end
    }
  }
  const xpos = (i: number) =>
    series.length === 1 ? 50 : span ? ((times[i]! - first.time) * 100) / span : (100 * i) / (series.length - 1)
  const ypos = (v: number) => (100 * (ceil - v)) / (ceil - floor)
  const line = values.map((v, i) => (i ? 'L' : 'M') + xpos(i) * 8 + ' ' + ypos(v) * 2.4).join(' ')
  const index = cursor === undefined ? series.length - 1 : Math.min(series.length - 1, cursor)
  const point = series[index]!
  const volume = new Map<number, { buy: number; sell: number }>()
  if (span > 0)
    for (const f of detail.trades) {
      if (f.time < first.time || f.time > last.time) continue
      const bucket = Math.min(55, Math.floor(((f.time - first.time) * 56) / span))
      const v = volume.get(bucket) ?? { buy: 0, sell: 0 }
      v[f.side] += f.solc
      volume.set(bucket, v)
    }
  const maximum = Math.max(0, ...Array.from(volume.values(), (v) => v.buy + v.sell))
  const price = unitPrice(point.price)
  return (
    <figure className="pm-chart" aria-label={'Recent trade prices in SOLC per ' + detail.symbol}>
      <div className="pm-title">
        <div className="pm-read">
          <small>
            {cursor === undefined ? 'Last trade' : 'Trade price'} · {timeText(point.time, true)} UTC
          </small>
          <strong>{price} SOLC</strong>
          {usd && <span>≈{money(point.price * usd)}</span>}
        </div>
        <div role="group" className="mk-switch pm-period" aria-label="Chart range ending at last trade">
          {[
            [900, '15m'],
            [3600, '1h'],
            [0, 'Max'],
          ].map(([s, label]) => (
            <button
              key={s}
              aria-pressed={range === s}
              onClick={() => {
                move(undefined)
                setRange(Number(s))
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        className="pm-plot"
        aria-label={'Trade ' + (index + 1) + ' of ' + series.length}
        role="slider"
        tabIndex={0}
        aria-valuemin={1}
        aria-valuemax={series.length}
        aria-valuenow={index + 1}
        aria-valuetext={price + ' SOLC at ' + timeText(point.time, true) + ' UTC'}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'End', 'Home', 'Escape'].includes(e.key)) return
          e.preventDefault()
          move(
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? series.length - 1
                : e.key === 'Escape'
                  ? undefined
                  : Math.max(0, Math.min(series.length - 1, index + (e.key === 'ArrowRight' ? 1 : -1))),
          )
        }}
        onBlur={() => move(undefined)}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') move(undefined)
        }}
        onPointerMove={hit}
        onPointerDown={hit}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="pm-tick" key={i} style={{ top: i * 25 + '%' }}>
            <span>{unitPrice(ceil - ((ceil - floor) * i) / 4)}</span>
          </div>
        ))}
        <svg viewBox="0 0 800 240" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".16" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {series.length > 1 && (
            <>
              <path fill={'url(#' + gradient + ')'} d={line + ' L800 240 L0 240 Z'} />
              <path
                fill="none"
                d={line}
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </>
          )}
        </svg>
        <i className="pm-x" style={{ left: xpos(index) + '%' }} />
        <i className="pm-y" style={{ top: ypos(point.price) + '%' }} />
        <i className="pm-point" style={{ left: xpos(index) + '%', top: ypos(point.price) + '%' }} />
        {maximum > 0 && (
          <div className="pm-bars" aria-hidden="true">
            {Array.from(volume.entries()).map(([k, v]) => (
              <span
                key={k}
                style={{ left: (k * 100) / 56 + '%', height: ((v.buy + v.sell) * 100) / maximum + '%' }}
              >
                <span style={{ height: (v.buy * 100) / (v.buy + v.sell) + '%' }} />
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="pm-axis">
        {span > 0 ? (
          <>
            <span>{timeText(first.time)}</span>
            <span>{timeText(Math.floor((first.time + last.time) / 2))}</span>
            <span>{timeText(last.time)}</span>
          </>
        ) : (
          <span>{series.length === 1 ? 'One recorded trade' : 'Trades in order'}</span>
        )}
      </div>
      <figcaption>
        {maximum > 0 && (
          <span>
            <i />
            Buys <i />
            Sells
          </span>
        )}
        <span>
          Last {series.length.toLocaleString('en-US')} {series.length === 1 ? 'trade' : 'trades'} · UTC
        </span>
      </figcaption>
    </figure>
  )
  function hit(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (100 * (e.clientX - rect.left)) / rect.width
    let nearest = 0
    for (let i = 1; i < series.length; i++)
      if (Math.abs(xpos(i) - x) <= Math.abs(xpos(nearest) - x)) nearest = i
    move(nearest)
  }
}

function Trades({ data, usd }: { data: Detail; usd?: number }) {
  const [all, expand] = useState(false)
  const fills = data.trades.slice().sort((a, b) => b.time - a.time)
  return (
    <section className="pm-fills">
      <div className="pm-title">
        <h2>Recent swaps</h2>
        <small>Pool reserve changes</small>
      </div>
      {fills.length ? (
        <>
          <div className="pm-fill pm-labels">
            <span>Time (UTC)</span>
            <span>Side</span>
            <span>{data.symbol}</span>
            <span>SOLC</span>
            <span>Price in SOLC</span>
            <span>Tx</span>
          </div>
          {fills.slice(0, all ? fills.length : 8).map((e, i) => (
            <a
              className="pm-fill"
              key={e.signature + i}
              href={scan(e.signature, 'tx')}
              {...external}
              title={timeText(e.time, true) + ' UTC · ' + e.signature}
            >
              <span>
                {timeText(e.time)}
                {Math.floor(e.time / 86400) !== Math.floor(Date.now() / 86400000) && (
                  <small>{timeText(e.time, true).slice(0, 5)}</small>
                )}
              </span>
              <b className={e.side === 'buy' ? 'pm-gain' : 'pm-loss'}>{e.side === 'buy' ? 'Buy' : 'Sell'}</b>
              <span title={figure(e.tokens)}>{compact(e.tokens)}</span>
              <span title={figure(e.solc)}>
                {compact(e.solc)}
                {usd && <small>{money(e.solc * usd)}</small>}
              </span>
              <span>{unitPrice(e.price)}</span>
              <span>
                <External />
              </span>
            </a>
          ))}
          {fills.length > 8 && (
            <button className="text" onClick={() => expand(!all)}>
              {all ? 'Show fewer' : 'Show ' + fills.length + ' trades'}
            </button>
          )}
        </>
      ) : (
        <p className="pm-empty">
          {data.tradeCount === 0 ? 'No trades recorded.' : 'Recent fills unavailable.'}
        </p>
      )}
    </section>
  )
}
async function loadCoin(mint: string): Promise<Detail> {
  if (!address.test(mint)) throw Error()
  const data = await request('pump-detail', { mint })
  if (
    !mainnet(data) ||
    data.mint !== mint ||
    !valid(data) ||
    !Array.isArray(data.trades) ||
    !Array.isArray(data.chart)
  )
    throw Error()
  const trades = data.trades.filter(
    (f: Fill) =>
      signature.test(f.signature) &&
      validTime(f.time) &&
      ['buy', 'sell'].includes(f.side) &&
      [f.tokens, f.solc, f.price].every((v) => has(v) && v > 0),
  )
  return { ...data, trades }
}

function IssuerMetadata({ mint }: { mint: string }) {
  const [record, setRecord] = useState<{ description: string; uri: string }>()
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/pump?mint=' + mint + '&metadata=1', {
      redirect: 'error', credentials: 'omit', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]),
    }).then(async r => {
      if (!r.ok) return
      const profile = await r.json()
      const data = profile?.metadata
      if (!controller.signal.aborted && profile?.listed === true && profile.mint === mint &&
        profile.quoteMint === SOLC_MINT_ADDRESS && typeof data?.uri === 'string' && data.uri.length <= 128 &&
        typeof data.description === 'string' && data.description.length <= 2000) setRecord(data)
    }).catch(() => {})
    return () => controller.abort()
  }, [mint])
  return record ? (
    <details className="pm-issuer">
      <summary>Token metadata</summary>
      {record.description && <p dir="auto">{record.description}</p>}
      <code>{record.uri}</code>
      <Copy value={record.uri} label="Copy metadata URI" />
    </details>
  ) : null
}

export function PumpCoin({ mint }: { mint: string }) {
  return <Coin key={mint} mint={mint} />
}
function Coin({ mint }: { mint: string }) {
  const usd = useSolcUsd()
  const { current: m, loading, error, refresh } = useFeed(() => loadCoin(mint), 15000)
  const route = useFeed(
    async () => {
      const q = await request('paired-quote', { origin: mint, liquidity: '100000' })
      return q?.origin === mint && q.active === true
    },
    30000,
    !!m && !m.external && !m.discoveryOnly,
  )
  const { current: classicMint } = useFeed(async () => {
    if (!address.test(mint)) return
    const board = await snapshot()
    return (board.pools as Array<{ origin?: string; mint: string }>).find((p) => p.origin === mint)?.mint
  }, 30000, !!m && !m.discoveryOnly)
  const wrapped = m?.discoveryOnly ? undefined : classicMint
  const { active } = useClassic()
  useEffect(() => {
    if (!m) return
    const old = document.title
    document.title = m.symbol + ' / SOLC | Solana Classic'
    return () => {
      document.title = old
    }
  }, [m?.symbol])
  return (
    <div className="mk pm-detail">
      <div className="pm-title pm-nav">
        <a href="/markets">
          <Icon name="right" size={15} />
          All markets
        </a>
        <span>
          {m && validTime(m.updatedAt) && 'Updated ' + timeText(m.updatedAt) + ' UTC'}
          <button className="text" onClick={refresh} disabled={loading}>
            {loading ? 'Reading…' : 'Refresh'}
          </button>
        </span>
      </div>
      {!m ? (
        <div className="pm-empty" role="status">
          {!address.test(mint) ? <a href="/list">Enter a Solana mint or Pump.fun coin link</a> :
            error ? <>
              <h2>Checking for a SOLC pair</h2>
              <p>New Pump.fun launches quoted in SOLC appear automatically after finalization.
                This can take a few minutes. This page will check again.</p>
              <code>{mint}</code>
              <a className="button" href={'/list?mint=' + mint}>Check token details</a>
            </> : <>Reading the Solana pool…<code>{mint}</code></>}
        </div>
      ) : (
        <>
          {error && (
            <p className="pm-warning" role="status">
              The last refresh failed. Showing earlier data.
            </p>
          )}
          <div className="pm-title pm-identity">
            <div className="pm-id">
              <MarketSeal mint={m.mint} hash={m.imageHash} symbol={m.symbol} />
              <div>
                <h1>
                  {m.symbol}
                  <span> / SOLC</span>
                </h1>
                <p>
                  <bdi>{m.name}</bdi> · {venue(m)} on Solana{m.external ? ' · External launch' : ''}
                </p>
              </div>
            </div>
            <div className="pm-links">
              <Copy label="Copy market link" value={'https://solanaclassic.io' + coinUrl(m.mint)} />
              {wrapped && address.test(wrapped) && <a href={'/arbitrage?mint='+mint}>Compare prices</a>}
              <a href={onPump(mint)} {...external}>
                Pump.fun <External />
              </a>
              {!m.discoveryOnly && !m.external && route.current && !route.error && (
                <a className="button" href={'/launchpad?venue=pump&pool=' + mint + '&action=bridge'}>
                  Bridge {m.symbol}
                </a>
              )}
              {wrapped && address.test(wrapped) ? (
                <a href={'/markets?mint=' + wrapped} className="button">
                  Trade on Classic
                </a>
              ) : (
                !m.discoveryOnly && !m.external &&
                active === m.owner && (
                  <a href={'/launchpad?venue=pump&pool=' + mint} className="button">
                    Fund Classic pool
                  </a>
                )
              )}
            </div>
          </div>
          <TokenAddresses origin={m.mint} classic={wrapped} />
          <div className="pm-stats">
            <div>
              <span>Pool price</span>
              <Value n={m.price} price usd={usd} />
              <Delta row={m} />
            </div>
            <div title="Mint supply multiplied by pool price">
              <span>Market cap</span>
              <Value n={m.marketCap} usd={usd} />
            </div>
            <div title="Both sides at the current pool price">
              <span>Liquidity</span>
              <Value n={m.liquidity} usd={usd} />
            </div>
            <div>
              <span>{period(m) ? period(m) + ' volume' : 'Volume'}</span>
              <Volume m={m} usd={usd} />
            </div>
            <div>
              <span>{period(m) ? period(m) + ' trades' : 'Trades'}</span>
              <b>{count(m.tradeCount)}</b>
            </div>
            <div title="Reported by Jupiter">
              <span>Holders</span>
              <b>{count(m.holders)}</b>
            </div>
          </div>
          <div className="pm-body">
            <div className="pm-pricing">
              <Chart detail={m} usd={usd} />
              <Trades data={m} usd={usd} />
            </div>
            <aside aria-label="Solana trading">
              {m.discoveryOnly ? (
                <a className="button primary" href={onPump(m.mint)} {...external}>
                  Trade on Pump.fun <External />
                </a>
              ) : (
                <PumpSwap listing={m} />
              )}
              <section className="pm-details">
                <h2>Market details</h2>
                {m.discoveryOnly && <IssuerMetadata mint={m.mint} />}
                <p>Mint on Solana</p>
                <code>{m.mint}</code>
                <div>
                  <span>Supply</span>
                  <strong>{has(m.supply) ? figure(m.supply) : 'N/A'}</strong>
                </div>
                <div>
                  <span>SOLC reserve</span>
                  <strong>{has(m.reserveSolc) ? figure(m.reserveSolc) : 'N/A'}</strong>
                </div>
                <div>
                  <span>{m.symbol} reserve</span>
                  <strong>{has(m.reserveTokens) ? figure(m.reserveTokens) : 'N/A'}</strong>
                </div>
                <div>
                  <span>Creator</span>
                  <a href={scan(m.owner)} {...external}>
                    {shortAddress(m.owner)}
                  </a>
                </div>
                {m.pool && address.test(m.pool) && (
                  <div>
                    <span>{venue(m)}</span>
                    <a href={scan(m.pool)} {...external}>
                      {shortAddress(m.pool)}
                    </a>
                  </div>
                )}
                <div>
                  <span>Launch</span>
                  <a href={scan(m.signature, 'tx')} {...external}>
                    View transaction <External />
                  </a>
                </div>
                <small>
                  Market cap uses the mint supply and current pool price. Liquidity includes both reserves.{' '}
                  {m.window === 'recent' ? 'Volume and trades cover a recent sample. ' : ''}
                  {usd ? 'USD estimates use the latest SOLC quote. ' : ''}Check the mint before trading.
                </small>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  )
}
