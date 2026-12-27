import { useEffect, useState } from 'react'
import { Copy } from './ui'

const mint = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'

function useTrading() {
  const [trading, setTrading] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    async function refresh() {
      if (pending || document.hidden) return
      pending = true
      try {
        const r = await fetch('/api/solc', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          credentials: 'omit',
          cache: 'no-store',
        })
        const data = r.ok ? await r.json() : null
        if (!controller.signal.aborted) setTrading(data?.mint === mint && data?.trading === true)
      } catch {
        if (!controller.signal.aborted) setTrading(false)
      } finally {
        pending = false
      }
    }
    void refresh()
    const id = setInterval(refresh, 30000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearInterval(id)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return trading
}

export function MintAddress({ home = false }: { home?: boolean }) {
  const trading = useTrading()
  return (
    <section className={home ? 'solc-strip' : 'solc-detail'} aria-label="Official SOLC mint on Solana">
      <div className={home ? 'wrap solc-row' : 'solc-row'}>
        <div className="solc-name">
          {home ? <a href="/token">SOLC</a> : <strong>Official mint</strong>}
          <span>{trading ? 'Trading on Solana' : 'Solana mainnet'}</span>
        </div>
        <code>{mint}</code>
        <div className="solc-actions">
          <Copy value={mint} label="Copy Solana mint" />
          <a href={'https://solscan.io/token/' + mint} target="_blank" rel="noopener noreferrer">
            Solscan
          </a>
          <a href={'/markets?pump=' + mint}>Market</a>
        </div>
      </div>
    </section>
  )
}
