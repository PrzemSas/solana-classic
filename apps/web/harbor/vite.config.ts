import { defineConfig, loadEnv, type Connect } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
const here = (s: string) => fileURLToPath(new URL(s, import.meta.url))
// @ts-expect-error Shared plain Node handler for both local and production requests.
import handleNetwork from './release/api/network.js'
// @ts-expect-error Shared plain Node handler for both local and production requests.
import handleSolc from './release/api/solc.js'
// @ts-expect-error Shared plain Node handler.
import handleCaps from './release/api/caps.js'
// @ts-expect-error Same handler as production.
import handleBridge from './release/api/bridge.js'
// @ts-expect-error Shared plain Node handler. The default release gate is closed.
import handlePair from './release/api/sol-pair.js'

// @ts-expect-error Same handlers as production.
import arbitrage from './release/api/arbitrage.js'
// @ts-expect-error Same handlers as production.
import listings from './release/api/listings.js'
// @ts-expect-error Shared public register handler.
import first from './release/api/first.js'
// @ts-expect-error Generate static social metadata from the built entry point.
import writeFirstPage from './release/first-page.mjs'

const devnetEnv = loadEnv('production', here('./'), 'CLASSIC_DEVNET_')
for (const key of ['CLASSIC_DEVNET_ORIGIN', 'CLASSIC_DEVNET_TOKEN']) {
  if (devnetEnv[key]) process.env[key] ??= devnetEnv[key]
}
const route: Connect.NextHandleFunction = (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1:4277')
  if (url.pathname.startsWith('/api/sol-pair/')) {
    url.searchParams.append('path', url.pathname.slice('/api/sol-pair/'.length))
    req.url = '/api/sol-pair?' + url.searchParams
    return void handlePair(req, res)
  }
  if (url.pathname.startsWith('/api/markets/')) {
    url.searchParams.append('path', url.pathname.slice(5))
    req.url = '/api/bridge?' + url.searchParams
    return void handleBridge(req, res)
  }
  if (url.pathname.startsWith('/api/bridge/')) {
    url.searchParams.append('path', url.pathname.slice(12))
    req.url = '/api/bridge?' + url.searchParams
    return void handleBridge(req, res)
  }
  if (url.pathname === '/api/arbitrage') return void arbitrage(req,res)
  if (url.pathname === '/api/first') return void first(req,res)
  if (url.pathname === '/api/listings') return void listings(req,res)
  if (url.pathname === '/api/caps') return void handleCaps(req, res)
  if (url.pathname === '/api/solc') return void handleSolc(req, res)
  if (!url.pathname.startsWith('/_network/') && !url.pathname.startsWith('/uploaded-assets/')) return next()
  url.searchParams.append('path', url.pathname.replace(/^\/(?:_network\/)?/, ''))
  req.url = '/api/network?' + url.searchParams
  void handleNetwork(req, res)
}
const server = { host: '127.0.0.1', port: 4277, strictPort: true }
export default defineConfig({
  root: here('./'),
  plugins: [
    react(),
    {name:'classic-first', apply:'build', writeBundle:writeFirstPage},
    {
      name: 'classic-devnet',
      enforce: 'pre',
      configureServer(s) {
        s.middlewares.use(route)
      },
      configurePreviewServer(s) {
        s.middlewares.use(route)
      },
      renderChunk(code) {
        const clean = code.replaceAll(' See https://github.com/uuidjs/uuid#getrandomvalues-not-supported', '')
        return code === clean ? null : { code: clean, map: null }
      },
      resolveId(source, importer) {
        if (source === './gateway' && importer?.includes('/wallet/src/'))
          return here('./src/classic-gateway.ts')
        if (source === './display' && importer?.includes('/wallet/src/'))
          return here('./src/classic-display.ts')
      },
    },
  ],
  server,
  preview: server,
  resolve: {
    alias: [
      { find: /^react-dom(\/.*)?$/, replacement: here('../node_modules/react-dom') + '$1' },
      { find: /^react(\/.*)?$/, replacement: here('../node_modules/react') + '$1' },
      { find: 'buffer', replacement: here('../node_modules/buffer/index.js') },
      { find: '@solana-classic/config', replacement: here('../../../packages/config/src/index.ts') },
    ],
  },

  build: { sourcemap: false, assetsDir: 'harbor-assets' },
})
