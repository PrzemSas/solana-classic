// A native launch signs with the owner and the new mint. The actual network
// fee still comes from simulation before the wallet is asked to approve it.
export const launchNetworkFee = 2n * 5_000n
export const retainedNative = 890_880n

export function launchFunding(costBeforeNetworkFee: bigint, native: bigint) {
  const required = costBeforeNetworkFee + launchNetworkFee + retainedNative
  const missing = required > native ? required - native : 0n
  // Classic uses nine decimals. The bridge uses six and has a 0.01 SOLC minimum.
  const topUp = missing === 0n ? 0n : missing < 10_000_000n ? 10_000n : (missing + 999n) / 1_000n
  return { required, missing, topUp }
}
