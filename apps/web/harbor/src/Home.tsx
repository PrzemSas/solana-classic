import { useEffect } from 'react'
import { Icon } from './ui'
import { MintAddress } from './Token'
import MarketCaps from './MarketCaps'
import Transactions from './Transactions'
import { projects } from './ecosystem'
import './Ecosystem.css'

function Ecosystem() {
  useEffect(() => {
    // The homepage can mount after fragment navigation or browser history restoration.
    if (location.hash === '#ecosystem') document.getElementById('ecosystem')?.scrollIntoView()
  }, [])
  return (
    <section id="ecosystem" aria-labelledby="ecosystem-title" tabIndex={-1}>
      <h2 id="ecosystem-title">Ecosystem projects</h2>
      <div className="ecosystem-list">
        {projects.map(({ name, logo, description, site, symbol, mint }) => (
          <article key={site}>
            <img src={logo} width={50} height={50} alt="" decoding="async" />
            <h3>{name}</h3>
            <p>{description}</p>
            <div className="actions">
              <a href={site} target="_blank" rel="noopener noreferrer">
                {new URL(site).hostname}
                <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor"
                  strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 15 15 5M5.5 5H15v9.5" />
                </svg>
              </a>
              {mint && (
                <a href={'/markets?pump=' + mint}>
                  {symbol} / SOLC market <Icon name="right" size={14} />
                </a>
              )}
            </div>
          </article>
        ))}
      </div>
      <p>These projects are independent. The linked markets use real tokens on Solana.</p>
    </section>
  )
}

export default function Home() {
  return (
    <>
      <MintAddress home />
      <section className="hero">
        <img className="engraving" src="/monument.png" alt="" fetchPriority="high" />
        <div className="wrap hero-inner">
          <div className="hero-copy">
            <h1>
              Solana <br />
              Classic
            </h1>
            <p>
              Classic keeps Solana’s original Proof of History clock. SOLC is the native asset.{' '}
              <a href="/roadmap">Explore the roadmap</a>.
            </p>
            <div className="actions">
              <a className="button primary" href="/bridge?asset=sol">
                Withdraw SOL
                <Icon name="right" size={15} />
              </a>
              <a className="button secondary" href="/bridge">
                Bridge SOLC
              </a>
              <a className="all-markets" href="/markets">
                All markets <Icon name="right" size={15} />
              </a>
            </div>
          </div>
        </div>
      </section>
      <div className="wrap">
        <a href="/first" className="first-invite">
          <Icon name="pen" size={23} />
          <span>Validator #2’s first block</span>
          <strong>Add your name <Icon name="right" size={16} /></strong>
        </a>
        <MarketCaps />
        <Ecosystem />
        <Transactions compact native />
        <section className="essay">
          <h2>Why Classic?</h2>
          <div>
            <p>
              What would it look like to keep Solana’s original clock and voting system running after Alpenglow?
            </p>
            <p>
              Classic runs that design on a separate ledger. One team runs both validators.
              <a href="/roadmap">Compare their votes</a> and see what comes next. Use the separate devnet to experiment with free test credits.
            </p>
            <div className="actions">
              <a href="/docs#consensus">Inspect a validator vote</a>
              <a href="/about">About the network</a>
              <a href="/playground">Open devnet studio</a>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
