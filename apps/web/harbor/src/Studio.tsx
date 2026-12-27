import { config as validationConfig } from '../../../../packages/config/node_modules/zod/v4/core/core.js'
import { credits, creditMessage } from './credits'
import { Pocket } from './Pocket'
import { useEffect, useRef, useState, useMemo } from 'react'
import { colors, png, Sprite, sprites } from './pixels'
import { Modal, Copy } from './ui'
import type { Network } from './useNetwork'
import type { TestSession, CreationPlan } from '../../../../wallet/src/session'
import VaultControls from '../../../../wallet/src/VaultControls'
import { ArtworkUpload } from '../../../../wallet/src/ArtworkUpload'
// The validator library supports an interpreter, so the wallet needs no runtime code generation.
validationConfig({ jitless: true })
export function useWallet() {
  const session = useRef<TestSession | null>(null)
  const [address, setAddress] = useState(''),
    [balance, setBalance] = useState<number | null>(null)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [saved, setSaved] = useState(false)
  const [activity, log] = useState<{ label: string; signature: string }[]>([])
  const busyRef = useRef(false)
  async function run(label: string, op: (s: TestSession) => Promise<void>, propagate = false) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(label)
    setError('')
    try {
      if (!session.current)
        session.current = new (await import('../../../../wallet/src/session')).TestSession({
          apiBase: '/_network',
        })
      await op(session.current)
    } catch (e) {
      setError(e instanceof Error ? creditMessage(e.message) : 'Please try again.')
      if (propagate) throw e
    } finally {
      const s = session.current
      setAddress(s?.address() ?? '')
      if (!s?.address()) setBalance(null)
      try {
        setSaved(!!s?.hasSavedWallet())
      } catch {
        setError('Unable to read browser wallet storage.')
      }
      busyRef.current = false
      setBusy('')
    }
  }
  function record(label: string, signature: string) {
    log((old) => [{ label, signature }, ...old.filter((a) => a.signature !== signature)].slice(0, 40))
  }
  async function refresh(s: TestSession) {
    setBalance(await s.balance())
  }
  function claim() {
    return run('Requesting a Classic Credit', async (s) => {
      record('Classic Credit received', await s.claim())
      await refresh(s)
    })
  }
  return {
    session,
    address,
    balance,
    busy,
    error,
    saved,
    activity,
    run,
    record,
    refresh,
    claim,
    clearError: () => setError(''),
    clear: () => log([]),
  }
}
type W = ReturnType<typeof useWallet>
export function Wallet({ wallet: w, close }: { wallet: W; close: () => void }) {
  useEffect(() => {
    void w.run('Opening wallet', async (s) => {
      if (s.address()) await w.refresh(s)
    })
  }, [])
  return (
    <Modal title="Devnet wallet" close={close}>
      <p>Devnet only. Classic Credits have no cash value.</p>
      {!w.saved && !w.address ? (
        <>
          <p>
            This browser session holds your test wallet until you reload or close the tab. You can save it with
            a password.
          </p>
          <button
            className="primary"
            disabled={!!w.busy}
            onClick={() =>
              w.run('Creating wallet', async (s) => {
                s.create()
                await w.refresh(s)
              })
            }
          >
            Create test wallet
          </button>
        </>
      ) : null}
      {w.address && (
        <>
          <h2>{w.balance === null ? 'Checking balance…' : credits(w.balance)}</h2>
          <code>{w.address}</code>
          <Copy value={w.address} />
          <div className="actions">
            <button className="primary" disabled={!!w.busy} onClick={w.claim}>
              Get 1 Classic Credit
            </button>
            <button disabled={!!w.busy} onClick={() => w.run('Checking balance', w.refresh)}>
              Refresh
            </button>
          </div>
        </>
      )}
      <Feedback wallet={w} />
      {w.address && <Pocket wallet={w} />}
      <VaultControls
        address={w.address}
        saved={w.saved}
        busy={!!w.busy}
        save={(p) => w.run('Saving', (s) => s.saveWallet(p), true)}
        unlock={(p) =>
          w.run(
            'Unlocking',
            async (s) => {
              await s.unlockWallet(p)
              await w.refresh(s)
            },
            true,
          )
        }
        lock={() =>
          w.run('Locking', async (s) => {
            s.lockWallet()
            w.clear()
          })
        }
        remove={() =>
          w.run(
            'Removing',
            async (s) => {
              await s.removeSavedWallet()
              w.clear()
            },
            true,
          )
        }
      />
      {w.address && !w.saved && (
        <button
          disabled={!!w.busy}
          onClick={() => {
            if (confirm('Discard this unsaved devnet wallet and lose access to its assets?'))
              void w.run('Closing', async (s) => {
                s.forget()
                w.clear()
              })
          }}
        >
          End session
        </button>
      )}
    </Modal>
  )
}
function Feedback({ wallet: w }: { wallet: W }) {
  return w.busy ? (
    <p role="status">{w.busy}…</p>
  ) : w.error ? (
    <p className="bad" role="alert">
      {w.error}
    </p>
  ) : null
}
export function Studio({
  wallet: w,
  network,
  openWallet,
  visible,
}: {
  wallet: W
  network: Network
  openWallet: () => void
  visible: boolean
}) {
  const [pixels, setPixels] = useState(sprites[0]!.pixels)
  const [color, pick] = useState(colors[8]!)
  const [name, setName] = useState<string>(sprites[0]!.name),
    [symbol, setSymbol] = useState<string>(sprites[0]!.symbol)
  const [kind, setKind] = useState<'nft' | 'meme'>('nft')
  const [image, upload] = useState<string | null>(null),
    [reading, setReading] = useState(false)
  const [undo, remember] = useState<string[][]>([])
  const [plan, review] = useState<CreationPlan | null>(null),
    [receipt, done] = useState('')
  const exportUrl = useMemo(() => png(pixels), [pixels])
  const [cursor, move] = useState(0)
  const pending = w.session.current?.hasPendingCreation()
  const locked = !!(w.busy || plan || reading || pending)
  function start(index: number) {
    const s = sprites[index]
    remember((old) => [pixels, ...old.slice(0, 29)])
    setPixels(s?.pixels ?? Array(256).fill(colors[0]))
    setName(s?.name ?? '')
    setSymbol(s?.symbol ?? '')
    upload(null)
    done('')
  }
  useEffect(() => {
    if (!w.address) {
      review(null)
      done('')
    }
  }, [w.address])
  const drawing = useRef<{ id: number; x: number; y: number } | null>(null)
  function clearCanvas() {
    remember((old) => [pixels, ...old.slice(0, 29)])
    setPixels(Array(256).fill(colors[0]))
    done('')
  }
  function paint(e: React.PointerEvent<HTMLDivElement>) {
    if (drawing.current?.id !== e.pointerId || locked) return
    const r = e.currentTarget.getBoundingClientRect(),
      x = Math.floor(((e.clientX - r.left) * 16) / r.width),
      y = Math.floor(((e.clientY - r.top) * 16) / r.height)
    if (x < 0 || x > 15 || y < 0 || y > 15) return
    const prev = drawing.current
    if (prev.x === x && prev.y === y) return
    drawing.current = { id: e.pointerId, x, y }
    // Fill skipped cells when the pointer moves faster than the browser's event rate.
    const dx = prev.x < 0 ? 0 : x - prev.x,
      dy = prev.y < 0 ? 0 : y - prev.y
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
    setPixels((old) => {
      const next = old.slice()
      for (let i = 0; i < steps; i++)
        next[Math.round(y - (dy * i) / steps) * 16 + Math.round(x - (dx * i) / steps)] = color
      return next
    })
  }
  async function mint(s: TestSession) {
    const result = s.hasPendingCreation()
      ? await s.resumeCreation()
      : await s.createAsset(plan!, (sig) => w.record('Pending mint', sig))
    w.record('Mint finalized', result.signature)
    done(result.document.mint)
    review(null)
    await w.refresh(s)
  }
  function drawKey(e: React.KeyboardEvent) {
    if (locked) return
    const keys: Record<string, number> = { ArrowUp: -16, ArrowDown: 16, ArrowLeft: -1, ArrowRight: 1 }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      remember((old) => [pixels, ...old.slice(0, 29)])
      setPixels((old) => old.map((c, i) => (i === cursor ? color : c)))
    } else if (e.key in keys) {
      e.preventDefault()
      move((old) => Math.max(0, Math.min(255, old + keys[e.key]!)))
    }
  }
  return (
    <div className="wrap inner">
      <h1>Asset studio</h1>
      <p className="lead">
        Mint with free Classic Credits on devnet. For real SOLC markets,{' '}
        <a href="/launchpad">open the launchpad</a>.
      </p>
      <section className="work">
        <div className="artboard">
          {image ? (
            <img className="upload-preview" src={image} alt="Uploaded artwork" />
          ) : (
            <div
              className="pixels"
              role="application"
              aria-label={
                'Draw pixels. Move with the arrow keys and press Space to paint. Row ' +
                (1 + (cursor >> 4)) +
                ', column ' +
                (1 + (cursor % 16))
              }
              tabIndex={0}
              onKeyDown={drawKey}
              onPointerDown={(e) => {
                if (locked || !e.isPrimary || e.button !== 0) return
                remember((old) => [pixels, ...old.slice(0, 29)])
                e.currentTarget.setPointerCapture(e.pointerId)
                drawing.current = { id: e.pointerId, x: -1, y: -1 }
                paint(e)
              }}
              onPointerMove={paint}
              onLostPointerCapture={(e) => {
                if (drawing.current?.id === e.pointerId) drawing.current = null
              }}
              onPointerUp={paint}
            >
              <Sprite pixels={pixels} />
              <i style={{ left: (cursor % 16) * 6.25 + '%', top: (cursor >> 4) * 6.25 + '%' }} />
            </div>
          )}
          {!image && (
            <>
              <div className="palette">
                {colors.map((c) => (
                  <button
                    key={c}
                    aria-label={'Paint ' + c}
                    style={{ background: c }}
                    aria-pressed={color === c}
                    disabled={locked}
                    onClick={() => pick(c)}
                  />
                ))}
              </div>
              <div className="actions">
                <button
                  disabled={locked || !undo.length}
                  onClick={() => {
                    setPixels(undo[0]!)
                    remember(undo.slice(1))
                  }}
                >
                  Undo
                </button>
                <button disabled={locked} onClick={clearCanvas}>
                  Clear
                </button>
                <a download="classic.png" href={exportUrl}>
                  Save PNG
                </a>
              </div>
            </>
          )}
        </div>
        <div className="setup">
          <h2>Designs</h2>
          <div className="samples">
            {sprites.map((s, i) => (
              <button
                key={s.name}
                disabled={locked}
                aria-label={s.name}
                title={s.name}
                onClick={() => start(i)}
              >
                <Sprite pixels={s.pixels} />
              </button>
            ))}
          </div>
          <ArtworkUpload value={image} disabled={locked} onBusy={setReading} onChange={upload} />
          <div className="tabs">
            {(['nft', 'meme'] as const).map((k) => (
              <button key={k} disabled={locked} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k === 'nft' ? 'NFT' : 'Meme token'}
              </button>
            ))}
          </div>
          <div className="inputs">
            <label>
              Name
              <input maxLength={24} value={name} disabled={locked} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Symbol
              <input
                maxLength={10}
                value={symbol}
                disabled={locked}
                onChange={(e) => setSymbol(e.target.value.replace(/[^0-9a-z]/gi, '').toUpperCase())}
              />
            </label>
          </div>
          {receipt ? (
            <p className="good">
              Mint verified. <a href={'/devnet/explorer/address/' + receipt}>View mint</a>
            </p>
          ) : null}
          <p className="sub">
            Your image and metadata become public when you request a review. Devnet assets have no monetary
            value.
          </p>
          {!w.address ? (
            <button onClick={openWallet} className="primary">
              Open wallet
            </button>
          ) : pending ? (
            <button disabled={!!w.busy} onClick={() => w.run('Checking mint', mint)}>
              Resume mint
            </button>
          ) : w.balance === null ? (
            <button onClick={openWallet}>Check balance</button>
          ) : w.balance === 0 ? (
            <button className="primary" disabled={locked || network.phase !== 'online'} onClick={w.claim}>
              Get 1 Classic Credit
            </button>
          ) : (
            <button
              className="primary"
              disabled={locked || !name.trim() || !symbol || network.phase !== 'online'}
              onClick={() =>
                w.run('Preparing review', async (s) => {
                  done('')
                  review(
                    await s.prepareCreation({
                      kind,
                      name: name.trim(),
                      symbol,
                      presetId: 0,
                      imageData: image || exportUrl,
                    }),
                  )
                })
              }
            >
              Review mint
            </button>
          )}
          {network.phase === 'offline' && (
            <p>
              Devnet unavailable.{' '}
              <button className="text" onClick={network.retry}>
                Retry
              </button>
            </p>
          )}
          <Feedback wallet={w} />
        </div>
      </section>
      {plan && visible && (
        <Modal
          title="Review mint"
          close={() => {
            if (!w.busy) review(null)
          }}
        >
          <img className="large-art" src={image || exportUrl} alt={plan.document.name} />
          <h3>
            {plan.document.name} · {plan.document.symbol}
          </h3>
          <p>{kind === 'nft' ? '1 NFT' : '1,000,000 tokens'} on Classic devnet</p>
          <p>Mint account rent and network fees total {credits(plan.fee + plan.rent)}.</p>
          <code>{plan.document.mint}</code>
          <Feedback wallet={w} />
          <button
            className="primary"
            disabled={!!w.busy || !w.address || w.address !== plan.sender}
            onClick={() => w.run('Verifying mint', mint)}
          >
            {pending ? 'Check receipt' : 'Confirm devnet mint'}
          </button>
        </Modal>
      )}
    </div>
  )
}
