import { useState, useEffect, useRef, type FormEvent } from 'react'
import { Icon } from './ui'
import './first.css'
import kit from './operator-kit.json'

type Entry = { id: number; name: string; time: number; leaf?: string }
type RecordData = {
  count: number
  closed: boolean
  root: string | null
  recent: Entry[]
  entry?: Entry
  proof?: string[]
}
const store = 'classic.first.receipt.v1'
const number = (n: number) => String(n).padStart(5, '0')
const date = (time: number) =>
  new Date(time * 1000).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }) + ' UTC'
const link = (id: number) => '/first?entry=' + id
function previous() {
  try {
    const id = localStorage.getItem(store)
    return id && /^[1-9]\d{0,6}$/.test(id) ? Number(id) : null
  } catch {
    return null
  }
}

async function request(query = '', name?: string) {
  const res = await fetch('/api/first' + query, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    ...(name !== undefined
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Classic-Roll': '1' },
          body: JSON.stringify({ name }),
        }
      : {}),
  })
  const data = await res.json()
  if (!res.ok && !(res.status === 409 && data.entry))
    throw new Error(data.message || 'Please try again shortly.')
  if (!Array.isArray(data.recent) || !Number.isSafeInteger(data.count))
    throw Error('Unable to read the register.')
  return { data: data as RecordData, status: res.status }
}
async function verify(entry: Entry, d: RecordData) {
  const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const hash = async (bytes: Uint8Array) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  const str = [
    'solana-classic/first-independent-block/v1/' + kit.genesis,
    entry.id,
    entry.name,
    entry.time,
  ].join('\n')
  let h = await hash(new TextEncoder().encode(str))
  if (hex(h) !== entry.leaf || entry.id < 1 || entry.id > d.count) throw Error()
  if (!d.root) return 'Entry fingerprint verified in this browser.'
  const proof = [...(d.proof || [])]
  for (let i = entry.id - 1, n = d.count; n > 1; i = Math.floor(i / 2), n = Math.ceil(n / 2)) {
    if ((i ^ 1) >= n) continue
    const side = proof.shift()
    if (!side || !/^[0-9a-f]{64}$/.test(side)) throw Error()
    const s = Uint8Array.from(side.match(/../g)!, (v) => parseInt(v, 16))
    h = await hash(new Uint8Array(i % 2 ? [1, ...s, ...h] : [1, ...h, ...s]))
  }
  if (proof.length || hex(h) !== d.root) throw Error()
  return 'Inclusion verified against the closed register. Block confirmation is pending.'
}

// The same artwork is used on screen and for the downloadable receipt.
function Ticket({ name, entry, root }: { name: string; entry?: Entry; root?: string | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [ready, done] = useState(false)
  useEffect(() => {
    const canvas = ref.current!
    let active = true
    const art = new Image()
    art.src = '/monument.png'
    const draw = () => {
      if (!active) return
      const c = canvas.getContext('2d')!
      const ink = '#123c31',
        gold = '#965130'
      c.fillStyle = '#f6f2e7'
      c.fillRect(0, 0, 1440, 866)
      if (art.naturalWidth) {
        c.drawImage(art, 340, 0, 1602, 809, 0, 0, 1440, 866)
        const fade = c.createLinearGradient(0, 0, 1150, 0)
        fade.addColorStop(0, '#f9f6ebfa')
        fade.addColorStop(0.44, '#f9f6ebec')
        fade.addColorStop(0.8, '#f9f6eb33')
        fade.addColorStop(1, '#f9f6eb00')
        c.fillStyle = fade
        c.fillRect(0, 0, 1440, 866)
      }
      c.strokeStyle = ink
      c.lineWidth = 4
      c.strokeRect(16, 16, 1408, 834)
      c.lineWidth = 1.75
      c.strokeRect(29, 29, 1382, 808)
      for (const x of [54, 1386])
        for (const y of [54, 812]) {
          c.beginPath()
          for (let i = 0; i < 481; i++) {
            const a = (i * Math.PI) / 240,
              r = 23 + Math.sin(12 * a) * 6
            c.lineTo(x + r * Math.cos(a), y + r * Math.sin(a))
          }
          c.closePath()
          c.stroke()
          c.beginPath()
          c.arc(x, y, 12, 0, Math.PI * 2)
          c.stroke()
        }
      function print(t: string, x: number, y: number, font: string, color = ink, max = 1300) {
        c.fillStyle = color
        c.font = font
        c.fillText(t, x, y, max)
      }
      c.textAlign = 'left'
      print('Solana Classic', 95, 130, '60px "Times New Roman",serif')
      print('Validator No. 2', 98, 185, '500 29px Mono,monospace')
      c.fillStyle = ink
      c.fillRect(98, 222, 385, 3)
      c.fillRect(98, 231, 385, 1)
      print('First block', 88, 370, '118px "Times New Roman",serif')
      print('Community register', 96, 428, '400 36px Geist, sans-serif')
      const display = entry?.name || name || 'Your name'
      const size = display.length > 15 ? 60 : display.length > 11 ? 69 : 86
      print(
        display,
        94,
        576,
        'italic ' + size + 'px "Times New Roman",serif',
        entry || name ? ink : '#617066',
        730,
      )
      c.fillStyle = '#214735a0'
      c.fillRect(98, 602, 710, 2)
      print(entry ? 'No. ' + number(entry.id) : 'Preview', 96, 678, '500 38px Mono,monospace', gold)
      if (entry) print(date(entry.time), 100, 735, '400 27px Mono,monospace')
      print(
        'solanaclassic.io/first' + (entry ? '?entry=' + entry.id : ''),
        99,
        790,
        '500 25px Mono,monospace',
        ink,
        600,
      )
      c.save()
      c.translate(1220, 665)
      c.rotate(-0.13)
      c.fillStyle = '#faf5e7'
      c.beginPath()
      c.arc(0, 0, 143, 0, Math.PI * 2)
      c.fill()
      c.strokeStyle = ink
      for (const [r, w] of [
        [137, 5],
        [128, 2],
        [108, 2],
      ] as const) {
        c.lineWidth = w
        c.beginPath()
        c.arc(0, 0, r, 0, Math.PI * 2)
        c.stroke()
      }
      for (let i = 0; i < 96; i++) {
        c.rotate(Math.PI / 48)
        c.beginPath()
        c.moveTo(0, 113)
        c.lineTo(0, 123)
        c.stroke()
      }
      c.textAlign = 'center'
      print('😂👑🐐', 0, 15, '52px "Apple Color Emoji", "Segoe UI Emoji",sans-serif', ink, 198)
      print('CLASSIC', 0, -49, '600 23px Mono,monospace')
      print('V • II', 0, 73, '500 26px Mono,monospace')
      c.restore()
      if (entry) {
        c.save()
        c.translate(734, 762)
        c.rotate(-0.06)
        c.fillStyle = '#faf5e7ed'
        c.fillRect(-3, -43, 299, 61)
        c.strokeStyle = gold
        c.lineWidth = 3
        c.strokeRect(-3, -43, 299, 61)
        c.textAlign = 'center'
        print(root ? 'LIST SEALED' : 'BLOCK PENDING', 146, 0, '600 30px Mono,monospace', gold)
        c.restore()
      }
      done(true)
    }
    done(false)
    void Promise.allSettled([
      art.decode(),
      document.fonts.load('500 29px Mono'),
      document.fonts.load('400 36px Geist'),
    ]).then(draw)
    return () => {
      active = false
    }
  }, [name, entry?.id, entry?.time, entry?.name, root])
  return (
    <div className="fb-ticket">
      <canvas
        ref={ref}
        width={1440}
        height={866}
        aria-label={
          entry
            ? 'Register receipt ' + number(entry.id) + ' for ' + entry.name
            : 'Live preview of your register receipt'
        }
      />
      {entry && (
        <button
          className="text"
          disabled={!ready}
          onClick={() => {
            const a = document.createElement('a')
            a.href = ref.current!.toDataURL('image/png')
            a.download = 'Classic-first-' + number(entry.id) + '.png'
            a.click()
          }}
        >
          Download receipt (PNG)
        </button>
      )}
    </div>
  )
}
function Evidence({ data, entry }: { data: RecordData; entry: Entry }) {
  const [result, set] = useState('')
  useEffect(() => {
    let active = true
    verify(entry, data)
      .then((x) => {
        if (active) set(x)
      })
      .catch(() => {
        if (active) set('Could not verify this receipt. Try again before sharing.')
      })
    return () => {
      active = false
    }
  }, [data, entry])
  return (
    <details className="fb-proof">
      <summary>Check receipt</summary>
      <p>{result}</p>
      <code>{entry.leaf}</code>
      {data.root && (
        <>
          <p>Final register root</p>
          <code>{data.root}</code>
        </>
      )}
      <p>This checks the register only. An onchain receipt requires a finalized block.</p>
    </details>
  )
}

export default function FirstBlock() {
  const [id, select] = useState(new URLSearchParams(location.search).get('entry'))
  const [mine] = useState(previous)
  const [name, edit] = useState(''),
    [data, update] = useState<RecordData>(),
    [error, fail] = useState(''),
    [notice, say] = useState(''),
    [busy, wait] = useState(false)
  const [items, show] = useState<Entry[]>(),
    [lookup, search] = useState(''),
    [findError, issue] = useState(''),
    [working, work] = useState(false)
  const [copy, copied] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const version = useRef(0)
  useEffect(() => {
    let active = true,
      loading = false
    const read = async () => {
      if (loading || document.hidden || busy) return
      const seq = version.current
      loading = true
      try {
        const { data: d } = await request(id !== null ? '?entry=' + encodeURIComponent(id) : '')
        if (active && seq === version.current) {
          update((old) => (old && old.count > d.count ? old : d))
          fail('')
        }
      } catch (e) {
        if (active && seq === version.current)
          fail(e instanceof Error ? e.message : 'Could not load the register.')
      } finally {
        loading = false
      }
    }
    void read()
    const interval = setInterval(read, 20000)
    document.addEventListener('visibilitychange', read)
    return () => {
      active = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', read)
    }
  }, [id, busy])
  async function add(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    version.current++
    wait(true)
    fail('')
    say('')
    setSubmitError('')
    try {
      const r = await request('', name.trim())
      if (!r.data.entry)
        throw Error(
          r.data.closed
            ? 'The register is closed.'
            : 'No receipt returned. Look up your name before retrying.',
        )
      const entry = r.data.entry
      if (r.status === 201) {
        try {
          localStorage.setItem(store, String(entry.id))
        } catch {}
        say('Your name is in the register.')
      } else say('That name is already in the register. Here’s the existing public receipt.')
      history.replaceState({}, '', link(entry.id))
      window.scrollTo(0, 0)
      version.current++
      select(String(entry.id))
      update(r.data)
      show(undefined)
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Check the register before trying again.')
    } finally {
      wait(false)
    }
  }
  async function find(e: FormEvent) {
    e.preventDefault()
    if (!lookup.trim() || working) return
    work(true)
    issue('')
    try {
      const text = lookup.trim()
      const q = /^#\d+$/.test(text) ? '?entry=' + Number(text.slice(1)) : '?name=' + encodeURIComponent(text)
      const { data: d } = await request(q)
      if (d.entry) location.assign(link(d.entry.id))
    } catch (e) {
      issue(e instanceof Error ? e.message : 'Check the name and try again.')
    } finally {
      work(false)
    }
  }
  const entry = data?.entry
  const list = items ?? data?.recent ?? []
  const last = list[list.length - 1]?.id
  const url = entry ? 'https://solanaclassic.io' + link(entry.id) : ''
  return (
    <section className="fb">
      <div className="fb-hero">
        <div className="fb-copy">
          {entry && data ? (
            <div aria-live="polite">
              <h1>Entry #{number(entry.id)}</h1>
              <p className="fb-name">{entry.name}</p>
              <p>
                {notice || 'Public entry in the first block register.'}{' '}
                {data.root ? 'The list is sealed.' : 'Validator #2 has yet to produce a block.'} Block inclusion
                is pending.
              </p>
              <div className="fb-buttons">
                <a
                  className="button primary"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={
                    'https://x.com/intent/post?' +
                    new URLSearchParams({
                      text:
                        'entry #' +
                        number(entry.id) +
                        ' on the register for validator #2’s first block on Solana Classic 😂👑🐐',
                      url,
                    })
                  }
                >
                  Share on X
                </a>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url)
                      copied(true)
                    } catch {
                      window.prompt('Copy this link', url)
                    }
                  }}
                >
                  {copy ? 'Link copied' : 'Copy link'}
                </button>
              </div>
              <Evidence entry={entry} data={data} />
              <a href="/first" target="_self">
                {data.closed ? 'Back to the register' : 'Add a name'}
              </a>
            </div>
          ) : id !== null ? (
            <>
              <h1>First block register</h1>
              <p>{error || 'Finding receipt…'}</p>
              <a href="/first">Open register</a>
            </>
          ) : (
            <>
              <h1>{data?.closed ? 'Register closed' : 'Add your name'}</h1>
              <p>
                We’re collecting names for the first block produced by validator #2 on Solana Classic. We plan to put <span className="fb-mark">😂👑🐐</span> and a fingerprint of the
                list in that block.
              </p>
              {!data?.closed && (
                <form onSubmit={add}>
                  <label htmlFor="fb-name">Public name or handle</label>
                  <div className="fb-field">
                    <input
                      id="fb-name"
                      aria-describedby="fb-public"
                      name="display"
                      required
                      disabled={busy}
                      placeholder="Name or @handle"
                      autoComplete="off"
                      spellCheck={false}
                      autoCapitalize="off"
                      maxLength={48}
                      value={name}
                      onChange={(e) => {
                        edit(e.target.value)
                        fail('')
                        setSubmitError('')
                      }}
                    />
                    <button className="primary" disabled={!name.trim() || busy}>
                      <Icon name="pen" size={18} />
                      {busy ? 'Saving…' : 'Add my name'}
                    </button>
                  </div>
                  <small id="fb-public">
                    Free, no wallet needed. Choose a public alias up to 24 characters. Entries are permanent
                    and unverified.
                  </small>
                </form>
              )}
              {mine && <a href={link(mine)}>View saved receipt #{number(mine)}</a>}
            </>
          )}
          {submitError && (
            <p className="fb-error" role="alert">
              {submitError}
            </p>
          )}
          {error && (id === null || entry) && (
            <p className="fb-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <Ticket
          entry={entry}
          root={data?.root}
          name={entry ? '' : name.trim().normalize('NFKC').replace(/^@/, '').slice(0, 24)}
        />
      </div>
      <aside className="fb-recruit">
        <span>
          <b>Validator #2</b> is voting. <a href="/roadmap">Compare votes from both validators</a>.
        </span>
        <a href="/docs#validators">
          Run the host check <Icon name="right" size={15} />
        </a>
      </aside>
      <div className="fb-heading">
        <h2>
          Public register{' '}
          {data && (
            <span>
              {data.count.toLocaleString('en-US')} {data.count === 1 ? 'name' : 'names'}
            </span>
          )}
        </h2>
        <form onSubmit={find} role="search">
          <input
            value={lookup}
            aria-label="Find a name or #number"
            placeholder="Name or #number"
            maxLength={48}
            onChange={(e) => {
              search(e.target.value)
              issue('')
            }}
          />
          <button aria-label="Search register" disabled={working || !lookup.trim()}>
            <Icon name="search" />
          </button>
        </form>
      </div>
      {findError && (
        <p role="alert" className="fb-error">
          {findError}
        </p>
      )}
      {list.length > 0 ? (
        <div className="fb-roll">
          {list.map((row) => (
            <a key={row.id} href={link(row.id)}>
              <small>#{number(row.id)}</small>
              <span>{row.name}</span>
              <Icon name="right" size={14} />
            </a>
          ))}
        </div>
      ) : (
        <p className="fb-empty">
          {!data
            ? error
              ? 'Register unavailable.'
              : 'Reading register…'
            : 'No names yet. Be the first to join.'}
        </p>
      )}
      <div className="fb-pager">
        {items && (
          <button className="text" onClick={() => show(undefined)}>
            See latest entries
          </button>
        )}
        {last && last > 1 && (
          <button
            disabled={working}
            onClick={async () => {
              work(true)
              issue('')
              try {
                show([...list, ...(await request('?before=' + last)).data.recent])
              } catch {
                issue('Could not load earlier entries.')
              } finally {
                work(false)
              }
            }}
          >
            Earlier entries
          </button>
        )}
      </div>
      <details className="fb-details">
        <summary>How does my name reach the block?</summary>
        <p>
          Names and entry numbers are public here. Once the list closes, we’ll combine the fingerprints of all
          entries into a single Merkle root. Each receipt will let you check that your name is included.
        </p>
        <p>
          Our target is the first block produced by validator #2. Its first assigned slot is 864,004.
          A scheduled turn can be skipped. We’ll publish
          the actual transaction and slot once finalized, even if the memo lands later. A register entry
          doesn’t prove identity or grant tokens.
        </p>
      </details>
    </section>
  )
}
