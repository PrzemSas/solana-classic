import { pinUri } from '../../../../packages/chain/src/solc-pump'
import { uploadBytes } from '../../../../wallet/src/upload'

export const logoPath = (hash?: string) =>
  typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && /[1-9a-f]/.test(hash)
      ? '/api/markets/image/' + hash
      : undefined

export async function prepareLogo(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error('Choose a PNG, JPG or WebP up to 5 MB.')
  const image = await createImageBitmap(file)
  try {
    if (!image.width || !image.height || image.width * image.height > 16777216)
      throw Error('Use an image up to 16 megapixels.')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 384
    const ctx = canvas.getContext('2d')!
    const size = Math.min(image.width, image.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 384, 384)
    const data = canvas.toDataURL('image/png')
    uploadBytes(data)
    return data
  } finally {
    image.close()
  }
}

export async function saveLogo(name: string, symbol: string, logo: string) {
  const response = await fetch('/api/markets/logo', {
    method: 'POST',
    body: JSON.stringify({ name, symbol, imageData: uploadBytes(logo) }),
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(22000),
  })
  const record = await response.json().catch(() => null)
  if (!response.ok)
    throw Error(record?.message || 'Pinata upload unavailable. Retry review. Nothing was signed.')
  const { imageHash, metadataCid, imageCid } = record
  const path = logoPath(imageHash)
  if (!path || record.name !== name || record.symbol !== symbol)
    throw Error('The logo does not match this launch.')
  pinUri(metadataCid)
  pinUri(imageCid)
  const stored = await fetch(path, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  if (!stored.ok || !stored.headers.get('content-type')?.startsWith('image/png'))
    throw Error('Unable to load the pinned logo. Review again.')
  const blob = await stored.blob()
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('')
  if (digest !== imageHash) throw Error('Logo verification failed. Nothing was signed.')
  const [original, copy] = await Promise.all([
    createImageBitmap(
      new Blob([Uint8Array.from(atob(uploadBytes(logo)), (s) => s.charCodeAt(0))], { type: 'image/png' }),
    ),
    createImageBitmap(blob),
  ])
  try {
    const rgba = (image: ImageBitmap) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 384
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, 384, 384).data
    }
    const chosen = rgba(original),
      pinned = rgba(copy)
    if (!chosen.every((v, i) => v === pinned[i])) throw Error('Logo pixels changed. Select the file again.')
  } finally {
    original.close()
    copy.close()
  }
  return { imageHash: imageHash as string, metadataCid: metadataCid as string }
}
