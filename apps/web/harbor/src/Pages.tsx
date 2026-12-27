import { publicRpc, rpcCurl } from './rpc-config'
import { CLASSIC_GENESIS } from '../../../../packages/chain/src/classic-market'
import { TowerVote, type Instruction } from './TowerVote'
import { credits, creditMessage } from './credits'
import { useEffect, useState } from 'react'
import type { GalleryEntry as Entry } from '@solana-classic/config'
import { api, assetPath, rpc, shortAddress, EXPECTED_GENESIS } from './api'
import AddressDetails from './AddressDetails'
import Transactions from './Transactions'
import { MintAddress } from './Token'
import { Copy, Icon, Modal } from './ui'
import type { Network } from './useNetwork'

type GalleryEntry = Entry & { blockTime?: number | null }
export function Gallery() {
  const [items, set] = useState<GalleryEntry[]>([]),
    [filter, select] = useState('All'),
    [search, query] = useState('')
  const [selected, open] = useState<GalleryEntry>(),
    [cursor, more] = useState(''),
    [loading, busy] = useState(true),
    [error, fail] = useState('')
  async function load(after = '') {
    busy(true)
    fail('')
    try {
      const page = await api<{ entries: GalleryEntry[]; nextCursor: string | null }>(
        '/api/gallery?limit=50' + (after ? '&cursor=' + encodeURIComponent(after) : ''),
      )
      set((old) => (after ? [...old, ...page.entries] : page.entries))
      more(page.nextCursor ?? '')
    } catch {
      fail('Could not load the gallery.')
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    if (!selected || selected.kind !== 'nft') return
    let active = true
    const id = selected.mint
    api<GalleryEntry>('/api/gallery/' + id)
      .then((row) => {
        if (active && row.mint === id) open({ ...selected, ...row })
      })
      .catch(() => {
        if (active) open({ ...selected, ownershipState: 'unavailable' })
      })
    return () => {
      active = false
    }
  }, [selected?.mint])
  const shown = items.filter(
    (it) =>
      (filter === 'All' || (filter === 'NFTs') === (it.kind === 'nft')) &&
      (it.name + ' ' + it.symbol + ' ' + it.mint).toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <>
      <div className="section-title">
        <h1>Gallery</h1>
        <a className="button" href="/collectors">
          Find a collection
        </a>
      </div>
      <p className="lead">
        Recent mints verified against the devnet’s available transaction history. Look up older assets by mint
        address in the explorer.
      </p>
      <div className="tools">
        <div className="tabs">
          {['All', 'NFTs', 'Tokens'].map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => select(f)}>
              {f}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Filter gallery"
          placeholder="Name, symbol or mint"
          value={search}
          onChange={(e) => query(e.target.value)}
        />
      </div>
      <div className="gallery-grid">
        {shown.map((it) => (
          <button key={it.mint} className="piece" onClick={() => open(it)}>
            <img src={assetPath(it.image) ?? '/mark.svg'} alt="" loading="lazy" />
            <strong>{it.name}</strong>
            <small>
              {it.kind === 'nft' ? 'NFT' : 'Meme token'} · {it.symbol}
            </small>
          </button>
        ))}
      </div>
      {loading ? (
        <p>Loading artwork…</p>
      ) : error ? (
        <p role="alert">
          {error} <button onClick={() => load(cursor)}>Try again</button>
        </p>
      ) : !shown.length ? (
        <p>
          {items.length ? 'No matching assets.' : 'No recent mints.'} <a href="/playground">Create an asset</a>
        </p>
      ) : null}
      {cursor && !error && (
        <button disabled={loading} onClick={() => load(cursor)}>
          Load more
        </button>
      )}
      {selected && (
        <Modal title={selected.name} close={() => open(undefined)}>
          <img className="large-art" alt={selected.name} src={assetPath(selected.image) ?? '/mark.svg'} />
          <p>
            {selected.kind === 'nft' ? 'NFT' : 'Meme token'} · {selected.symbol} ·{' '}
            {new Date(
              selected.blockTime ? selected.blockTime * 1000 : selected.verifiedAt,
            ).toLocaleDateString()}
          </p>
          <p>
            Mint{' '}
            <a className="mono" href={'/devnet/explorer/address/' + selected.mint}>
              {shortAddress(selected.mint)}
            </a>
          </p>
          {selected.kind === 'nft' && (
            <p>
              Holder{' '}
              {selected.ownershipState === 'held' && selected.currentOwner ? (
                <a href={'/collectors/' + selected.currentOwner}>{shortAddress(selected.currentOwner)}</a>
              ) : selected.ownershipState === 'burned' ? (
                'Burned'
              ) : selected.ownershipState === 'unavailable' ? (
                'Unavailable'
              ) : (
                'Checking…'
              )}
            </p>
          )}
          <a href={'/devnet/explorer/tx/' + selected.issuanceSignature}>View mint receipt</a>
        </Modal>
      )}
    </>
  )
}
type Tx = {
  slot: number
  meta: { err: unknown; fee: number; logMessages: string[] | null } | null
  transaction: { message: { instructions: Instruction[] } }
}
export function Explorer({ path }: { path: string }) {
  const [, , kind, value] = path.split('/')
  const [input, set] = useState(value || ''),
    [error, fail] = useState(''),
    [tx, save] = useState<Tx>()
  useEffect(() => {
    if (kind === 'tx' && value)
      rpc<Tx | null>('getTransaction', [
        value,
        { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
      ])
        .then((row) =>
          row ? save(row) : fail('Receipt unavailable. Older transactions may fall outside retained history.'),
        )
        .catch(() => fail('Transaction lookup failed. Check the signature and try again.'))
  }, [kind, value])
  return (
    <>
      <h1>Devnet explorer</h1>
      <a href="/explorer">Classic mainnet explorer</a>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault()
          const target = input.trim()
          const route = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(target)
            ? 'tx'
            : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(target)
              ? 'address'
              : ''
          if (!route) return fail('Enter a valid Classic address or transaction signature.')
          if (target === value) {
            fail('')
            return
          }
          history.pushState({}, '', '/devnet/explorer/' + route + '/' + target)
          window.dispatchEvent(new PopStateEvent('popstate'))
        }}
      >
        <input
          type="search"
          placeholder="Search by address or transaction signature"
          aria-label="Address or transaction signature"
          value={input}
          onChange={(e) => set(e.target.value)}
        />
        <button className="primary">
          <Icon name="search" />
          Search
        </button>
      </form>
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      {value ? (
        <p>
          <a href="/devnet/explorer">All transactions</a>
        </p>
      ) : (
        <Transactions />
      )}
      {kind === 'address' && value && <AddressDetails address={value} />}
      {kind === 'tx' && value && (
        <>
          <h2>Transaction receipt</h2>
          <code>{value}</code> <Copy value={value} label="Copy signature" />
          {tx ? (
            <>
              <dl>
                <div>
                  <dt>Status</dt>
                  <dd>{!tx.meta ? 'Unknown' : tx.meta.err ? 'Failed' : 'Confirmed'}</dd>
                </div>
                <div>
                  <dt>Slot</dt>
                  <dd>{tx.slot.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Fee</dt>
                  <dd>{tx.meta ? credits(tx.meta.fee) : 'Unknown'}</dd>
                </div>
              </dl>
              {tx.meta && tx.meta.err === null && (
                <TowerVote slot={tx.slot} instructions={tx.transaction.message.instructions} />
              )}
              <h3>Programs</h3>
              {[...new Set(tx.transaction.message.instructions.map((i) => i.programId))].map(
                (p) =>
                  p && (
                    <p key={p}>
                      <a className="mono" href={'/devnet/explorer/address/' + p}>
                        {p}
                      </a>
                    </p>
                  ),
              )}
              {tx.meta?.err ? <pre>{JSON.stringify(tx.meta.err, null, 2)}</pre> : null}
              <h3>Transaction logs</h3>
              <pre>{tx.meta?.logMessages?.slice(0, 50).join('\n') || 'No logs available.'}</pre>
            </>
          ) : (
            !error && <p>Reading receipt…</p>
          )}
        </>
      )}
    </>
  )
}
export function Info({ path, network: n }: { path: string; network: Network }) {
  useEffect(() => {
    if (path === '/developers' && location.hash === '#devnet') document.getElementById('devnet')?.scrollIntoView()
  }, [path])
  const body: Record<string, React.ReactNode> = {
    '/devnet/network': (
      <>
        <h1>Classic devnet</h1>
        <p>
          Studio and the explorer use free Classic Credits. The <a href="/bridge">bridge</a> and{' '}
          <a href="/markets">markets</a> use real SOLC on the separate Classic mainnet.
        </p>
        <p className="lead">
          {n.phase === 'online'
            ? 'Classic devnet is responding.'
            : n.phase === 'offline'
              ? 'Devnet unavailable. Minting and transfers are paused.'
              : 'Checking devnet…'}
        </p>
        <button onClick={n.retry} disabled={n.phase === 'checking'}>
          Check again
        </button>
        <dl>
          <div>
            <dt>Last observed slot</dt>
            <dd>{n.slot?.toLocaleString() ?? 'Pending'}</dd>
          </div>
          <div>
            <dt>Network</dt>
            <dd>Independent SVM devnet</dd>
          </div>
          <div>
            <dt>Clock</dt>
            <dd>Proof of History</dd>
          </div>
          <div>
            <dt>Voting</dt>
            <dd>
              Tower BFT · <a href="/devnet/explorer">Inspect votes</a>
            </dd>
          </div>
          <div>
            <dt>Validator</dt>
            <dd>One, operated by the Solana Classic team</dd>
          </div>
          <div>
            <dt>Expected genesis</dt>
            <dd>
              <code>{EXPECTED_GENESIS}</code> <Copy value={EXPECTED_GENESIS} label="Copy hash" />
            </dd>
          </div>
          <div>
            <dt>Currency</dt>
            <dd>Classic Credits, for testing only</dd>
          </div>
        </dl>
        <p>{n.facts?.resetPolicy && creditMessage(n.facts.resetPolicy)}</p>
        <p>
          The operator can stop or reset this network. It does not inherit Solana balances, collections or
          validator security.
        </p>
        <a href="/devnet/explorer">See transaction history</a>
      </>
    ),
    '/about': (
      <>
        <h1>Why Classic?</h1>
        <p className="lead">
          In May 2025, Anatoly Yakovenko wondered whether someone would keep a version of Solana running with
          Proof of History after Alpenglow.
        </p>
        <p>
          We wanted to open a ledger and see that design at work. On Classic mainnet you can read each
          validator vote as a transaction.
        </p>
        <h2>Two slots, one vote</h2>
        <p>
          A slot is a turn to produce a block. Open a vote in the <a href="/explorer">explorer</a>. The
          validator names the slot it voted on. The receipt tells you which slot recorded that vote. Those
          numbers can differ because the vote itself has to reach the ledger.
        </p>
        <h2>A separate ledger</h2>
        <p>
          Classic runs the Solana Virtual Machine with its own genesis, accounts and balances.
          One team runs both mainnet validators. The team can reset devnet.{' '}
          <a href="/network">Classic mainnet</a> uses its own persistent ledger.
        </p>
        <p>Classic is an independent project. Yakovenko’s post was the inspiration for the question.</p>
        <div className="actions">
          <a href="/network">Network details</a>
          <a href="/whitepaper">Whitepaper</a>
          <a href="/builders">Build on Classic</a>
        </div>
      </>
    ),
    '/token': (
      <>
        <h1>SOLC</h1>
        <p className="lead">
          SOLC is the Solana Classic network token. Check the full Solana mint address below to identify it.
        </p>
        <MintAddress />
        <h2>Bridge to Classic</h2>
        <p>
          The 1:1 route connects SOLC on Solana with native SOLC on Classic.{' '}
          <a href="/bridge">Check bridge availability</a> before moving funds.
        </p>
        <h2>Native SOLC markets</h2>
        <p>
          <a href="/launchpad">Launch a coin</a> or <a href="/markets">trade coins for SOLC</a> using the same
          wallet you bridged to. One operator runs both Classic mainnet validators.
        </p>
        <h2>Classic Credits</h2>
        <p>
          Minting and transfers on Classic devnet use free test credits. You don’t need SOLC to try the devnet.
        </p>
        <p>
          Open your test wallet and select <strong>Get 1 Classic Credit</strong>. Once the request clears, the credit
          appears in your balance. You can find the receipt under Activity.
        </p>
        <p>
          Credits have no cash value. They cannot be redeemed or moved to Solana mainnet. Keep real funds out of
          this wallet.
        </p>
        <a className="button primary" href="/devnet/wallet">
          Open devnet wallet
        </a>
      </>
    ),
    '/builders': (
      <>
        <h1>Build on Classic</h1>
        <p className="lead">Create an asset, trace a transfer or connect to the devnet.</p>
        <div className="directory">
          {[
            ['Mainnet docs', '/docs'],
            ['Mainnet RPC', '/developers'],
            ['Devnet quickstart', '/developers#devnet'],
            ['Asset studio', '/playground'],
            ['Test wallet', '/devnet/wallet'],
            ['Collection lookup', '/collectors'],
            ['Mainnet explorer', '/explorer'],
            ['Whitepaper', '/whitepaper'],
          ].map(([name, url]) => (
            <a key={url} href={url} target={url?.startsWith('https') ? '_blank' : undefined} rel="noreferrer">
              {name}
              <Icon name="right" />
            </a>
          ))}
        </div>
      </>
    ),
    '/developers': (
      <>
        <h1>Developer RPC</h1>
        <p className="lead">Read Classic mainnet, simulate transactions and submit signed calls without an API key. <a href="#devnet">Use devnet instead</a>.</p>
        <dl>
          <div><dt>Mainnet RPC</dt><dd><code>{publicRpc}</code> <Copy value={publicRpc} label="Copy endpoint" /></dd></div>
          <div><dt>Expected genesis</dt><dd><code>{CLASSIC_GENESIS}</code></dd></div>
        </dl>
        <pre className="rpc-command">{rpcCurl}</pre>
        <Copy value={rpcCurl} label="Copy curl" />
        <p>Use finalized reads over HTTP. The public gateway supports a limited set of methods and has no WebSocket subscriptions.
          Verify the network before signing and keep private keys out of requests.</p>
        <p><a className="button primary" href="/docs#rpc">RPC quickstart</a></p>
        <p><a href="/api/arbitrage?size=1000">Quotes API</a> · <a href="/bridge?asset=sol">Withdraw SOL</a></p>
        <h2 id="devnet">Devnet RPC</h2>
        <p className="lead">These endpoints use Classic Credits. For native SOLC, see the <a href="/docs#programs">mainnet reference</a>.</p>
        <dl>
          <div>
            <dt>Devnet RPC</dt>
            <dd>{location.origin}/_network/api/rpc</dd>
          </div>
          <div>
            <dt>API</dt>
            <dd>{location.origin}/_network/api</dd>
          </div>
          <div>
            <dt>Expected genesis</dt>
            <dd>
              <code>{EXPECTED_GENESIS}</code>
            </dd>
          </div>
        </dl>
        <h2>Verify the network</h2>
        <p>
          Read the genesis hash from the RPC endpoint and compare it with the expected value above before using
          a wallet.
        </p>
        <pre>{`curl -sS ${location.origin}/_network/api/rpc -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"getGenesisHash"}'`}</pre>
        <a href="/devnet/network">View current network status</a>
      </>
    ),
    '/whitepaper': (
      <>
        <h1>Whitepaper</h1>
        <p className="lead">
          What would a version of Solana that kept Proof of History look like after Alpenglow?
        </p>
        <p>
          <a className="button primary" href="https://solanaclassic.io/whitepaper.pdf" target="_blank" rel="noopener">
            Open PDF · 2 pages
          </a>
        </p>
        <h2>The clock and the vote</h2>
        <p>
          Proof of History gives events a verifiable order. Each hash depends on the one before it. An event
          recorded in that sequence has a place relative to other events.
        </p>
        <p>
          Solana’s original voting system, Tower BFT, uses this clock. Validators vote on blocks and record
          their votes as transactions. Classic keeps that design on a separate ledger.
        </p>
        <h2>Reading a receipt</h2>
        <p>
          In one Classic devnet receipt, the validator voted for slot 2,958,415. The next slot, 2,958,416,
          recorded the vote. The root was 2,958,384, marking the history the validator had committed to.
        </p>
        <p>
          Select a recent <a href="/devnet/explorer">Vote in Explorer</a> to compare those numbers yourself. The
          gap between the two slots can change.
        </p>
        <h2>What the devnet can test</h2>
        <p>
          One validator runs Classic devnet. You can inspect its votes and submit your own transactions with{' '}
          <a href="/token">Classic Credits</a>. Testing agreement between independent validators requires more
          than one operator.
        </p>
        <p>
          Balances and assets start on Classic. The operator can reset devnet.{' '}
          <a href="/network">Classic mainnet</a> uses its own persistent ledger. Credits have no cash value.
        </p>
        <a href="/devnet/network">View network details</a>
      </>
    ),
  }
  return (
    <article className="info">
      {body[path] ?? (
        <>
          <h1>Page not found</h1>
          <a href="/">Return home</a>
        </>
      )}
    </article>
  )
}
