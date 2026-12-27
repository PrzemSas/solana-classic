type Project = {
  name: string
  logo: string
  description: string
  site: string
  symbol: string | null
  mint: string | null
}

// Direct token links require a reviewed mint on the target deployment.
export const projects: readonly Project[] = [
  {
    name: 'GIWAdex',
    logo: '/ecosystem/giwadex.svg',
    description: 'Compare finality on Solana and Classic in Chain Race, or explore SOLC markets.',
    site: 'https://giwadex.com/race',
    symbol: null,
    mint: null,
  },
  {
    name: 'Private Solana Classic',
    logo: '/ecosystem/psc.png',
    description: 'Private payments demo using test SOLC.',
    site: 'https://psc.money/',
    symbol: 'PSC',
    mint: null,
  },
  {
    name: 'Perclassic',
    logo: '/ecosystem/perc.png',
    description: 'Perpetual futures demo using test SOLC.',
    site: 'https://perclassic.xyz/',
    symbol: 'PERC',
    mint: null,
  },
  {
    name: 'Lampos',
    logo: '/ecosystem/lampos.webp',
    description: 'Explore and launch SOLC pairs.',
    site: 'https://lampos.xyz/explore',
    symbol: null,
    mint: null,
  },
  {
    name: 'Kinetic',
    logo: '/ecosystem/kin.jpg',
    description: 'Build onchain apps.',
    site: 'https://trykin.fun/',
    symbol: 'KIN',
    mint: null,
  },
  {
    name: 'ToldYou',
    logo: '/ecosystem/toldyou.webp',
    description: 'Prediction markets for sports, crypto, politics and culture.',
    site: 'https://toldyou.fun/',
    symbol: 'ToldYou',
    mint: null,
  },
  {
    name: 'Classic Names',
    logo: '/ecosystem/solcns.svg',
    description: 'Look up a wallet address by its .solc name.',
    site: 'https://solcns.fun/',
    symbol: null,
    mint: null,
  },
] as const

// A symbol can belong to multiple coins. Only use a local logo for the exact mint.
export function ecosystemLogo(mint: string) {
  return projects.find(project => project.mint === mint)?.logo
}
