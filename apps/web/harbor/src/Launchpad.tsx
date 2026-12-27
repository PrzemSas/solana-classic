import {
  allocation,
  percentBps,
  pct,
  maxAllocation,
  minFee,
  maxFee,
} from '../../../../packages/chain/src/solc-pump'
import type { ReactNode, CSSProperties } from 'react'
import { useRef, useState } from 'react'
import { prepareLogo } from './coin-logo'
import { Icon } from './ui'
import { Seal, palettes } from './CoinSeal'
import { TOKEN_SUPPLY } from '../../../../packages/chain/src/launchpad'
import { dollars, figure, money } from './valuation'
import { fmt, amount } from '../../../../packages/chain/src/classic-market'

type Controls = {
  pump: boolean
  creatorShare: string
  creatorRate: string
  setCreatorShare: (s: string) => void
  setCreatorRate: (s: string) => void
  name: string
  symbol: string
  art: number
  logo: string
  setLogo: (value: string) => void
  reading: (value: boolean) => void
  disabled: boolean
  seed: string
  usd?: number
  setName: (s: string) => void
  setSymbol: (s: string) => void
  setArt: (n: number) => void
  setSeed: (s: string) => void
  children: ReactNode
}

const supply = BigInt(fmt(TOKEN_SUPPLY, 6)).toLocaleString('en-US')

export function Launchpad({
  pump,
  creatorShare,
  creatorRate,
  setCreatorShare,
  setCreatorRate,
  name,
  symbol,
  art,
  logo,
  setLogo,
  reading,
  disabled,
  seed,
  usd,
  setName,
  setSymbol,
  setArt,
  setSeed,
  children,
}: Controls) {
  const share = percentBps(creatorShare),
    fee = percentBps(creatorRate)
  const validShare = share >= 0 && share <= maxAllocation
  const validRate = fee >= minFee && fee <= maxFee
  const [dollarTarget, target] = useState('')
  const reserve = Number(amount(seed)) / 1e9
  const input = useRef<HTMLInputElement>(null)
  const [error, fail] = useState('')
  async function select(file?: File) {
    if (!file || disabled) return
    reading(true)
    fail('')
    try {
      setLogo(await prepareLogo(file))
    } catch (e) {
      fail(
        e instanceof Error && e.name === 'Error' ? e.message : 'Unable to read this image. Try another file.',
      )
    } finally {
      reading(false)
    }
  }
  return (
    <div className="issue">
      <section className="issue-fields" aria-label="Coin details">
        <h2>Coin details</h2>
        <div className="mk-fields">
          <label>
            Coin name
            <input
              placeholder="Name"
              disabled={disabled}
              maxLength={32}
              autoComplete="off"
              dir="auto"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Ticker
            <input
              placeholder="TICKER"
              disabled={disabled}
              maxLength={10}
              autoComplete="off"
              spellCheck={false}
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            />
          </label>
        </div>
        <div
          className="issue-logo"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void select(e.dataTransfer.files[0])
          }}
        >
          <Seal symbol={symbol} art={art} preview={logo} />
          <div>
            <strong>Coin logo</strong>
            <small>PNG, JPG or WebP · Up to 5 MB · Center crop</small>
          </div>
          <input
            ref={input}
            type="file"
            hidden
            aria-label="Choose coin logo"
            accept="image/png,image/jpeg,image/webp"
            disabled={disabled}
            onChange={(e) => {
              void select(e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }}
          />
          <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
            {logo ? 'Replace' : 'Upload logo'}
          </button>
          {logo && (
            <button
              type="button"
              className="text"
              disabled={disabled}
              onClick={() => {
                setLogo('')
                fail('')
              }}
            >
              Remove
            </button>
          )}
        </div>
        {error && (
          <p className="mk-error" role="alert">
            {error}
          </p>
        )}
        {logo ? (
          <p>
            Review publishes your logo on IPFS via Pinata. The launch records its reference on{' '}
            {pump ? 'Solana' : 'Classic'}.
          </p>
        ) : pump ? (
          <p>Choose a logo for your Pump.fun listing.</p>
        ) : (
          <div className="mk-palette">
            Seal color{' '}
            {palettes.map((color, i) => (
              <button
                key={color}
                style={{ color }}
                aria-label={['Forest', 'Copper', 'Navy', 'Plum'][i]}
                aria-pressed={i === art}
                onClick={() => setArt(i)}
              />
            ))}
          </div>
        )}

        {pump ? (
          <>
            <h2>Creator settings</h2>
            <div className="pump-rates">
              <label>
                Creator allocation
                <span>
                  <input
                    aria-label="Creator allocation (%)"
                    aria-invalid={!validShare}
                    disabled={disabled}
                    inputMode="decimal"
                    maxLength={5}
                    value={creatorShare}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setCreatorShare(e.target.value.replace(',', '.'))}
                  />
                  <b aria-hidden="true">%</b>
                </span>
              </label>
              <label>
                Creator fee
                <span>
                  <input
                    aria-label="Creator fee (%)"
                    aria-invalid={!validRate}
                    disabled={disabled}
                    inputMode="decimal"
                    maxLength={5}
                    value={creatorRate}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setCreatorRate(e.target.value.replace(',', '.'))}
                  />
                  <b aria-hidden="true">%</b>
                </span>
              </label>
              <small>
                {validShare
                  ? share
                    ? figure(Number(allocation(share)) / 1e6) + ' ' + (symbol || 'coins')
                    : 'No first buy'
                  : 'Enter 0 to 79.30%'}
              </small>
              <small>0.30% to 1.00% per trade</small>
            </div>
            <p>
              Use SOLC on Solana first. If you need more, review a SOL purchase in the same transaction. Set 0%
              to skip. Pump pays the creator fee on eligible trades.
            </p>
            <p>
              Trading starts on Solana. After finality, open the coin page to check Classic liquidity and bridge availability.
            </p>
          </>
        ) : (
          <>
            <h2>Opening liquidity</h2>
            <p>The AMM opens immediately with all one billion coins. Your SOLC stays locked in the pool.</p>
            <label>
              Initial liquidity in SOLC
              <input
                inputMode="decimal"
                value={seed}
                placeholder="Enter SOLC"
                onChange={(e) => {
                  setSeed(e.target.value)
                  target('')
                }}
              />
            </label>
            {usd ? (
              <label className="issue-usd">
                Target opening FDV in USD
                <input
                  inputMode="decimal"
                  placeholder={reserve ? money(reserve * usd) : 'Enter USD to calculate SOLC'}
                  value={dollarTarget}
                  onChange={(e) => {
                    const v = e.target.value
                    target(v)
                    const micros = amount(v, 2)
                    const value = Number(micros) / 100 / usd
                    setSeed(micros && value < 18_446_744_074 ? fmt(BigInt(Math.ceil(value * 1e6)) * 1000n) : '')
                  }}
                />
              </label>
            ) : (
              <p>USD quote unavailable. Enter SOLC directly.</p>
            )}
            <div className="issue-quote" aria-live="polite">
              <small>Opening price per coin</small>
              <strong>
                {reserve ? figure(reserve / 1e9) + ' SOLC' + dollars(reserve / 1e9, usd) : 'Enter liquidity'}
              </strong>
              <small>Opening FDV · Full supply</small>
              <strong>{reserve ? figure(reserve) + ' SOLC' + dollars(reserve, usd) : 'Enter liquidity'}</strong>
            </div>
            <p>
              Minimum 0.1 SOLC. A thin pool can move sharply on a single trade.{' '}
              {usd
                ? 'Estimates use ' + money(usd) + ' per SOLC. Your SOLC input stays fixed as USD prices change.'
                : ''}
            </p>
          </>
        )}
      </section>
      <aside
        className="issue-print"
        aria-label="Coin preview"
        style={{ '--seal': palettes[art] } as CSSProperties}
      >
        <div className="issue-note">
          <div className="issue-cap">
            <span>{pump ? 'Solana' : 'Solana Classic'}</span>
            <span>Preview</span>
          </div>
          <div className="issue-face">
            <div className="issue-engraving">
              <Seal art={art} symbol={symbol} preview={logo} />
            </div>
            <div className="issue-name">
              <strong dir="auto">{name.trim() || 'Your coin'}</strong>
              <span>{symbol || 'TICKER'} / SOLC</span>
            </div>
          </div>
          <div className="issue-cap">
            <span>{pump ? 'Pump.fun' : 'Direct AMM'}</span>
            <span>6 decimals</span>
          </div>
        </div>
        <div className="issue-supply">
          <div>
            <small>Fixed supply</small>
            <b>{supply}</b>
          </div>
          <div>
            <small>{pump ? 'Creator fee' : 'Pool allocation'}</small>
            <b>{pump ? (validRate ? pct(fee) : 'Check fee') : '100%'}</b>
          </div>
          <div>
            <small>Creator allocation</small>
            <b>{pump ? (validShare ? pct(share) : 'Check amount') : '0%'}</b>
          </div>
        </div>
        <a href="/docs#markets">
          How launches work <Icon name="right" size={14} />
        </a>
      </aside>
      <section className="issue-review" aria-label="Launch costs">
        {children}
      </section>
    </div>
  )
}
