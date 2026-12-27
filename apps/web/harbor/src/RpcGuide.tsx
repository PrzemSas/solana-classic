import { solMint } from '../../../../packages/chain/src/sol-pair'
import { CLASSIC_GENESIS } from '../../../../packages/chain/src/classic-market'
import { Copy } from './ui'
import { publicRpc, rpcCurl } from './rpc-config'

const pumpRegister = `const response = await fetch("https://solanaclassic.io/api/pump", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ mint, signature })
})
const result = await response.json()
if (response.status === 200 && result.listed) {
  console.log(result.marketUrl)
}`

const starter = `async function read(method, params = []) {
  const response = await fetch('${publicRpc}', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw Error('RPC request failed with HTTP ' + response.status)
  const reply = await response.json()
  if (reply.error || reply.id !== 1 || !('result' in reply)) throw Error(reply.error?.message || 'Invalid RPC response')
  return reply.result
}
if (await read('getGenesisHash') !== '${CLASSIC_GENESIS}') throw Error('Unexpected network')
const [action, signature] = process.argv.slice(2)
if (!action) console.log('Finalized slot', await read('getSlot', [{ commitment: 'finalized' }]))
else if (action === 'status' && signature) console.log(await read('getSignatureStatuses', [[signature]]))
else throw Error('Run node classic.mjs or node classic.mjs status SIGNATURE')
`

function saveStarter() {
  const url = URL.createObjectURL(new Blob([starter], {type:'text/javascript'}))
  const a = document.createElement('a')
  a.href = url
  a.download = 'classic.mjs'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export default function RpcGuide() {
  return <section id="rpc">
    <small>Classic mainnet</small>
    <h2>Public RPC for bots</h2>
    <p>Use HTTP POST with a single JSON-RPC 2.0 request. No API key is required. Verify the genesis hash before using real funds.</p>
    <div className="kit-code">
      <div><strong>{publicRpc}</strong><Copy value={rpcCurl} label="Copy curl" /></div>
      <pre>{rpcCurl}</pre>
    </div>
    {[
      ['Expected genesis', CLASSIC_GENESIS],
      ['Backed SOL mint', solMint.toBase58()]
    ].map(([label,value])=><div className="guide-id" key={label}>
      <strong>{label}</strong><Copy label="Copy" value={value!}/><code>{value}</code>
    </div>)}
    <h3>Call a program</h3>
    <p>Use <code>getFeeForMessage</code> and <code>simulateTransaction</code> before signing.
      Send a signed transaction with <code>sendTransaction</code>. Ordinary deployed programs
      need no registration. The signer pays fees in native SOLC.</p>
    <p>Use a fresh Classic blockhash and a legacy or v0 transaction with static account keys.
      Use base64, <code>preflightCommitment</code> set to <code>finalized</code> and
      {' '}<code>maxRetries</code> from 0 to 2. Keep preflight enabled. Address lookup tables,
      protected accounts and administrative operations are restricted.</p>
    <p>If the result is unclear, check the original signature with <code>getSignatureStatuses</code>
      {' '}before trying again. Check up to eight signatures at a time. A null result is inconclusive.</p>
    <h3 id="pump-launchers">List a Pump.fun launch on Classic</h3>
    <p>Use Pump.fun on Solana mainnet with SOLC as the quote token. The launcher can call
      <code> create_v2</code> directly or through its own program. Use this exact SOLC mint.</p>
    <div className="guide-id">
      <strong>Quote mint on Solana</strong>
      <Copy label="Copy SOLC mint" value="9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC" />
      <code>9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC</code>
    </div>
    <h3>Register immediately</h3>
    <p>After submitting the launch, send the new Solana token mint and the public transaction signature
      of the Pump.fun creation. Both values are base58 strings. No API key, wallet signature or listing
      fee is required. Never send a private key or a signed transaction.</p>
    <div className="kit-code">
      <div><strong>POST /api/pump</strong><Copy label="Copy JavaScript" value={pumpRegister} /></div>
      <pre>{pumpRegister}</pre>
    </div>
    <ul className="rpc-methods">
      <li><b>200 listed</b> · Open <code>marketUrl</code>. Repeating a successful request returns the same market.</li>
      <li><b>202 pending</b> · Retry the same POST after 3 seconds while Solana finalizes the launch.
        Stop after a minute and check the transaction. Never resend the launch itself.</li>
      <li><b>422 invalid</b> · Check the creation signature, mint and SOLC quote. A SOL-quoted launch does not qualify.</li>
      <li><b>429 or 503</b> · Wait at least 60 seconds before trying again.</li>
    </ul>
    <p>Registration checks the finalized creation and pool immediately. The directory refreshes separately.
      Automatic discovery also checks eligible launches roughly every two minutes if the launcher skips this call.</p>
    <p>Replace <code>{'{mint}'}</code> with the token’s new Solana mint.</p>
    {[
      ['View on Classic', 'https://solanaclassic.io/markets?pump={mint}'],
      ['Check listing · GET', 'https://solanaclassic.io/api/pump?mint={mint}'],
    ].map(([label, url]) => <div className="kit-code" key={label}>
      <div><strong>{label}</strong><Copy label="Copy template" value={url!} /></div>
      <pre>{url}</pre>
    </div>)}
    <p>GET returns <code>listed</code> and the market URL when available. A 503 means the status is unknown.
      Launchers can call both endpoints from a browser.</p>
    <p>Use standard Pump.fun Token-2022 metadata with a name, symbol and IPFS JSON URI. For a preview,
      include a description and an IPFS image in PNG, JPEG or WebP up to 1.5 MB and 4,096 pixels per side.
      Prefer <code>ipfs://</code> followed by the content ID. Append <code>&amp;metadata=1</code> to the
      status request for optional metadata. Artwork may take longer to load.</p>
    <p>Trading for these launches stays on Pump.fun or PumpSwap. Opening a native Classic pool requires
      separate escrow approval and liquidity. <a href="/list">Check a mint</a>.</p>
    <h3>Read the market</h3>
    <p>Use the <a href="/api/arbitrage?size=1000">quotes API</a> to compare verified markets on
      Classic and Solana. Check <code>expiresAt</code> in Unix milliseconds before using a quote.</p>
    <p>Native SOLC on Classic and backed SOL both use nine decimals. SOLC on Solana uses six.
      Use <a href="/bridge?asset=sol">Withdraw SOL</a> to redeem backed SOL on Solana.</p>
    <h3>Node.js quickstart</h3>
    <p>Run the starter with Node 20 or later to check the genesis hash and read the latest finalized slot.
      Pass a public transaction signature to check its status. A null status does not confirm failure.</p>
    <div className="kit-code">
      <div><button className="text" onClick={saveStarter}>Download classic.mjs</button>
      <Copy value={starter} label="Copy starter" /></div>
      <pre>{'node classic.mjs\nnode classic.mjs status SIGNATURE'}</pre>
    </div>
    <details className="kit-extra"><summary>View starter source</summary><pre>{starter}</pre></details>
    <h3>Supported read methods</h3>
    <p>Use finalized commitment, base64 accounts and positional parameters. The gateway accepts one request up to 16 KiB.
      Batches, account scans and WebSocket subscriptions are unavailable. Some addresses and signatures are filtered.</p>
    <ul className="rpc-methods">
      <li>getHealth, getGenesisHash, getSlot, getBlockHeight, getLatestBlockhash, isBlockhashValid</li>
      <li>getBalance, getAccountInfo, getMultipleAccounts (16 maximum), getMinimumBalanceForRentExemption, getTokenAccountBalance, getTokenSupply</li>
      <li>getSignatureStatuses (8 maximum), getSignaturesForAddress (set limit to 1–8), getTransaction</li>
    </ul>
    <h3>Request limits</h3>
    <p>Each IP gets 8 weighted units per second with a burst of 16. Heavy methods cost 2–4 units.
      The gateway shares 32 units per second across clients.
      {' '}On HTTP 429, respect <code>Retry-After</code> and back off reads with jitter.</p>
  </section>
}
