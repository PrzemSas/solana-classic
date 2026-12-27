export const GENESIS = 'EfFtrmDTq2LdJtSsdSvscVYUoPguEbaz8y8Nz8Fwh7xf'
export const API = 'https://solanaclassic.io'
export const EXPLORER = API + '/devnet/explorer'
export const safeArtwork = (s: string) =>
  /^https:\/\/solanaclassic\.io\/uploaded-assets\/assets\/[a-f0-9]{64}\/image\.png$/.test(s) ? s : null
