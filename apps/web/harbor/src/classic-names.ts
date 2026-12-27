import { PublicKey } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { CLASSIC_GENESIS, publicKey } from '../../../../packages/chain/src/classic-market'

// Classic mainnet only. Never obtain program IDs or destinations from a naming website.
const registry = new PublicKey('AJoKQP2jGPesgqnf8expatx7LYa8WhDqjNUtUBTsFfoF')
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const [programData] = PublicKey.findProgramAddressSync([registry.toBuffer()], loader)
const deployed = 234796
const imageHash = '84b171340819a756170eabcc275c43fd0a8e6a0cbc7c7b78ea9d021a7a023261'

export type Resolution = { name: string; address: string; owner: string; revision: string; slot: number }
type Recipient = { kind: 'name'; name: string } | { kind: 'address'; address: string } | { kind: 'invalid' }

export function parseRecipient(raw: string): Recipient {
  const value = raw.trim()
  if (!value.includes('.')) return { kind: 'address', address: value }
  // Validate ASCII before folding case. Base58 addresses always keep their case.
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,30}[A-Za-z0-9])?\.[Ss][Oo][Ll][Cc]$/.test(value))
    return { kind: 'invalid' }
  return { kind: 'name', name: value.toLowerCase() }
}

const unavailable = 'Could not verify the .solc registry. Try again or enter a wallet address.'
export class NameError extends Error {
  constructor(
    message = unavailable,
    readonly retryable = false,
  ) {
    super(message)
  }
}

async function rpc(method: string, params: unknown[], signal: AbortSignal) {
  const id = crypto.getRandomValues(new Uint32Array(1))[0]
  const res = await fetch('/rpc', {
    method: 'POST',
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  if (!res.ok) throw new NameError(unavailable, true)
  const payload = await res.json()
  if (payload?.id !== id || payload.jsonrpc !== '2.0' || payload.error || payload.result == null)
    throw new NameError(unavailable, true)
  return payload.result
}

function account(raw: unknown, owner: PublicKey, executable: boolean, size: number) {
  const a = raw as { owner: string; executable: boolean; space: number; data: unknown }
  if (
    a?.owner !== owner.toBase58() ||
    a.executable !== executable ||
    a.space !== size ||
    !Array.isArray(a.data) ||
    a.data.length !== 2 ||
    a.data[1] !== 'base64' ||
    typeof a.data[0] !== 'string' ||
    a.data[0].length !== Math.ceil(size / 3) * 4
  )
    throw new NameError()
  const bytes = Buffer.from(a.data[0], 'base64')
  if (bytes.length !== size || bytes.toString('base64') !== a.data[0]) throw new NameError()
  return bytes
}

function u64(buf: Buffer, offset: number) {
  return new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getBigUint64(offset, true)
}

async function verifyProgram(executable: unknown, metadata: unknown) {
  const program = account(executable, loader, true, 36)
  if (program.readUInt32LE(0) !== 2 || !program.subarray(4).equals(programData.toBuffer()))
    throw new NameError()
  // Loader v3 ProgramData is a 45-byte header followed by the deployed image.
  // Only Option::None at offset 12 is immutable. A multisig or disabled UI is insufficient.
  const data = account(metadata, loader, false, 15733)
  if (data.readUInt32LE(0) !== 3) throw new NameError()
  if (data[12] === 1)
    throw new NameError(
      'The .solc registry can still be upgraded. Ask the recipient for their wallet address.',
    )
  if (data[12] !== 0 || u64(data, 4) !== BigInt(deployed)) throw new NameError()
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(data.subarray(45)))
  if (Buffer.from(hash).toString('hex') !== imageHash)
    throw new NameError('The .solc program changed. Use a wallet address.')
}

export async function lookupName(
  name: string,
  previous?: Resolution,
  signal?: AbortSignal,
): Promise<Resolution> {
  const parsed = parseRecipient(name)
  if (parsed.kind !== 'name' || parsed.name !== name) throw new NameError('Enter a valid .solc name.')
  const [record] = PublicKey.findProgramAddressSync(
    [Buffer.from('name'), Buffer.from(name.slice(0, -5))],
    registry,
  )
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timer = setTimeout(cancel, 9000)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) throw new NameError()
    if ((await rpc('getGenesisHash', [], controller.signal)) !== CLASSIC_GENESIS)
      throw new NameError('Cannot verify Classic mainnet. Use a wallet address.')
    // One finalized bank for the code, its upgrade authority, and the receiving record.
    const { context, value } = await rpc(
      'getMultipleAccounts',
      [
        [registry, programData, record].map((key) => key.toBase58()),
        { encoding: 'base64', commitment: 'finalized' },
      ],
      controller.signal,
    )
    if (
      !Number.isSafeInteger(context?.slot) ||
      context.slot < Math.max(deployed, previous?.slot ?? 0) ||
      !Array.isArray(value) ||
      value.length !== 3
    )
      throw new NameError()
    await verifyProgram(value[0], value[1])
    if (value[2] === null) throw new NameError('No record found for this .solc name.')
    const data = account(value[2], registry, false, 72)
    const owner = new PublicKey(data.subarray(0, 32)).toBase58()
    const address = new PublicKey(data.subarray(32, 64)).toBase58()
    const revision = u64(data, 64).toString()
    publicKey(owner)
    publicKey(address)
    if (
      previous &&
      (previous.name !== name ||
        previous.owner !== owner ||
        previous.address !== address ||
        previous.revision !== revision)
    )
      throw new NameError('The .solc record changed. Check the recipient again.', true)
    if (controller.signal.aborted) throw new NameError(unavailable, true)
    return { name, address, owner, revision, slot: context.slot }
  } catch (e) {
    if (e instanceof NameError) throw e
    throw new NameError(unavailable, true)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}
