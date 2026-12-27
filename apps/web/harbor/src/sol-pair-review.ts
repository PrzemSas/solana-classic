import { exitBps, percent } from './sol-pair-exit'
import { solSeed, solTrade, solExitQuote } from '../../../../packages/chain/src/sol-pair'

// Synthetic, independent scenarios. This review module has no RPC or signing adapter.
const unit = 1_000_000_000n
export const example = {
  solcRaw6: 2_000_000n * 1_000_000n,
  solLamports: 20n * unit,
  classicNative: 500_000n * unit,
  classicTokens: 5n * unit,
  walletNative: 100_000n * unit,
  walletTokens: 2n * unit,
  setAside: 10_000_000n,
}

export const actions = {
  seed: 'Open pool',
  withdraw: 'Withdraw liquidity',
  buy: 'Sell SOLC',
  sell: 'Buy SOLC',
  return: 'Return SOL',
}
export type Action = keyof typeof actions
export type Draft = { action: Action; value: string; bps: number }
export type Receipt = Draft & { created: number }
export const previewKey = 'classic.preview.sol-pair.v1'
export const lifetime = 45_000

export function decimal(n: bigint) {
  const fraction = (n % unit).toString().padStart(9, '0').replace(/0+$/, '')
  return (n / unit).toLocaleString('en-US') + (fraction ? '.' + fraction : '')
}

export function raw(value: string) {
  if (typeof value !== 'string' || !/^\d{1,11}(?:\.\d{1,9})?$/.test(value))
    throw Error('Enter a positive amount with up to nine decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const amount = BigInt(whole!) * unit + BigInt(fraction.padEnd(9, '0'))
  if (!amount || amount > 0xffffffffffffffffn) throw Error('Amount is outside the supported range.')
  return amount
}

export function review({ action, value, bps }: Draft) {
  if (typeof action !== 'string' || !Object.hasOwn(actions, action) || ![50, 100].includes(bps))
    throw Error('Choose an action and slippage limit.')
  if (action === 'withdraw') {
    const portion = exitBps(value)
    const quote = solExitQuote(example.classicNative, example.classicTokens, BigInt(portion))
    const rows: [string, string][] = [
      ['Reserve share', percent(portion)],
      ['Minimum native SOLC', decimal(quote.nativeOut) + ' SOLC'],
      ['Minimum backed SOL', decimal(quote.tokensOut) + ' SOL'],
      ['Trading after exit', portion === '10000' ? 'Closed' : 'Reduced reserves'],
    ]
    return rows
  }
  const amount = raw(value)
  const nativeIn = action === 'seed' || action === 'buy'
  const { walletNative, walletTokens, setAside, classicNative, classicTokens } = example
  if (nativeIn && amount > walletNative - setAside)
    throw Error('Leave at least 0.01 SOLC in the sample wallet for fees and rent.')
  if (!nativeIn && amount > walletTokens) throw Error('The sample wallet has only 2 SOL on Classic.')
  const input = nativeIn ? 'SOLC' : 'SOL'
  const output = nativeIn ? 'SOL' : 'SOLC'
  const rows: [string, string][] = []
  const show = (n: bigint, symbol: string) => decimal(n) + ' ' + symbol
  if (action === 'seed') {
    if (amount < 100_000_000n) throw Error('The smallest opening deposit is 0.1 SOLC.')
    const tokens = solSeed(amount, example.solcRaw6, example.solLamports)
    if (tokens < 2n || tokens > walletTokens) throw Error('Choose a smaller opening deposit.')
    rows.push(['Native SOLC', show(amount, 'SOLC')], ['SOL on Classic', show(tokens, 'SOL')])
  } else if (action === 'return') {
    rows.push(['Burn on Classic', show(amount, 'SOL')], ['Release on Solana', show(amount, 'SOL')])
  } else {
    let estimate: ReturnType<typeof solTrade>
    try {
      estimate = solTrade(classicNative, classicTokens, amount, nativeIn, bps)
    } catch {
      throw Error('Increase the amount to set a positive minimum.')
    }
    const { received, fee, minimum } = estimate
    const [x, y] = nativeIn ? [classicNative, classicTokens] : [classicTokens, classicNative]
    const shortfall = ((amount * y - received * x) * 10_000n) / (amount * y)
    rows.push(
      ['You pay', show(amount, input)],
      ['Included pool fee', show(fee, input)],
      ['Expected output', show(received, output)],
      ['Below spot, including fee', (Number(shortfall) / 100).toFixed(2) + '%'],
      ['Minimum received', show(minimum, output)],
    )
  }
  return rows
}

export function restore(value: string | null): Receipt | undefined {
  if (value === null) return
  const r = JSON.parse(value)
  if (!Number.isSafeInteger(r?.created) || r.created <= 0) throw Error('Invalid example receipt.')
  const receipt = { action: r.action, value: r.value, bps: r.bps, created: r.created }
  review(receipt)
  return receipt
}

export function pending(reviewed: Receipt, now: number, existing: string | null) {
  if (existing !== null) throw Error('A sample receipt already exists. Reload to check it.')
  if (now < reviewed.created || now >= reviewed.created + lifetime) throw Error('Review expired. Refresh it.')
  review(reviewed)
  const { action, value, bps, created } = reviewed
  return JSON.stringify({ action, value, bps, created })
}
