import { useState, useEffect } from 'react'
import { amount, fmt } from '../../../../packages/chain/src/classic-market'
import { request } from './market-client'
import { useClassic } from './WalletSession'
import { Copy } from './ui'
import { Seal } from './CoinSeal'
import { dollars, figure, useSolcUsd } from './valuation'
import './DualPool.css'
import { PoolTicket } from './PoolTicket'
export type Quote = {
  canSeed: boolean
  resume?: boolean
  fit?: string
  classicSolc?: string
  classicCoins?: string
  canPair: boolean
  wrapped?: string
  native?: string
  origin: string
  owner: string
  symbol: string
  imageHash: string
  venue: 'amm' | 'curve'
  price: number
  slot: number
  liquidity: string
  tokens: string
  reserveSolc: number
  enough: boolean
  active: boolean
  live: boolean
  mint: string
  reason: string
  shortfall?: string
  cost?: string
  cap?: number
  holding?: string
  sourceSolc?: string
}
export function DualPool({ origin }: { origin: string }) {
  const { active, open } = useClassic()
  const bridgeOnly = new URLSearchParams(location.search).get('action') === 'bridge'
  const [entry, setEntry] = useState(() => {
      const plan = new URLSearchParams(location.search).get('solc') || ''
      return bridgeOnly ? '0.1' : amount(plan, 6) > 0n ? plan : '500000'
    }),
    [q, set] = useState<Quote>(),
    [error, fail] = useState(''),
    [tick, refresh] = useState(0),
    [loading, wait] = useState(true)
  const usd = useSolcUsd(),
    units = amount(entry, 6),
    n = Number(units) / 1e6
  useEffect(() => {
    let done = false
    fail('')
    wait(true)
    if (units < 100000n || units > 999999990000n) {
      fail('Enter 0.1 to 999,999.99 SOLC.')
      wait(false)
      return
    }
    async function read() {
      try {
        const next = await request('paired-quote', {
          origin,
          liquidity: String(units),
          ...(active ? { owner: active } : {}),
        })
        if (next.origin !== origin || next.liquidity !== String(units))
          throw Error('Quote changed. Refresh the price.')
        if (!done) {
          set(next)
          fail('')
        }
      } catch (e) {
        if (!done) fail(e instanceof Error ? e.message : 'Check the market and try again.')
      } finally {
        if (!done) wait(false)
      }
    }
    const timer = setTimeout(read, 320)
    const repeat = setInterval(() => {
      if (!document.hidden) void read()
    }, 20000)
    return () => {
      done = true
      clearTimeout(timer)
      clearInterval(repeat)
    }
  }, [origin, active, units, tick])
  const current = q && q.liquidity === String(units) && !loading && !error ? q : undefined
  const symbol = q?.symbol || 'Coin',
    owner = q?.owner === active && !!active
  const classic = Number(current?.classicSolc ?? 0) / 1e9
  const coins = Number(current?.classicCoins ?? 0) / 1e6
  const depth = current?.live ? classic : n
  const format = (v: number) => figure(v) + ' SOLC' + dollars(v, usd)
  return (
    <div className="mk dp">
      <div className="dp-nav">
        <a href={'/markets?pump=' + encodeURIComponent(origin)}>Back to market</a>
        <button className="text" disabled={loading} onClick={() => refresh(tick + 1)}>
          {loading ? 'Reading pool…' : 'Refresh price'}
        </button>
      </div>
      <header className="mk-top">
        <div className="dp-identity">
          {q && <Seal symbol={symbol} hash={q.imageHash} art={0} />}
          <div>
            <div className="mk-kicker">{bridgeOnly ? 'Token bridge' : 'Classic liquidity'}</div>
            <h1>{bridgeOnly ? symbol : symbol + ' / SOLC'}</h1>
          </div>
        </div>
        <Copy label="Copy Solana mint" value={origin} />
      </header>
      <div className="dp-grid">
        <section>
          {bridgeOnly ? (
            <>
              <h2>Solana to Classic</h2>
              {error ? (
                <p role="alert">{error}</p>
              ) : !current ? (
                <p>Checking both networks…</p>
              ) : !current.active ? (
                <p role="status">{current.reason}</p>
              ) : (
                <>
                  <p>Move {symbol} between networks at 1:1. Both sides use the same wallet address.</p>
                  {!current.live && (
                    <div className="dp-note">
                      <strong>Trading is on Solana only</strong>
                      <p>The Classic pool is waiting for creator liquidity. You can bridge back to Solana.</p>
                    </div>
                  )}
                  {!active && <button onClick={() => open()}>Connect wallet</button>}
                </>
              )}
            </>
          ) : q?.live ? (
            <>
              <h2>Classic pool</h2>
              {error && <p role="alert">{error}</p>}
              {current && classic > 0 && coins > 0 && (
                <dl className="mk-rows">
                  <div>
                    <dt>SOLC reserve</dt>
                    <dd>{format(classic)}</dd>
                  </div>
                  <div>
                    <dt>{symbol} reserve</dt>
                    <dd>
                      {fmt(current.classicCoins!, 6)} {symbol}
                    </dd>
                  </div>
                  <div>
                    <dt>Classic price</dt>
                    <dd>{figure(classic / coins)} SOLC</dd>
                  </div>
                  <div>
                    <dt>Difference from Solana</dt>
                    <dd>{((classic / coins / current.price - 1) * 100).toFixed(2)}%</dd>
                  </div>
                </dl>
              )}
              <a className="button" href={'/markets?mint=' + q.mint}>
                View Classic pool
              </a>
              <p>
                Bridge {symbol} below or <a href="/bridge">bridge SOLC</a>. Both transfers use the same address
                on each network. Keep native SOLC for Classic fees.
              </p>
              {!active && <button onClick={() => open()}>Connect wallet</button>}
            </>
          ) : (
            <>
              <h2>Opening reserves</h2>
              <p>
                Match the {q?.venue === 'amm' ? 'PumpSwap' : 'Solana'} price with coins from the creator wallet.
                Initial liquidity stays locked in the Classic pool.
              </p>
              <label>
                SOLC for the pool
                <input
                  inputMode="decimal"
                  value={entry}
                  onChange={(e) => setEntry(e.target.value.replace(',', '.'))}
                  autoComplete="off"
                  maxLength={20}
                />
              </label>
              <div className="dp-amount">
                {['100000', '500000', '999999.99'].map((v, i) => (
                  <button key={v} aria-pressed={entry === v} onClick={() => setEntry(v)}>
                    {['100k', '500k', '999,999.99'][i]}
                  </button>
                ))}
              </div>
              {error && <p role="alert">{error}</p>}
              {current && (
                <>
                  <dl className="mk-rows">
                    <div>
                      <dt>Creator supplies</dt>
                      <dd>{format(n)}</dd>
                    </div>
                    <div>
                      <dt>Matching coins</dt>
                      <dd>
                        {figure(Number(current.tokens) / 1e6)} {symbol}
                      </dd>
                    </div>
                    <div>
                      <dt>Combined value</dt>
                      <dd>{format(n * 2)}</dd>
                    </div>
                    {!current.canSeed && current.shortfall && (
                      <div>
                        <dt>SOLC to buy</dt>
                        <dd>{format(Number(current.shortfall) / 1e6)}</dd>
                      </div>
                    )}
                    {!current.canSeed && current.cost && (
                      <div>
                        <dt>Estimated purchase</dt>
                        <dd>{fmt(current.cost)} SOL</dd>
                      </div>
                    )}
                    {!current.canSeed && current.cap && (
                      <div>
                        <dt>Purchase ceiling</dt>
                        <dd>{fmt(String(current.cap))} SOL</dd>
                      </div>
                    )}
                  </dl>
                  {current.resume ? (
                    <>
                      <p>
                        On Classic you have {fmt(current.wrapped!, 6)} {symbol} and {fmt(current.native!)} SOLC.
                        Any surplus stays in your wallet.
                      </p>
                      {!current.canSeed &&
                        (BigInt(current.fit || '0') > 0n ? (
                          <div className="dp-note">
                            <strong>Adjust to the latest price</strong>
                            <p>Use your Classic balance without transferring the reserves again.</p>
                            <button onClick={() => setEntry(fmt(current.fit!, 6))}>
                              Use {fmt(current.fit!, 6)} SOLC
                            </button>
                          </div>
                        ) : (
                          <p role="status">
                            There is too little to pair at this price. <a href="/bridge">Bridge SOLC</a> or
                            return your {symbol} to Solana below.
                          </p>
                        ))}
                    </>
                  ) : (
                    <p>
                      The transfer includes an extra 0.01 SOLC for Classic fees and rent. Solana fees and
                      account rent are separate.
                    </p>
                  )}
                  {!current.resume && !current.live && !current.enough && (
                    <p role="alert">
                      The creator wallet holds too few {symbol} for this amount. Reduce the SOLC side.
                    </p>
                  )}
                </>
              )}
              {q && (
                <div className="dp-note" role="status">
                  <strong>{q.active ? 'Creator approval required' : 'Funding closed'}</strong>
                  <p>{q.reason}</p>
                  {!active ? (
                    <button className="text" onClick={() => open()}>
                      Connect wallet
                    </button>
                  ) : (
                    !owner && <p>Only the original creator can open this pool.</p>
                  )}
                </div>
              )}
            </>
          )}
          <PoolTicket
            bridgeOnly={bridgeOnly}
            origin={origin}
            q={current}
            entry={entry}
            reload={() => refresh((n) => n + 1)}
          />
        </section>
        <section>
          {bridgeOnly ? (
            <>
              <h2>Before you transfer</h2>
              <p>
                Each {symbol} issued on Classic is backed by one {symbol} locked on Solana. Returning burns the
                Classic tokens and unlocks the originals.
              </p>
              <p>
                Keep SOL for the Solana transfer and at least 0.003 native SOLC to return.{' '}
                <a href="/bridge">Bridge SOLC</a>
              </p>
              {current?.live && <a href={'/markets?mint=' + current.mint}>View Classic pool</a>}
              <h3>Solana mint</h3>
            </>
          ) : (
            <>
              <h2>Market depth</h2>
              {current && (
                <>
                  <dl className="mk-rows">
                    <div>
                      <dt>Solana price per {symbol}</dt>
                      <dd>{figure(current.price)} SOLC</dd>
                    </div>
                    <div>
                      <dt>SOLC on Solana</dt>
                      <dd>{format(current.reserveSolc)}</dd>
                    </div>
                    <div>
                      <dt>Finalized Solana slot</dt>
                      <dd>{current.slot.toLocaleString('en-US')}</dd>
                    </div>
                  </dl>
                  <p>
                    Estimated cost above the {current.live ? 'current Classic' : 'opening'} price for a Classic
                    buy, including the 1% pool fee. These examples assume no other trades.
                  </p>
                  {depth > 0 && (
                    <dl className="mk-rows">
                      {[1000, 10000, 50000].map((size) => (
                        <div key={size}>
                          <dt>{figure(size)} SOLC</dt>
                          <dd>{((1 / 0.99 + size / depth - 1) * 100).toFixed(2)}%</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </>
              )}
              <h3>Settlement</h3>
              <p>
                The creator locks the original coins and SOLC on Solana. Once both transfers settle, the creator
                checks the price again and signs to open the Classic pool. Every Classic coin must have a
                matching coin in escrow.
              </p>
            </>
          )}
          <code>{origin}</code>
        </section>
      </div>
    </div>
  )
}
