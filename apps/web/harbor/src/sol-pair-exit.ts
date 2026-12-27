// Shared by Harbor and its offline example. No wallet or transport imports.
export const liquidityRisk =
  'One provider can remove all pool liquidity at any time, even during a pause. A full withdrawal closes trading. Withdrawals pay a share of current reserves, which change with trades. Receiving native SOL on Solana requires a separate burn and release.'
export function exitBps(text: string) {
  if (typeof text !== 'string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(text))
    throw Error('Enter 0.01 to 100 percent, with up to two decimal places.')
  const [n, f = ''] = text.split('.')
  const raw = BigInt(n! + f.padEnd(2, '0'))
  if (raw < 1n || raw > 10000n) throw Error('Withdrawal must be between 0.01% and 100%.')
  return String(raw)
}
export const percent = (raw: string) => String(Number(raw) / 100) + '%'
