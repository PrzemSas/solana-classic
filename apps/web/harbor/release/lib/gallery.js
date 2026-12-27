import { createHash } from 'node:crypto'
export const site = 'https://solanaclassic.io'
export const genesis = 'EfFtrmDTq2LdJtSsdSvscVYUoPguEbaz8y8Nz8Fwh7xf'
export const token = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const key = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const signature = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/
export const hash = /^[a-f0-9]{64}$/
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export function urls(h) {
  const base = site + '/uploaded-assets/assets/' + h + '/'
  return { uri: base + 'metadata.json', image: base + 'image.png' }
}
export function problem(status, message) {
  throw Object.assign(new Error(message), { status, publicMessage: message })
}
const parsed = { encoding: 'jsonParsed', commitment: 'finalized' }
// Require an immutable Token-2022 mint, this site's exact URI, and a content hash
// binding the PNG to the network, public mint and on-chain metadata.
export async function asset(mint, request) {
  if (!key.test(mint)) return null
  const account = (await request.rpc('getAccountInfo', [mint, parsed])).value
  if (account?.owner !== token || account.data?.parsed?.type !== 'mint') return null
  const info = account.data.parsed.info
  const extension = (type) => info.extensions?.find((item) => item.extension === type)?.state
  const pointer = extension('metadataPointer'),
    data = extension('tokenMetadata')
  if (
    !info.isInitialized ||
    info.mintAuthority !== null ||
    info.freezeAuthority !== null ||
    pointer?.metadataAddress !== mint ||
    pointer.authority !== null ||
    data?.mint !== mint ||
    data.updateAuthority !== null ||
    typeof data.uri !== 'string'
  )
    return null
  const kind =
    info.decimals === 0 && info.supply === '1'
      ? 'nft'
      : info.decimals === 6 && info.supply === '1000000000000'
        ? 'meme'
        : null
  const contentHash = data.uri.split('/').at(-2)
  if (!kind || !hash.test(contentHash) || data.uri !== urls(contentHash).uri) return null
  const base = { mint, kind, name: data.name, symbol: data.symbol, presetId: 0 }
  const [metadata, image] = await Promise.all([
    request.file(contentHash, 'metadata.json'),
    request.file(contentHash, 'image.png'),
  ])
  if (
    metadata.name !== base.name ||
    metadata.symbol !== base.symbol ||
    metadata.image !== urls(contentHash).image ||
    digest(JSON.stringify({ version: 1, genesis, ...base, imageHash: digest(image) })) !== contentHash
  )
    return null
  return { ...base, contentHash, ...urls(contentHash) }
}
export async function issuance(id, request, match) {
  if (!signature.test(id)) return null
  const tx = await request.rpc('getTransaction', [id, { ...parsed, maxSupportedTransactionVersion: 0 }])
  if (!tx || tx.meta?.err !== null || tx.transaction?.signatures?.[0] !== id) return null
  for (const ix of tx.transaction.message.instructions) {
    const info = ix.parsed?.info
    if (ix.programId !== token || !info?.mint || !['mintTo', 'mintToChecked'].includes(ix.parsed.type)) continue
    if (match && match.mint !== info.mint) continue
    const doc = await asset(info.mint, request)
    if (!doc || (match && match.contentHash !== doc.contentHash)) continue
    const amount = ix.parsed.type === 'mintTo' ? info.amount : info.tokenAmount?.amount
    if (amount !== (doc.kind === 'nft' ? '1' : '1000000000000')) continue
    return {
      ...doc,
      issuanceSignature: id,
      verifiedAt: new Date().toISOString(),
      blockTime: tx.blockTime ?? null,
    }
  }
  return null
}
export async function lookup(mint, request) {
  const doc = await asset(mint, request)
  if (!doc) problem(404, 'No listed asset for this address.')
  if (doc.kind === 'meme') return doc
  const holdings = await request.rpc('getTokenLargestAccounts', [mint, { commitment: 'finalized' }])
  const holder = holdings.value.find((row) => row.amount === '1')
  if (!holder) problem(409, 'The owner could not be verified.')
  const acct = (await request.rpc('getAccountInfo', [holder.address, parsed])).value
  const info = acct?.data?.parsed?.info
  if (
    acct?.owner !== token ||
    info?.mint !== mint ||
    info?.tokenAmount?.amount !== '1' ||
    !key.test(info?.owner)
  )
    problem(409, 'The owner could not be verified.')
  return { ...doc, currentOwner: info.owner, ownershipState: 'held' }
}
export async function recent(query, request) {
  const limit = Number(query.get('limit') ?? 12)
  const cursor = query.get('cursor')
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor && !signature.test(cursor)))
    problem(400, 'Invalid gallery page.')
  const response = await request.json(
    'api/address-transactions?address=' + token + (cursor ? '&before=' + cursor : ''),
  )
  if (response.genesis !== genesis || !Array.isArray(response.entries))
    problem(503, 'Could not verify devnet history.')
  const page = response.entries.slice(0, Math.min(limit, 8))
  const entries = []
  for (let i = 0; i < page.length; i += 4) {
    const group = page
      .slice(i, i + 4)
      .filter((row) => row.status === 'Finalized' && signature.test(row.signature))
    const docs = await Promise.all(group.map((row) => issuance(row.signature, request)))
    for (const doc of docs) if (doc && !entries.some((item) => item.mint === doc.mint)) entries.push(doc)
  }
  const nextCursor =
    response.entries.length > page.length || response.nextCursor ? page.at(-1)?.signature : null
  return { entries, nextCursor: nextCursor ?? null }
}
