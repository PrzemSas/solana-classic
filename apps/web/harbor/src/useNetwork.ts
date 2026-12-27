import { useEffect, useState } from 'react'
import type { NetworkFacts, NetworkStatus } from '@solana-classic/config'
import { api, EXPECTED_GENESIS } from './api'

export function useNetwork(enabled = true) {
  const [revision, retry] = useState(0)
  const [state, set] = useState<{
    phase: 'online' | 'offline' | 'checking'
    facts?: NetworkFacts
    slot?: number
  }>({ phase: 'checking' })
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let loading = false
    async function load() {
      if (loading || document.hidden) return
      loading = true
      try {
        const [facts, status] = await Promise.all([
          api<NetworkFacts>('/api/network', undefined, controller.signal),
          api<NetworkStatus>('/api/status', undefined, controller.signal),
        ])
        if (
          !status.genesisMatches ||
          facts.expectedGenesisHash !== EXPECTED_GENESIS ||
          facts.hasMonetaryValue !== false ||
          facts.denomination !== 'TEST' ||
          status.state !== 'online'
        )
          throw Error()
        if (!controller.signal.aborted) set({ phase: 'online', facts, slot: status.slot ?? undefined })
      } catch {
        if (!controller.signal.aborted) set({ phase: 'offline' })
      } finally {
        loading = false
      }
    }
    void load()
    const t = setInterval(load, 15000)
    document.addEventListener('visibilitychange', load)
    return () => {
      controller.abort()
      clearInterval(t)
      document.removeEventListener('visibilitychange', load)
    }
  }, [revision, enabled])
  return {
    ...state,
    retry: () => {
      set({ phase: 'checking' })
      retry((n) => n + 1)
    },
  }
}
export type Network = ReturnType<typeof useNetwork>
