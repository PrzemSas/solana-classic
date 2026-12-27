import kit from './operator-kit.json'

export type Vote = { slot: number; root: number; lockouts: number[]; signature: string; blockTime: number }
export type Sample = { head: number; votes: [Vote | null, Vote | null] }
type Row = { slot: number; signature: string; blockTime?: number | null }

// These are the two managed mainnet identities, in validator number order.
const voters = [kit.validatorIdentity, '9GGULuRykqU6kGGojHakZMu5RBbRu91QhdUDm35sRH14']
const voteProgram = 'Vote111111111111111111111111111111111111111'
const object = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x)
const slot = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const fresh = (x: unknown): x is number => slot(x) && Math.abs(Date.now() / 1000 - x) < 120

function signatureBytes(signature: string) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = 0n
  for (const char of signature) n = n * 58n + BigInt(alphabet.indexOf(char))
  return (signature.match(/^1*/)?.[0].length ?? 0) + (n === 0n ? 0 : Math.ceil(n.toString(2).length / 8))
}

function candidates(data: unknown) {
  if (!object(data) || data.genesis !== kit.genesis || !slot(data.finalizedSlot) || !data.finalizedSlot ||
      !Array.isArray(data.entries) || data.entries.length > 120) throw Error('Invalid Classic feed')
  const head = data.finalizedSlot
  const rows: Row[] = []
  const seen = new Set<string>()
  // The feed samples at most six blocks from the last 13 slots, 20 rows per block.
  for (const e of data.entries) {
    if (!object(e) || e.kind !== 'Vote' || e.status !== 'Finalized' || !slot(e.slot) ||
        e.slot > head || head - e.slot > 12 || (e.blockTime != null && !fresh(e.blockTime)) ||
        typeof e.signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(e.signature) ||
        seen.has(e.signature) || signatureBytes(e.signature) !== 64) continue
    seen.add(e.signature)
    rows.push({ slot: e.slot, signature: e.signature, blockTime: e.blockTime })
  }
  return { head, rows: rows.sort((a, b) => b.slot - a.slot).slice(0, 4) }
}

function recordVote(votes: Sample['votes'], row: Row, tx: unknown) {
  if (!object(tx) || tx.genesis !== kit.genesis || tx.kind !== 'Vote' || tx.status !== 'Finalized' ||
      tx.slot !== row.slot || tx.signature !== row.signature || !fresh(tx.blockTime) ||
      (row.blockTime != null && tx.blockTime !== row.blockTime) || typeof tx.payer !== 'string' ||
      !Array.isArray(tx.programs) || !tx.programs.includes(voteProgram) || !object(tx.tower)) return
  const index = voters.indexOf(tx.payer)
  if (index < 0 || votes[index]) return
  const { root, lockouts } = tx.tower
  if (!slot(root) || !Array.isArray(lockouts) || !lockouts.length || lockouts.length > 31) return
  const history: number[] = []
  let previous = root
  for (const entry of lockouts) {
    if (!object(entry) || !slot(entry.slot) || entry.slot <= previous || entry.slot >= row.slot) return
    previous = entry.slot
    history.push(previous)
  }
  votes[index] = { slot: row.slot, root, lockouts: history, signature: row.signature, blockTime: tx.blockTime }
}

export async function sampleVotes(signal: AbortSignal): Promise<Sample> {
  signal.throwIfAborted()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(16000)])
  async function read(signature?: string): Promise<unknown> {
    const res = await fetch(signature ? '/api/markets/transaction' : '/api/markets/feed', {
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([deadline, AbortSignal.timeout(signature ? 5000 : 10000)]),
      ...(signature && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signature }),
      }),
    })
    if (res.status !== 200) throw Error('Classic sample unavailable')
    return res.json()
  }
  const { head, rows } = candidates(await read())
  const votes: Sample['votes'] = [null, null]
  for (const row of rows) {
    if (deadline.aborted || (votes[0] && votes[1])) break
    try {
      recordVote(votes, row, await read(row.signature))
    } catch {
      // A missing receipt does not invalidate the other validator's evidence.
      signal.throwIfAborted()
    }
  }
  signal.throwIfAborted()
  for (const index of [0, 1]) if (!fresh(votes[index]?.blockTime)) votes[index] = null
  return { head, votes }
}
