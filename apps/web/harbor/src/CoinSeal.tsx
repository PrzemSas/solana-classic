import { memo, useState } from 'react'
import { logoPath } from './coin-logo'
export const palettes = ['#1b503d', '#87462e', '#294f71', '#67507b']
export const Seal = memo(function Seal({
  symbol,
  art,
  hash,
  preview,
  fallbacks,
}: {
  symbol: string
  art: number
  hash?: string
  preview?: string
  fallbacks?: string[]
}) {
  const pinned = logoPath(hash)
  // A launch preview must only show the image the user chose.
  const sources = preview ? [preview] : pinned ? [pinned, '/uploaded-assets/assets/' + hash + '/image.png'] : []
  if (!preview && fallbacks) sources.push(...fallbacks)
  // Reset after a source change, but don't retry failed requests on each market poll.
  return <SealFace key={sources.join('\n')} sources={sources} symbol={symbol} art={art} />
})

function SealFace({ sources, symbol, art }: { sources: string[]; symbol: string; art: number }) {
  const [index, select] = useState(0)
  const src = sources[index]
  if (src)
    return (
      <img
        key={src}
        className="mk-seal mk-logo"
        src={src}
        alt={symbol + ' logo'}
        loading="lazy"
        decoding="async"
        onError={() => select(index + 1)}
      />
    )
  return (
    <svg aria-hidden="true" className="mk-seal" viewBox="-60 -60 120 120" style={{ color: palettes[art] }}>
      <circle r="58" fill="var(--paper)" stroke="currentColor" strokeWidth="1.6" />
      <circle r="54" stroke="currentColor" strokeWidth="2.4" strokeDasharray="1 2" fill="none" />
      {Array.from({ length: 36 }, (_, i) => (
        <ellipse
          key={i}
          cx="0"
          cy="-29"
          ry="23"
          rx={10 + art * 1.2}
          transform={'rotate(' + i * 10 + ')'}
          stroke="currentColor"
          opacity=".85"
          strokeWidth=".85"
          fill="none"
        />
      ))}
      <circle r="30" fill="currentColor" />
      <circle r="27" stroke="var(--paper)" strokeWidth=".8" fill="none" />
      <text y="13" fontSize="40" fontFamily="Times New Roman,serif" fill="var(--paper)" textAnchor="middle">
        {symbol[0] || 'C'}
      </text>
    </svg>
  )
}
