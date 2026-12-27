import { creditMessage } from './credits'
import { GENESIS } from './classic-display'
export const EXPECTED_GENESIS = GENESIS
export const shortAddress = (s: string) => s.slice(0, 6) + '…' + s.slice(-5)
export function assetPath(value: string) {
  return /^https:\/\/solanaclassic\.io\/uploaded-assets\/assets\/[a-f0-9]{64}\/(?:metadata\.json|image\.png)$/.test(
    value,
  )
    ? new URL(value).pathname
    : null
}
export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/_network' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  })
  const data = await res.json().catch(() => {
    throw new Error('The devnet did not respond. Please try again.')
  })
  if (!res.ok) throw new Error(creditMessage(data.error?.message || 'Devnet request failed.'))
  return data
}
export async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const reply = await api<{ result: T; error?: { message: string } }>('/api/rpc', {
    jsonrpc: '2.0',
    id: crypto.randomUUID(),
    method,
    params,
  })
  if (reply.error) throw new Error(reply.error.message)
  return reply.result
}

const retired = new Set([
  '1b4531e43374e5d9d72a2716dafd009bf60eb2fa2b2c1439ff4ac9352abdd135',
  '3c0373e3523f0b9615f693af59539fe375bd403ab3afca7246f0ba17fdb40db3',
])
export async function listedMint(mint?: string) {
  if (!mint) return true
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(mint)))
  return !retired.has(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''))
}
