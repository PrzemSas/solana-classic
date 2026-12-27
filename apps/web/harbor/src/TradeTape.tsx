import { useEffect, useState } from 'react'
import { CLASSIC_GENESIS, fmt } from '../../../../packages/chain/src/classic-market'
import { TOKEN_SUPPLY, type LaunchpadPool } from '../../../../packages/chain/src/launchpad'
import { request } from './market-client'
import { figure, dollars } from './valuation'
import { shortAddress } from './api'
type Trade = {
  signature: string
  side: 'buy' | 'sell'
  tokens: string
  native: string
  time: number | null
  slot: number
  trader: string
}
const rate = (e: Trade) => Number(e.native) / Number(e.tokens) / 1000
const date = (e: Trade) =>
  e.time ? new Date(e.time * 1000).toISOString().slice(5, 19).replace('T', ' ') : 'Slot ' + e.slot
export function TradeTape({ pool, usd }: { pool: LaunchpadPool; usd?: number }) {
  const [data, show] = useState<{ entries: Trade[]; partial: boolean }>(),
    [error, fail] = useState(false),
    [pick, choose] = useState<string>(),
    [all, expand] = useState(false)
  const { mint, trades } = pool
  useEffect(() => {
    let live = true,
      running = false
    async function refresh() {
      if (document.hidden || running) return
      running = true
      try {
        const d = await request('trades', { mint })
        if (
          d.genesis !== CLASSIC_GENESIS ||
          d.mint !== mint ||
          !Array.isArray(d.entries) ||
          d.entries.some((e: Trade) => !Number.isFinite(rate(e)) || rate(e) <= 0)
        )
          throw Error()
        if (live) {
          show(d)
          fail(false)
        }
      } catch {
        if (live) fail(true)
      } finally {
        running = false
      }
    }
    void refresh()
    const t = setInterval(refresh, 20000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [mint, trades])
  const rows = data?.entries ?? []
  const point = rows.find((e) => e.signature === pick) ?? rows[0]
  const series = rows.slice().reverse(),
    prices = series.map(rate)
  const high = Math.max(...prices),
    low = Math.min(...prices)
  const x = (i: number) => (series.length === 1 ? 300 : 12 + (i * 576) / (series.length - 1))
  const y = (n: number) => (high === low ? 94 : 166 - (144 * (n - low)) / (high - low))
  const path = prices.map((n, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(n)).join(' ')
  const spot =
    pool.tokenReserve > 0n && !pool.curve ? Number(pool.nativeReserve) / Number(pool.tokenReserve) / 1000 : 0
  const fdv = (spot * Number(TOKEN_SUPPLY)) / 1e6
  return (
    <section className="tape" aria-label="Price and trades">
      <div className="tape-head">
        <div>
          <small>
            {point ? 'Trade price' : 'Pool price'} · SOLC per {pool.symbol}
          </small>
          <strong>{point || spot ? figure(point ? rate(point) : spot) : 'Awaiting trade'}</strong>
          <span>
            {point ? date(point) + ' UTC' : ''}
            {point || spot ? dollars(point ? rate(point) : spot, usd) : ''}
          </span>
        </div>
        {spot > 0 && (
          <div>
            <small>Current FDV</small>
            <b>{figure(fdv)} SOLC</b>
            <span>{dollars(fdv, usd)}</span>
          </div>
        )}
      </div>
      {point ? (
        <div className="tape-plot">
          <svg
            viewBox="0 0 600 192"
            role="img"
            aria-label={
              prices.length +
              ' finalized trades in order, low ' +
              figure(low) +
              ' high ' +
              figure(high) +
              ' SOLC per coin'
            }
            onPointerLeave={() => choose(undefined)}
          >
            {[22, 58, 94, 130, 166].map((n) => (
              <path key={n} d={'M0 ' + n + 'H600'} stroke="var(--edge)" strokeDasharray="3 5" />
            ))}
            <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" />
            {series.map((e, i) => (
              <g key={e.signature}>
                {point === e && <path stroke="var(--accent)" opacity=".45" d={'M' + x(i) + ' 4V184'} />}
                <circle
                  cx={x(i)}
                  cy={y(rate(e))}
                  r={point === e ? 6 : 3}
                  fill={e.side === 'buy' ? 'var(--accent)' : '#ae5029'}
                  stroke="var(--paper)"
                  strokeWidth="1.5"
                />
                <rect
                  x={x(i) - (prices.length === 1 ? 300 : 288 / (prices.length - 1))}
                  y={0}
                  width={prices.length === 1 ? 600 : 576 / (prices.length - 1)}
                  height={192}
                  fill="transparent"
                  onPointerEnter={() => choose(e.signature)}
                  onClick={() => choose(e.signature)}
                >
                  <title>
                    {date(e)} · {figure(rate(e))} SOLC
                  </title>
                </rect>
              </g>
            ))}
          </svg>
          <div className="mk-key">
            <small>
              {rows.length === 1 ? '1 recorded fill' : 'Oldest to newest · one point per fill'}
            </small>
            <small>Before fees</small>
          </div>
        </div>
      ) : (
        <p className="tape-empty">
          {error
            ? 'Price history unavailable. Retrying.'
            : !data
              ? 'Checking finalized trades…'
              : data.partial
                ? 'No recent fills available.'
                : 'The first finalized trade will appear here.'}
        </p>
      )}
      <div className="mk-key">
        <h3>Recent trades</h3>
        <small>{trades.toLocaleString('en-US')} total</small>
      </div>
      {error && point && <p role="status">Showing earlier data. Refresh pending.</p>}
      {rows.length > 0 && (
        <>
          <div className="tape-row tape-label">
            <span>UTC</span>
            <span>Side</span>
            <span>{pool.symbol}</span>
            <span>SOLC</span>
            <span>Trader</span>
          </div>
          {rows.slice(0, all ? 64 : 6).map((e) => (
            <a
              className="tape-row"
              key={e.signature}
              href={'/explorer/tx/' + e.signature}
              aria-label={'Inspect ' + e.side + ' at slot ' + e.slot}
              onFocus={() => choose(e.signature)}
              onBlur={() => choose(undefined)}
              onMouseEnter={() => choose(e.signature)}
              onMouseLeave={() => choose(undefined)}
            >
              <span title={date(e)}>{e.time ? date(e).slice(-8) : e.slot}</span>
              <b className={e.side}>{e.side}</b>
              <span title={fmt(e.tokens, 6)}>{figure(Number(e.tokens) / 1e6)}</span>
              <span title={fmt(e.native)}>
                {figure(Number(e.native) / 1e9)}
                <small>{dollars(Number(e.native) / 1e9, usd)}</small>
              </span>
              <span>{shortAddress(e.trader)}</span>
            </a>
          ))}
          {rows.length > 6 && (
            <button className="text" onClick={() => expand(!all)}>
              {all ? 'Show fewer' : 'Show ' + rows.length + ' trades'}
            </button>
          )}
          <small>
            Pool amounts exclude fees. USD uses the current SOLC quote.
            {data?.partial ? ' Earlier or unsupported fills are omitted.' : ''}
          </small>
        </>
      )}
    </section>
  )
}
