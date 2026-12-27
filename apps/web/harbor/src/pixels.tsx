export const colors = [
  '#ece9de',
  '#132f28',
  '#2d5746',
  '#60816b',
  '#9bad96',
  '#d0d6c4',
  '#c69750',
  '#efcf87',
  '#ac5537',
  '#662b2c',
  '#26293f',
  '#3b5773',
  '#72a1a9',
  '#b4d3d2',
  '#817062',
  '#ffffff',
]
// Small editable studies composed directly on the studio grid.
const studies = [
  [
    'Summit',
    'PEAK',
    (x: number, y: number) => {
      if (y >= 13) return y === 14 && x % 4 === 1 ? 4 : 2
      if (y >= 3 + Math.abs(x - 9) * 1.4) return y < 7 && y < 6 + (x % 3) ? 15 : x >= 9 ? 2 : 4
      if (y >= 7 + Math.abs(x - 3)) return x > 3 ? 3 : 5
      return (x - 4) ** 2 + (y - 4) ** 2 < 5 ? 6 : 0
    },
  ],
  [
    'Current',
    'WAVE',
    (x: number, y: number) =>
      y < Math.round(7 + Math.sin(x / 2) * 1.5)
        ? 0
        : ([11, 12, 13, 15] as const)[Math.round(y + Math.sin(x / 2) * 1.5) % 4]!,
  ],
  [
    'Meridian',
    'ARC',
    (x: number, y: number) =>
      Math.abs(y - 8) > 6 || Math.abs(x - 7.5) > 6
        ? 1
        : Math.floor(Math.hypot(x - 7.5, y - 8)) % 2 === 0
          ? 1
          : 6,
  ],
  [
    'Eclipse',
    'LUNA',
    (x: number, y: number) => ((x - 7) ** 2 + (y - 8) ** 2 < 37 && (x - 10) ** 2 + (y - 6) ** 2 >= 29 ? 7 : 10),
  ],
  [
    'Harbour',
    'PORT',
    (x: number, y: number) =>
      y >= 12
        ? y % 2 === 0
          ? 11
          : 12
        : y === 11 && x > 2 && x < 13
          ? 8
          : y > 2 && y <= 10 && x >= 10 - y * 0.7 && x <= 9
            ? 15
            : y > 4 && y <= 10 && x > 9 && x < 9 + (y - 3) * 0.7
              ? 6
              : 13,
  ],
  [
    'Grove',
    'PINE',
    (x: number, y: number) =>
      x === 8 && y >= 11
        ? 14
        : y >= 2 && y <= 12 && Math.abs(x - 8) <= (y - 2) * 0.39 + ((y - 2) % 4) * 0.48
          ? x <= 8
            ? 3
            : 1
          : 0,
  ],
  [
    'Noon',
    'SUN',
    (x: number, y: number) => (y > 9 ? (y % 2 === 0 ? 9 : 8) : (x - 7.5) ** 2 + (y - 8) ** 2 < 24 ? 8 : 7),
  ],
  [
    'Vault',
    'ARCH',
    (x: number, y: number) =>
      y < 3 || x < 2 || x > 13
        ? 0
        : (y <= 9 ? (x - 7.5) ** 2 + (y - 9) ** 2 > 31 : false)
          ? 0
          : (y <= 9 ? (x - 7.5) ** 2 + (y - 9) ** 2 > 14 : Math.abs(x - 7.5) > 3)
            ? 11
            : 10,
  ],
] as const
export const sprites = studies.map(([name, symbol, paint]) => ({
  name,
  symbol,
  pixels: Array.from({ length: 256 }, (_, i) => colors[paint(i % 16, i >> 4)]!),
}))
export function Sprite({ pixels }: { pixels: string[] }) {
  return (
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {pixels.map((fill, i) => (
        <rect x={i % 16} y={i >> 4} width="1" height="1" key={i} fill={fill} />
      ))}
    </svg>
  )
}
export function png(pixels: string[]) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const c = canvas.getContext('2d')!
  pixels.forEach((fill, i) => {
    c.fillStyle = fill
    c.fillRect((i % 16) * 32, (i >> 4) * 32, 32, 32)
  })
  return canvas.toDataURL('image/png')
}
