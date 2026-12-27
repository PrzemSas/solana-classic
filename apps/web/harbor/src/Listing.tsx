import { SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
import { useEffect, useState } from 'react'
import { parseMint } from './parse-mint'
import { Copy } from './ui'
import { Seal } from './CoinSeal'
import { money } from './valuation'
import './discovery.css'
type Status = 'native' | 'review' | 'seed' | 'trading' | 'checking'
type Coin = {
  mint: string
  name: string
  symbol: string
  imageHash?: string
  slot: number
  tracked?: boolean
  classic?: string
  state: Status
  decimals: number
  supply: string
  token2022: boolean
  mintable: boolean
  freezable: boolean
  active?: boolean
  requestedAt: number | null
  checkedAt?: number
  prices?: {
    address: string
    usd: number
    cap: number | null
    liquidity: number | null
    volume: number | null
  }
}
async function read(id: string, submit = false) {
  const res = await fetch('/api/listings?mint=' + id, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
    ...(submit ? { method: 'POST', headers: { 'X-Classic-List': '1' } } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.message || 'Could not check this mint.')
  if (
    data.mint !== id ||
    (data.state === 'native') !== (id === SOLC_MINT_ADDRESS) ||
    !Number.isSafeInteger(data.slot) ||
    !['native', 'review', 'seed', 'trading', 'checking'].includes(data.state)
  )
    throw Error('Unable to verify mint.')
  return data as Coin
}
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
function Profile({ mint }: { mint: string }) {
  const [data, update] = useState<Coin>(),
    [error, fail] = useState(''),
    [requesting, wait] = useState(false),
    [retry, tick] = useState(0)
  useEffect(() => {
    let valid = true
    fail('')
    update(undefined)
    read(mint)
      .then((d) => {
        if (valid) update(d)
      })
      .catch((e) => {
        if (valid) fail(e.message)
      })
    return () => {
      valid = false
    }
  }, [mint, retry])
  async function submit() {
    wait(true)
    fail('')
    try {
      const response = await read(mint, true)
      // The review POST omits the Pump.fun index check made by the profile GET.
      update((current) => (current?.tracked === true ? { ...response, tracked: true } : response))
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Please retry.')
    } finally {
      wait(false)
    }
  }
  if (!data)
    return (
      <div className="d-empty" role="status">
        {error ? (
          <>
            {error} <button onClick={() => tick((v) => v + 1)}>Retry</button>
          </>
        ) : (
          'Checking the finalized Solana mint…'
        )}
      </div>
    )
  const ready = data.state === 'trading',
    seed = data.state === 'seed',
    native = data.state === 'native',
    tracked = !native && data.tracked === true
  const market = '/markets?pump=' + mint
  const link = 'https://solanaclassic.io' + (tracked || native ? market : '/list?mint=' + mint)
  const invite =
    (tracked
      ? 'See this SOLC pair on Solana Classic Markets.'
      : native
        ? 'SOLC on Solana Classic.'
        : data.requestedAt
          ? 'Follow this request for a native pool on Solana Classic.'
          : 'Check this coin on Solana Classic.') +
    '\n\n' +
    link
  const price = data.prices
  const digits = data.supply.padStart(data.decimals + 1, '0')
  const supply = BigInt(digits.slice(0, digits.length - data.decimals)).toLocaleString('en-US')
  const fraction = data.decimals ? digits.slice(-data.decimals).replace(/0+$/, '') : ''
  return (
    <>
      <div className="d-coin">
        <Seal
          symbol={data.symbol || 'S'}
          hash={data.imageHash}
          preview={native ? '/solc-token.png' : tracked && !data.imageHash ? '/api/pump?mint=' + mint + '&image=1' : undefined}
          art={0}
        />
        <div>
          <h2>
            <bdi>{data.symbol || 'Solana mint'}</bdi>
          </h2>
          <span>
            <bdi>{data.name}</bdi>
          </span>
        </div>
        <span className="d-state">
          {tracked
            ? 'Listed on Markets'
            : native
              ? 'Native SOLC'
              : ready
                ? 'Classic market open'
                : seed
                  ? 'Pool awaiting liquidity'
                  : data.requestedAt
                    ? 'Classic pool requested'
                    : 'Solana mint'}
        </span>
      </div>
      <div className="d-body import-profile">
        <section>
          <div className="d-row">
            <h3>Solana mint</h3>
            <Copy value={mint} />
          </div>
          <a className="d-full" href={'https://solscan.io/token/' + mint} target="_blank" rel="noreferrer">
            {mint}
          </a>
          {data.classic && (
            <>
              <div className="d-row">
                <h3>Classic mint</h3>
                <Copy value={data.classic} />
              </div>
              <a className="d-full" href={'/explorer/address/' + data.classic}>
                {data.classic}
              </a>
            </>
          )}
          <dl>
            <div>
              <dt>Supply</dt>
              <dd>
                {supply}
                {fraction ? '.' + fraction : ''}
              </dd>
            </div>
            <div>
              <dt>Token program</dt>
              <dd>{data.token2022 ? 'Token 2022' : 'SPL Token'}</dd>
            </div>
            <div>
              <dt>Decimals</dt>
              <dd>{data.decimals}</dd>
            </div>
            <div>
              <dt>Mint authority</dt>
              <dd>{data.mintable ? 'Enabled' : 'Revoked'}</dd>
            </div>
            <div>
              <dt>Freeze authority</dt>
              <dd>{data.freezable ? 'Enabled' : 'Revoked'}</dd>
            </div>
            <div>
              <dt>Finalized slot</dt>
              <dd>{data.slot.toLocaleString('en-US')}</dd>
            </div>
          </dl>
          {price ? (
            <>
              <div className="d-row">
                <h3>Solana market</h3>
                <a href={'https://dexscreener.com/solana/' + price.address} target="_blank" rel="noreferrer">
                  DEX Screener
                </a>
              </div>
              <dl>
                {(
                  [
                    ['Price', price.usd],
                    ['Market cap', price.cap],
                    ['Liquidity', price.liquidity],
                    ['24h volume', price.volume],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{v ? money(v) : 'Unavailable'}</dd>
                  </div>
                ))}
              </dl>
              {data.checkedAt && (
                <p>Largest reported liquidity among matching base pairs. Read {stamp(data.checkedAt)}.</p>
              )}
            </>
          ) : (
            <p>USD market data unavailable.</p>
          )}
          <p>Names and tickers can be copied. Check the full address before trading.</p>
        </section>
        <aside>
          {tracked && (
            <>
              <h3>Pump.fun on Solana</h3>
              <a className="button primary" href={market}>View SOLC market</a>
            </>
          )}
          {ready && data.classic ? (
            <>
              <h3>Trade on Classic</h3>
              <p>The Classic pool is funded. Check both mints and compare prices before you trade.</p>
              <a className={tracked ? 'button' : 'button primary'} href={'/markets?mint=' + data.classic}>
                Open Classic market
              </a>
              <a className="button" href={'/arbitrage?mint=' + mint}>
                Compare both pools
              </a>
              {data.active && (
                <a href={'/launchpad?venue=pump&pool=' + mint + '&action=bridge'}>Bridge this coin</a>
              )}
            </>
          ) : native ? (
            <>
              <h3>Solana Classic</h3>
              <a className="button primary" href={market}>View SOLC / SOL</a>
              <a className="button" href="/bridge">Bridge SOLC</a>
            </>
          ) : seed ? (
            <>
              <h3>Open the Classic pool</h3>
              <p>
                The registered creator can deposit backed coins and SOLC to open the market. Initial liquidity
                stays locked.
              </p>
              <a className={tracked ? 'button' : 'button primary'} href={'/launchpad?venue=pump&pool=' + mint}>
                Review initial liquidity
              </a>
            </>
          ) : data.state === 'checking' ? (
            <>
              <h3>Checking Classic status</h3>
              <p>The route could not be confirmed. Check again shortly.</p>
              <button onClick={() => tick((v) => v + 1)}>Refresh</button>
            </>
          ) : (
            <>
              {!tracked && (
                <>
                  <h3>Just launched on Pump.fun?</h3>
                  <p>
                    Eligible SOLC pairs appear on Markets automatically after Solana finalizes the launch.
                    Allow a few minutes, then check again. No wallet or request needed.
                  </p>
                  <button onClick={() => tick((v) => v + 1)}>Check again</button>
                </>
              )}
              <div className="d-notes">
                <details>
                  <summary>{data.requestedAt ? 'Classic pool requested' : 'Request a native Classic pool'}</summary>
                  <p>
                    A separate pool on Classic needs an approved 1:1 escrow and a creator deposit of the coin and SOLC.
                  </p>
                  {data.requestedAt ? (
                    <p role="status">Requested {stamp(data.requestedAt)}. Review is pending.</p>
                  ) : (
                    <>
                      <p>Anyone can request a review once per mint. No wallet or payment required.</p>
                      <button disabled={requesting} onClick={submit}>
                        {requesting ? 'Submitting…' : 'Request pool review'}
                      </button>
                    </>
                  )}
                </details>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="d-row d-share">
            <Copy label={tracked ? 'Copy market link' : 'Copy link'} value={link} />
            <a
              className="button"
              href={'https://x.com/intent/post?text=' + encodeURIComponent(invite)}
              target="_blank"
              rel="noreferrer"
            >
              Share on X
            </a>
          </div>
        </aside>
      </div>
    </>
  )
}
export default function Listing() {
  const original = new URLSearchParams(location.search).get('mint') || ''
  const [text, edit] = useState(original),
    [invalid, set] = useState(!!original && !parseMint(original))
  const mint = parseMint(original)
  return (
    <div className="discovery d-import">
      <div className="d-heading">
        <div>
          <a href="/markets">Markets</a>
          <h1>Check a listing</h1>
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const id = parseMint(text)
          if (!id) {
            set(true)
            return
          }
          location.assign('/list?mint=' + id)
        }}
      >
        <label htmlFor="mint-input">Solana mint address or Pump.fun coin link</label>
        <div className="d-row">
          <input
            id="mint-input"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            autoComplete="off"
            value={text}
            onChange={(e) => {
              edit(e.target.value)
              set(false)
            }}
            maxLength={512}
            placeholder="Paste an address or pump.fun/coin/…"
            required
          />
          <button className="primary">Check mint</button>
        </div>
        {invalid && <p role="alert">Enter a complete Solana mint or a pump.fun/coin/ link.</p>}
      </form>
      {mint && text.trim() === original ? (
        <Profile key={mint} mint={mint} />
      ) : (
        <div className="d-how">
          <div>
            <h3>Automatic listing</h3>
            <p>Eligible Pump.fun pairs quoted in SOLC appear on Markets automatically after Solana finalizes the launch.</p>
          </div>
          <div>
            <h3>Share a market</h3>
            <p>Paste the mint to check the coin and copy its market link. No wallet or payment required.</p>
          </div>
          <div>
            <h3>Trade on Classic</h3>
            <p>For a separate pool on Classic, request a review. The creator can fund it after bridge approval.</p>
          </div>
        </div>
      )}
      {!mint && (
        <a href="/markets">Browse listed markets</a>
      )}
    </div>
  )
}
