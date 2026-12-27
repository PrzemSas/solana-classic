import { PublicKey } from '@solana/web3.js'
export function parseMint(input: string) {
  let id = input.trim()
  if (id.length > 512 || /[\\\s]/.test(id)) return ''
  const match =
    /^(?:https:\/\/)?(?:www\.)?pump\.fun\/coin\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?(?:[?#].*)?$/i.exec(id)
  if (match) id = match[1]!
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)) return ''
  try {
    const key = new PublicKey(id)
    return key.toString() === id && !key.equals(PublicKey.default) ? id : ''
  } catch {
    return ''
  }
}
