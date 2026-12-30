// What a loan costs, for showing before someone borrows. The server decides what is charged: see src/loans.ts.
// All in tenths of a minute, so there are no rounding surprises.
export function owedAfter(borrowed: number, rate: number, weeks: number, capped = false) {
  let owed = borrowed * 10
  const most = capped ? borrowed * 15 : Infinity
  for (let i = 0; i < weeks; i++) owed = Math.min(owed + Math.round((owed * rate) / 100), most)
  return owed / 10
}
/** How far shares can fall before they no longer cover what was borrowed, in percent. */
export const roomToFall = (cover: number) => Math.floor(100 - 10_000 / cover)
/** The least of their own minutes someone has to put in. Promising savings or shares takes its place. */
export const leastDown = (price: number, terms: { down: number; most: number }, promised = false) =>
  Math.max(promised ? 0 : Math.ceil((price * terms.down) / 100), price - terms.most)
