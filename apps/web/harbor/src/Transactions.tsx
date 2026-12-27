import { useEffect, useState } from 'react'
import { api, EXPECTED_GENESIS, shortAddress } from './api'
import { Icon } from './ui'
import type { Network } from './useNetwork'
type Entry = {
  signature: string
  slot: number
  blockTime: number | null
  status: 'Finalized' | 'Failed'
  fee: number | null
  kind: string
}
type Feed = {
  genesis: string
  finalizedSlot: number
  earliestAvailableSlot: number
  entries: Entry[]
  nextCursor: string | null
}
export default function Transactions({
  address,
  compact = false,
  native = false,
  network,
}: {
  address?: string
  compact?: boolean
  native?: boolean
  network?: Network
}) {
  const base = native ? '/explorer' : '/devnet/explorer'
  const [cursor, setCursor] = useState(''),
    [feed, setFeed] = useState<Feed>(),
    [error, setError] = useState(false)
  const [version, reload] = useState(0),
    [loading, setLoading] = useState(true)
  useEffect(() => {
    const ctrl = new AbortController()
    let running = false
    async function read() {
      if (running || document.hidden) return
      running = true
      try {
        const endpoint = address
          ? '/api/address-transactions?address=' +
            encodeURIComponent(address) +
            (cursor ? '&before=' + encodeURIComponent(cursor) : '')
          : '/api/transactions' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
        const data: Feed = native
          ? await (
              await fetch('/api/markets/feed', {
                cache: 'no-store',
                credentials: 'omit',
                signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(14000)]),
              })
            ).json()
          : await api<Feed>(endpoint, undefined, ctrl.signal)
        if (
          data.genesis !== (native ? 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd' : EXPECTED_GENESIS) ||
          !Array.isArray(data.entries)
        )
          throw Error()
        if (!ctrl.signal.aborted) {
          setFeed((old) => (cursor && old ? { ...data, entries: old.entries.concat(data.entries) } : data))
          setError(false)
        }
      } catch {
        if (!ctrl.signal.aborted) setError(true)
      } finally {
        running = false
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }
    void read()
    const t = cursor ? undefined : setInterval(read, 20000)
    if (!cursor) document.addEventListener('visibilitychange', read)
    return () => {
      ctrl.abort()
      clearInterval(t)
      document.removeEventListener('visibilitychange', read)
    }
  }, [address, version, cursor, native])
  function refresh() {
    setLoading(true)
    setCursor('')
    reload((x) => x + 1)
  }
  return (
    <section className="feed">
      <div className="section-title">
        <h2>{native ? 'Mainnet transactions' : 'Devnet transactions'}</h2>
        {compact ? (
          <div className="feed-links">
            <a className="slot" href="/network">
              <Icon name="stack" size={18} />
              {native
                ? feed && !error
                  ? 'Slot ' + feed.finalizedSlot.toLocaleString('en-US')
                  : error
                    ? 'Mainnet unavailable'
                    : 'Checking mainnet'
                : network?.phase === 'online' && network.slot != null
                  ? 'Slot ' + network.slot.toLocaleString('en-US')
                  : network?.phase === 'offline'
                    ? 'Devnet offline'
                    : 'Checking devnet'}
            </a>
            <a href={base}>
              View all <Icon name="right" size={14} />
            </a>
          </div>
        ) : (
          <button disabled={loading} onClick={refresh}>
            Refresh
          </button>
        )}
      </div>
      {error ? (
        <p role="alert">
          Activity is unavailable.{' '}
          <button className="text" onClick={refresh}>
            Retry
          </button>
        </p>
      ) : null}
      {!feed && loading ? <p role="status">Reading finalized slots…</p> : null}
      {feed ? (
        <>
          {!compact && (
            <p className="sub">
              Finalized slot {feed.finalizedSlot.toLocaleString()}. History starts at slot{' '}
              {feed.earliestAvailableSlot.toLocaleString()}.
            </p>
          )}
          {feed.entries.length ? (
            <div className="transactions-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Signature</th>
                    <th>Type</th>
                    <th>Slot</th>
                    <th>Time</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {feed.entries.slice(0, compact ? 4 : undefined).map((r) => (
                    <tr key={r.signature}>
                      <td>
                        <a className="mono" href={base + '/tx/' + r.signature}>
                          {shortAddress(r.signature)}
                        </a>
                      </td>
                      <td>
                        {r.kind === 'Vote' ? (
                          <a className="vote-link" href={base + '/tx/' + r.signature}>
                            Vote
                            <Icon name="right" size={13} />
                          </a>
                        ) : (
                          r.kind
                        )}
                      </td>
                      <td>{r.slot.toLocaleString()}</td>
                      <td>
                        {r.blockTime
                          ? new Date(r.blockTime * 1000).toLocaleString('en-GB', {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'Unknown'}
                      </td>
                      <td>
                        <span className={r.status === 'Failed' ? 'bad' : 'good'}>{r.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No transactions in this block window.</p>
          )}
          {!compact && feed.nextCursor ? (
            <button
              disabled={loading}
              onClick={() => {
                setLoading(true)
                setCursor(feed.nextCursor!)
              }}
            >
              {loading ? 'Reading…' : 'Load older transactions'}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
