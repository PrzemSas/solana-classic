// The API runs without npm dependencies. Operators pin quote assets on
// the server. A missing setting must never match absent provider data.
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const solc = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'

function configured(address) {
  if (typeof address !== 'string' || address === solc || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return
  let n = 0n
  for (const c of address) n = n * 58n + BigInt(alphabet.indexOf(c))
  const bytes = address.match(/^1*/)[0].length + Math.ceil(n.toString(2).length / 8)
  if (n > 0n && bytes === 32) return address
}

const wrapped = configured(process.env.CLASSIC_WRAPPED_SOL_MINT)
const stable = configured(process.env.CLASSIC_USD_QUOTE_MINT)

export const isWrappedSol = address => !!wrapped && address === wrapped
export const isQuoteMint = address => isWrappedSol(address) || (!!stable && address === stable)
