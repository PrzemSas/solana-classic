import RpcGuide from './RpcGuide'
import { useEffect, useState } from 'react'
import { Copy } from './ui'
import manifest from '../public/bridge-programs.json'
import { request } from './market-client'
import './docs.css'
import kit from './operator-kit.json'
import intake from './operator-intake.json'
import trial from './operator-trial.json'

const sections = [
  ['start', 'First steps'],
  ['wallet', 'Wallet recovery'],
  ['bridge', 'Bridge SOLC'],
  ['withdraw-sol', 'Withdraw SOL'],
  ['markets', 'Launch and trade'],
  ['rpc', 'Public RPC for bots'],
  ['consensus', 'Inspect a vote'],
  ['validators', 'Validator operators'],
  ['programs', 'Network reference'],
  ['devnet', 'Devnet'],
] as const
const addresses = [
  ['SOLC mint on Solana', manifest.solana.mint],
  ['Solana escrow program', manifest.solana.escrowProgram],
  ['Classic bridge program', manifest.classic.bridgeProgram],
  ['Classic launchpad and AMM', manifest.classic.launchpadAmmProgram],
  ['Classic genesis hash', manifest.classic.genesis],
]
export default function Docs() {
  const [vote, setVote] = useState<{ signature: string; slot: number }>()
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
    let alive = true
    void request('feed')
      .then((d) => {
        if (alive && d.genesis === manifest.classic.genesis)
          setVote(
            d.entries.find(
              (e: { kind: string; status: string }) => e.kind === 'Vote' && e.status === 'Finalized',
            ),
          )
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="guide">
      <nav aria-label="Documentation">
        <strong>Classic docs</strong>
        {sections.map(([id, label]) => (
          <a key={id} href={'#' + id}>
            {label}
          </a>
        ))}
      </nav>
      <article>
        <section id="start">
          <small>Solana Classic · Mainnet</small>
          <h1>Getting started</h1>
          <p className="intro">
            Classic is an independent SVM network that keeps Proof of History and validator votes. Your Solana
            address works here. Each network has its own balance.
          </p>
          <ol>
            <li>
              <a href="/wallet">Connect a Solana wallet</a> that supports transaction signing. Keep the same
              account selected on both networks.
            </li>
            <li>
              <a href="/bridge">Bridge SOLC</a> from Solana. Keep SOL on Solana for fees. Wait for the receipt
              to say the transfer is complete.
            </li>
            <li>
              Check your native SOLC balance in <a href="/wallet">Wallet</a>. From there you can send SOLC,{' '}
              <a href="/launchpad">launch a coin</a> or <a href="/markets">trade</a>.
            </li>
          </ol>
          <aside>
            Early access. One operator runs both validators and the bridge relay. Service can stop. The wallet and
            bridge are unaudited. You can <a href="/explorer">inspect the ledger</a> without connecting or
            spending anything.
          </aside>
        </section>
        <section id="wallet">
          <h2>Wallet recovery</h2>
          <p>
            Already use a Solana wallet? Connect it directly. Keep its recovery phrase in that wallet’s own
            backup flow. Some extensions cannot sign for a custom network.
          </p>
          <h3>Create a separate Classic wallet</h3>
          <p>
            Choose <strong>Create Classic wallet</strong>, write down all 12 words in order, confirm the
            requested words and set a password. The browser stores an encrypted backup. The password is required
            to sign. The address stays visible after a refresh.
          </p>
          <p>
            Open <strong>View backup or export key</strong> to reveal your recovery phrase or Base58 private key
            after entering the password. Anyone who gets either can spend your funds. Keep a private offline
            copy. Never send it to anyone.
          </p>
          <h3>Send SOLC on Classic</h3>
          <p>
            In <a href="/wallet">Wallet</a>, choose <strong>Send</strong> and enter a wallet address or a
            .solc name. The wallet detects names automatically. It only accepts a name if the registry’s
            upgrade authority has been permanently removed and its code matches the version the wallet
            recognizes. If the check fails, ask the recipient for their wallet address.
          </p>
          <p>
            A name owner can change the receiving address. Check the full address before signing.
            The wallet checks the record again before and after approval and stops if it changed.
          </p>
          <h3>Restore on a new device</h3>
          <p>
            At solanaclassic.io/wallet choose <strong>Restore from a Classic backup</strong>. Enter the 12 words
            or a Classic private key and compare the address with your original before saving. Restoring a
            private key recovers one account without a phrase. Classic uses the Solana derivation path{' '}
            <code>m/44'/501'/0'/0'</code>.
          </p>
          <p>
            Clearing browser data or using private browsing can remove the local copy. Disconnecting leaves it
            saved. If you lose the password, restore your backup in a fresh browser profile. The operator cannot
            reset your password or recover missing keys.
          </p>
        </section>
        <section id="bridge">
          <h2>Bridge SOLC</h2>
          <p>
            On Solana, the bridge locks SOLC in escrow. After finality, the operator releases the matching
            amount of native SOLC on Classic. Returning SOLC reverses the process. The transfer rate is 1:1
            before network fees. The same address receives funds in both directions.
          </p>
          <p>
            Bridge at least 0.01 SOLC into Classic. Leave 0.005 native SOLC for the return transaction and
            receipt rent. Check <a href="/bridge">current capacity</a> before signing. To use a fresh Classic
            wallet for the inbound transfer, its matching Solana address needs SOLC and SOL first.
          </p>
          <p>
            Three of five signatures authorize a release. One operator controls all five keys. Keep the transfer
            ID and reopen the bridge if the page closes. Wait for the existing receipt before sending again.
          </p>
        </section>
        <section id="withdraw-sol">
          <h2>Withdraw SOL</h2>
          <p>
            Open <a href="/bridge?asset=sol">Withdraw SOL</a> with the wallet holding backed SOL on Classic.
            Enter the amount to return to the same address on Solana. Keep native SOLC for fees and check the
            destination before signing. If you have a pending withdrawal, check its receipt before trying again.
          </p>
        </section>
        <section id="markets">
          <h2>Launch and trade</h2>
          <p>
            The Classic AMM on the <a href="/launchpad">launchpad</a> creates one billion units with six
            decimals, places the entire supply in the pool and revokes the mint authority. The creator receives
            no initial allocation. Launching costs 0.1 SOLC plus rent and network fees.
          </p>
          <dl>
            <div>
              <dt>Opening price</dt>
              <dd>
                The starting SOLC reserve divided by one billion gives the opening price per coin. With the full
                supply in the pool, the starting fully diluted valuation (FDV) equals the SOLC you seed. Shallow
                reserves can cause large price swings.
              </dd>
            </div>
            <div>
              <dt>Direct AMM</dt>
              <dd>
                Classic launches go directly into an AMM. Seed at least 0.1 SOLC. Initial liquidity is
                permanently locked. Creators cannot withdraw it. You can include a public logo with your launch.
                The program records its content ID, while the image stays off chain.
              </dd>
            </div>
          </dl>
          <p>
            Check the live limits in Bridge. When the 100M option appears, you can send up to 20 million
            SOLC per transfer from Solana to Classic. Everyone shares a daily allowance of 100 million SOLC.
            Otherwise, the limit is one million per transfer and 10 million per day. Returns to Solana always
            use the one million and 10 million limits. Daily allowances reset at 00:00 UTC. Available capacity
            also depends on reserves and transfers already in progress.
          </p>
          <p>
            Each part needs a separate wallet approval. Max leaves 0.005 SOLC per part for Classic returns.
            Choose Use current capacity to reduce your batch. Save your receipt IDs and resume in the same
            browser with the same wallet. Older batches keep their original splits. If a part will not fit,
            wait for capacity or stop the unsent parts.
          </p>
          <h3>Pump.fun launches</h3>
          <p>
            Select Pump.fun on Solana and add your logo. Review publishes your artwork and metadata on IPFS via
            Pinata. Your transaction creates one billion tokens on Solana with SOLC as the quote asset. Choose
            your creator fee from 0.30% to 1.00% and your allocation as a percentage of the supply. Zero skips
            the purchase. A positive allocation buys the exact quantity for your wallet in the same transaction.
            Check the SOLC maximum, plus SOL rent and fees, before approving. The site lists finalized launches
            in Markets under On Pump.fun. Trading starts on{' '}
            <a href="https://pump.fun/docs/bonding-curve">Pump’s curve</a> and moves to PumpSwap at graduation.
            Pump fees apply.
          </p>
          <p>
            If you need more SOLC, the launch can buy it on PumpSwap using SOL. Review the swap amount and
            maximum total SOL cost. Allow for temporary wrapped SOL rent, which comes back when the transaction
            closes that account. The swap and creator purchase each have a 0.5% price buffer at quote time. Any
            unused SOLC remains in your wallet. This route needs a wallet that signs version 1 transactions. If
            any step fails, the entire transaction rolls back. A submitted transaction can still cost network
            fees.
          </p>
          <p>
            Open a coin in Markets to see its specific mint, recent trades, chart and swap quote. Check the
            mint, since names and tickers can repeat. Only finalized, funded pools appear as tradable on
            Classic.
          </p>
          <p>
            A creator can include extra SOLC in the launch purchase. It stays with the creator until a separate
            bridge approval. A paired market requires its own verified escrow, a matching Classic mint and a
            creator deposit of both assets. When the route is active, deposits lock the original token on Solana
            and the committee attests to finality before Classic issues the same quantity. Returns burn the
            Classic tokens before release on Solana. The three required signatures currently operate on one
            host. A halt can delay settlement.
          </p>
          <p>
            The opening ratio uses the current Solana market price. Paired Pump.fun pools lock their Classic liquidity. The
            two markets price trades independently. Check price impact and minimum received before signing.
            Moving between networks takes time and the price can change.
          </p>
          <h3>Trade with SOLC on Solana</h3>
          <h3>Request a listing</h3>
          <p>Paste a Solana mint or Pump.fun coin link into <a href="/list">List a coin</a>. The page checks the mint and shows a shareable status. Submitting records the mint, slot and time once. A request gives no bridge permissions. Existing routes require verified escrow and a registered creator to fund the initial pool.</p>
          <h3>Compare two pools</h3>
          <p>
            Open <a href="/arbitrage">Arbitrage</a> to compare funded pairs, select the buying chain and
            adjust the SOLC input. Each swap and bridge transfer needs its own review and signature.
            Quotes expire after 30 seconds. Recheck both outputs before trading.
          </p>
          <p>
            <a href="/api/arbitrage?size=1000" target="_blank" rel="noreferrer">GET /api/arbitrage?size=1000</a> accepts
            a SOLC amount with up to six decimals. Each pair identifies the original and backed mints.
            Routes are keyed by buying chain. A null quote means that size cannot be modeled.
            Check active and expiresAt (Unix milliseconds) before using an estimate.
            Raw coin reserves have six decimals. SOLC reserves use six on Solana and nine on Classic.
            Output, fees and net difference are decimal SOLC. Network fees, rent and latency are excluded.
          </p>
          <p>
            Open a pool in Markets. Choose Solana as your funding source and enter the buy amount. Approve the
            bridge in your wallet and wait for both networks to finalize. Review the updated quote, then sign
            the purchase on Classic. If you cancel the purchase, your bridged SOLC remains on Classic. After
            selling you can return SOLC to Solana from the same page.
          </p>
          <p>
            USD estimates use an active SOLC pair on Solana from DEX Screener. Trades settle in SOLC. The chart
            shows finalized pool reserve changes per token before fees. It covers recent activity only.
          </p>
          <p>
            Use the mint address to identify a coin. Tickers can repeat. Each Classic trade has a 1% trading
            fee. The review shows the minimum output and account rent for a first purchase. If the trade would
            deliver less than the minimum, it fails. Network fees may still apply. Coins can lose their entire
            value.
          </p>
        </section>
        <RpcGuide />
        <section id="consensus">
          <h2>Inspect a vote</h2>
          <p>
            Open a finalized vote in the explorer. Compare the latest slot voted on with the slot that recorded
            the vote. The difference shows how many slots passed before the vote landed. Expand the voting
            history to see the validator’s previous votes and root.
          </p>
          <a className="button" href={vote ? '/explorer/tx/' + vote.signature : '/explorer'}>
            {vote ? 'Inspect vote in slot ' + vote.slot.toLocaleString('en-US') : 'Open mainnet explorer'}
          </a>
          <p>
            Both current validators share one operator. A vote receipt shows how a validator voted.
            Independent replay requires a separate operator to compare finalized blocks.{' '}
            <a href="/roadmap">See the roadmap and compare votes</a>.
          </p>
        </section>
        <section id="validators">
          <small>Classic mainnet · Operator recruitment</small>
          <h2>Validator operators</h2>
          <p className="intro">
            Check your Linux host and observe a finalized vote before applying. No payment, stake or wallet
            connection is required. Peering and voting require separate approval.
          </p>
          <div className="kit-links">
            <a className="button primary" href={'https://solanaclassic.io/validator/' + kit.name} download>
              Download public kit
            </a>
            <a href="/first">Add your name to the first block register</a>
            <a href="https://solanaclassic.io/validator/network.json">Network parameters</a>
            <a href="https://solanaclassic.io/validator/classic-check.py" download>
              Python source
            </a>
          </div>
          <section id="operator-intake" aria-labelledby="operator-intake-title">
            <h3 id="operator-intake-title">Invited operators</h3>
            <p>
              Use this kit if you received a password from the Classic team. It includes the public checker
              and a script that saves your results in one report.
            </p>
            <div className="kit-links">
              <a className="button" href={'https://solanaclassic.io/validator/' + intake.name} download>
                Download encrypted ZIP
              </a>
              <a href={'https://solanaclassic.io/validator/' + intake.name + '.sha256'} download>Download checksum</a>
            </div>
            <div className="guide-id">
              <strong>ZIP SHA-256</strong>
              <Copy value={intake.sha256} label="Copy" description="ZIP SHA-256" />
              <code>{intake.sha256}</code>
            </div>
            <p>
              Check the ZIP before opening it. If the hash differs, stop and contact the team.
              Enter your password only in the local 7-Zip prompt. Read <code>START-HERE.md</code> and review
              the scripts before running them. Send your report privately.
            </p>
            <details className="kit-extra">
              <summary>Verify and extract on Linux</summary>
              <p>
                Run these commands in an empty directory with curl and 7-Zip installed.
                Some Linux distributions call <code>7zz</code> <code>7z</code>.
                After extraction, open <code>operator-intake/START-HERE.md</code>.
              </p>
              <Snippet
                label="Download, verify and extract"
                command={`curl -fsSLO https://solanaclassic.io/validator/${intake.name} &&
echo '${intake.sha256}  ${intake.name}' | sha256sum -c - &&
7zz x ${intake.name} -ooperator-intake`}
              />
            </details>
          </section>
          <section id="replay-trial" aria-labelledby="replay-trial-title">
            <h3 id="replay-trial-title">24-hour replay trial</h3>
            <p>
              For operators invited to test a non-voting node. This kit checks the host and records
              bandwidth, CPU, memory and disk use. Wait for your agreed start time before collecting data.
            </p>
            <div className="kit-links">
              <a className="button" href={'https://solanaclassic.io/validator/' + trial.name} download>
                Download encrypted trial ZIP
              </a>
              <a href={'https://solanaclassic.io/validator/' + trial.name + '.sha256'} download>Download trial checksum</a>
            </div>
            <div className="guide-id">
              <strong>Trial ZIP SHA-256</strong>
              <Copy value={trial.sha256} label="Copy" description="Trial ZIP SHA-256" />
              <code>{trial.sha256}</code>
            </div>
            <p>
              Verify the checksum first. If it differs, stop and contact the team. Enter the trial
              password only in the local 7-Zip prompt. Read <code>OPERATOR.md</code> before running anything.
            </p>
            <details className="kit-extra">
              <summary>Verify and extract the trial kit on Linux</summary>
              <p>
                Start in an empty directory. Use <code>7z</code> if that’s the name of your
                7-Zip command. The last step verifies all the extracted files.
              </p>
              <Snippet
                label="Download and check the trial kit"
                command={`curl -fsSLO https://solanaclassic.io/validator/${trial.name} &&
echo '${trial.sha256}  ${trial.name}' | sha256sum -c - &&
7zz x ${trial.name} -oreplay-trial &&
cd replay-trial && sha256sum -c SHA256SUMS`}
              />
            </details>
          </section>
          <h3>1. Choose a Linux host</h3>
          <p>
            Use a dedicated x86_64 server with AVX2, fast NVMe storage, a reliable connection and a synchronized
            clock. Install Python 3.10 or later and curl. Run as a regular user on the planned data volume. See{' '}
            <a href="https://docs.anza.xyz/operations/requirements" target="_blank" rel="noopener noreferrer">
              Anza’s hardware guidance
            </a>{' '}
            for production planning.
          </p>
          <h3>2. Verify the download</h3>
          <p>
            In a fresh directory, run the following commands in Bash. Stop if the checksum fails. Read the
            script before running it.
          </p>
          <Snippet
            label="Download and verify"
            command={`mkdir classic-check && cd classic-check || exit 1
curl -fSLO https://solanaclassic.io/validator/${kit.name} &&
echo '${kit.sha256}  ${kit.name}' | sha256sum -c - &&
tar -xzf ${kit.name} &&
cat classic-check.py`}
          />
          <h3>3. Check your server</h3>
          <Snippet label="Host check" command="python3 classic-check.py host ." />
          <p>
            The rehearsal screen checks for four logical CPUs, 16 GiB of memory, 16 GiB of free space and a hard
            open file limit of at least one million. Full ledger requirements grow with usage. Resolve any
            failed checks before continuing.
          </p>
          <h3>4. Observe a live vote</h3>
          <Snippet label="Read public finality" command="python3 classic-check.py observe" />
          <p>
            The script checks the genesis, compares two finalized slots and opens a vote receipt from the public
            feed. Follow the printed link and match the voted slot, recorded slot and root. This checks the
            public API only. It cannot prove independent replay. The v1 checker expects the reference validator.
            If the other validator voted, repeat the observation with a fresh sample. Keep all checks enabled.
          </p>
          <details className="kit-extra">
            <summary>Optional · Verify the matching Agave release</summary>
            <p>
              The reference validator runs Agave {kit.agave}, revision <code>{kit.sourceRevision}</code>, shred version{' '}
              {kit.shredVersion}. This command downloads and checks the Linux archive without starting it. Keep
              it offline pending review.
            </p>
            <Snippet
              label="Verify Agave"
              command={`curl -fSLo agave.tar.bz2 https://release.anza.xyz/v${kit.agave}/solana-release-x86_64-unknown-linux-gnu.tar.bz2 &&
python3 classic-check.py archive agave.tar.bz2`}
            />
            <div className="guide-id">
              <strong>Reference validator identity</strong>
              <Copy value={kit.validatorIdentity} label="Copy" />
              <code>{kit.validatorIdentity}</code>
            </div>
            <div className="guide-id">
              <strong>Vote account</strong>
              <Copy value={kit.voteAccount} label="Copy" />
              <code>{kit.voteAccount}</code>
            </div>
          </details>
          <h3>5. Reply to the validator announcement</h3>
          <p>
            Include your region, CPU, RAM, NVMe capacity, uplink speed, operating experience and the public vote
            link. Keep IP addresses, credentials and key files private.
          </p>
          <Snippet
            label="Reply template"
            command={
              'Region · CPU · RAM · NVMe · Uplink\nOperator experience\nHost check result · Public vote link'
            }
          />
          <h3>What happens after selection?</h3>
          <p>
            We’ll arrange a private peer connection and verify the bootstrap data together. The first run will
            use a fresh identity with voting disabled. Both operators must compare finalized block hashes at the
            same slots and test restart recovery before considering stake and voting.
          </p>
        </section>
        <section id="programs">
          <h2>Network reference</h2>
          <p>
            Classic uses nine decimals for native SOLC. The Token-2022 mint on Solana uses six. Check the
            genesis hash before interpreting a receipt.
          </p>
          {addresses.map(([label, value]) => (
            <div key={label} className="guide-id">
              <strong>{label}</strong>
              <Copy value={value!} label="Copy" />
              <code>{value}</code>
            </div>
          ))}
          <p>
            <a href="/bridge-programs.json">Deployment manifest</a> ·{' '}
            <a href={'/explorer/tx/' + manifest.classic.initializeSignature}>Program initialization</a>
          </p>
          <h3>Read the network</h3>
          <p>
            The public site exposes read endpoints for finalized transactions, market state and bridge
            availability. See the <a href="/docs#rpc">public RPC gateway</a> for supported methods. Direct validator access is private.
          </p>
          <pre>
            {[
              'curl -sS https://solanaclassic.io/api/markets/feed',
              'curl -sS https://solanaclassic.io/api/markets/snapshot',
              'curl -sS https://solanaclassic.io/api/bridge/status',
            ].join('\n')}
          </pre>
        </section>
        <section id="devnet">
          <h2>Devnet</h2>
          <p>
            Use the <a href="/devnet/wallet">test wallet</a> and <a href="/playground">studio</a> to try minting
            coins and NFTs with free Classic Credits. Credits cannot be bridged, sold or redeemed. The operator
            can reset devnet.
          </p>
          <a href="/developers#devnet">Devnet RPC</a> · <a href="/devnet/explorer">Devnet explorer</a>
        </section>
      </article>
    </div>
  )
}

function Snippet({ label, command }: { label: string; command: string }) {
  return (
    <div className="kit-code">
      <div>
        <span>{label}</span>
        <Copy value={command} label="Copy" />
      </div>
      <pre>{command}</pre>
    </div>
  )
}
