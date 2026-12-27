// This is a compile-time authorization gate. Neither a URL parameter, API response,
// browser storage nor the development preview may select a deployment or enable trading.
export type PairRelease = Readonly<{
  version: 2
  profile: 'flex' | 'depth' | 'trial-upgrade'
  mode: 'public' | 'private-market' | 'paused'
  creator: string
  solanaProgramData: string
  classicProgramData: string
}>
// A source checkout does not ship a production liquidity provider profile.
export const solPairRelease: PairRelease | null = null
