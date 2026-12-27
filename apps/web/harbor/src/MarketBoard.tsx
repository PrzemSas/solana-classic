import { dollars } from './valuation'
import { useState } from 'react'
import { Icon } from './ui'
import { MarketSeal } from './PumpMarkets'
import { fmt, type Board } from '../../../../packages/chain/src/classic-market'
import { shortAddress } from './api'

type Options = {
  usd?: number
  data?: Board
  unavailable: boolean
  selected: string
  locked: boolean
  refresh: () => void
  pick: (id: string) => void
}
export function MarketBoard({ data, unavailable, selected, locked, refresh, pick, usd }: Options) {
  const [filter, search] = useState('')
  const [kind, choose] = useState('All')
  const [sort, order] = useState('Newest')
  const term = filter.trim()
  const pools = data?.pools ?? []
  const rows = pools
    .filter((p) => {
      const matches =
        [p.name, p.symbol].some((v) => v.toLowerCase().includes(term.toLowerCase())) ||
        (term.length >= 32 ? p.mint === term : p.mint.includes(term))
      return matches && (kind === 'All' || (kind === 'Curve') === p.curve)
    })
    .sort((a, b) => {
      if (sort === 'Newest') return b.createdAt - a.createdAt
      const field = sort === 'Volume' ? 'volume' : 'nativeReserve'
      return a[field] === b[field] ? 0 : a[field] > b[field] ? -1 : 1
    })
  return (
    <section id="mk-coins" className="mk-board" aria-label="SOLC markets">
      {!selected && (
        <div className="mk-native-heading">
          <h2>Native markets</h2>
          <a className="market-jump up" href="#pump-markets">
            Pump.fun markets <Icon name="right" size={14} />
          </a>
        </div>
      )}
      <div className="mk-toolbar">
        <label className="mk-search">
          <Icon name="search" size={17} />
          <input
            type="search"
            aria-label="Find a coin"
            placeholder="Find coin"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="mk-switch" role="group" aria-label="Pool type">
          {pools.some((p) => p.curve) &&
            ['All', 'Curve', 'AMM'].map((v) => (
              <button key={v} aria-pressed={v === kind} onClick={() => choose(v)}>
                {v}
              </button>
            ))}
        </div>
        <span className="market-choice sort-choice">
          <select aria-label="Sort markets by" value={sort} onChange={(e) => order(e.target.value)}>
            <option>Newest</option>
            <option>Volume</option>
            <option>Reserve</option>
          </select>
        </span>
      </div>
      <div className="mk-line mk-head">
        <span>Coin</span>
        <span className="mk-kind">Pool</span>
        <span>Reserve</span>
        <span>Volume</span>
        <span className="mk-count">Trades</span>
      </div>
      {rows.map((p) => (
        <button
          className="mk-line"
          key={p.mint}
          aria-pressed={selected === p.mint}
          disabled={locked}
          onClick={() => pick(p.mint)}
        >
          <span>
            <MarketSeal mint={p.origin} symbol={p.symbol} art={p.art} hash={p.metadata?.imageHash} />
            <span>
              <b>{p.symbol}</b>{' '}
              <span className="mk-long" dir="auto">
                {p.name}
              </span>
              <small>
                <span className="mk-inline-kind">{p.curve ? 'Curve' : 'AMM'} · </span>
                {shortAddress(p.mint)}
              </small>
            </span>
          </span>
          <span className="mk-kind">{p.curve ? 'Curve' : 'AMM'}</span>
          <span>
            {fmt(p.nativeReserve)}
            <small>SOLC{dollars(Number(p.nativeReserve) / 1e9, usd)}</small>
          </span>
          <span>
            {fmt(p.volume)}
            <small>SOLC{dollars(Number(p.volume) / 1e9, usd)}</small>
          </span>
          <span className="mk-count">{p.trades.toLocaleString('en-US')}</span>
        </button>
      ))}
      {!rows.length && (
        <div className="mk-empty">
          {unavailable ? (
            <p>Waiting for a verified pool list.</p>
          ) : !data ? (
            <p role="status">Reading finalized pools…</p>
          ) : !pools.length ? (
            <>
              <div className="mk-ledger" aria-hidden="true">
                <Icon name="stack" size={42} />
              </div>
              <h2>No pools listed yet</h2>
              <p>New SOLC pairs appear here as soon as their launch is finalized.</p>
              <a className="button primary" href="/launchpad">
                Launch a coin <Icon name="right" size={16} />
              </a>
            </>
          ) : (
            <>
              <h2>No matching pools</h2>
              <button
                className="text"
                onClick={() => {
                  search('')
                  choose('All')
                }}
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      )}
      <div className="mk-foot">
        <span>
          {data && !unavailable ? (
            <>
              Finalized slot {data.slot.toLocaleString('en-US')} · {pools.length}{' '}
              {pools.length === 1 ? 'pool' : 'pools'}
            </>
          ) : unavailable ? (
            'Feed unavailable'
          ) : (
            'Connecting…'
          )}
        </span>
        <button className="text" onClick={refresh}>
          Refresh
        </button>
      </div>
      <div className="mk-links">
        <a href="/docs#markets">Trading fees and risks</a>
        <a href="/docs#programs">Program IDs</a>
        {!!pools.length && <a href="/launchpad">Launch a coin</a>}
      </div>
    </section>
  )
}
