// Classic mainnet · Node.js 20+ · @solana/web3.js 1.x
// Run without arguments for a read-only reserve check. No keys are loaded.
import { pathToFileURL } from 'node:url'
import { Buffer } from 'node:buffer'
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'

const endpoint = 'https://solanaclassic.io/rpc'
const rpc = new Connection(endpoint, {
  commitment: 'finalized', disableRetryOnRateLimit: true,
  fetch: (url, init) => fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
})
export const genesis = 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd'
export const program = new PublicKey('G6eSSkKxZmxuxRweMbGnSc77QfyzNmr8ZQyDeELSV2kB')
export const registry = new PublicKey('C531HHbEP9tq3QS35uRuceanPfPe2qh9DV9Wk5drGnqQ')
export const mint = PublicKey.findProgramAddressSync([Buffer.from('sol-mint'), registry.toBuffer()], program)[0]
export const pool = new PublicKey('HxUW7XH54HrJkCNjd296b2rHeuWMTS24opV9qo9uxv5W')
export const vault = new PublicKey('GLnfQ5N411eReeD5HPw9GcM2tBFJ5LqUfRjzP7kFfdST')
export const token = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')

async function checkChain() {
  if (await rpc.getGenesisHash() !== genesis) throw Error('Unexpected network')
}
export async function reserves() {
  await checkChain()
  const { value, context } = await rpc.getAccountInfoAndContext(pool, 'finalized')
  const d = value?.data
  if (!value?.owner.equals(program) || d.length !== 112 ||
      d.toString('ascii', 0, 8) !== 'SCSOLAM2' || !d.subarray(8, 40).equals(mint.toBuffer()))
    throw Error('Unknown Classic pool')
  const native = d.readBigUInt64LE(88), tokens = d.readBigUInt64LE(96)
  if (!native || !tokens) throw Error('Pool closed')
  return { slot: context.slot, native, tokens }
}

export async function poll(signature) {
  await checkChain()
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setTimeout(resolve, 2000))
    const { value: [status] } = await rpc.getSignatureStatuses([signature])
    if (status?.confirmationStatus === 'finalized') {
      if (status.err !== null) throw Error('Finalized with an error. Check ' + signature)
      return { signature, slot: status.slot }
    }
  }
  throw Error('Status unknown. Check this signature before any retry: ' + signature)
}

// SIMULATION
export function holding(trader) {
  return PublicKey.findProgramAddressSync([Buffer.from('holding'), mint.toBuffer(), trader.toBuffer()], program)[0]
}
export function quote(side, native, tokens, amount, slippageBps=50) {
  if (!['buy','sell'].includes(side) || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 100)
    throw Error('Use buy or sell and 0–100 bps.')
  if (![amount,native,tokens].every(x => typeof x === 'bigint' && x > 0n && x < (1n<<64n)))
    throw Error('Provide raw positive 9-decimal integer amounts using BigInt.')
  const [x,y] = side === 'buy' ? [native,tokens] : [tokens,native]
  if (x + amount >= 1n<<64n) throw Error('Reserve overflow.')
  const fee = (amount + 99n) / 100n
  const net = amount - fee
  const output = net * y / (x + net)
  const minimum = output * BigInt(10000-slippageBps) / 10000n
  if (!minimum) throw Error('Trade is too small.')
  return {fee, output, minimum}
}
export function buildTrade({trader,side,amount,minimum,deadline,blockhash}) {
  if (!['buy','sell'].includes(side) || !PublicKey.isOnCurve(trader.toBytes()) || trader.equals(PublicKey.default))
    throw Error('Provide the trader public key and buy or sell.')
  const data = Buffer.alloc(25)
  data[0] = side === 'buy' ? 5 : 6
  for (const [i,n] of [amount,minimum,deadline].entries()) {
    if (typeof n !== 'bigint' || n <= 0n) throw Error('Use positive raw BigInt values.')
    data.writeBigUInt64LE(n,1+i*8)
  }
  const keys = [trader,registry,pool,mint,vault,holding(trader),token,SystemProgram.programId]
    .map((pubkey,i)=>({pubkey,isSigner:i===0,isWritable:[0,2,4,5].includes(i)}))
  return new Transaction({feePayer:trader,recentBlockhash:blockhash})
    .add(new TransactionInstruction({keys,programId:program,data}))
}
export function unsignedBase64(tx) {
  return tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64')
}

// Both assets use 9 decimals. Buy pays SOLC and sell pays backed SOL.
export async function prepare(traderAddress, side, rawInput) {
  const trader = new PublicKey(traderAddress)
  const amount = BigInt(rawInput)
  const { native, tokens, slot } = await reserves()
  const { fee, output, minimum } = quote(side, native, tokens, amount)
  const deadline = BigInt(slot) + 120n
  const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash({commitment:'finalized'})
  const tx = buildTrade({trader, side, amount, minimum, deadline, blockhash})
  const unsigned = unsignedBase64(tx)
  const r = await fetch(endpoint, { method: 'POST', redirect: 'error',
    headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({jsonrpc:'2.0',id:1,method:'simulateTransaction',
      params:[unsigned,{encoding:'base64', commitment:'finalized', sigVerify:false}]}) })
  if (!r.ok) throw Error('Simulation HTTP ' + r.status)
  const reply = await r.json()
  if (reply.id !== 1 || reply.error || reply.result?.value?.err !== null)
    throw Error('Simulation failed. Review fresh reserves and fees.')
  return Object.freeze({unsigned, trader: String(trader), side, amount, fee, output,
    minimum, deadline, lastValidBlockHeight})
}

// SUBMISSION
function signatureText(bytes) {
  if (bytes.length !== 64) throw Error('Missing signature.')
  let n = 0n,
    s = ''
  for (const byte of bytes) n = n * 256n + BigInt(byte)
  while (n) {
    s = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + s
    n /= 58n
  }
  for (const byte of bytes) {
    if (byte) break
    s = '1' + s
  }
  return s
}

// Optional. Call only after reviewing the returned quote and signing the exact
// unsigned bytes externally. Pass a serialized, signed legacy transaction.
export async function submitSigned(reviewed, signedBytes) {
  const expected = Transaction.from(Buffer.from(reviewed.unsigned, 'base64'))
  const tx = Transaction.from(signedBytes)
  if (!tx.signature || !tx.verifySignatures() ||
      !tx.serializeMessage().equals(expected.serializeMessage()))
    throw Error('Signed message does not match review')
  await checkChain()
  if (await rpc.getBlockHeight('finalized') > reviewed.lastValidBlockHeight ||
      BigInt(await rpc.getSlot('finalized')) > reviewed.deadline)
    throw Error('Expired. Prepare a new quote.')
  const signature = signatureText(tx.signature)
  console.log('Keep this signature', signature)
  const returned = await rpc.sendRawTransaction(tx.serialize(), {
    skipPreflight:false, preflightCommitment:'finalized', maxRetries:0
  })
  if (returned !== signature) throw Error('Check original signature ' + signature)
  return poll(signature)
}

// CLI
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, value, address] = process.argv.slice(2)
  if (!action) console.log(await reserves())
  else if (action === 'status' && value) console.log(await poll(value))
  else if (['buy','sell'].includes(action) && address && /^[1-9]\d*$/.test(value))
    console.log(await prepare(address, action, value))
  else throw Error('Expected status SIGNATURE or buy|sell RAW_UNITS PUBLIC_ADDRESS')
}
