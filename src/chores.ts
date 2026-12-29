// Playing for chores. People earn minutes by doing chores, bet them instead of cash, and spend them on rewards.
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { issue } from './users.ts'

export const choresOn = async (c: Db) => (await one(c, 'select chores from play_settings')).chores as boolean
export const turnChores = (c: Db, on: boolean) => c.query('update play_settings set chores=$1', [on])

/** What someone lost in one market overall, from the ledger, so shares sold at a loss count too. */
export const lostIn = async (c: Db, user: number, question: number) => Math.max(0, -(await one(c, `select coalesce(sum(e.amount),0)::bigint n from transfers t join markets m on m.id=t.market_id
  join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id where m.question_id=$2 and a.user_id=$1`, [user, question])).n)

export type List = 'chores' | 'rewards'
export const listOf = (c: Db, list: List) => all(c, `select id, name, minutes from ${list} where active order by minutes, name`)
export const addTo = (c: Db, list: List, name: string, minutes: number) => c.query(`insert into ${list} (name, minutes) values ($1,$2)`, [name, minutes])
export const removeFrom = (c: Db, list: List, id: number) => c.query(`update ${list} set active=false where id=$1`, [id])

const MINE = 'select id, name, minutes, status, created_at from'
const WAITING = (table: string) => `select d.id, d.user_id, u.name person, d.name, d.minutes, d.created_at from ${table} d join users u on u.id=d.user_id where d.status='waiting' order by d.id`
export const myChores = async (c: Db, user: number) => ({
  chores: await listOf(c, 'chores'), rewards: await listOf(c, 'rewards'),
  done: await all(c, `${MINE} chore_done where user_id=$1 order by id desc limit 50`, [user]),
  claims: await all(c, `${MINE} reward_claims where user_id=$1 order by id desc limit 50`, [user]),
})
export const adminChores = async (c: Db) => ({
  chores: await listOf(c, 'chores'), rewards: await listOf(c, 'rewards'), done: await all(c, WAITING('chore_done')), claims: await all(c, WAITING('reward_claims')),
})

export const MAX_WAITING = 5
export const markDone = (user: number, chore: number) => tx(async c => {
  await c.query('select 1 from users where id=$1 for no key update', [user]) // one at a time, so the limit holds
  const ch = await one(c, 'select name, minutes from chores where id=$1 and active', [chore])
  if (!ch) throw new Oops('Choose a chore from the list.')
  const w = await one(c, `select count(*)::int n from chore_done where user_id=$1 and status='waiting'`, [user])
  if (w.n >= MAX_WAITING) throw new Oops(`You have ${MAX_WAITING} chores waiting. An admin needs to confirm those first.`, 409)
  await c.query('insert into chore_done (user_id, name, minutes) values ($1,$2,$3)', [user, ch.name, ch.minutes])
})
/** The minutes are taken now and come back only if the reward is turned down. */
export const claimReward = (user: number, reward: number) => tx(async c => {
  const r = await one(c, 'select name, minutes from rewards where id=$1 and active', [reward])
  if (!r) throw new Oops('Choose a reward from the list.')
  await issue(c, 'reward', user, -r.minutes * USD, true)
  await c.query('insert into reward_claims (user_id, name, minutes) values ($1,$2,$3)', [user, r.name, r.minutes])
})

/** Locking the row first means two admins cannot both decide it. Nobody decides their own while there is another admin. */
async function decide(c: Db, table: 'chore_done' | 'reward_claims', admin: number, id: number, status: string) {
  const x = await one(c, `select user_id, minutes, status from ${table} where id=$1 for no key update`, [id])
  if (!x) throw new Oops('Not found.', 404)
  if (x.status !== 'waiting') throw new Oops('This was already decided.', 409)
  if (x.user_id === admin && await one(c, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin])) throw new Oops('Another admin has to decide this one.', 403)
  await c.query(`update ${table} set status=$2, decided_by=$3 where id=$1`, [id, status, admin])
  return x as { user_id: number; minutes: number }
}
export const decideDone = (admin: number, id: number, ok: boolean) => tx(async c => {
  const x = await decide(c, 'chore_done', admin, id, ok ? 'confirmed' : 'declined')
  if (ok) await issue(c, 'earned', x.user_id, x.minutes * USD, true)
})
export const decideClaim = (admin: number, id: number, ok: boolean) => tx(async c => {
  const x = await decide(c, 'reward_claims', admin, id, ok ? 'given' : 'returned')
  if (!ok) await issue(c, 'refund', x.user_id, x.minutes * USD, true)
})
