export const SOLC_MINT_ADDRESS = '9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC'
export const SOLANA_MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
export const CLASSIC_DEVNET = 'EfFtrmDTq2LdJtSsdSvscVYUoPguEbaz8y8Nz8Fwh7xf'
// Inbound and return transfers have separate limits in raw six-decimal units.
export const solcCapacityMax = '20000000000000'
export const solcReturnMax = '1000000000000'
export type BridgeStatus = {
  solcCapacity?: 'inbound-20m-100m'
  maxReturnAmount?: string
  depositsEnabled?: boolean
  returnsEnabled?: boolean
  maintenance?: boolean
  reason?: string
  state: 'ready' | 'unavailable'
  mode: 'production' | 'test'
  mint: string
  message: string
  rate: '1:1'
  decimals: number
  maxAmount: string
  availableNativeUnits: string
  availableOriginUnits?: string
  bridge: string | null
  sourceGenesis: string | null
  destinationGenesis: string | null
  sourceProgram: string | null
  destinationProgram: string | null
}
export type BridgeReceipt = {
  id: string
  state: 'prepared' | 'submitted' | 'locked' | 'releasing' | 'complete' | 'failed'
  sender: string
  recipient: string
  amount: string
  event: string
  sourceSignature: string | null
  destinationSignature: string | null
  message: string
  direction?: 'to-native' | 'to-solana'
}

// Publish the verified deployment identities with the client only after calibration.
type Route = {
  bridge: string
  sourceProgram: string
  destinationProgram: string
  destinationGenesis: string
  backingAuditSha256: string
  sourceProgramDataHash: string
  destinationProgramDataHash: string
  committee: readonly string[]
}
export const CLASSIC_ROUTE: Readonly<Route> | null = Object.freeze({
  bridge: '8nfaLjomTj1YqqN8cx7uuxWZG8bC8mwiqM1DwchFRjRD',
  sourceProgram: 'ER7JZoX3nuP72N5UUxz9ngnvzBkhgAcBEzY2TJZx89zh',
  destinationProgram: '8hdupv9KSkH1kLLeaUGPRMVrANnva9BGHY7RBxU4pPg7',
  destinationGenesis: 'DnysGa3U88dFuyTKMS9JzoP1sWRpJATw5GvcBYunrGPd',
  backingAuditSha256: 'bae2865c749d59d76109259a493e723b13bc0eab498da98c0487c31491b36837',
  sourceProgramDataHash: '8b7094bb97fb32535238b498e83cd77e2addabeebd4ac7d089e2e6fbb682b202',
  destinationProgramDataHash: 'cfb71270173771fffcbcaf0e35863dbb214b80b46846752f22c2607210f9a4eb',
  committee: [
    '3NYhpidpbCb4pWpsyCGBGG5A4WeMY53dB6p26rTVvxux',
    'FQgyPqjAMvjgXeBgottNN3i1D8pL6zi1MVSTs1i9BYvV',
    'DLfa2NY5swfT5fhD1Fq4d7Ugo88dv5ASgMmNbM1wvvde',
    'AbTT3p32VSr3ei7DW3HG38snFbmMfMHym6YEPPW8CNnK',
    'FenLFuwbpAS4gbbQ5J3iAwftdecTtX7fEcakynSEkZo8',
  ],
})
export function approvedBridge(status: BridgeStatus, pins: Readonly<Route> | null = CLASSIC_ROUTE) {
  return (
    !!pins &&
    status.mode === 'production' &&
    status.state === 'ready' &&
    status.mint === SOLC_MINT_ADDRESS &&
    status.decimals === 6 &&
    status.rate === '1:1' &&
    status.sourceGenesis === SOLANA_MAINNET &&
    status.bridge === pins.bridge &&
    status.destinationGenesis === pins.destinationGenesis &&
    status.destinationProgram === pins.destinationProgram &&
    status.sourceProgram === pins.sourceProgram
  )
}
