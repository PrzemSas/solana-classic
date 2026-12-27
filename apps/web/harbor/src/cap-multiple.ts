const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const precise = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function capMultiple(cap: number, baseline?: number) {
  if (!baseline || !Number.isFinite(baseline) || baseline <= 0 || !Number.isFinite(cap) || cap <= 0) return
  const ratio = cap / baseline
  if (!Number.isFinite(ratio)) return
  if (ratio < 0.01) return '<0.01×'
  return (ratio >= 100 ? whole : precise).format(ratio) + '×'
}
