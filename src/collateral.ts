// How a loan is shared out over what someone promises for it. The app shows this before they ask, and the server decides
// with it, so it uses nothing from either.
export type Promised = { id: string; bond?: number; worth: number; cover: number }

/** The most of a loan this can stand for. `cover` is in percent: at 150, 60 minutes stand for 40. */
export const standsFor = (p: Promised) => Math.floor((p.worth * 100) / p.cover)
const ORDER = ['bond', 'savings', 'steady', 'market', 'wild']
/**
 * Bonds come first, biggest first, because a whole bond is locked anyway. Then savings, and then the calmest fund. What
 * is not needed is left out. `left` is what nothing covers.
 */
export function shareOut<T extends Promised>(borrowed: number, promises: T[]) {
  let left = borrowed
  const used: (T & { covers: number; locks: number })[] = []
  for (const p of [...promises].sort(
    (a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id) || b.worth - a.worth,
  )) {
    const covers = Math.min(left, standsFor(p))
    if (covers <= 0) continue
    left -= covers
    used.push({ ...p, covers, locks: p.bond ? p.worth : needs(covers, p.cover) })
  }
  return { used, left }
}
/** What has to be locked to stand for that much of a loan. */
export const needs = (covers: number, cover: number) => Math.ceil((covers * cover) / 100)
