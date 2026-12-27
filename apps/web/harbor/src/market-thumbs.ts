// Optional deployment-owned cache. Without an entry, MarketSeal requests
// the verified image through the site's Pump endpoint.
const thumbs = new Map<string, string>()

export function marketThumb(mint: string): string | undefined {
  const id = thumbs.get(mint)
  return id && 'https://solanaclassic.io/coin-images/' + id + '.webp'
}
