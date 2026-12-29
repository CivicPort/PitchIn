// Playing for chores. People bet minutes instead of cash, and minutes they lose become chores.
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { giveStart, grant } from './users.ts'

export const playSettings = (c: Db) => one(c, 'select chores, start_minutes from play_settings') as Promise<{ chores: boolean; start_minutes: number }>
export const savePlaySettings = (chores: boolean, startMinutes: number) => tx(async c => {
  await c.query('update play_settings set chores=$1, start_minutes=$2', [chores, startMinutes]); await giveStart(c)
})

/** What each person lost overall, from the ledger, so selling at a loss before the end does not avoid chores. */
const LOSSES = `select a.user_id, -sum(e.amount)::bigint lost from transfers t join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id join users u on u.id=a.user_id
  where t.market_id=any($1) and not u.is_bot group by a.user_id having sum(e.amount) < 0 order by a.user_id`
export const recordDebts = (c: Db, question: number, markets: number[]) =>
  c.query(`insert into chore_debts (question_id, user_id, lost, minutes) select $2, user_id, lost, ceil(lost/${USD}.0) from (${LOSSES}) x`, [markets, question])
/** A void market costs nobody chores, so anyone left short gets their minutes back. */
export async function returnLosses(c: Db, _question: number, markets: number[]) {
  for (const l of await all(c, LOSSES, [markets])) await grant(c, l.user_id, l.lost, true)
}

const OWED = `(coalesce((select sum(minutes) from chore_debts where user_id=u.id),0) - coalesce((select sum(counted) from chore_done where user_id=u.id),0))::int`
export const owed = async (c: Db, user: number) => (await one(c, `select ${OWED} owed from users u where id=$1`, [user])).owed as number
export const choreList = (c: Db) => all(c, 'select id, name, minutes from chores where active order by minutes, name')

export const myChores = async (c: Db, user: number) => ({
  owed: await owed(c, user), chores: await choreList(c),
  debts: await all(c, `select d.question_id, q.title, d.lost, d.minutes, d.created_at from chore_debts d join questions q on q.id=d.question_id where d.user_id=$1 order by d.created_at desc limit 100`, [user]),
  done: await all(c, 'select id, name, minutes, counted, status, created_at from chore_done where user_id=$1 order by id desc limit 100', [user]),
})
export const adminChores = async (c: Db) => ({
  settings: await playSettings(c), chores: await choreList(c),
  waiting: await all(c, `select d.id, d.user_id, u.name person, d.name, d.minutes, d.created_at from chore_done d join users u on u.id=d.user_id where d.status='waiting' order by d.id`),
  owing: await all(c, `select * from (select u.id, u.name, ${OWED} owed from users u where not is_bot) x where owed>0 order by owed desc, name`),
})
export const addChore = (c: Db, name: string, minutes: number) => c.query('insert into chores (name, minutes) values ($1,$2)', [name, minutes])
export const removeChore = (c: Db, id: number) => c.query('update chores set active=false where id=$1', [id])

/** The person's row is locked so two quick taps, or two admins, cannot count the same minutes twice. */
const lockUser = (c: Db, user: number) => c.query('select 1 from users where id=$1 for no key update', [user])
export const markDone = (user: number, chore: number) => tx(async c => {
  await lockUser(c, user)
  const ch = await one(c, 'select name, minutes from chores where id=$1 and active', [chore])
  if (!ch) throw new Oops('Choose a chore from the list.')
  const w = await one(c, `select coalesce(sum(minutes),0)::int m from chore_done where user_id=$1 and status='waiting'`, [user])
  if (await owed(c, user) - w.m <= 0) throw new Oops(w.m ? 'The chores waiting to be confirmed already cover what you owe.' : 'You do not owe any chores.', 409)
  await c.query('insert into chore_done (user_id, name, minutes) values ($1,$2,$3)', [user, ch.name, ch.minutes])
})
export const decideDone = (admin: number, id: number, ok: boolean) => tx(async c => {
  const d = await one(c, 'select user_id from chore_done where id=$1', [id])
  if (!d) throw new Oops('Chore not found.', 404)
  await lockUser(c, d.user_id)
  const x = await one(c, 'select minutes, status from chore_done where id=$1 for no key update', [id])
  if (x.status !== 'waiting') throw new Oops('This was already decided.', 409)
  if (ok && d.user_id === admin && await one(c, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin])) throw new Oops('Another admin has to confirm your chores.', 403)
  const counted = ok ? Math.max(0, Math.min(x.minutes, await owed(c, d.user_id))) : 0
  if (counted) await grant(c, d.user_id, counted * USD, true) // finished chores can be bet again
  await c.query('update chore_done set status=$2, counted=$3, decided_by=$4 where id=$1', [id, ok ? 'confirmed' : 'declined', counted, admin])
})
