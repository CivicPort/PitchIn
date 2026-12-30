// Playing for chores. People earn minutes by doing chores, bet them instead of cash, and spend them on rewards.
import { randomInt } from 'node:crypto'
import { USD } from './config.ts'
import { all, lockNumber, one, Oops, pool, tx, type Db } from './db.ts'
import { validZone } from './jar.ts'
import { isOverdue, LATE, payForChore } from './loans.ts'
import { PRICE_NOW } from './prices.ts'
import { issue } from './users.ts'

export const settings = (db: Db) =>
  one(
    db,
    'select chores, betting, self_only, bet_cap, bank, bonds, fund, inflation, borrowing from play_settings',
  ) as Promise<{
    chores: boolean
    betting: boolean
    self_only: boolean
    bet_cap: number
    bank: boolean
    bonds: boolean
    fund: boolean
    inflation: boolean
    borrowing: boolean
  }>
/** Checks that this part of the Bank is on, then lets one person make one move at a time. */
export async function enterBank(db: Db, user: number, part: 'bank' | 'bonds' | 'fund') {
  const settings = await one(db, 'select * from play_settings for share')
  if (!settings[part]) {
    const name = { bank: 'The Bank is', bonds: 'Bonds are', fund: 'The funds are' }[part]
    throw new Oops(`${name} turned off.`, 409)
  }
  await db.query('select 1 from users where id=$1 for no key update', [user])
  return settings
}

export const turnChores = async (db: Db, on: boolean) => {
  const { rowCount } = await db.query(
    'update play_settings set chores=$1 where (betting and not self_only and not bank) or $1',
    [on],
  )
  if (!rowCount)
    throw new Oops('Set betting to “Everything” and turn the Bank off before you switch to money.', 409)
}

/** all: any market. self: people can only bet on themselves. off: nobody can bet. */
export type Betting = 'all' | 'self' | 'off'
/** Takes effect on new bets at once. stopBetting in questions.ts then hands back what was waiting. */
export const setBetting = async (db: Db, mode: Betting) => {
  const { rowCount } = await db.query(
    `update play_settings set betting=$1<>'off', self_only=$1='self' where chores or $1='all'`,
    [mode],
  )
  if (!rowCount) throw new Oops('Turn on chores first.', 409)
}
export const setBetCap = (db: Db, minutes: number) =>
  db.query('update play_settings set bet_cap=$1', [minutes])
/** How betting minutes turned out, counting finished markets only. Nets come from the ledger. */
export async function results(db: Db, user: number) {
  const nets = `select a.user_id, m.question_id, sum(e.amount)::bigint net from transfers t
    join markets m on m.id=t.market_id join questions q on q.id=m.question_id
    join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id
      where q.chores and q.state in ('PAID','VOID') and a.user_id is not null group by 1,2`
  const mine = await one(
    db,
    `select count(*) filter (where net<>0)::int markets, count(*) filter (where net>0)::int won,
      coalesce(sum(net),0)::bigint net from (${nets}) n join questions q on q.id=n.question_id
      where user_id=$1 and q.about_id is distinct from $1`,
    [user],
  )
  // Bets on yourself are counted apart, because you decide how those turn out.
  const own = await one(
    db,
    `select count(*) filter (where q.result=0)::int kept, count(*)::int bets, coalesce(sum(net),0)::bigint net
      from (${nets}) n join questions q on q.id=n.question_id
      where user_id=$1 and q.about_id=$1 and q.state='PAID'`,
    [user],
  )
  const bet = `coalesce(sum(case when maker_id=$1 then maker_bought else 0 end + case when taker_id=$1 then taker_bought else 0 end),0)::bigint`
  const totals = await one(
    db,
    `select ${bet} bet from trades t join markets m on m.id=t.market_id join questions q on q.id=m.question_id
      where q.chores and q.state in ('PAID','VOID') and (maker_id=$1 or taker_id=$1)
        and q.about_id is distinct from $1`,
    [user],
  )
  const earned = await one(
    db,
    `select coalesce(sum(e.amount),0)::bigint n from transfers t join entries e on e.transfer_id=t.id
      join accounts a on a.id=e.account_id where t.kind='earned' and a.user_id=$1`,
    [user],
  )
  const family = await one(
    db,
    `select coalesce(sum(net) filter (where net>0 and not is_bot),0)::bigint won,
      coalesce(-sum(net) filter (where net<0 and not is_bot),0)::bigint lost,
      coalesce(sum(net) filter (where is_bot),0)::bigint starters
      from (select user_id, sum(net) net from (${nets}) n group by 1) p join users u on u.id=p.user_id`,
  )
  const plain = await one(
    db,
    `select coalesce(sum(b.amount),0)::bigint bet from bets b join questions q on q.id=b.question_id
      where b.user_id=$1 and b.status<>'open' and q.about_id is distinct from $1`,
    [user],
  )
  return {
    ...mine,
    own,
    bet: totals.bet + plain.bet,
    earned: earned.n,
    family,
    rewards: await listOf(db, 'rewards'),
  }
}

/** What someone lost in one market overall, from the ledger, so shares sold at a loss count too. */
export const lostIn = async (db: Db, user: number, question: number) =>
  Math.max(
    0,
    -(
      await one(
        db,
        `select coalesce(sum(e.amount),0)::bigint n from transfers t join markets m on m.id=t.market_id
  join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id where m.question_id=$2 and a.user_id=$1`,
        [user, question],
      )
    ).n,
  )

export type List = 'chores' | 'rewards'
/** For rewards, minutes is what they cost now and list_price is what an admin set. */
export const listOf = (db: Db, list: List) =>
  list === 'chores'
    ? all(db, 'select id, name, minutes, per_day from chores where active order by minutes, name')
    : all(
        db,
        `select r.id, r.name, ${PRICE_NOW} as minutes, r.minutes as list_price, r.automatic
          from rewards r, play_settings s where r.active order by r.minutes, r.name`,
      )
export const addTo = (db: Db, list: List, name: string, minutes: number) =>
  db.query(`insert into ${list} (name, minutes) values ($1,$2)`, [name, minutes])
export const setPerDay = async (db: Db, chore: number, times: number) => {
  const r = await db.query('update chores set per_day=$2 where id=$1 and active', [chore, times])
  if (!r.rowCount) throw new Oops('Not found.', 404)
}
export const setAutomatic = async (db: Db, reward: number, on: boolean) => {
  const r = await db.query('update rewards set automatic=$2 where id=$1 and active', [reward, on])
  if (!r.rowCount) throw new Oops('Not found.', 404)
}
export const removeFrom = (db: Db, list: List, id: number) =>
  db.query(`update ${list} set active=false where id=$1`, [id])

const MINE = 'select id, name, minutes, status, created_at from'
const WAITING = (table: string) =>
  `select d.id, d.user_id, u.name person, d.name, d.minutes, d.created_at from ${table} d
    join users u on u.id=d.user_id where d.status='waiting' order by d.id`
/** How often someone did each chore today, by name. One that an admin did not accept is not counted. */
const doneToday = (db: Db, user: number, tz: string) =>
  all(
    db,
    `select name, count(*)::int n from chore_done where user_id=$1 and status in ('waiting','confirmed')
      and (created_at at time zone $2)::date=(now() at time zone $2)::date group by name`,
    [user, validZone(tz) ? tz : 'UTC'],
  )
async function choresToday(db: Db, user: number, tz: string) {
  const today = new Map((await doneToday(db, user, tz)).map(d => [d.name, d.n]))
  return (await listOf(db, 'chores')).map(c => ({
    ...c,
    left: Math.max(0, c.per_day - (today.get(c.name) ?? 0)),
  }))
}
export const myChores = async (db: Db, user: number, tz = 'UTC') => ({
  chores: await choresToday(db, user, tz),
  rewards: await listOf(db, 'rewards'),
  todo: await all(
    db,
    `select id, name, minutes, sent_back from chore_done where user_id=$1 and status='assigned' order by id`,
    [user],
  ),
  done: await all(
    db,
    `${MINE} chore_done where user_id=$1 and status<>'assigned' order by id desc limit 50`,
    [user],
  ),
  claims: await all(db, `${MINE} reward_claims where user_id=$1 order by id desc limit 50`, [user]),
})
/** True for a chore, as `ch`, that is not on anyone's list and not waiting to be confirmed for someone it was given to. */
const NOBODY_HAS = `not exists (select 1 from chore_done d
  where d.name=ch.name and (d.status='assigned' or d.status='waiting' and d.assigned_by is not null))`
export const adminChores = async (db: Db) => ({
  free: (await all(db, `select id from chores ch where active and ${NOBODY_HAS}`)).map(ch => ch.id as number),
  chores: await listOf(db, 'chores'),
  rewards: await listOf(db, 'rewards'),
  done: await all(db, WAITING('chore_done')),
  claims: await all(db, WAITING('reward_claims')),
  redeemed: await all(
    db,
    `select c.id, u.name person, c.name, c.minutes, c.created_at, c.decided_by is null as automatic
      from reward_claims c join users u on u.id=c.user_id where c.status='given' order by c.id desc limit 20`,
  ),
  todo: await all(
    db,
    `select d.id, d.user_id, u.name person, d.name, d.minutes, d.sent_back from chore_done d
      join users u on u.id=d.user_id where d.status='assigned' order by lower(u.name), d.id`,
  ),
})

export const MAX_WAITING = 5
/** `tz` is where they are, because a day starts at their midnight. */
export const markDone = (user: number, chore: number, tz = 'UTC') =>
  tx(async db => {
    await db.query('select 1 from users where id=$1 for no key update', [user]) // one at a time, so the limit holds
    const ch = await one(db, 'select name, minutes, per_day from chores where id=$1 and active', [chore])
    if (!ch) throw new Oops('Choose a chore from the list.')
    // Doing a chore they were given finishes that one, so it cannot be counted twice.
    const given = await one(
      db,
      `select id from chore_done where user_id=$1 and name=$2 and status='assigned' order by id limit 1`,
      [user, ch.name],
    )
    if (given) return finish(db, user, given.id)
    const times = (await doneToday(db, user, tz)).find(d => d.name === ch.name)?.n ?? 0
    if (times >= ch.per_day)
      throw new Oops(
        ch.per_day === 1
          ? 'You already did this one today. It counts once a day.'
          : `You already did this one ${times} times today. That is the most for one day.`,
        409,
      )
    const w = await one(
      db,
      `select count(*)::int n from chore_done where user_id=$1 and status='waiting' and assigned_by is null`,
      [user],
    )
    if (w.n >= MAX_WAITING)
      throw new Oops(`You have ${MAX_WAITING} chores waiting. An admin needs to confirm those first.`, 409)
    await db.query('insert into chore_done (user_id, name, minutes) values ($1,$2,$3)', [
      user,
      ch.name,
      ch.minutes,
    ])
  })
/** The day it was done is what counts for streaks, so the date moves to now. */
async function finish(db: Db, user: number, id: number) {
  const r = await db.query(
    `update chore_done set status='waiting', sent_back=false, created_at=now()
      where id=$1 and user_id=$2 and status='assigned'`,
    [id, user],
  )
  if (!r.rowCount) throw new Oops('This chore is not on your list anymore.', 409)
}
export const completeChore = (user: number, id: number) => finish(pool, user, id)

export const assignLock = (db: Db) => db.query('select pg_advisory_xact_lock($1)', [lockNumber(7219)]) // so two admins cannot give the same chore out twice
export const give = (db: Db, admin: number, user: number, chore: { name: string; minutes: number }) =>
  db.query(
    `insert into chore_done (user_id, name, minutes, status, assigned_by) values ($1,$2,$3,'assigned',$4)`,
    [user, chore.name, chore.minutes, admin],
  )
export const assignChore = (admin: number, user: number, chore: number) =>
  tx(async db => {
    await assignLock(db)
    const ch = await one(db, 'select name, minutes from chores where id=$1 and active', [chore])
    if (!ch) throw new Oops('Choose a chore from the list.')
    if (!(await one(db, 'select 1 from users where id=$1 and not is_bot', [user])))
      throw new Oops('Person not found.', 404)
    if (
      await one(db, `select 1 from chore_done where user_id=$1 and name=$2 and status='assigned'`, [
        user,
        ch.name,
      ])
    )
      throw new Oops('They already have this chore.', 409)
    await give(db, admin, user, ch)
  })
export const unassignChore = async (db: Db, id: number) => {
  if (!(await db.query(`delete from chore_done where id=$1 and status='assigned'`, [id])).rowCount)
    throw new Oops('This chore was already completed or taken back.', 409)
}

const shuffle = <T>(xs: T[]) => {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
/** Deal chores at random but fairly: biggest first, each to whoever has the fewest minutes so far. Ties are random. */
export function deal<T extends { minutes: number }>(chores: T[], people: { id: number; load: number }[]) {
  const ps = shuffle(people).map(p => ({ ...p }))
  return shuffle(chores)
    .sort((a, totals) => totals.minutes - a.minutes)
    .map(chore => {
      const p = ps.reduce((least, x) => (x.load < least.load ? x : least))
      p.load += chore.minutes
      return { user: p.id, chore }
    })
}
/**
 * Deals out the chores nobody has yet, counting what each person was already given. With `only`, just those chores;
 * without it, the whole list.
 */
export const splitChores = (admin: number, users: number[], only?: number[]) =>
  tx(async db => {
    await assignLock(db)
    const people = await all(
      db,
      `select u.id, coalesce(sum(d.minutes),0)::int load from users u
        left join chore_done d on d.user_id=u.id and d.status='assigned' where u.id=any($1) and not u.is_bot
        group by u.id`,
      [users],
    )
    if (!people.length || people.length !== new Set(users).size) throw new Oops('Choose who gets chores.')
    const free = await all(
      db,
      `select name, minutes from chores ch
        where active and ${NOBODY_HAS} and ($1::bigint[] is null or ch.id=any($1))`,
      [only ?? null],
    )
    if (!free.length)
      throw new Oops(
        only ? 'Those chores are already given out.' : 'Every chore on the list is already given out.',
        409,
      )
    for (const x of deal(
      free as { name: string; minutes: number }[],
      people as { id: number; load: number }[],
    ))
      await give(db, admin, x.user, x.chore)
    return free.length
  })

/**
 * The minutes are taken now and come back only if the reward is turned down. `seen` is the price the person agreed to,
 * so nobody pays more than their screen said if prices rise at that moment. An automatic reward is redeemed at once.
 */
export const claimReward = (user: number, reward: number, seen?: number) =>
  tx(async db => {
    const r = await one(
      db,
      `select r.name, r.automatic, ${PRICE_NOW} as minutes from rewards r, play_settings s where r.id=$1 and r.active for share of s`,
      [reward],
    )
    if (!r) throw new Oops('Choose a reward from the list.')
    if (seen !== undefined && seen !== r.minutes)
      throw new Oops(`The price just changed to ${r.minutes} minutes. Check that you still want it.`, 409)
    if (await isOverdue(db, user)) throw new Oops(LATE, 409)
    await issue(db, 'reward', user, -r.minutes * USD, true)
    await db.query('insert into reward_claims (user_id, name, minutes, status) values ($1,$2,$3,$4)', [
      user,
      r.name,
      r.minutes,
      r.automatic ? 'given' : 'waiting',
    ])
  })

/** Locking the row first means two admins cannot both decide it. Nobody decides their own while there is another admin. */
async function decide(
  db: Db,
  table: 'chore_done' | 'reward_claims',
  admin: number,
  id: number,
  status: string,
) {
  const request = await one(
    db,
    `select user_id, minutes, status from ${table} where id=$1 for no key update`,
    [id],
  )
  if (!request) throw new Oops('Not found.', 404)
  if (request.status !== 'waiting') throw new Oops('This was already decided.', 409)
  if (
    request.user_id === admin &&
    (await one(db, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin]))
  )
    throw new Oops('Another admin has to decide this one.', 403)
  await db.query(`update ${table} set status=$2, decided_by=$3 where id=$1`, [id, status, admin])
  return request as { user_id: number; minutes: number }
}
export const decideDone = (admin: number, id: number, ok: boolean) =>
  tx(async db => {
    const x = await decide(db, 'chore_done', admin, id, ok ? 'confirmed' : 'declined')
    if (ok) await payForChore(db, x.user_id, x.minutes)
    else
      await db.query(
        `update chore_done set status='assigned', sent_back=true where id=$1 and assigned_by is not null`,
        [id],
      ) // back on their list to finish
  })
export const decideClaim = (admin: number, id: number, ok: boolean) =>
  tx(async db => {
    const x = await decide(db, 'reward_claims', admin, id, ok ? 'given' : 'returned')
    if (!ok) await issue(db, 'refund', x.user_id, x.minutes * USD, true)
  })
