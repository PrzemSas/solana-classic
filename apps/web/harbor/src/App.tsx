import { NATIVE_MINT } from '../../../../packages/chain/src/native-mint'
import { solMint } from '../../../../packages/chain/src/sol-pair'
import { lazy, Suspense } from 'react'
import { WalletSession, useClassic } from './WalletSession'
import NativeExplorer, { Mainnet } from './NativeExplorer'
const Docs = lazy(() => import('./Docs'))
const NativeWallet = lazy(() => import('./NativeWallet'))
const devnet = (path: string) =>
  ['/playground', '/gallery', '/collectors', '/devnet'].some(
    (h) => path === h || path.startsWith(h + '/'),
  )
const Markets = lazy(() => import('./Markets'))
const FirstBlock = lazy(() => import('./FirstBlock'))
const Listing = lazy(() => import('./Listing'))
const Arbitrage = lazy(() => import('./Arbitrage'))
const Roadmap = lazy(() => import('./Roadmap'))
const marketPath = (path: string) => ['/markets', '/amm', '/launchpad'].includes(path)
const Bridge = lazy(() => import('./Bridge'))
import { useEffect, useState, useRef } from 'react'
import Home from './Home'
import { useNetwork } from './useNetwork'
import { Icon } from './ui'
import { Explorer, Gallery, Info } from './Pages'
import Collectors from './Collectors'
import { Studio, Wallet, useWallet } from './Studio'
import { shortAddress } from './api'

import './Navigation.css'

const primary = [
  ['/markets', 'Markets'],
  ['/bridge', 'Bridge'],
  ['/arbitrage', 'Arbitrage'],
  ['/launchpad', 'Launchpad'],
  ['/explorer', 'Explorer'],
  ['/docs', 'Docs'],
] as const
const groups = {
  Trade: [
    ['/bridge?asset=sol', 'Withdraw SOL'],
    ['/markets', 'Markets'],
    ['/bridge', 'Bridge'],
    ['/arbitrage', 'Arbitrage'],
    ['/wallet', 'Mainnet wallet'],
    ['/launchpad', 'Launchpad'],
    ['/list', 'List a coin'],
  ],
  Explore: [
    ['/', 'Home'],
    ['/#ecosystem', 'Ecosystem'],
    ['/explorer', 'Explorer'],
    ['/token', 'SOLC'],
    ['/network', 'Network'],
    ['/first', 'First block'],
    ['/about', 'About'],
    ['/roadmap', 'Roadmap'],
  ],
  Build: [
    ['/docs#rpc', 'RPC for bots'],
    ['/developers', 'Developer RPC'],
    ['/docs', 'Docs'],
    ['/builders', 'Build'],
    ['/whitepaper', 'Whitepaper'],
  ],
} as const
const testPages = [
  ['/devnet/wallet', 'Test wallet'],
  ['/developers#devnet', 'Devnet RPC'],
  ['/playground', 'Devnet studio'],
  ['/gallery', 'Devnet gallery'],
  ['/devnet/explorer', 'Devnet explorer'],
  ['/devnet/network', 'Devnet status'],
  ['/collectors', 'Collections'],
] as const
const pages = [...groups.Trade, ...groups.Explore, ...groups.Build, ...testPages]
function Header({
  path,
  wallet,
  network,
}: {
  path: string
  wallet: ReturnType<typeof useWallet>
  network: ReturnType<typeof useNetwork>
}) {
  const { active } = useClassic()
  const [open, setOpen] = useState(false),
    container = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  const nav = ([href, label]: readonly [string, string]) => (
    <a key={href} href={href} aria-current={path === href || path.startsWith(href + '/') ? 'page' : undefined}>
      {label}
    </a>
  )
  return (
    <header
      ref={container}
      className="header"
      onClick={(e) => {
        if ((e.target as Element).closest('a')) setOpen(false)
      }}
    >
      <div className="wrap bar">
        <a className="brand" href="/">
          <img src="/mark.svg" alt="" />
          Solana Classic
        </a>
        <nav aria-label="Main">{primary.map(nav)}</nav>
        <button
          className="menu"
          ref={toggle}
          aria-expanded={open}
          aria-controls={open ? 'more-pages' : undefined}
          aria-label="More pages"
          onClick={() => setOpen((v) => !v)}
        >
          <span>
            More
            <Icon name="down" size={16} />
          </span>
          <Icon name={open ? 'close' : 'menu'} size={22} />
        </button>
        {open && (
          <nav id="more-pages" className="dropdown grouped-nav" aria-label="More">
            {Object.entries(groups).map(([name, links]) => (
              <section key={name} aria-label={name}>
                <h2>{name}</h2>
                {links.map(nav)}
              </section>
            ))}
            <details open={devnet(path)}>
              <summary>Devnet &amp; testing</summary>
              <div>{testPages.map(nav)}</div>
            </details>
          </nav>
        )}
        {devnet(path) ? (
          <>
            <a
              title={network.phase === 'online' ? 'Slot ' + network.slot : network.phase}
              className={'status ' + network.phase}
              href="/devnet/network"
            >
              <i />
              {network.phase === 'offline' ? 'Offline' : 'Devnet'}
            </a>
            <a className={'button wallet-trigger' + (wallet.address ? ' connected' : '')} href="/devnet/wallet">
              <Icon name="wallet" />
              {wallet.address ? shortAddress(wallet.address) : 'Test wallet'}
            </a>
          </>
        ) : (
          <>
            <a className="status native-label" href="/network">
              Mainnet
            </a>
            <a className={'button wallet-trigger' + (active ? ' connected' : '')} href="/wallet">
              <Icon name="wallet" />
              <span><small className="wallet-network">Mainnet</small>{active ? shortAddress(active) : 'Wallet'}</span>
            </a>
          </>
        )}
      </div>
    </header>
  )
}
function current() {
  return location.pathname.replace(/\/+$/, '') || '/'
}
// Retired pair bookmarks may include an old trade size, side or #swap.
// Always start a fresh withdrawal review without carrying over those fields.
function resolveRoute() {
  const path = current()
  if (path === '/markets' || path === '/amm' || path === '/arbitrage') {
    const params = new URLSearchParams(location.search)
    const mint = params.get('mint')
    if (
      params.getAll('pair').some((pair) => pair.toLowerCase() === 'solc-sol') ||
      mint === solMint.toBase58() ||
      (path === '/arbitrage' && mint === NATIVE_MINT.toBase58())
    ) {
      history.replaceState(history.state, '', '/bridge?asset=sol')
      return '/bridge'
    }
  }
  return path
}
resolveRoute()
export default function App() {
  return (
    <WalletSession>
      <ClassicApp />
    </WalletSession>
  )
}
function ClassicApp() {
  const [path, setPath] = useState(current)
  const [query, setQuery] = useState(location.search)
  const network = useNetwork(devnet(path)),
    wallet = useWallet()
  const [overlay, setOverlay] = useState(path === '/devnet/wallet')
  const view = path === '/devnet/wallet' ? '/playground' : path
  function close() {
    wallet.clearError()
    setOverlay(false)
    if (current() === '/devnet/wallet') {
      history.replaceState({}, '', '/playground')
      setPath('/playground')
    }
  }
  useEffect(() => {
    const navigate = () => {
      const next = resolveRoute()
      wallet.clearError()
      setOverlay(next === '/devnet/wallet')
      setPath(next)
      setQuery(location.search)
      if (next !== '/' || location.hash !== '#ecosystem') window.scrollTo(0, 0)
    }
    const click = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      const a = (event.target as Element)?.closest('a')
      if (
        !a ||
        a.hasAttribute('download') ||
        a.hash ||
        a.target ||
        !a.getAttribute('href')?.startsWith('/') ||
        a.origin !== location.origin ||
        !/^\/(?:$|(?:wallet|docs|devnet|playground|gallery|collectors|explorer|network|about|token|bridge|markets|arbitrage|first|list|launchpad|amm|developers|builders|roadmap|whitepaper)(?:\/|$))/.test(
          a.pathname,
        )
      )
        return
      event.preventDefault()
      if (a.pathname === '/devnet/wallet' && devnet(current())) {
        setOverlay(true)
        return
      }
      if (location.pathname + location.search + location.hash !== a.pathname + a.search)
        history.pushState({}, '', a.pathname + a.search)
      navigate()
    }
    document.addEventListener('click', click)
    const marketRoute = () => {
      setPath(resolveRoute())
      setQuery(location.search)
    }
    window.addEventListener('classic-market-route', marketRoute)
    window.addEventListener('popstate', navigate)
    return () => {
      window.removeEventListener('classic-market-route', marketRoute)
      document.removeEventListener('click', click)
      window.removeEventListener('popstate', navigate)
    }
  }, [])
  useEffect(() => {
    const name =
      view === '/wallet'
        ? 'Classic Wallet'
        : pages.find(([h]) => view === h || view.startsWith(h + '/'))?.[1]
    document.title =
      view === '/'
        ? 'Solana Classic'
        : view === '/amm'
          ? 'AMM | Solana Classic'
          : (name ?? 'Page not found') + ' | Solana Classic'
  }, [view])
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header path={view} wallet={wallet} network={network} />
      <main id="main">
        <div hidden={view !== '/playground'}>
          <Studio
            visible={view === '/playground' && !overlay}
            wallet={wallet}
            network={network}
            openWallet={() => setOverlay(true)}
          />
        </div>
        {view === '/' ? (
          <Home />
        ) : view === '/playground' ? null : (
          <div className="wrap inner">
            {view === '/docs' ? (
              <Suspense fallback={<p>Opening docs…</p>}>
                <Docs />
              </Suspense>
            ) : view === '/wallet' ? (
              <Suspense fallback={<p>Opening Classic wallet…</p>}>
                <NativeWallet />
              </Suspense>
            ) : view === '/roadmap' ? (
              <Suspense fallback={<p>Opening the roadmap…</p>}>
                <Roadmap />
              </Suspense>
            ) : view === '/network' ? (
              <Mainnet />
            ) : view === '/first' ? (
              <Suspense fallback={<p>Opening the register…</p>}>
                <FirstBlock key={query} />
              </Suspense>
            ) : view === '/list' ? (
              <Suspense fallback={<p>Opening listings…</p>}>
                <Listing key={query} />
              </Suspense>
            ) : view === '/arbitrage' ? (
              <Suspense fallback={<p>Reading pool reserves…</p>}>
                <Arbitrage key={query} />
              </Suspense>
            ) : marketPath(view) ? (
              <Suspense
                fallback={<p>{view === '/launchpad' ? 'Opening Launchpad…' : 'Reading Classic markets…'}</p>}
              >
                <Markets
                  path={view}
                  selected={view === '/launchpad' ? '' : new URLSearchParams(query).get('mint') || ''}
                />
              </Suspense>
            ) : view === '/bridge' ? (
              <Suspense fallback={<p>Checking bridge…</p>}>
                <Bridge key={query} />
              </Suspense>
            ) : view === '/gallery' ? (
              <Gallery />
            ) : view.startsWith('/explorer') ? (
              <Suspense fallback={<p>Reading mainnet…</p>}>
                <NativeExplorer path={view} key={view} />
              </Suspense>
            ) : view.startsWith('/devnet/explorer') ? (
              <Explorer path={view.slice(7)} key={view} />
            ) : view.startsWith('/collectors') ? (
              <Collectors path={view} />
            ) : (
              <Info path={view} network={network} />
            )}
          </div>
        )}
      </main>
      <footer>
        <div className="wrap">
          <a className="brand" href="/">
            <img src="/mark.svg" alt="" />
            Solana Classic
          </a>
          <span>
            {!devnet(view)
              ? 'One operator runs both validators. Transfers and trades use real SOLC.'
              : 'Classic Credits are for testing and have no monetary value.'}
          </span>
          <a href="/about">About</a>
          <a href="/#ecosystem">Ecosystem</a>
          <a href="/docs">Docs</a>
          <a href="/docs#rpc">RPC for bots</a>
          <a href="/token">SOLC</a>
          <a href="/bridge">Bridge</a>
          <a href="/whitepaper">Whitepaper</a>
          <a href="/network">Network</a>
          <a href="/roadmap">Roadmap</a>
        </div>
      </footer>
      {overlay && <Wallet wallet={wallet} close={close} />}
    </>
  )
}
