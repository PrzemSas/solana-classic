import { API } from './classic-display'
import { assetPath } from './api'

export const IMAGE_API = API + '/uploaded-assets'
export type GatewayOptions = { apiBase?: '/_network'; origin?: string }
export function gatewayBase(options: GatewayOptions = {}) {
  const origin = new URL(options.origin ?? globalThis.location.origin)
  if (
    origin.origin !== globalThis.location.origin ||
    (origin.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(origin.hostname))
  ) {
    throw new Error('The wallet requires a secure connection to this site.')
  }
  return origin.origin + '/_network'
}
export function immutableAsset(value: string, gateway = gatewayBase()) {
  const path = assetPath(value)
  if (!path || gateway !== gatewayBase()) throw new Error('Unrecognized Classic artwork.')
  return globalThis.location.origin + path
}
