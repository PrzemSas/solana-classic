Solana Classic | Independent operator intake
https://solanaclassic.io/docs#validators

Recruitment is open. Peer access and voting are closed.
This kit checks a host and observes the public feed. It cannot join consensus.

1. Use a dedicated x86_64 Linux host and an unprivileged account.
   Review classic-check.py and network.json. Use Python 3.10 or later.
   Run this from the filesystem you would use for Classic.
       python3 classic-check.py host .
   Check AVX2, file limits, CPU, RAM and free disk. These are initial rehearsal
   checks. For production planning see https://docs.anza.xyz/operations/requirements
   Check clock sync, bandwidth, disk type and service limits separately.
2. Check the public network without a wallet.
       python3 classic-check.py observe
   Verify the receipt against the linked explorer. This samples one API.
3. If you want to stage the matching Linux release, use an empty directory.
       curl -fSLo agave.tar.bz2 https://release.anza.xyz/v3.0.14/solana-release-x86_64-unknown-linux-gnu.tar.bz2
       python3 classic-check.py archive agave.tar.bz2
   Stop on any error. Keep the verified archive offline pending review.
4. Reply to the validator recruitment post with your region, CPU, RAM, NVMe
   capacity, uplink, operating experience and a recent public vote link.
   Do not share host addresses, credentials or key files. No payment is required.
5. Wait for a private peer and a verified bootstrap package. Confirm genesis,
   bank hash at slot zero, shred version and operator identity out of band.
   Start with a new non-voting identity, private gossip and local RPC only.
   Compare finalized block hashes on both hosts, catch up after restart and
   check sustained progress before discussing stake and voting separately.
