# Build the public client and HTTP handlers

Use Node 24 and pnpm 10.34.7. Run these commands at the repository root.
The two npm packages use independent lockfiles and sit outside the pnpm workspace.

```sh
pnpm install --frozen-lockfile
npm ci --prefix packages/launch-tools
npm ci --prefix apps/web/harbor
npm run typecheck
npm test
npm run build
```

The first build fetches the engraving from the public site and checks its
SHA-256 before writing it. For offline builds, place the matching
`monument.png` in `apps/web/harbor/public/` first. Its expected hash is in
`scripts/assets.mjs`. The build also bundles the swap handler from
`apps/api/src/solc-swap-api.ts`. Run `npm run build:api` to rebuild it on its own.

Run `npm run dev` to edit the client or `npm run preview` after building.
Open [the local site](http://127.0.0.1:4277). The static output is in
`apps/web/harbor/dist/`. The HTTP routes, server functions and supporting
libraries are in `apps/web/harbor/release/`. For a deployment layout, use
the contents of `dist/` as the `public/` directory beside `release/api/`
and `release/lib/`. The local preview supports only a subset of these routes.

## Service configuration

Rendering and offline tests require no credentials. Live activity depends on
separate services. Only a trusted server environment should supply credentials.
Keep all of the following out of client bundles and version control.

| Service | Server settings |
| --- | --- |
| Public RPC and pool history | `CLASSIC_GATEWAY_ORIGIN`, `CLASSIC_PUBLIC_RPC_TOKEN` |
| Bridge and markets | `CLASSIC_BRIDGE_ORIGIN`, `CLASSIC_BRIDGE_TOKEN` |
| SOL pair | `CLASSIC_SOL_PAIR_ORIGIN`, `CLASSIC_SOL_PAIR_TOKEN` |
| Third-party token catalog | `CLASSIC_EXCLUDED_MINT` |
| Wrapped SOL quotes and market cap | `CLASSIC_WRAPPED_SOL_MINT` |
| Optional stablecoin price quote | `CLASSIC_USD_QUOTE_MINT` |
| Studio | `CLASSIC_DEVNET_ORIGIN`, `CLASSIC_DEVNET_TOKEN` |

Use an HTTPS origin without a trailing slash. The production origin checks
remain in place. The source tree contains no hosted service configuration.
The whitepaper, validator downloads and third-party coin thumbnails use the
public website. The app falls back to a market lookup if a thumbnail is missing.

Supply the exclusion policy as a canonical nonzero public mint on the server.
The catalog is unavailable without a valid exclusion setting. The source omits
the thumbnail map and coin-specific example links. The quote settings must be
verified independently by the operator. Use the SPL native mint for wrapped SOL.
Only configured quotes contribute to the USD price, and current market cap
requires the wrapped SOL quote. Tests generate stand-in identifiers offline.

The SOL redemption interface is gated by `sol-pair-release.ts`. This source checkout
omits the production provider profile. The default local build only shows the
SOLC bridge. The production site and its redemption route are separate.
The client derives the backed SOL mint from its program and uses the native
mint from the SPL library at runtime. Build output is local and ignored by Git.

## Program sources

Each of `bridge/program`, `dual/program`, `launchpad/program` and
`sol-pair/program` has a separate Cargo manifest and lockfile. Keep their
relative locations because the paired market imports bridge state definitions.
For a host library check, use a Rust toolchain with the dependencies available
and run, for example, `cargo test --locked --lib --manifest-path bridge/program/Cargo.toml`.
The integration fixtures require separately built SBF artifacts. Neither
program deployment nor a running blockchain is part of the client build.
