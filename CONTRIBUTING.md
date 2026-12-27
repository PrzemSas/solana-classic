# Contributing

Pick a problem below or reproduce something you encountered. You can contribute on an ordinary laptop without a funded account, a server or a copy of the chain.

## Choose an area

For the web app and HTTP handlers, follow [the build instructions](BUILD.md). Run `npm run typecheck`, `npm test` and `npm run build` after installing dependencies. Use generated addresses and mock network responses for local tests. For Rust changes, include tests for account validation and a failing input. Never submit test transactions on a live network.

For the [operator tools](tools/operator), use Python 3.10+ on Linux or macOS and run the offline tests below.

## Good first contributions

1. **Show what the samples missed.** Add counts of slots present only on the left and only on the right to the comparison output. The supplied examples have one slot unique to each side. Keep missing data distinct from a known skip. Add one test for each side and one for identical coverage.
2. **Make the host screen easier to debug.** Show whether a CPU or memory limit comes from the host or cgroup v2 without printing filesystem paths or hostnames. Test an unlimited leaf below a limited parent using mock files.
3. **Explain a vote receipt.** Add an annotated example to the documentation using synthetic slots for the root, final vote and recording block. Show a failing case where a vote points ahead of the block that records it.

## Submitting a change

- Open an issue describing the expected result, what happened and a minimal example. Use only public information and synthetic fixtures.
- Make one focused change in a branch. Include an offline regression test with any behavior change.
- Run `python3 -IBS -m unittest discover -s tools/operator/tests -v` from the repository root. Include the Python version and result in your pull request.
- Keep the archived v1 checker intact. Document any change to command output, validation or exit status. Keep the tools read-only and the test suite offline.
- Ask before adding dependencies or new network endpoints. Never include private host details, live node logs, key material, ledger packages or wallet files.

Keep token mint lists out of the tree, including fixtures, images and commit messages. Never add live wallet exports or environment files. Review your complete diff and every commit before pushing.

Maintainers review changes before merging. A merged change does not deploy anything to a validator, website or bridge. Contributions are under the repository's MIT license. Submit only code you have the right to share.

## Before pushing

Stage only the files you intend to contribute. From a full checkout, run the following commands with Python 3.10+ and Gitleaks 8 installed.

```sh
git diff --cached --check
python3 -IBS scripts/check-addresses.py
gitleaks git --redact --log-opts="--all" .
```

The Python check covers literal 32-byte Base58 values in reachable history and staged blobs. It prints object IDs and fingerprints so reports need not include the values. Inspect a finding privately with Git. Use synthetic fixtures, derive protocol addresses from the appropriate library, and request review for changes to the identifier inventory. Avoid adding a third-party mint to the inventory.

These checks have limits. They cannot recognize every encoding, inspect remote-only references or replace a review of the full change. Check staged changes separately before committing. If you discover a real secret, stop sharing the branch and follow [SECURITY.md](SECURITY.md).
