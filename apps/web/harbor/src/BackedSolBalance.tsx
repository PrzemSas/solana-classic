import { useState, useEffect } from 'react'
import { pairClient, show } from './sol-pair-wallet'
import type { PairRelease } from './sol-pair-release'

// Backed SOL uses a different holding address and nine decimal places. Keep it
// out of the six-decimal token grid and use the same verifier as the withdrawal page.
export function BackedSolBalance({ owner, release }: { owner: string; release: PairRelease }) {
  const [label, display] = useState('Checking…')
  useEffect(() => {
    if (release.mode === 'private-market' && owner !== release.creator) return
    let current = true
    let loading = false
    async function read() {
      if (!current || loading || document.hidden) return
      loading = true
      try {
        const c = pairClient(release, owner)
        let value
        try {
          value = c.pending() ? 'Check receipt' : show((await c.state()).held) + ' SOL'
        } catch {
          value = c.pending() ? 'Check receipt' : 'Unavailable'
        }
        if (current) display(value)
      } catch {
        if (current) display('Unavailable')
      } finally {
        loading = false
      }
    }
    void read()
    const id = window.setInterval(read, 30000)
    window.addEventListener('storage', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      current = false
      window.clearInterval(id)
      window.removeEventListener('storage', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [owner, release])
  if (release.mode === 'private-market' && owner !== release.creator) return null
  return (
    <a className="cw-asset" href="/bridge?asset=sol">
      <span>Backed SOL<small>Withdraw SOL to Solana</small></span>
      <strong>{label}</strong>
    </a>
  )
}
