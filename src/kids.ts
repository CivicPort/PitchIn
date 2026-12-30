// What parents see of each kid: what they have, how that changed, and what they earned and spent. Kids are only ever
// held against their own past, never against each other.
import { myBank } from './bank.ts'
import { lostBucket } from './bets.ts'
import { myBonds } from './bonds.ts'
import { all, one, Oops, type Db } from './db.ts'
import { fundIds, FUNDS, myFund, SHARE } from './fund.ts'
import { myStreak, validZone } from './jar.ts'
import { myLoan } from './loans.ts'
import { betWorth } from './market-prices.ts'

const KID = `select id, name, avatar, created_at from users where role='member' and not is_bot`
export async function findKid(db: Db, id: number) {
  const kid = await one(db, `${KID} and id=$1`, [id])
  if (!kid) throw new Oops('Person not found.', 404)
  return kid
}

/** What someone has right now, part by part. It adds up to what their own Home says. */
async function hasNow(db: Db, user: number) {
  const cash = await one(
    db,
    `select sum(balance) filter (where kind='wallet')::bigint wallet, sum(balance) filter (where kind='hold')::bigint hold
      from accounts where user_id=$1 and chores`,
    [user],
  )
  const savings = await myBank(db, user)
  const bonds = await myBonds(db, user)
  const fund = await myFund(db, user)
  const waiting = await one(
    db,
    `select coalesce(sum(amount),0)::bigint n from fund_orders where user_id=$1 and kind='buy' and status='waiting'`,
    [user],
  )
  const parts = {
    use: cash.wallet as number,
    savings: savings.saved,
    bonds: bonds.list.reduce((sum, bond) => sum + bond.amount, 0) as number,
    funds: (fund.on ? fund.funds!.reduce((sum, one: any) => sum + one.worth, 0) : 0) + waiting.n,
    bets: (await betWorth(db, user)).mv + cash.hold,
  }
  return { parts, total: Object.values(parts).reduce((sum, part) => sum + part, 0) }
}

/**
 * What each thing in the Bank, and betting, has earned or lost someone. `gain` counts everything so far, with what they
 * already took out, so selling a fund that went down does not hide it.
 */
async function gains(db: Db, user: number) {
  const { saved, grown, rate } = await myBank(db, user)
  const { list } = await myBonds(db, user)
  const past = await one(
    db,
    `select coalesce(sum(paid - amount), 0)::bigint gain, count(*)::int n from bonds where user_id=$1 and status<>'open'`,
    [user],
  )
  const funds = await all(
    db,
    `select f.id, w.worth, o.put, o.got, o.waiting
      from funds f left join fund_holdings h on h.fund=f.id and h.user_id=$1
      cross join lateral (select coalesce(floor(h.shares::numeric * f.price / ${SHARE}), 0)::bigint worth) w
      cross join lateral (select
          coalesce(sum(amount) filter (where kind='buy' and status='done'), 0)::bigint put,
          coalesce(sum(paid) filter (where kind='sell' and status='done'), 0)::bigint got,
          coalesce(sum(amount) filter (where kind='buy' and status='waiting'), 0)::bigint waiting
        from fund_orders where user_id=$1 and fund=f.id) o`,
    [user],
  )
  const bets = await one(
    db,
    `select coalesce(sum(e.amount), 0)::bigint gain, count(distinct q.id)::int n
      from accounts a join entries e on e.account_id=a.id join transfers t on t.id=e.transfer_id
      join markets m on m.id=t.market_id join questions q on q.id=m.question_id
      where a.user_id=$1 and a.chores and q.state in ('PAID','VOID')`,
    [user],
  )
  const inFunds = fundIds.flatMap(id =>
    funds
      .filter(fund => fund.id === id && (fund.put || fund.waiting))
      .map(({ worth, put, got, waiting }) => {
        return { name: FUNDS[id].name, worth, put, got, waiting, gain: (worth + got - put) as number }
      }),
  )
  return {
    savings: { saved, rate, gain: grown as number },
    bonds: {
      list: list.map(({ id, amount, pays, ends_at }) => ({ id, amount, pays, ends_at })),
      ended: past.n as number,
      gain: past.gain as number,
    },
    funds: inFunds,
    bets: { ended: bets.n as number, gain: bets.gain as number },
    /** The Bank as a whole. Bets are kept apart: they are not a way to invest. */
    gain: (grown + past.gain + inFunds.reduce((sum, fund) => sum + fund.gain, 0)) as number,
  }
}

/**
 * What someone had once a day for the last `days` days, worked out from everything that moved. Minutes in a bet count as
 * what was paid for them until the bet is settled.
 */
async function history(db: Db, user: { id: number; created_at: Date }, days: number, total: number) {
  const past = await all(
    db,
    `with days as (
        select now() - make_interval(days => n) as at from generate_series(1, $2::int) n
          where now() - make_interval(days => n) >= $3::timestamptz
      ), moves as (
        select case when q.id is null then t.created_at when q.state in ('PAID','VOID') then greatest(last.at, over.at) end as at, e.amount
          from accounts a join entries e on e.account_id=a.id join transfers t on t.id=e.transfer_id
          left join markets m on m.id=t.market_id left join questions q on q.id=m.question_id
          left join lateral (select max(created_at) at from transfers where market_id=t.market_id) last on q.id is not null
          left join lateral (select max(ended_at) at from bets where question_id=q.id) over on true
          where a.user_id=$1 and a.chores
        union all select created_at, amount from bank_moves where user_id=$1
        union all select bought_at, amount from bonds where user_id=$1
        union all select closed_at, -amount from bonds where user_id=$1 and closed_at is not null
        union all select created_at, amount from fund_orders where user_id=$1 and kind='buy' and status in ('waiting','done')
        union all select done_at, -amount from fund_orders where user_id=$1 and kind='buy' and status='done'
      )
      select d.at, coalesce((select sum(amount) from moves where at <= d.at), 0)::bigint
        + coalesce((select sum(floor(held.shares::numeric * price.price / ${SHARE})) from (
            select fund, sum(case when kind='buy' then shares else -shares end) shares from fund_orders
              where user_id=$1 and status='done' and done_at <= d.at group by fund) held
          cross join lateral (select price from fund_prices p where p.fund=held.fund and p.at <= d.at
            order by p.at desc limit 1) price), 0)::bigint as total
        from days d order by d.at`,
    [user.id, days, user.created_at],
  )
  return [...past, { at: new Date(), total }] as { at: Date; total: number }[]
}

/** Earned and spent in each of the last weeks, which start on Monday where the parent is. */
const EARNED = `('earned','badge')`
const SPENT = `('reward','refund','loan_down','loan_pay','jar','jar_back')`
export const weekly = (db: Db, user: number, tz: string, weeks = 8) =>
  all(
    db,
    `with weeks as (select date_trunc('week', now() at time zone $2) - make_interval(weeks => n) as start
        from generate_series(0, $3::int - 1) n),
      moved as (select date_trunc('week', t.created_at at time zone $2) as start, t.kind, e.amount
        from accounts a join entries e on e.account_id=a.id join transfers t on t.id=e.transfer_id
        where a.user_id=$1 and a.chores and a.kind='wallet' and (t.kind in ${EARNED} or t.kind in ${SPENT}))
      select to_char(w.start, 'YYYY-MM-DD') as week,
        coalesce(sum(m.amount) filter (where m.kind in ${EARNED}), 0)::bigint earned,
        greatest(0, -coalesce(sum(m.amount) filter (where m.kind in ${SPENT}), 0))::bigint spent
        from weeks w left join moved m on m.start=w.start group by w.start order by w.start`,
    [user, validZone(tz) ? tz : 'UTC', weeks],
  ) as Promise<{ week: string; earned: number; spent: number }[]>

async function summary(db: Db, kid: any, tz: string, days: number) {
  const { parts, total } = await hasNow(db, kid.id)
  const streak = await myStreak(db, kid.id, tz)
  const loan = await myLoan(db, kid.id)
  return {
    id: kid.id as number,
    name: kid.name as string,
    avatar: kid.avatar as string | null,
    parts,
    total,
    streak,
    loan: loan?.status === 'open' || loan?.status === 'waiting' ? loan : null,
    history: await history(db, kid, days, total),
  }
}
/** By name, so nobody comes first for having more. */
export async function allKids(db: Db, tz: string) {
  const found = []
  for (const kid of await all(db, `${KID} order by lower(name)`)) found.push(await summary(db, kid, tz, 30))
  return found
}
export async function oneKid(db: Db, id: number, tz: string) {
  const kid = await findKid(db, id)
  return {
    ...(await summary(db, kid, tz, 90)),
    weeks: await weekly(db, id, tz),
    gains: await gains(db, id),
    bucket: await lostBucket(db, id),
  }
}
