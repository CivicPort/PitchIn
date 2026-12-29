/** now and best are days in a row. confirmed is how many chores an admin has confirmed. */
export type Streak = { now: number; best: number; today: boolean; confirmed: number }
export type Badge = { name: string; goal: number; of: 'days' | 'chores' }

/** Easiest first. */
export const BADGES: Badge[] = [
  { name: 'First Pitch In', goal: 1, of: 'chores' },
  { name: 'On a Roll', goal: 3, of: 'days' },
  { name: 'Helping Hand', goal: 10, of: 'chores' },
  { name: 'Whole Week', goal: 7, of: 'days' },
  { name: 'Super Helper', goal: 25, of: 'chores' },
  { name: 'Two Weeks Strong', goal: 14, of: 'days' },
  { name: 'House Hero', goal: 50, of: 'chores' },
  { name: 'Unstoppable', goal: 30, of: 'days' },
  { name: 'Chore Champion', goal: 100, of: 'chores' },
]
export const howTo = ({ goal, of }: Badge) =>
  of === 'days' ? `${goal} days in a row` : goal === 1 ? 'Your first chore' : `${goal} chores`

/** A badge is kept for good, so a broken streak never takes one away. */
export const earned = (s: Streak) => BADGES.filter(b => (b.of === 'days' ? s.best : s.confirmed) >= b.goal)

/** The closest badge still to earn, and how much is left. A streak badge counts from the streak going on now. */
export function nextBadge(s: Streak) {
  const have = earned(s)
  const done = (b: Badge) => (b.of === 'days' ? s.now : s.confirmed)
  const badge = BADGES.filter(b => !have.includes(b)).sort((a, b) => done(b) / b.goal - done(a) / a.goal)[0]
  if (!badge) return null
  const left = badge.goal - done(badge)
  const what =
    badge.of === 'days' ? (left === 1 ? 'day in a row' : 'days in a row') : left === 1 ? 'chore' : 'chores'
  return { badge, done: done(badge), left: `${left} more ${what}` }
}
