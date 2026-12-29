export type Split = { total: number; own: number; onOwn: number; onGrowth: number }
/** Splits what an amount becomes into the amount itself, growth on it, and growth on the growth added before. */
export function compound(own: number, percent: number, months: number): Split {
  const total = Math.floor(own * (1 + percent / 100) ** months + 1e-6)
  const onOwn = Math.min(total - own, Math.round((own * percent * months) / 100))
  return { total, own, onOwn, onGrowth: total - own - onOwn }
}
