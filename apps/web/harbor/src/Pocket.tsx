import { credits } from './credits'
import { useState } from 'react'
import type { TestSession, Inventory, OwnedAsset, SendPlan } from '../../../../wallet/src/session'
import { shortAddress } from './api'
import type { useWallet } from './Studio'

type Transfer = { native: SendPlan } | { asset: OwnedAsset; destination: string; raw: bigint; amount: string }
function units(s: string, d: number) {
  if (!/^\d{1,20}(?:\.\d+)?$/.test(s)) throw Error('Enter a valid amount.')
  const [whole, fraction = ''] = s.split('.')
  if (fraction.length > d) throw Error('This asset supports ' + d + ' decimal places.')
  return BigInt(whole! + fraction.padEnd(d, '0'))
}
export function Pocket({ wallet: w }: { wallet: ReturnType<typeof useWallet> }) {
  const [view, tab] = useState('Balance'),
    [inventory, save] = useState<Inventory>(),
    [asset, select] = useState<OwnedAsset>()
  const [amount, setAmount] = useState(''),
    [address, setAddress] = useState(''),
    [plan, review] = useState<Transfer>()
  const pending = w.session.current?.pendingTransfer()
  async function load(s: TestSession) {
    save(await s.inventory())
  }
  async function prepare(s: TestSession) {
    if (!asset) {
      review({ native: await s.plan(address.trim(), amount) })
      return
    }
    const { PublicKey } = await import('@solana/web3.js')
    const target = new PublicKey(address.trim())
    if (!PublicKey.isOnCurve(target.toBytes()) || target.toBase58() === w.address)
      throw Error('Choose a different devnet wallet.')
    const raw = units(amount, asset.decimals)
    if (raw <= 0n || raw > BigInt(asset.units)) throw Error('Amount exceeds your available balance or is zero.')
    review({ asset, destination: target.toBase58(), raw, amount })
  }
  async function confirm(s: TestSession) {
    const wait = (sig: string) => w.record('Pending transfer', sig)
    if (!plan) return
    const sig =
      'native' in plan
        ? await s.send(plan.native, wait)
        : await s.sendOwned(plan.asset, plan.destination, plan.raw, wait)
    w.record('Transfer confirmed', sig)
    review(undefined)
    select(undefined)
    setAddress('')
    setAmount('')
    save(undefined)
    tab('Activity')
    await w.refresh(s)
  }
  return (
    <>
      <div className="tabs">
        {['Balance', 'Assets', 'Send', 'Activity'].map((t) => (
          <button
            key={t}
            disabled={!!w.busy}
            aria-pressed={view === t}
            onClick={() => {
              w.clearError()
              tab(t)
              review(undefined)
              select(undefined)
              setAmount('')
              if (t === 'Assets') void w.run('Checking ownership', load)
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {pending && (
        <button
          disabled={!!w.busy}
          onClick={() =>
            w.run('Checking receipt', async (s) => {
              const sig = await s.reconcileSend()
              if (sig) w.record('Transfer confirmed', sig)
              review(undefined)
              tab('Activity')
              await w.refresh(s)
            })
          }
        >
          Check pending transfer
        </button>
      )}
      {view === 'Assets' && (
        <>
          <a href={'/collectors/' + w.address}>Public collection</a>
          {inventory?.verified.map((it) => (
            <div key={it.mint} className="owned">
              <img src={w.session.current?.artwork(it.image) ?? '/mark.svg'} alt="" />
              <a href={'/devnet/explorer/address/' + it.mint}>
                {it.name}
                <small>
                  {Number(it.units) / 10 ** it.decimals} {it.symbol}
                </small>
              </a>
              <button
                disabled={!!w.busy}
                onClick={() => {
                  select(it)
                  setAmount(it.kind === 'nft' ? '1' : '')
                  tab('Send')
                }}
              >
                Send
              </button>
            </div>
          ))}
          {inventory && !inventory.verified.length && (
            <p>
              No verified assets. <a href="/playground">Open studio</a>
            </p>
          )}
          {inventory && (inventory.truncated || !!inventory.unverified) && (
            <p>Some assets could not be verified or displayed.</p>
          )}
        </>
      )}
      {view === 'Send' &&
        !pending &&
        (!plan ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void w.run('Checking transfer', prepare)
            }}
          >
            <label>
              Recipient on Classic devnet
              <input
                required
                autoComplete="off"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                disabled={!!w.busy}
              />
            </label>
            <label>
              Amount in {asset?.symbol ?? 'Classic Credits'}
              <input
                required
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={!!w.busy || asset?.kind === 'nft'}
              />
            </label>
            <button disabled={!!w.busy}>Review transfer</button>
          </form>
        ) : (
          <div className="review">
            <h3>Review transfer</h3>
            <p>{'native' in plan ? credits(plan.native.amount) : plan.amount + ' ' + plan.asset.symbol} to</p>
            <code>{'native' in plan ? plan.native.recipient : plan.destination}</code>
            <p>
              {'native' in plan
                ? 'Network fee ' + credits(plan.native.fee)
                : 'Devnet fees and any token account rent are paid in Classic Credits.'}
            </p>
            <div className="actions">
              <button className="primary" disabled={!!w.busy} onClick={() => w.run('Sending', confirm)}>
                Confirm transfer
              </button>
              <button disabled={!!w.busy} onClick={() => review(undefined)}>
                Cancel
              </button>
            </div>
          </div>
        ))}
      {view === 'Activity' &&
        (w.activity.length ? (
          w.activity.map((r) => (
            <p key={r.signature}>
              {r.label} <a href={'/devnet/explorer/tx/' + r.signature}>{shortAddress(r.signature)}</a>
            </p>
          ))
        ) : (
          <p>No receipts in this session.</p>
        ))}
      {view === 'Balance' && <a href="/playground">Open asset studio</a>}
    </>
  )
}
