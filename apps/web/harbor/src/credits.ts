// Classic Credits are a display unit only. The devnet API and wallet use the original integer units.
export function credits(units: number) {
  if (!Number.isSafeInteger(units) || units < 0) return 'Unavailable'
  const value = BigInt(units)
  const whole = value / 1_000_000_000n
  const fraction = (value % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '')
  return (
    whole.toLocaleString('en-US') +
    (fraction ? '.' + fraction : '') +
    (value === 1_000_000_000n ? ' Classic Credit' : ' Classic Credits')
  )
}
export function creditMessage(text: string) {
  return text.replace(/\btSO[CL]\b/gi, 'Classic Credits')
}
