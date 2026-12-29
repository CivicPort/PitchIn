// The family jar, a shared goal people fill with earned minutes, and chore streaks.
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { issue } from './users.ts'

export async function currentJar(db: Db) {
  const jar = await one(db, `select id, name, goal, status from jars where status in ('open','full')`)
  const past = await all(db, `select id, name from jars where status='enjoyed' order by id desc limit 10`)
  if (!jar) return { jar: null, past }
  const gifts = await all(
    db,
    `select u.name, sum(g.minutes)::int minutes from jar_gifts g join users u on u.id=g.user_id
      where g.jar_id=$1 group by u.id order by min(g.id)`,
    [jar.id],
  )
  return { jar: { ...jar, gifts, saved: gifts.reduce((n, g) => n + g.minutes, 0) }, past }
}
export async function startJar(db: Db, admin: number, name: string, goal: number) {
  const r = await db.query(
    'insert into jars (name, goal, created_by) values ($1,$2,$3) on conflict do nothing',
    [name, goal, admin],
  )
  if (!r.rowCount) throw new Oops('Finish or cancel the current jar first.', 409)
}
/** Lock the jar so two people cannot overfill it, or add to it while it is being cancelled. */
async function lockJar(db: Db, id: number, status: string[], message: string) {
  const jar = await one(db, 'select * from jars where id=$1 for no key update', [id])
  if (!jar) throw new Oops('Jar not found.', 404)
  if (!status.includes(jar.status)) throw new Oops(message, 409)
  return jar as { goal: number }
}
export const putIn = (user: number, id: number, minutes: number) =>
  tx(async db => {
    const j = await lockJar(db, id, ['open'], 'This jar is not taking minutes anymore.')
    const left =
      j.goal -
      (await one(db, 'select coalesce(sum(minutes),0)::int n from jar_gifts where jar_id=$1', [id])).n
    if (minutes > left) throw new Oops(`The jar only needs ${left} more minute${left === 1 ? '' : 's'}.`, 409)
    await issue(db, 'jar', user, -minutes * USD, true)
    await db.query('insert into jar_gifts (jar_id, user_id, minutes) values ($1,$2,$3)', [id, user, minutes])
    if (minutes === left) await db.query(`update jars set status='full' where id=$1`, [id])
  })
/** Everyone gets back exactly what they put in. */
export const cancelJar = (id: number) =>
  tx(async db => {
    await lockJar(db, id, ['open', 'full'], 'This jar is already finished.')
    await db.query(`update jars set status='cancelled' where id=$1`, [id])
    for (const g of await all(
      db,
      'select user_id, sum(minutes)::int n from jar_gifts where jar_id=$1 group by user_id order by user_id',
      [id],
    ))
      await issue(db, 'jar_back', g.user_id, g.n * USD, true)
  })
export const enjoyJar = (id: number) =>
  tx(async db => {
    await lockJar(db, id, ['full'], 'This jar is not full yet.')
    await db.query(`update jars set status='enjoyed' where id=$1`, [id])
  })

const DAY = 864e5
/** Days in a row with a confirmed chore. A streak is still alive today if the last chore was yesterday. Days are YYYY-MM-DD, any order. */
export function streak(days: string[], today: string) {
  const ds = [...new Set(days)].map(d => Date.parse(d) / DAY).sort((a, b) => a - b)
  const now = Date.parse(today) / DAY
  let run = 0
  let best = 0
  let last = -Infinity
  for (const d of ds) {
    run = d === last + 1 ? run + 1 : 1
    last = d
    best = Math.max(best, run)
  }
  return { now: last >= now - 1 ? run : 0, best, today: last >= now }
}
export const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return /^[A-Za-z]/.test(tz)
  } catch {
    return false
  }
}
/** Chores count on the day they were done where the person is, not the day an admin confirmed them. */
export async function myStreak(db: Db, user: number, tz: string) {
  const zone = validZone(tz) ? tz : 'UTC'
  const days = await all(
    db,
    `select distinct ((created_at at time zone $2)::date)::text d from chore_done
      where user_id=$1 and status='confirmed'`,
    [user, zone],
  )
  const t = await one(
    db,
    `select ((now() at time zone $1)::date)::text d,
      (select count(*)::int from chore_done where user_id=$2 and status='confirmed') n`,
    [zone, user],
  )
  return {
    ...streak(
      days.map(x => x.d),
      t.d,
    ),
    confirmed: t.n as number,
  }
}
