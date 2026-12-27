import { useState, useContext, useEffect, useRef, createContext, type ReactNode } from 'react'
import { Transaction } from '@solana/web3.js'
import { getWallets } from '@wallet-standard/app'
import type { Wallet } from '@wallet-standard/base'
import { connect, type Choice } from './market-client'
import { Modal, Icon } from './ui'
import { shortAddress } from './api'
import { saved, signLocal, signPumpBuy, type PumpApproval, vaultKey } from './classic-vault'
import './native.css'

const preference = 'classic.native.selected.v1'
type Question = {
  title: string
  summary: string
  address: string
  bytes: Uint8Array
  pump?: PumpApproval
  resolve: (result: Uint8Array) => void
  reject: (error: Error) => void
}
type Session = {
  choice?: Choice
  local: boolean
  active?: string
  vault?: ReturnType<typeof saved>
  problem: string
  open: () => void
  disconnect: () => void
  useLocal: () => void
  authorize: (title: string, summary: string, bytes: Uint8Array, pump?: PumpApproval) => Promise<Uint8Array>
}
const Context = createContext<Session | null>(null)
export const useClassic = () => useContext(Context)!
function readVault() {
  try {
    return { vault: saved(), problem: '' }
  } catch {
    return {
      vault: undefined,
      problem: 'Cannot open saved wallet storage. Check the browser or restore your backup in a fresh profile.',
    }
  }
}
function remember() {
  try {
    const pref = JSON.parse(localStorage.getItem(preference) || 'null')
    if (pref?.type === 'local' && pref.address === saved()?.address) return pref
    if (pref?.type === 'external' && typeof pref.name === 'string' && typeof pref.address === 'string')
      return pref
  } catch {}
  return undefined
}
function Approval({ q, close }: { q: Question; close: () => void }) {
  const field = useRef<HTMLInputElement>(null),
    alive = useRef(true)
  const [busy, work] = useState(false),
    [error, fail] = useState('')
  useEffect(() => {
    return () => {
      alive.current = false
    }
  }, [])
  async function sign() {
    if (!field.current || busy) return
    const password = field.current.value
    field.current.value = ''
    work(true)
    try {
      const signed = q.pump
        ? await signPumpBuy(q.bytes, q.address, password, q.pump)
        : await signLocal(Transaction.from(q.bytes), q.address, password)
      if (alive.current && document.visibilityState === 'visible') {
        q.resolve(signed)
        close()
      } else throw Error('Return to Classic and review again.')
    } catch (e) {
      if (alive.current) fail(e instanceof Error ? e.message : 'Could not sign.')
    } finally {
      work(false)
    }
  }
  return (
    <Modal title={q.title} close={close}>
      <p>{q.summary}</p>
      <code>{q.address}</code>
      <label className="cw-field">
        Classic wallet password
        <input
          autoFocus
          type="password"
          autoComplete="off"
          maxLength={128}
          ref={field}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void sign()
          }}
        />
      </label>
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      <button className="primary cw-fill" disabled={busy} onClick={sign}>
        {busy ? 'Signing…' : 'Sign and submit'}
      </button>
    </Modal>
  )
}
export function WalletSession({ children }: { children: ReactNode }) {
  const [{ vault, problem }, load] = useState(readVault)
  const [initial] = useState(remember)
  const [local, localMode] = useState(initial?.type === 'local'),
    [choice, select] = useState<Choice>()
  const [open, pick] = useState(false),
    [version, update] = useState(0),
    [error, report] = useState(''),
    [busy, work] = useState(false)
  const [question, ask] = useState<Question>()
  const restoring = useRef(initial?.type === 'external')
  const active = local ? vault?.address : choice?.account.address
  function cancel() {
    question?.reject(Error('Signing cancelled.'))
    ask(undefined)
  }
  function disconnect() {
    restoring.current = false
    cancel()
    localMode(false)
    select(undefined)
    pick(false)
    try {
      localStorage.removeItem(preference)
    } catch {}
  }
  function useLocal() {
    const data = readVault()
    load(data)
    if (!data.vault) return
    restoring.current = false
    localStorage.setItem(preference, JSON.stringify({ type: 'local', address: data.vault.address }))
    select(undefined)
    localMode(true)
    pick(false)
  }
  useEffect(() => {
    const wallets = getWallets()
    const check = () => {
      update((n) => n + 1)
      if (!restoring.current) return
      const wallet = wallets.get().find((w) => w.name === initial.name && w.features['solana:signTransaction'])
      if (!wallet) return
      const match = () =>
        wallet.accounts.find(
          (a) => a.address === initial.address && a.features.includes('solana:signTransaction'),
        )
      const resume = () => {
        const account = match()
        if (restoring.current && account) {
          select({ wallet, account })
          restoring.current = false
        }
      }
      resume()
      if (restoring.current) {
        const feature = wallet.features['standard:connect'] as
          { connect: (o: { silent: boolean }) => Promise<unknown> } | undefined
        void feature
          ?.connect({ silent: true })
          .then(resume)
          .catch(() => {})
      }
    }
    check()
    const stop = wallets.on('register', check)
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === vaultKey) {
        load(readVault())
        localMode(false)
        select(undefined)
        restoring.current = false
      }
    }
    window.addEventListener('storage', storage)
    return () => {
      stop()
      window.removeEventListener('storage', storage)
    }
  }, [])
  useEffect(() => {
    if (!choice) return
    const events = choice.wallet.features['standard:events'] as
      { on: (event: 'change', listener: () => void) => () => void } | undefined
    return events?.on('change', () => {
      if (!choice.wallet.accounts.some((a) => a.address === choice.account.address)) disconnect()
    })
  }, [choice])
  useEffect(() => {
    if (!question) return
    if (!local || active !== question.address) cancel()
    const hide = () => {
      if (document.hidden) cancel()
    }
    const timer = setTimeout(cancel, 60000)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('popstate', cancel)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('popstate', cancel)
    }
  }, [question, active])
  async function choose(wallet: Wallet) {
    work(true)
    report('')
    restoring.current = false
    try {
      const account = await connect(wallet)
      try {
        localStorage.setItem(
          preference,
          JSON.stringify({ type: 'external', address: account.account.address, name: wallet.name }),
        )
      } catch {}
      select(account)
      localMode(false)
      pick(false)
    } catch {
      report('Connection cancelled or unavailable. Choose a wallet that supports Solana transaction signing.')
    } finally {
      work(false)
    }
  }
  const wallets = open
    ? getWallets()
        .get()
        .filter(
          (w) =>
            w.features['standard:connect'] &&
            w.features['solana:signTransaction'] &&
            w.chains.some((c) => c.startsWith('solana:')),
        )
    : []
  const authorize: Session['authorize'] = (title, summary, bytes, pump) =>
    new Promise((resolve, reject) => {
      if (!active || !local || question || document.hidden)
        return reject(Error('Open Classic Wallet and review the request.'))
      ask({ title, summary, pump, address: active, bytes: Uint8Array.from(bytes), resolve, reject })
    })
  return (
    <Context.Provider
      value={{
        active,
        choice,
        local,
        vault,
        problem,
        useLocal,
        disconnect,
        open: () => {
          report('')
          pick(true)
        },
        authorize,
      }}
    >
      {children}
      {open && (
        <Modal title="Connect wallet" close={() => pick(false)}>
          {active && (
            <>
              <p>Connected as {shortAddress(active)}</p>
              <button className="text" onClick={disconnect}>
                Disconnect
              </button>
            </>
          )}
          <p>Use your Solana wallet on Classic. Your wallet asks you to approve each transaction.</p>
          {wallets.map((w, i) => (
            <button className="cw-fill cw-provider" key={i} disabled={busy} onClick={() => choose(w)}>
              {w.name}
              <Icon name="right" size={16} />
            </button>
          ))}
          {!wallets.length && <p>Open this site in a Solana wallet browser or use a compatible extension.</p>}
          {vault && !local && (
            <button className="cw-fill" onClick={useLocal}>
              Use Classic Wallet · {shortAddress(vault.address)}
            </button>
          )}
          <a className="button cw-fill" href="/wallet" onClick={() => pick(false)}>
            {vault ? 'Manage Classic wallet' : 'Create or restore Classic wallet'}
          </a>
          {error && (
            <p className="bad" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
      {question && <Approval q={question} close={cancel} />}
    </Context.Provider>
  )
}
