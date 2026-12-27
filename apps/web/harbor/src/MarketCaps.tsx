import { useEffect, useState } from 'react'
import { readSolcCap } from './solc-cap'
import { capMultiple } from './cap-multiple'
import './MarketCaps.css'

type Point = [number, number]
const names = { bch: 'Bitcoin Cash', etc: 'Ethereum Classic', solc: 'Solana Classic' }
type Market = {
  id: keyof typeof names
  high: Point
  points: Point[]
  source: string | null
  supplyVerified?: boolean
}
type Data = { asOf: number; coins: Market[] }
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
})
const full = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
function date(t: number, time = false) {
  return (
    new Date(t * 1000).toLocaleString('en-GB', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
    }) + (time ? ' UTC' : '')
  )
}
function Seal({ id }: { id: Market['id'] }) {
  if (id === 'solc') return <img className="cap-seal" style={{borderRadius:'50%'}} src="/solc-token.png" alt="" />
  return (
    <svg className="cap-seal" viewBox="0 0 50 50" aria-hidden="true" fill="none" stroke="currentColor">
      <circle r="24" cx="25" cy="25" />
      <circle r="21.8" cx="25" cy="25" strokeWidth="2.7" strokeDasharray=".6 1.8" />
      <circle r="19.4" cx="25" cy="25" strokeWidth=".6" />
      {id === 'bch' ? (
        <g transform="rotate(-15 25 25)" fill="currentColor">
          <path
            d="M16 15h10c10 0 11 7.5 5 9 7.8 2.3 5.6 11-4 11H16v-2h3V17h-3zM23 17v6h3c5 0 5-6 0-6zM23 25v8h3c6.7 0 6.7-8 0-8z"
            fillRule="evenodd"
          />
          <path d="M22 11v5m5-5v5m-5 18v5m5-5v5" strokeWidth="2" />
        </g>
      ) : (
        <g strokeLinejoin="round">
          <path d="M25 9L15 25l10-5 10 5zm-10 19 10 13 10-13-10 5zM15 26.5l10-4.5 10 4.5-10 4.5z" />
          <path d="M25 9v11l10 5zm0 13v9l10-4.5zm0 11v8l10-13z" fill="currentColor" />
        </g>
      )}
    </svg>
  )
}
export type CapSeries = Market
export function Chart({ market: m, baseline, standalone }: { market: Market; baseline?: number; standalone?: boolean }) {
  const [cursor, set] = useState<number | null>(null)
  const { points, high, id } = m
  const latest = points.length - 1,
    index = cursor === null ? latest : Math.min(latest, cursor)
  const [time, value] = points[index]!
  const x = (t: number) => 2 + (346 * (t - points[0]![0])) / Math.max(1, points[latest]![0] - points[0]![0])
  const y = (v: number) => 88 - (80 * v) / high[1]
  const path = points.map(([t, v], i) => (i ? 'L' : 'M') + x(t).toFixed(2) + ' ' + y(v).toFixed(2)).join('')
  const selected = cursor !== null
  const stamp = date(time, id === 'solc' || time === high[0] || (index === latest && !!m.source))
  const estimate = id === 'solc'
  const multiple = m.source && capMultiple(value, baseline)
  return (
    <article className="cap-column">
      {!standalone && <div className="cap-name">
        <Seal id={id} />
        <h3>{names[id]}</h3>
        <span>{id.toUpperCase()}</span>
      </div>}
      <div className="cap-now">
        <strong title={full.format(value)}>{dollars.format(value)}</strong>
        <span>
          {selected
            ? stamp
            : !m.source
              ? 'As of ' + date(time, estimate)
              : estimate
                ? 'Current est.'
                : 'Current'}
        </span>
      </div>
      {!standalone && <div className="cap-comparison">
        {multiple ? (
          <>
            <b>{multiple}</b>
            {estimate && index === latest ? 'SOLC baseline' : 'vs SOLC today'}
          </>
        ) : 'Comparison unavailable'}
      </div>}
      <svg
        className="cap-chart"
        viewBox="0 0 350 94"
        preserveAspectRatio="none"
        role="slider"
        aria-label={names[id] + ' historical market cap in USD'}
        aria-valuemin={0}
        aria-valuemax={latest}
        aria-valuenow={index}
        aria-valuetext={stamp + ' ' + full.format(value)}
        tabIndex={0}
        onKeyDown={(e) => {
          const next: Record<string, number | null> = {
            ArrowLeft: Math.max(index - 1, 0),
            ArrowRight: Math.min(index + 1, latest),
            Home: 0,
            End: latest,
            Escape: null,
          }
          if (Object.hasOwn(next, e.key)) {
            e.preventDefault()
            set(next[e.key] ?? null)
          }
        }}
        onPointerMove={track}
        onPointerDown={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          track(e)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') set(null)
        }}
        onBlur={() => set(null)}
      >
        <defs>
          <pattern id={'hatch' + id} width="3" height="4" patternUnits="userSpaceOnUse">
            <path d="M.5 0V4" stroke="currentColor" opacity=".35" strokeWidth=".8" />
          </pattern>
        </defs>
        <path d="M2 8H348 M2 48H348" stroke="currentColor" strokeOpacity=".2" strokeDasharray="2 4" />
        <path d={path + ' L348 88H2Z'} fill={'url(#hatch' + id + ')'} />
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path d="M2 88H348" stroke="currentColor" strokeOpacity=".25" />
        <circle
          cx={x(high[0])}
          cy={y(high[1])}
          r="3.7"
          fill="#a35629"
          stroke="var(--paper)"
          strokeWidth="1.5"
        />
        {selected && (
          <line x1={x(time)} y1={4} x2={x(time)} y2={88} stroke="currentColor" strokeDasharray="2 2" />
        )}
        <circle
          cx={x(time)}
          cy={y(value)}
          r={selected ? 5 : 3.7}
          fill="currentColor"
          stroke="var(--paper)"
          strokeWidth="1.5"
        />
      </svg>
      <div className="cap-record">
        <i /> <span>{estimate ? 'Est. ATH' : 'ATH'}</span>
        <b title={full.format(high[1])}>{dollars.format(high[1])}</b>
        <span>{date(high[0])}</span>
      </div>
    </article>
  )
  function track(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect(),
      pos = (350 * (e.clientX - r.left)) / r.width
    set(
      points.reduce(
        (best, [t], i) => (Math.abs(x(t) - pos) < Math.abs(x(points[best]![0]) - pos) ? i : best),
        0,
      ),
    )
  }
}

export default function MarketCaps() {
  const [data, set] = useState<Data>(),
    [baseline, setBaseline] = useState<number>(),
    [error, fail] = useState(false)
  useEffect(() => {
    const ac = new AbortController()
    let busy = false
    let expiry: number | undefined
    async function update() {
      if (ac.signal.aborted || document.hidden || busy) return
      busy = true
      try {
        const res = await fetch('/api/caps', {
          signal: AbortSignal.any([ac.signal, AbortSignal.timeout(10000)]),
          credentials: 'omit',
        })
        if (!res.ok) throw new Error()
        const info: Data = await res.json()
        if (!Number.isSafeInteger(info.asOf) || info.coins.length !== 3 ||
            new Set(info.coins.map((c) => c.id)).size !== 3 ||
            info.coins.some((c) => !c.points.length || !Object.hasOwn(names, c.id)))
          throw new Error()
        if (ac.signal.aborted) return
        const quote = readSolcCap(info)
        clearTimeout(expiry)
        setBaseline(quote?.usd)
        if (quote) expiry = window.setTimeout(() => setBaseline(undefined), Math.max(0, quote.expires - Date.now()))
        set(info)
        fail(false)
      } catch {
        if (!ac.signal.aborted) fail(true)
      } finally {
        busy = false
      }
    }
    void update()
    const id = setInterval(update, 90000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(id)
      ac.abort()
      clearTimeout(expiry)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const time = data && new Date(data.asOf * 1000).toISOString().slice(11, 16)
  const delayed = error || data?.coins.some((c) => !c.source)
  return (
    <section className="cap-book" aria-labelledby="cap-title">
      <div className="cap-heading">
        <h2 id="cap-title">Market caps</h2>
        <span>USD {time && ' · ' + (delayed ? 'Last check ' : '') + time + ' UTC'}</span>
      </div>
      <div className="cap-grid">
        {data ? (
          data.coins.map((c) => (
            <Chart market={error ? { ...c, source: null } : c} baseline={baseline} key={c.id} />
          ))
        ) : error ? (
          <p>Market data is temporarily unavailable.</p>
        ) : (
          Object.entries(names).map(([id, name]) => (
            <article key={id} className="cap-column" aria-busy="true">
              <div className="cap-name">
                <Seal id={id as Market['id']} />
                <h3>{name}</h3>
              </div>
              <div className="cap-loading">Checking market data…</div>
            </article>
          ))
        )}
      </div>
      {data && (
        <details>
          <summary>Sources and methodology</summary>
          <p>
            Each chart has its own scale and starts at the first available observation. Move across a chart or
            use the arrow keys to read a sample. The copper dot marks the highest observed market cap.
          </p>
          <p>
            Each multiple divides the displayed market cap by SOLC’s current estimated market cap, using
            unrounded dollar figures. Selecting a past date changes only the value being compared.
          </p>
          <p>
            Bitcoin Cash and Ethereum Classic use{' '}
            <a href="https://coinmarketcap.com/currencies/bitcoin-cash/historical-data/">BCH</a> and{' '}
            <a href="https://coinmarketcap.com/currencies/ethereum-classic/historical-data/">ETC</a> history
            from CoinMarketCap. ATH includes intraday highs. We matched peak prices to the circulating supply at
            the time, checked against quotes on either side of each peak. The remaining points sample closing
            caps. Current values come from <a href="https://www.coingecko.com/">CoinGecko</a> or{' '}
            <a href="https://coinpaprika.com/">CoinPaprika</a>.
          </p>
          <p>
            SOLC estimates use its{' '}
            <a href="https://dexscreener.com/solana/3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC">
              Solana pool price
            </a>{' '}
            and <a href="https://solscan.io/token/9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC">mint supply</a>.
            The estimated peak uses{' '}
            <a href="https://www.geckoterminal.com/solana/pools/3EEzxPgc5z3Ezx1YmqmxYEko96hohke8DXpNQAq9qnTC">
              GeckoTerminal
            </a>{' '}
            candle highs. Launch history uses historical supply. Later candles use the latest available supply.
            Bridged coins are counted once.{' '}
            {data.coins.find((c) => c.id === 'solc')?.supplyVerified === false && 'Supply last verified on 21 Dec 2026.'}
          </p>
          {data.coins.map((c) => (
            <p key={c.id}>
              {c.id.toUpperCase()} · {c.source || 'Historical sample'} ·{' '}
              {date(c.points.at(-1)![0], !!c.source || c.id === 'solc')}
            </p>
          ))}
        </details>
      )}
    </section>
  )
}
