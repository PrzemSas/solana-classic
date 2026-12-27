import { useEffect, useState } from 'react'
import { SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
export function useSolcUsd() {
  const [price, set] = useState<number>()
  useEffect(() => {
    let active = true,
      fetching = false
    async function load() {
      if (fetching || document.hidden) return
      fetching = true
      try {
        const r = await fetch('/api/solc', {
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(7000),
        })
        const j = r.ok ? await r.json() : null
        if (active)
          set(
            j?.mint === SOLC_MINT_ADDRESS &&
              j.trading === true &&
              Number.isFinite(j.usd) &&
              j.usd > 0 &&
              Math.abs(Date.now() - j.quotedAt) < 90000
              ? j.usd
              : undefined,
          )
      } catch {
        if (active) set(undefined)
      } finally {
        fetching = false
      }
    }
    void load()
    const timer = setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [])
  return price
}
export function figure(value: number) {
  return value.toLocaleString(
    'en-US',
    value > 0 && value < 0.01 ? { maximumSignificantDigits: 5 } : { maximumFractionDigits: 6 },
  )
}
export function money(n: number) {
  if (n > 0 && n < 0.01) return '$' + figure(n)
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}
export function dollars(native: number, usd?: number) {
  return usd && Number.isFinite(native) ? ' (≈' + money(native * usd) + ')' : ''
}
export function fundingUnits(needed: bigint, available: bigint) {
  // One Classic signature plus a small balance for a possible return, rounded up to six decimals.
  const gap = needed + 5_000_000n - available
  return gap <= 0n ? 0n : gap < 10_000_000n ? 10_000n : (gap + 999n) / 1000n
}
