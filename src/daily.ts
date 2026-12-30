// Handing out chores every day, or once a week, without a parent doing it.
import { assignLock, deal, give } from './chores.ts'
import { all, one, Oops, pool, tx, type Db } from './db.ts'
import { validZone } from './jar.ts'
import { PLAYS } from './users.ts'

export type Who = 'no' | 'mix' | 'all' | 'one'
export type Plan = {
  on: boolean
  tz: string
  chores: { id: number; who: Who; user?: number; day?: number }[]
  people: number[]
}
type Chore = { id: number; name: string; minutes: number; daily: Who; daily_for: number | null }

const PEOPLE = `select u.id from users u where ${PLAYS} and not u.is_bot and coalesce(u.daily, u.role<>'admin') order by u.id`
const TODAY = `(now() at time zone s.daily_zone)::date`
const DUE = `select ch.id, ch.name, ch.minutes, ch.daily, ch.daily_for from chores ch, play_settings s
  where s.daily and s.chores and ch.active and ch.daily<>'no' and (ch.daily_on is null or ch.daily_on < ${TODAY})
    and (ch.daily_day is null or ch.daily_day = extract(dow from ${TODAY}))`

export const dailyPlan = async (db: Db) => ({
  on: (await one(db, 'select daily from play_settings')).daily as boolean,
  chores: await all(db, `select id, daily who, daily_for as user, daily_day as day from chores where active`),
  people: (await all(db, PEOPLE)).map(p => p.id as number),
})

/** Saves who does what, and hands out what is new today at once. Turning it off leaves what is already on people's lists. */
export const planDaily = (admin: number, { on, tz, chores, people }: Plan) =>
  tx(async db => {
    await assignLock(db)
    const players = (await all(db, `select u.id from users u where ${PLAYS} and not u.is_bot`)).map(p => p.id)
    if ([...people, ...chores.filter(c => c.who === 'one').map(c => c.user)].some(p => !players.includes(p)))
      throw new Oops('Choose people who play.')
    if (on && !people.length && chores.some(c => c.who === 'mix' || c.who === 'all'))
      throw new Oops('Tick at least one person.')
    await db.query('update users set daily = id=any($1) where not is_bot', [people])
    for (const { id, who, user, day } of chores)
      await db.query('update chores set daily=$2, daily_for=$3, daily_day=$4 where id=$1 and active', [
        id,
        who,
        who === 'one' ? user : null,
        day ?? null,
      ])
    await db.query('update play_settings set daily=$1, daily_zone=$2, daily_by=$3', [
      on,
      validZone(tz) ? tz : 'UTC',
      admin,
    ])
    return handOut(db)
  })

/** Called all day by the worker. There is something to do once a day, just after midnight where the family is. */
export async function handOutDaily() {
  if (!(await one(pool, `${DUE} limit 1`))) return false
  return tx(async db => {
    await assignLock(db)
    return (await handOut(db)) > 0
  })
}

/**
 * A chore still on someone's list stays there and no second one is added, and one that was done today is not given
 * again. One that waits for a parent to confirm it from an earlier day does not hold up today's.
 */
async function handOut(db: Db) {
  const due = (await all(db, DUE)) as Chore[]
  if (!due.length) return 0
  const { daily_by: admin } = await one(db, 'select daily_by from play_settings')
  const people = (await all(db, PEOPLE)).map(p => p.id as number)
  const players = (await all(db, `select u.id from users u where ${PLAYS} and not u.is_bot`)).map(p => p.id)
  const taken = await all(
    db,
    `select d.user_id, d.name from chore_done d, play_settings s where d.status='assigned'
      or d.status in ('waiting','confirmed') and (d.created_at at time zone s.daily_zone)::date=${TODAY}`,
  )
  const has = (chore: Chore, user?: number) =>
    taken.some(t => t.name === chore.name && (user === undefined || t.user_id === user))
  let given = 0
  const hand = async (user: number, chore: Chore) => {
    await give(db, admin, user, chore)
    given++
  }
  for (const chore of due) {
    const whose =
      chore.daily === 'all' ? people : chore.daily === 'one' ? players.filter(p => p === chore.daily_for) : []
    for (const user of whose) if (!has(chore, user)) await hand(user, chore)
  }
  // Dealt last, so it evens out what everyone got above and what they still had to do.
  const mix = due.filter(chore => chore.daily === 'mix' && !has(chore))
  if (mix.length && people.length) {
    const loads = await all(
      db,
      `select u.id, coalesce(sum(d.minutes),0)::int load from users u
        left join chore_done d on d.user_id=u.id and d.status='assigned' where u.id=any($1) group by u.id`,
      [people],
    )
    for (const { user, chore } of deal(mix, loads as { id: number; load: number }[])) await hand(user, chore)
  }
  await db.query(`update chores set daily_on=${TODAY} from play_settings s where chores.id=any($1)`, [
    due.map(chore => chore.id),
  ])
  return given
}
