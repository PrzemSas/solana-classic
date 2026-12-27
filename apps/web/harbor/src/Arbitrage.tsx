import { useEffect, useState } from 'react'
import {
  type Book,
  type VenueName,
  decimal,
  price,
  route,
  micros,
  other,
  scale,
} from '../../../../packages/chain/src/arb-math'
import { Copy } from './ui'
import { shortAddress } from './api'
import { Seal } from './CoinSeal'
import { money, useSolcUsd } from './valuation'
import './discovery.css'

type Snapshot = { asOf: number; expiresAt: number; pairs: Book[]; unavailable: number }
const sides: VenueName[] = ['classic', 'solana']
const names = { classic: 'Classic', solana: 'Solana' }
const pct = (value: number) => (value > 0 ? '+' : '') + value.toFixed(2) + '%'
const num = (v: number, d = 2) => v.toLocaleString('en-US', { maximumFractionDigits: d })
const compact = (n: number) =>
  n >= 1e6 ? num(n / 1e6, 1) + 'M' : n >= 1000 ? num(n / 1000, 1) + 'K' : num(n, 2)
function Depth({
  pair,
  buy,
  size,
  set,
}: {
  pair: Book
  buy: VenueName
  size: bigint
  set: (s: string) => void
}) {
  const smaller = Math.min(...sides.map((v) => Number(pair[v].solc) / scale(v)))
  const end = Math.max(10, Math.ceil((smaller * 0.4) / 10) * 10, Number(size) / 1e6)
  const values = Array.from({ length: 101 }, (_, i) => {
    const n = micros((i === 0 ? Math.min(0.1, end / 1000) : (i * end) / 100).toFixed(6))
    return route(pair, buy, n)?.netPct
  })
  const current = route(pair, buy, size)
  const valid = values.filter((x): x is number => x !== undefined)
  if (valid.length < 2) return <p>Insufficient depth for this range.</p>
  const low = Math.floor(Math.min(-1, ...valid) / 5) * 5,
    high = Math.ceil(Math.max(1, ...valid) / 5) * 5
  const y = (n: number) => 12 + (160 * (high - n)) / (high - low)
  const coords = values
    .map((v, i) => (v == null ? '' : (values[i - 1] == null ? 'M' : 'L') + i * 5 + ' ' + y(v)))
    .join(' ')
  const x = (Number(size) / 1e6 / end) * 500
  const choose = (p: number) => set(String(Math.max(1, Math.round(Math.max(0, Math.min(1, p)) * end))))
  return (
    <div className="d-depth">
      <div className="d-row">
        <h3>Spread by trade size</h3>
        <span>After pool fees</span>
      </div>
      <div className="d-plot">
        <svg viewBox="0 0 500 184" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern
              id="etch"
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(24)"
            >
              <path d="M1 0V5" stroke="currentColor" opacity=".24" strokeWidth="1.3" />
            </pattern>
          </defs>
          {Array.from({ length: 7 }, (_, i) => (
            <path
              key={i}
              d={'M0 ' + (12 + (160 * i) / 6) + 'H500'}
              stroke="var(--edge)"
              strokeDasharray="2 5"
            />
          ))}
          <path d={'M0 ' + y(0) + 'H500'} stroke="#788e82" />
          {values.map((v, i) =>
            i > 0 && v != null && values[i - 1] != null ? (
              <path
                key={i}
                fill="url(#etch)"
                color={v >= 0 ? '#207550' : '#9a4433'}
                d={
                  'M' +
                  (i * 5 - 5) +
                  ' ' +
                  y(0) +
                  'V' +
                  y(values[i - 1]!) +
                  'L' +
                  i * 5 +
                  ' ' +
                  y(v) +
                  'V' +
                  y(0) +
                  'Z'
                }
              />
            ) : null,
          )}
          <path
            d={coords}
            stroke="var(--accent)"
            fill="none"
            strokeWidth="2.3"
            vectorEffect="non-scaling-stroke"
          />
          {current && <path d={'M' + x + ' 0V184'} stroke="#9c502b" strokeDasharray="4 3" />}
        </svg>
        <span style={{ top: '6.52%' }}>{high}%</span>
        <span style={{ top: '93.48%' }}>{low}%</span>
        {y(0) > 33 && y(0) < 151 && <span style={{ top: y(0) / 1.84 + '%' }}>0%</span>}
        {current && <i style={{ left: x / 5 + '%', top: y(current.netPct) / 1.84 + '%' }} />}
        <input
          type="range"
          aria-label="Trade size in SOLC"
          min="1"
          max={end}
          step="1"
          value={Math.max(1, Math.round(Number(size) / 1e6))}
          onChange={(e) => choose(+e.target.value / end)}
        />
      </div>
      <div className="d-axis">
        {[0, 0.25, 0.5, 0.75, 1].map((i) => (
          <span key={i}>{compact(i * end)}</span>
        ))}
      </div>
      <p>Drag to change the SOLC input. Each point prices both trades against the same reserve snapshot.</p>
    </div>
  )
}
function Ticket({ pair, initial, stale }: { pair: Book; initial: string; stale: boolean }) {
  const usd = useSolcUsd()
  const [input, set] = useState(initial)
  // Orders are modeled in SOLC. The first leg buys the other asset, so it sells SOLC.
  const [buy, pick] = useState<VenueName>(() =>
    price(pair, 'classic') < price(pair, 'solana') ? 'classic' : 'solana',
  )
  const sell = other(buy),
    size = micros(input),
    q = route(pair, buy, size)
  const market = (v: VenueName) =>
    '/markets?' + (v === 'solana' ? 'pump=' + pair.origin : 'mint=' + pair.mint)
  const link = (v: VenueName, action: 'buy' | 'sell', value: string) =>
    market(v) + '&side=' + action + '&amount=' + value
  const api = '/api/arbitrage?size=' + (size ? decimal(size) : '1000')
  return (
    <>
      <div className="d-coin">
        <Seal art={0} symbol={pair.symbol} hash={pair.imageHash} />
        <div>
          <h2>
            {pair.symbol} <em>/ SOLC</em>
          </h2>
          <span>{pair.name}</span>
        </div>
        <div className="d-mint">
          <span>Solana mint</span>
          <Copy label={shortAddress(pair.origin)} value={pair.origin} />
        </div>
        <a className="button" href={api} target="_blank" rel="noreferrer">
          Quotes API
        </a>
      </div>
      <div className="d-body">
        <section>
          <div className="d-prices">
            {(['solana', 'classic'] as const).map((v) => {
              const p = price(pair, v),
                r = pair[v]
              return (
                <div key={v}>
                  <a href={market(v)}>{v === 'solana' ? 'Solana' : 'Solana Classic'}</a>
                  <strong>{num(p, 8)}</strong>
                  <span>SOLC {usd ? '· ' + money(p * usd) : ''}</span>
                  <p>
                    <span>Reserves</span>
                    <br />
                    {num(Number(r.solc) / scale(v), 0)} SOLC
                    <br />
                    {num(Number(r.coin) / 1e6, 0)} {pair.symbol}
                  </p>
                  <small>Slot {num(r.slot, 0)}</small>
                </div>
              )
            })}
            <div className="d-gap">
              <span>Spot gap</span>
              <b>
                {num(
                  (Math.max(...sides.map((v) => price(pair, v))) /
                    Math.min(...sides.map((v) => price(pair, v))) -
                    1) *
                    100,
                )}
                %
              </b>
            </div>
          </div>
          <Depth pair={pair} buy={buy} size={size} set={set} />
        </section>
        <aside>
          <h3>Buy on</h3>
          <div className="d-sides">
            {sides.map((v) => (
              <button type="button" key={v} aria-pressed={buy === v} onClick={() => pick(v)}>
                {names[v]}
              </button>
            ))}
          </div>
          <label className="d-row" htmlFor="principal">
            Trade size <span>{size && usd ? money((Number(size) / 1e6) * usd) : ''}</span>
          </label>
          <div className="d-size">
            <input
              id="principal"
              inputMode="decimal"
              value={input}
              maxLength={18}
              autoComplete="off"
              placeholder="0"
              onChange={(e) => set(e.target.value.trim())}
            />
            <b>SOLC</b>
          </div>
          <div className="d-presets">
            {[100, 1000, 10000, 100000].map((n) => (
              <button key={n} aria-pressed={size === BigInt(n) * 1000000n} onClick={() => set(String(n))}>
                {compact(n)}
              </button>
            ))}
          </div>
          {stale ? (
            <p role="alert">Quote expired. Refresh before reviewing a trade.</p>
          ) : !q ? (
            <p role="alert">
              {size
                ? 'Insufficient reserves or too small to fill.'
                : 'Enter a positive SOLC amount with up to six decimals.'}
            </p>
          ) : (
            <>
              <div className={'d-net ' + (+q.netSolc < 0 ? 'd-loss' : '')}>
                <div className="d-row">
                  <span>Estimated difference</span>
                  <b>{pct(q.netPct)}</b>
                </div>
                <strong>
                  {+q.netSolc > 0 ? '+' : ''}
                  {num(+q.netSolc, 6)} <small>SOLC</small>
                </strong>
              </div>
              <dl>
                <div>
                  <dt>Buy on {names[buy]}</dt>
                  <dd>
                    {num(+q.coins, 6)} {pair.symbol}
                  </dd>
                </div>
                <div>
                  <dt>Sell on {names[sell]}</dt>
                  <dd>{num(+q.outputSolc, 6)} SOLC</dd>
                </div>
                <div>
                  <dt>Pool fees included</dt>
                  <dd>{num(+q.buyFeeSolc + +q.sellFeeSolc, 6)} SOLC</dd>
                </div>
              </dl>
              {pair.active ? (
                <div className="d-actions">
                  <a className="button primary" href={link(buy, 'buy', q.sizeSolc)}>
                    Buy on {names[buy]}
                  </a>
                  <a className="button" href={link(sell, 'sell', q.coins)}>
                    Sell on {names[sell]}
                  </a>
                  <a href={'/launchpad?venue=pump&pool=' + pair.origin + '&action=bridge&from=' + buy}>
                    Bridge {pair.symbol} from {names[buy]}
                  </a>
                </div>
              ) : (
                <p>Bridge unavailable. This comparison is read only.</p>
              )}
            </>
          )}
        </aside>
      </div>
      <div className="d-notes">
        <p>
          Trades settle separately. Hold inventory on both chains or wait for the bridge. Prices can move
          between signatures.
        </p>
        <details>
          <summary>How the estimate works</summary>
          <p>
            Spot gap compares the higher price to the lower one. The chart measures the SOLC returned less the
            input, as a percentage of the input. It models price impact and pool fees on both legs. Network
            fees, account rent and delay are excluded.
          </p>
          <p>
            Classic charges 1%. The PumpSwap estimate uses the fee table, creator settings and adjusted
            pricing reserve. The balances above show actual pool reserves. Review the fresh output and minimum
            received in each trade ticket.
          </p>
          <a href="/docs#markets">Read the API guide</a>
        </details>
      </div>
    </>
  )
}
export default function Arbitrage() {
  const params = new URLSearchParams(location.search),
    mint = params.get('mint')
  const [data, save] = useState<Snapshot>(),
    [loading, wait] = useState(true),
    [error, fail] = useState(false),
    [revision, refresh] = useState(0),
    [now, tick] = useState(Date.now)
  useEffect(() => {
    let closed = false,
      running = false
    const read = async () => {
      if (running || document.hidden) return
      running = true
      wait(true)
      try {
        const response = await fetch('/api/arbitrage?size=1000', {
          cache: 'no-store',
          signal: AbortSignal.timeout(14000),
        })
        if (!response.ok) throw Error()
        const d: Snapshot = await response.json()
        if (!Array.isArray(d.pairs) || !Number.isSafeInteger(d.expiresAt) || d.expiresAt <= Date.now())
          throw Error()
        if (!closed) {
          save(d)
          fail(false)
        }
      } catch {
        if (!closed) fail(true)
      } finally {
        running = false
        if (!closed) wait(false)
      }
    }
    void read()
    const timer = setInterval(read, 12000),
      clock = setInterval(() => tick(Date.now()), 1000)
    document.addEventListener('visibilitychange', read)
    return () => {
      closed = true
      clearInterval(timer)
      clearInterval(clock)
      document.removeEventListener('visibilitychange', read)
    }
  }, [revision])
  const choices = data?.pairs || []
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const choice of choices) {
    const symbol = choice.symbol.toUpperCase()
    if (seen.has(symbol)) duplicates.add(symbol)
    seen.add(symbol)
  }
  const pair = mint ? data?.pairs.find((p) => p.origin === mint) : data?.pairs[0]
  return (
    <div className="discovery">
      <div className="d-heading">
        <div>
          <a href="/markets">Markets</a>
          <h1>Arbitrage</h1>
        </div>
        <div className="d-tools">
          <span>
            {error
              ? 'Update failed'
              : data
                ? 'Checked ' + new Date(data.asOf).toISOString().slice(11, 19) + ' UTC'
                : 'Reading pools…'}
          </span>
          <button disabled={loading} onClick={() => refresh((n) => n + 1)}>
            Refresh
          </button>
        </div>
      </div>
      <nav className="d-list" aria-labelledby="pair-label">
        <span id="pair-label">Compare pair</span>
        {choices.map((p) => (
          <a
            key={p.origin}
            href={'/arbitrage?mint=' + p.origin}
            aria-current={pair === p ? 'page' : undefined}
            title={'Solana mint ' + p.origin}
          >
            <span>{p.symbol} / SOLC</span>
            {duplicates.has(p.symbol.toUpperCase()) && <small>{shortAddress(p.origin)}</small>}
          </a>
        ))}
      </nav>
      {data?.unavailable ? (
        <p>{data.unavailable} pair(s) omitted because the reserves could not be verified.</p>
      ) : null}
      {pair && data ? (
        <Ticket
          pair={pair}
          key={pair.origin}
          initial={micros(params.get('size') || '') ? params.get('size')! : '1000'}
          stale={error || now >= data.expiresAt}
        />
      ) : (
        <div className="d-empty" role="status">
          {error
            ? 'Fresh quotes unavailable. Trying again shortly.'
            : data
              ? 'No verified pair with two funded pools found.'
              : 'Reading finalized reserves on both chains…'}
        </div>
      )}
    </div>
  )
}
