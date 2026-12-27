import { useEffect, useState } from 'react'
import { sampleVotes, type Sample, type Vote } from './roadmap-votes'
import { Icon } from './ui'
import './Roadmap.css'

const firstVote = '/explorer/tx/2DE1sdvTfpWHuHQEjzt9NXWCdVZLdftqnTQMUXaDSaKMeVsFgHyhVWpX6tv1ykgBqtZvfsny9kMRHogiPsmKBQhA'
const number = (n: number) => n.toLocaleString('en-US')
const date = new Intl.DateTimeFormat('en-GB', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZone: 'UTC',
})

function VoteRow({ index, vote, slots }: { index: number; vote: Vote | null; slots: number[] }) {
  const name = 'Validator ' + (index + 1)
  const marked = new Set(vote?.lockouts)
  const recorded = slots.filter(n => marked.has(n))
  return (
    <div className="rm-validator">
      <div className="rm-line">
        <strong>{name}</strong>
        {vote && <a href={'/explorer/tx/' + vote.signature} aria-label={'View ' + name + ' vote receipt'}>
          View receipt <Icon name="right" size={14} />
        </a>}
      </div>
      {vote ? <>
        <div className="rm-track" role="img" aria-label={number(recorded.length) + ' of the 31 displayed slots appear in this vote history'}>
          {slots.map(n => <span key={n} className={marked.has(n) ? 'rm-voted' : ''} title={'Slot ' + number(n) + (marked.has(n) ? ' · Voted' : ' · Outside this history')} />)}
        </div>
        <div className="rm-line rm-numbers"><span>Voted {number(vote.lockouts.at(-1)!)}</span><span>Root {number(vote.root)}</span></div>
      </> : <p>No recent receipt in this sample.</p>}
    </div>
  )
}

function VotePanel() {
  const [attempt, refresh] = useState(0)
  const [sample, setSample] = useState<Sample>()
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    sampleVotes(controller.signal).then(result => {
      if (!controller.signal.aborted) setSample(result)
    }).catch(() => {
      if (!controller.signal.aborted) setSample(undefined)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [attempt])
  const rows = sample?.votes.filter((v): v is Vote => !!v) ?? []
  const last = Math.max(...rows.map(v => v.lockouts.at(-1)!))
  const time = rows.length ? Math.max(...rows.map(v => v.blockTime)) * 1000 : 0
  const slots = rows.length ? Array.from({length: 31}, (_, n) => last - 30 + n) : []
  const status = loading ? 'Reading finalized votes…' : time
    ? 'Sample from ' + date.format(time) + ' UTC' : 'Recent votes are unavailable.'
  return (
    <aside aria-labelledby="rm-votes">
      <section className="rm-sample">
        <div className="rm-line rm-panel-title">
          <h2 id="rm-votes">Mainnet votes</h2>
          <button type="button" disabled={loading} onClick={() => { setLoading(true); refresh(n => n + 1) }}>
            <svg width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" aria-hidden="true">
              <path d="M16.5 8A7 7 0 1 0 17 12M16.5 2v6h-6" />
            </svg>
            Refresh
          </button>
        </div>
        <p role="status">{status}</p>
        {time && sample ? <>
          {sample.votes.map((v, i) => <VoteRow key={i} index={i} vote={v} slots={slots} />)}
          <p className="rm-key">Each mark shows a slot in that validator’s vote history, from {number(slots[0]!)} to {number(last)}. The root is the slot it has committed to.</p>
        </> : <div className="rm-empty">{loading
          ? 'Looking up both validators in the Classic explorer.'
          : <>Refresh to try again or <a href="/explorer">open the explorer</a>. A missing receipt alone can’t tell us whether a validator is offline.</>}</div>}
      </section>
      <p className="rm-proof">Validator 2 cast its first finalized vote in <a href={firstVote}>slot 436,536</a>.</p>
    </aside>
  )
}

export default function Roadmap() {
  return (
    <article className="rm">
      <div className="rm-head">
        <h1>Roadmap</h1>
        <p>One team runs both Classic validators today. Our next goal is for an independent operator to verify the ledger on their own hardware.</p>
      </div>
      <div className="rm-plan">
        <section aria-labelledby="rm-steps">
          <h2 id="rm-steps">What comes next</h2>
          <ol>
            <li>
              <h3>Independent replay</h3>
              <p>An outside operator will run a node with voting disabled. We’ll compare block hashes at the same finalized slots. The hashes must match.</p>
              <a className="button primary" href="/docs#validators">Apply to run a validator <Icon name="right" size={15} /></a>
            </li>
            <li>
              <h3>Recovery testing</h3>
              <p>The operator must restart the node, catch up to the network and reproduce the same ledger again. We’ll check storage headroom and alerts before voting.</p>
            </li>
            <li>
              <h3>Independent voting</h3>
              <p>Voting needs a separate decision after we review the replay results, key custody and stake distribution. If approved, a finalized vote in the explorer will mark this milestone.</p>
            </li>
          </ol>
        </section>
        <VotePanel />
      </div>
      <section className="rm-notes" aria-labelledby="rm-now">
        <h2 id="rm-now">Where Classic stands</h2>
        <div>
          <h3>Network control</h3>
          <p>Validator 1 holds enough voting stake that the network still depends on it to finalize blocks. Both validators share an operator.</p>
          <a href="/network">Mainnet details <Icon name="right" size={14} /></a>
        </div>
        <div>
          <h3>Bridge security</h3>
          <p>One operator controls all five bridge keys. Each release requires three signatures. The bridge and wallet are unaudited.</p>
          <a href="/docs#bridge">Review bridge risks <Icon name="right" size={14} /></a>
        </div>
        <div>
          <h3>Developer access</h3>
          <p>Developers can deploy new programs and send signed transactions through the public RPC. Ordinary programs need no individual approval.</p>
          <a href="/docs#rpc">Use the public RPC <Icon name="right" size={14} /></a>
        </div>
      </section>
    </article>
  )
}
