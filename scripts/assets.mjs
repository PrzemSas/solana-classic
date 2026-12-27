import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const file = new URL('../apps/web/harbor/public/monument.png', import.meta.url)
const expected = 'a1058951d2541342e2f22bf6832bae86c7b9cc87c11311d9e665d66d2814c8b4'
const hash = data => createHash('sha256').update(data).digest('hex')
try {
  const data = await readFile(file)
  if (hash(data) !== expected) throw Error('Local monument.png differs from the pinned artwork.')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  const response = await fetch('https://solanaclassic.io/monument.png', {
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw Error('Artwork download failed with HTTP ' + response.status)
  const data = new Uint8Array(await response.arrayBuffer())
  if (hash(data) !== expected) throw Error('Artwork digest mismatch.')
  await writeFile(file, data, { flag: 'wx' })
}
