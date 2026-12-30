// The Bank. Minutes left in it grow by a set percentage every month, whatever happens in a market.
import { closeBonds } from './bonds.ts'
import { enterBank } from './chores.ts'
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { closeFund } from './fund.ts'
import { freePledges, pledged, pledges } from './loans.ts'
import { issue } from './users.ts'

export const savedBy = async (db: Db, user: number) =>
  (await one(db, 'select coalesce(sum(amount),0)::bigint n from bank_moves where user_id=$1', [user]))
    .n as number

export async function myBank(db: Db, user: number) {
  const { bank, bank_rate } = await one(db, 'select bank, bank_rate from play_settings')
  const growth = await one(
    db,
    `select coalesce(sum(amount),0)::bigint n from bank_moves where user_id=$1 and kind='growth'`,
    [user],
  )
  const { next } = await one(db, `select date_trunc('month', now()) + interval '1 month' as next`)
  return { on: bank, rate: bank_rate, saved: await savedBy(db, user), grown: growth.n, next }
}

export const putInBank = (user: number, minutes: number) =>
  tx(async db => {
    await enterBank(db, user, 'bank')
    await payIn(db, user, minutes * USD)
  })
export async function payIn(db: Db, user: number, amount: number) {
  await issue(db, 'bank_in', user, -amount, true)
  await db.query(`insert into bank_moves (user_id, kind, amount) values ($1,'in',$2)`, [user, amount])
}
/** Takes out whole minutes, or everything when minutes is null. What is promised for a loan stays. */
export const takeFromBank = (user: number, minutes: number | null) =>
  tx(async db => {
    await enterBank(db, user, 'bank')
    const locked = await pledged(db, user, 'savings')
    const free = Math.max(0, (await savedBy(db, user)) - locked)
    const amount = minutes === null ? free : minutes * USD
    if (locked && (amount < 1 || amount > free))
      throw new Oops(`${locked / USD} minutes are promised for your loan. Pay it back first.`, 409)
    if (amount < 1 || amount > free) throw new Oops('You do not have that many minutes in the Bank.', 409)
    await payOut(db, user, amount)
  })
export async function payOut(db: Db, user: number, amount: number) {
  await db.query(`insert into bank_moves (user_id, kind, amount) values ($1,'out',$2)`, [user, -amount])
  await issue(db, 'bank_out', user, amount, true)
}

/**
 * Adds growth for the time from the last payment up to `until`. Minutes count for the part of the month they were in
 * the Bank, so putting some in halfway through earns half as much, and moving them in and out gains nothing.
 */
async function addGrowth(db: Db, from: Date, until: Date) {
  await db.query(
    `insert into bank_moves (user_id, kind, amount, created_at)
      select user_id, 'growth', grown, $2 from (
        select user_id, floor(sum(
            amount * extract(epoch from $2::timestamptz - greatest(created_at, $1::timestamptz))
          ) / extract(epoch from interval '1 month' + date_trunc('month', $1::timestamptz)
            - date_trunc('month', $1::timestamptz)) * (select bank_rate from play_settings) / 100)::bigint grown
        from bank_moves where created_at < $2 group by user_id) g
      where grown > 0`,
    [from, until],
  )
  await db.query('update play_settings set bank_paid_until=$1', [until])
}

/** Pays growth for every month that has ended, one month at a time. True when it paid something. */
export const payMonthlyGrowth = () =>
  tx(async db => {
    let paid = false
    for (;;) {
      const s = await one(
        db,
        `select bank, bank_paid_until paid, date_trunc('month', bank_paid_until) + interval '1 month' as ends,
          date_trunc('month', bank_paid_until) + interval '1 month' <= clock_timestamp() as due
        from play_settings for update`,
      )
      if (!s.bank || !s.due) return paid
      await addGrowth(db, s.paid, s.ends)
      paid = true
    }
  })

/** Turning it off pays everyone's growth so far and gives all their minutes back, from bonds and the fund too. */
export const turnBank = (on: boolean) =>
  tx(async db => {
    const s = await one(db, 'select bank, chores, bank_paid_until paid from play_settings for update')
    if (s.bank === on) return
    if (on) {
      if (!s.chores) throw new Oops('The Bank holds minutes, so turn on chores first.', 409)
      await db.query('update play_settings set bank=true, bank_paid_until=clock_timestamp()')
      return
    }
    await freePledges(db, pledges)
    await closeBonds(db)
    await closeFund(db)
    const { now } = await one(db, 'select clock_timestamp() now')
    await addGrowth(db, s.paid, now)
    for (const x of await all(
      db,
      'select user_id, sum(amount)::bigint n from bank_moves group by user_id having sum(amount) > 0 order by user_id',
    ))
      await payOut(db, x.user_id, x.n)
    await db.query('update play_settings set bank=false')
  })
/** Bond rates move up too when they have to, so bonds always grow more than savings. */
export const setBankRate = (db: Db, percent: number) =>
  db.query(
    `update play_settings set bank_rate=$1::int, bond_rate_1=greatest(bond_rate_1, $1::int + 1),
      bond_rate_3=greatest(bond_rate_3, $1::int + 2), bond_rate_6=greatest(bond_rate_6, $1::int + 3)`,
    [percent],
  )
