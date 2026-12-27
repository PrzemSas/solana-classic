import { useEffect, useRef, useState } from 'react'
import { addressOf, makePhrase, path, reveal, save } from './classic-vault'
import { Modal } from './ui'
import { useClassic } from './WalletSession'

type Kind = 'phrase' | 'key'
function Words({ words }: { words: string }) {
  return (
    <ol className="cw-words" translate="no">
      {words.split(' ').map((word, i) => (
        <li key={i}>
          <small>{i + 1}</small>
          {word}
        </li>
      ))}
    </ol>
  )
}
function usePrivacy(cancel: () => void) {
  const clear = useRef(cancel)
  clear.current = cancel
  useEffect(() => {
    const hide = () => clear.current()
    const hidden = () => {
      if (document.hidden) hide()
    }
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
}
export function Backup({ close }: { close: () => void }) {
  const { vault } = useClassic()
  const [kind, change] = useState<Kind>(vault?.kind ?? 'key')
  const [secret, set] = useState(''),
    [error, fail] = useState(''),
    [busy, work] = useState(false)
  const password = useRef<HTMLInputElement>(null)
  usePrivacy(close)
  useEffect(() => {
    if (secret) {
      const t = setTimeout(close, 45000)
      return () => clearTimeout(t)
    }
  }, [secret])
  if (!vault) return null
  return (
    <Modal title="Wallet backup" close={close}>
      <p>
        Anyone with this backup controls your funds. Keep it offline. Never send it to support or enter it on
        another site.
      </p>
      {secret ? (
        <>
          {kind === 'phrase' ? (
            <Words words={secret} />
          ) : (
            <code className="cw-secret" translate="no">
              {secret}
            </code>
          )}
          <p>
            {kind === 'phrase' ? 'Solana path ' + path : 'Base58 private key · 64 bytes'}. Hidden after 45
            seconds or when you switch tabs.
          </p>
          <button className="primary cw-fill" onClick={close}>
            Hide backup
          </button>
        </>
      ) : (
        <>
          {vault.kind === 'phrase' && (
            <div className="cw-tabs">
              <button aria-pressed={kind === 'phrase'} onClick={() => change('phrase')}>
                Recovery phrase
              </button>
              <button aria-pressed={kind === 'key'} onClick={() => change('key')}>
                Private key
              </button>
            </div>
          )}
          <label className="cw-field">
            Wallet password
            <input type="password" autoComplete="off" maxLength={128} ref={password} />
          </label>
          {error && (
            <p role="alert" className="bad">
              {error}
            </p>
          )}
          <button
            className="primary cw-fill"
            disabled={busy}
            onClick={async () => {
              const value = password.current!.value
              password.current!.value = ''
              work(true)
              try {
                const out = await reveal(vault.address, value, kind)
                if (!document.hidden) set(out)
              } catch {
                fail('Unable to unlock. Check your wallet password.')
              } finally {
                work(false)
              }
            }}
          >
            {kind === 'phrase' ? 'Reveal recovery phrase' : 'Reveal private key'}
          </button>
        </>
      )}
    </Modal>
  )
}

export function Setup({ restore, close }: { restore: boolean; close: () => void }) {
  const { useLocal } = useClassic()
  const [phrase] = useState(() => (restore ? '' : makePhrase()))
  const [step, go] = useState(restore ? 'restore' : 'write'),
    [kind, change] = useState<Kind>('phrase')
  const [address, setAddress] = useState(''),
    [error, fail] = useState(''),
    [busy, work] = useState(false)
  const source = useRef(''),
    words = useRef<HTMLInputElement>(null),
    pass = useRef<HTMLInputElement>(null),
    repeat = useRef<HTMLInputElement>(null)
  const [positions] = useState(() =>
    [0, 4, 8].map((start) => start + (crypto.getRandomValues(new Uint8Array(1))[0]! % 4)),
  )
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
      source.current = ''
    },
    [],
  )
  usePrivacy(() => {
    if (!busy) close()
  })
  const title =
    step === 'write'
      ? 'Write down 12 words'
      : step === 'verify'
        ? 'Check your backup'
        : step === 'restore'
          ? 'Restore Classic wallet'
          : 'Set a wallet password'
  async function confirm() {
    if (busy) return
    work(true)
    fail('')
    try {
      if (step === 'password') {
        const password = pass.current!.value
        if (password !== repeat.current!.value) throw Error('Passwords must match.')
        pass.current!.value = ''
        repeat.current!.value = ''
        await save(source.current, kind, password, address)
        if (alive.current) {
          useLocal()
          close()
        }
        return
      }
      if (step === 'verify') {
        const answers = Array.from(document.querySelectorAll<HTMLInputElement>('[data-classic-word]')).map(
          (v) => v.value.trim().toLowerCase(),
        )
        if (positions.some((n, i) => phrase.split(' ')[n] !== answers[i]))
          throw Error('Check the three words against your backup.')
      }
      source.current = restore ? words.current!.value : phrase
      const value = await addressOf(source.current, kind)
      if (!document.hidden) {
        setAddress(value)
        go('password')
      } else close()
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Unable to save wallet.')
    } finally {
      work(false)
    }
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close()
      }}
    >
      {step === 'write' ? (
        <>
          <p>
            Write these words in order and keep them offline. You’ll need them to restore your address if you
            clear this browser or lose your device.
          </p>
          <Words words={phrase} />
          <p>Never share these words. Classic cannot recover them for you. Switching tabs closes setup.</p>
          <button className="cw-fill primary" onClick={() => go('verify')}>
            I wrote them down
          </button>
        </>
      ) : (
        <>
          {step === 'restore' ? (
            <>
              <p>
                Only use a backup from Classic Wallet. For Phantom or another Solana wallet, use Connect
                instead. Never enter its recovery phrase here.
              </p>
              <div className="cw-tabs">
                <button aria-pressed={kind === 'phrase'} onClick={() => change('phrase')}>
                  Recovery phrase
                </button>
                <button aria-pressed={kind === 'key'} onClick={() => change('key')}>
                  Private key
                </button>
              </div>
              <label className="cw-field">
                {kind === 'phrase' ? '12 recovery words' : 'Base58 private key'}
                <input
                  key={kind}
                  ref={words}
                  type="password"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  maxLength={256}
                />
              </label>
              <p>Solana path {path}. Private key backups restore one account without a phrase.</p>
            </>
          ) : step === 'verify' ? (
            <>
              <p>Enter the numbered words from your offline backup.</p>
              {positions.map((n) => (
                <label className="cw-field" key={n}>
                  Word {n + 1}
                  <input
                    data-classic-word
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="off"
                    maxLength={15}
                  />
                </label>
              ))}
            </>
          ) : (
            <>
              <p>
                {restore
                  ? 'Check this address against your backup before continuing.'
                  : 'Your new Classic address'}
              </p>
              <code>{address}</code>
              <label className="cw-field">
                New password
                <input type="password" autoComplete="new-password" ref={pass} minLength={12} maxLength={128} />
              </label>
              <label className="cw-field">
                Repeat password
                <input
                  type="password"
                  autoComplete="new-password"
                  ref={repeat}
                  minLength={12}
                  maxLength={128}
                />
              </label>
              <p>
                Use at least 12 characters. This password encrypts your wallet in this browser. It cannot
                replace a recovery backup. Avoid private browsing.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="bad">
              {error}
            </p>
          )}
          <button className="primary cw-fill" disabled={busy} onClick={confirm}>
            {busy
              ? 'Checking…'
              : step === 'password'
                ? 'Save wallet'
                : step === 'verify'
                  ? 'Verify backup'
                  : 'Check address'}
          </button>
          {step === 'verify' && (
            <button
              className="text"
              onClick={() => {
                fail('')
                go('write')
              }}
            >
              Show words again
            </button>
          )}
        </>
      )}
    </Modal>
  )
}
