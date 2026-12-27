import { useState, useEffect } from 'react'
import { request } from './market-client'
import { Copy } from './ui'
import { shortAddress } from './api'
import { CLASSIC_GENESIS, fmt } from '../../../../packages/chain/src/classic-market'
import programs from '../public/bridge-programs.json'
import Transactions from './Transactions'
import { TowerVote, type Instruction } from './TowerVote'
type Entry = { signature: string; slot: number; status: string }
type Detail = Entry & {
  tower?: { root?: number; lockouts?: { slot: number; confirmation_count: number }[] }
  native?: string
  entries?: Entry[]
  fee?: number
  programs?: string[]
  kind?: string
  payer?: string
  transfers?: { from: string; to: string; amount: string }[]
}
function Address({ address }: { address: string }) {
  return (
    <a href={'/explorer/address/' + address}>
      <code>{address}</code>
    </a>
  )
}
export default function NativeExplorer({ path }: { path: string }) {
  const [, , kind, value] = path.split('/')
  const [input, set] = useState(value || ''),
    [error, fail] = useState(''),
    [detail, show] = useState<Detail>(),
    [refresh, update] = useState(0)
  useEffect(() => {
    if (!value) return
    let active = true
    fail('')
    void request(
      kind === 'tx' ? 'transaction' : 'account',
      kind === 'tx' ? { signature: value } : { address: value },
    )
      .then((data) => {
        if (data.genesis !== CLASSIC_GENESIS || (kind === 'tx' ? data.signature : data.address) !== value)
          throw Error()
        if (active) show(data)
      })
      .catch(() => {
        if (active) fail('Finalized record unavailable. Check the address or signature and try again.')
      })
    return () => {
      active = false
    }
  }, [path, refresh])
  return (
    <div className="cw">
      <div className="cw-heading">
        <div>
          <small>Classic mainnet</small>
          <h1>Explorer</h1>
        </div>
        <a href="/devnet/explorer">Devnet explorer</a>
      </div>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault()
          const id = input.trim()
          const type = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(id)
            ? 'tx'
            : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)
              ? 'address'
              : ''
          if (!type) return fail('Enter a Classic address or transaction signature.')
          if (value === id) {
            update((n) => n + 1)
            return
          }
          history.pushState({}, '', '/explorer/' + type + '/' + id)
          window.dispatchEvent(new PopStateEvent('popstate'))
        }}
      >
        <input
          aria-label="Address or transaction signature"
          value={input}
          onChange={(e) => set(e.target.value)}
          placeholder="Address or transaction signature"
        />
        <button className="primary">Search</button>
      </form>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="text" onClick={() => update((n) => n + 1)}>
            Retry
          </button>
        </p>
      )}
      {!value ? (
        <Transactions native />
      ) : (
        <section className="cw-history">
          <a href="/explorer">Recent transactions</a>
          <h2>{kind === 'tx' ? 'Transaction' : 'Account'}</h2>
          <code>{value}</code> <Copy value={value} label={kind === 'tx' ? 'Copy signature' : 'Copy address'} />
          {detail ? (
            <>
              {detail.tower && detail.status === 'Finalized' && (
                <TowerVote
                  slot={detail.slot}
                  instructions={[
                    {
                      programId: 'Vote111111111111111111111111111111111111111',
                      parsed: { info: { towerSync: detail.tower } },
                    },
                  ]}
                />
              )}
              <dl>
                <div>
                  <dt>Finalized slot</dt>
                  <dd>{detail.slot.toLocaleString('en-US')}</dd>
                </div>
                {detail.native !== undefined ? (
                  <div>
                    <dt>Balance</dt>
                    <dd>{fmt(detail.native)} SOLC</dd>
                  </div>
                ) : (
                  <>
                    <div>
                      <dt>Result</dt>
                      <dd>
                        {detail.kind} · {detail.status}
                      </dd>
                    </div>
                    {detail.payer && (
                      <div>
                        <dt>Fee payer</dt>
                        <dd>
                          <Address address={detail.payer} />
                        </dd>
                      </div>
                    )}
                    {typeof detail.fee === 'number' && (
                      <div>
                        <dt>Network fee</dt>
                        <dd>{fmt(String(detail.fee))} SOLC</dd>
                      </div>
                    )}
                    {detail.status === 'Finalized' &&
                      detail.transfers?.map((t, i) => (
                        <div key={i}>
                          <dt>{fmt(t.amount)} SOLC</dt>
                          <dd>
                            From <Address address={t.from} />
                            <br />
                            To <Address address={t.to} />
                          </dd>
                        </div>
                      ))}
                    {detail.programs?.map((p) => (
                      <div key={p}>
                        <dt>Program</dt>
                        <dd>
                          <Address address={p} />
                        </dd>
                      </div>
                    ))}
                  </>
                )}
              </dl>
              {detail.entries?.map((r) => (
                <a className="cw-asset" key={r.signature} href={'/explorer/tx/' + r.signature}>
                  <span>
                    {shortAddress(r.signature)} · {r.slot.toLocaleString('en-US')}
                  </span>
                  <span>{r.status} ›</span>
                </a>
              ))}
              {detail.entries?.length === 0 && <p>No recent transactions.</p>}
            </>
          ) : (
            !error && <p>Loading finalized record…</p>
          )}
        </section>
      )}
    </div>
  )
}
export function Mainnet() {
  const [slot, set] = useState<number>()
  useEffect(() => {
    let mounted = true
    const reload = () =>
      void request('feed')
        .then((s) => {
          if (mounted && s.genesis === CLASSIC_GENESIS) set(s.finalizedSlot)
        })
        .catch(() => {
          if (mounted) set(undefined)
        })
    reload()
    const t = setInterval(reload, 15000)
    return () => {
      mounted = false
      clearInterval(t)
    }
  }, [])
  return (
    <div className="info">
      <h1>Classic mainnet</h1>
      <p className="lead">
        Native SOLC settles on the Classic ledger. One operator runs both validators and the bridge relay.{' '}
        <a href="/roadmap">Compare validator votes</a> or <a href="/docs#validators">apply to run a node</a>.
      </p>
      <div className="actions">
        <a className="button primary" href="/wallet">
          Open wallet
        </a>
        <a className="button" href="/bridge">
          Bridge SOLC
        </a>
      </div>
      <dl>
        <div>
          <dt>Finalized slot</dt>
          <dd>{slot?.toLocaleString('en-US') ?? 'Checking availability'}</dd>
        </div>
        <div>
          <dt>Genesis</dt>
          <dd>
            <code>{CLASSIC_GENESIS}</code>
          </dd>
        </div>
        <div>
          <dt>Asset</dt>
          <dd>SOLC · 9 decimals</dd>
        </div>
        <div>
          <dt>Bridge</dt>
          <dd>
            <Address address={programs.classic.bridgeProgram} />
          </dd>
        </div>
        <div>
          <dt>Markets</dt>
          <dd>
            <Address address={programs.classic.launchpadAmmProgram} />
          </dd>
        </div>
      </dl>
      <a href="/explorer">View mainnet transactions</a>
      <h2>Devnet</h2>
      <p>
        Studio, the test wallet and gallery use free Classic Credits. Test assets stay on devnet.{' '}
        <a href="/devnet/network">Inspect devnet</a>.
      </p>
    </div>
  )
}
