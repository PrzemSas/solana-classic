import { publicKey } from '../../../../packages/chain/src/classic-market'
import type { Choice } from './market-client'
import { jupiterPairSigner } from './sol-pair-wallet'

// Display only, after the existing pair client has accepted the owner. A lock
// pays out to the same key, which must be able to sign a future Classic return.
// The signing adapter independently checks the account before and after signing.
export function lockWalletIssue(owner: string, local: boolean, choice?: Choice) {
  if (local && !choice) return
  if (local || !choice) return 'account'
  try {
    const { wallet, account } = choice
    const live = wallet.accounts.find(a => a.address === owner)
    if (!live || account.address !== owner) return 'account'
    const key = publicKey(owner).toBytes()
    const both = [account, live]
    if (!both.every(a => a.publicKey.length === key.length && key.every((b,i) => a.publicKey[i] === b)))
      return 'account'
    const signer = wallet.features['solana:signTransaction'] as {
      signTransaction?: unknown
      supportedTransactionVersions?: readonly (string | number)[]
    } | undefined
    if (typeof signer?.signTransaction !== 'function' ||
        (signer.supportedTransactionVersions && !signer.supportedTransactionVersions.includes('legacy')) ||
        !both.every(a => a.features.includes('solana:signTransaction') && a.chains.includes('solana:mainnet')))
      return 'signing'
    if (!both.every(a => a.chains.includes('solana:classic')) && !jupiterPairSigner(choice)) return 'signing'
  } catch {
    return 'account'
  }
}
