import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'

const outfile = 'apps/web/harbor/release/api/solc-swap.js'
await build({
  entryPoints: ['apps/api/src/solc-swap-api.ts'],
  bundle: true, platform: 'node', target: 'node22', format: 'esm',
  mainFields: ['module', 'main'], minify: true, legalComments: 'none',
  alias: {
    'rpc-websockets': './scripts/no-socket.mjs',
    'jayson/lib/client/browser': './scripts/no-socket.mjs',
    '@solana/web3.js': './node_modules/@solana/web3.js/lib/index.browser.esm.js',
  },
  banner: {js: 'import {createRequire as __crt} from "node:module";const require=__crt(import.meta.url);'},
  outfile,
})
const handler = await import(pathToFileURL(outfile).href)
if (typeof handler.default !== 'function') throw Error('Missing swap handler')
