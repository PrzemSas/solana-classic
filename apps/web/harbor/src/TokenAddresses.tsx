import { SOLC_MINT_ADDRESS } from '../../../../packages/config/src/bridge'
import { solMint, solPool } from '../../../../packages/chain/src/sol-pair'
import { Copy } from './ui'
import './token-addresses.css'

export function Contract({label,id,solana=false,pool=false}:{label:string;id:string;solana?:boolean;pool?:boolean}) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)) return null
  const url=solana?'https://solscan.io/'+(pool?'account/':'token/'):'/explorer/address/'
  return <div className="token-contract">
    <span>{label}</span>
    <Copy value={id} label="Copy" description={label} />
    <a href={url+id} target="_blank" rel="noopener noreferrer" aria-label={label+' · '+id}><code>{id}</code></a>
  </div>
}
export function TokenAddresses({classic,origin,pair=false}:{classic?:string;origin?:string;pair?:boolean}) {
  return <section className="token-addresses" aria-label="Token addresses">
    {pair?<><Contract label="Backed SOL · Classic mint" id={String(solMint)} />
      <Contract label="SOLC · Solana mint" id={SOLC_MINT_ADDRESS} solana />
      <small>SOLC is native on Classic. SOL is native on Solana. Neither has a mint on its native chain.</small>
    </>:<>
      {origin&&<Contract label="Solana mint" id={origin} solana />}
      {classic&&<Contract label="Classic mint" id={classic} />}
    </>}
  </section>
}
export function ClassicPoolAddress() {
  return <Contract label="Classic liquidity pool" id={String(solPool)} pool />
}
