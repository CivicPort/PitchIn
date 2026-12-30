// Borrowing for a reward. Someone puts part of the price in, a parent approves, and the reward is theirs at once.
// The borrowed minutes never reach their wallet, so they cannot be bet, invested or spent on something else.
// A loan has a due date. While it is overdue, all chore minutes go to it and rewards and bets have to wait.
// Everything here locks the loan before the wallet, so two changes at once cannot block each other.
import { payOut, savedBy } from './bank.ts'
import { payBond } from './bonds.ts'
import { needs, shareOut, standsFor } from './collateral.ts'
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { FUNDS, fundIds, sellNow, SHARE, type FundId } from './fund.ts'
import { PRICE_NOW } from './prices.ts'
import { issue } from './users.ts'

const TENTH = USD / 10 // interest is rounded to a tenth of a minute, which is what people see
const WEEK = `interval '7 days'`
const OVERDUE = `(status='open' and due_at <= now())`

/** What someone can promise for a loan: their savings, one of their bonds, or their shares in a fund. */
export type Pledge = 'savings' | 'bond' | FundId
export type Chosen = { kind: Pledge; bond?: number }
export const pledges: Pledge[] = ['savings', 'bond', 'steady', 'market', 'wild']
/** What is locked for an open loan: units of savings, or shares. Lock the person or their shares before asking. */
export const pledged = async (db: Db, user: number, what: Pledge) =>
  (
    await one(
      db,
      `select coalesce(sum(p.locked),0)::bigint n from loan_pledges p join loans l on l.id=p.loan_id
        where l.user_id=$1 and l.status='open' and p.kind=$2`,
      [user, what],
    )
  ).n as number
/** When a parent turns the Bank, bonds or the funds off, everyone gets theirs back, so nothing stays locked. */
export const freePledges = (db: Db, which: Pledge[]) =>
  db.query(
    `delete from loan_pledges p using loans l where l.id=p.loan_id and l.status='open' and p.kind = any($1::text[])`,
    [which],
  )
/** What this person could promise, and the most each would let them borrow. Empty while a parent has it off. */
export async function canPledge(db: Db, user: number) {
  const s = await one(
    db,
    'select loan_collateral, loan_cover_savings, loan_cover_shares, bank, fund from play_settings',
  )
  if (!s.loan_collateral || !s.bank) return []
  const shares = s.fund
    ? await all(
        db,
        `select h.fund id, floor(h.shares::numeric * f.price / ${SHARE})::bigint worth
          from fund_holdings h join funds f on f.id=h.fund where h.user_id=$1`,
        [user],
      )
    : []
  const bonds = await all(
    db,
    `select 'bond' id, id bond, 'bond' as name, amount worth, ends_at, $2::int cover from bonds
      where user_id=$1 and status='open' and ends_at > clock_timestamp() order by ends_at, id`,
    [user, s.loan_cover_savings],
  )
  const theirs: { id: Pledge; bond?: number; name: string; worth: number; cover: number }[] = [
    { id: 'savings', name: 'savings', worth: await savedBy(db, user), cover: s.loan_cover_savings },
    ...(bonds as any[]),
    ...fundIds.map(id => ({
      ...{ id, name: `${FUNDS[id].name} fund`, cover: s.loan_cover_shares },
      worth: (shares.find(x => x.id === id)?.worth ?? 0) as number,
    })),
  ]
  return theirs.map(p => ({ ...p, most: Math.floor(standsFor(p) / USD) })).filter(p => p.most > 0)
}
/** What to lock for one promise: savings, a whole bond, or shares at today's price. Null when they have too little. */
async function amountToLock(
  db: Db,
  user: number,
  p: { kind: Pledge; bond_id: number | null; covers: number; cover: number },
) {
  const [what, needed] = [p.kind, needs(p.covers, p.cover)]
  if (what === 'savings') return (await savedBy(db, user)) < needed ? null : needed
  if (what === 'bond') {
    // Counted at what it pays if it is cashed in early, because that is all a late loan would get.
    const b = await one(
      db,
      `select amount from bonds where id=$1 and user_id=$2 and status='open' and ends_at > clock_timestamp()`,
      [p.bond_id, user],
    )
    return b && b.amount >= needed ? (b.amount as number) : null
  }
  const r = await one(
    db,
    `select ceil($3::numeric * ${SHARE} / f.price)::bigint n, h.shares from fund_holdings h join funds f on f.id=h.fund
      where h.user_id=$1 and h.fund=$2 for update of h`,
    [user, what, needed],
  )
  return r && r.n <= r.shares ? (r.n as number) : null
}

export const LATE = 'Your loan is overdue. Pay it back first.'
export const isOverdue = async (db: Db, user: number) =>
  !!(await one(db, `select 1 from loans where user_id=$1 and ${OVERDUE}`, [user]))

const MOST_OWED = 100_000 * USD // only so that a loan forgotten for years stays a number the app can store
/** One week of interest, on all that is still owed. It goes on until the loan is paid, unless the family set a limit. */
const weekOfInterest = (l: {
  owed: number
  borrowed: number
  interest: number
  rate: number
  capped: boolean
}) => {
  const room = l.capped ? (l.borrowed * USD) / 2 - l.interest : MOST_OWED - l.owed
  return Math.max(0, Math.min(Math.round((l.owed * l.rate) / 100 / TENTH) * TENTH, room))
}

export const loanTerms = (db: Db) =>
  one(
    db,
    'select borrowing and chores as on, loan_down down, loan_interest interest, loan_most most, loan_weeks weeks, loan_late late, loan_cap capped, loan_collateral collateral, loan_cover_savings savings, loan_cover_shares shares, loan_wait wait from play_settings',
  ) as Promise<{
    on: boolean
    down: number
    interest: number
    most: number
    weeks: number
    late: number
    capped: boolean
    collateral: boolean
    savings: number
    shares: number
    wait: number
  }>
/**
 * When someone may borrow again after a loan they did not pay back in time, or null if they may now. The wait starts
 * when that loan is over, and follows the setting of today, so a parent can shorten it or end it.
 */
export const waitUntil = async (db: Db, user: number) =>
  ((
    await one(
      db,
      `select ends from (select max(l.ended_at) + (select loan_wait from play_settings) * ${WEEK} ends from loans l
        where l.user_id=$1 and l.status in ('paid','forgiven') and (l.ended_at > l.due_at or l.fee > 0 or l.pledge_paid > 0)) w
        where ends > now()`,
      [user],
    )
  )?.ends ?? null) as Date | null
/** The loan they have or asked for, or one that ended in the last week, so they see the answer. */
export const myLoan = async (db: Db, user: number) =>
  (await one(
    db,
    `select id, reward, price, down, borrowed, rate, weeks, status, interest, capped, late_fee, fee, reduced, paid, owed, next_interest_at, due_at,
        ${OVERDUE} overdue, reply, pledge_paid,
        (select coalesce(json_agg(json_build_object('kind', p.kind, 'worth', case when p.kind in ('savings','bond') or p.locked is null
            then coalesce(p.locked, ceil(p.covers * p.cover / 100.0)::bigint)
            else floor(p.locked::numeric * f.price / ${SHARE})::bigint end) order by p.id), '[]')
          from loan_pledges p left join funds f on f.id=p.kind where p.loan_id=loans.id and loans.status in ('waiting','open')) pledges
      from loans where user_id=$1 and (status in ('waiting','open') or ended_at > now()-${WEEK})
      order by id desc limit 1`,
    [user],
  )) ?? null
export const familyLoans = (db: Db) =>
  all(
    db,
    `select l.id, l.user_id, u.name person, l.reward, l.price, l.down, l.borrowed, l.rate, l.weeks, l.capped, l.late_fee, l.fee, l.status, l.owed, l.due_at,
      ${OVERDUE} overdue,
      (select coalesce(json_agg(json_build_object('kind', p.kind, 'worth', case p.kind when 'bond' then b.amount
          else ceil(p.covers * p.cover / 100.0)::bigint end) order by p.id), '[]')
        from loan_pledges p left join bonds b on b.id=p.bond_id where p.loan_id=l.id) pledges,
      l.interest, l.paid, l.created_at, w.balance have
      from loans l join users u on u.id=l.user_id
      join accounts w on w.user_id=l.user_id and w.kind='wallet' and w.chores
      where l.status in ('waiting','open') order by l.id`,
  )

export const setLoanTerms = (
  db: Db,
  down: number,
  interest: number,
  most: number,
  weeks: number,
  late: number,
  wait: number,
) =>
  db.query(
    'update play_settings set loan_down=$1, loan_interest=$2, loan_most=$3, loan_weeks=$4, loan_late=$5, loan_wait=$6',
    [down, interest, most, weeks, late, wait],
  )
/** Stops interest at half of what was borrowed, for new loans. */
export const limitInterest = (db: Db, on: boolean) => db.query('update play_settings set loan_cap=$1', [on])
/** Lets people promise savings or shares for new loans. */
export const allowCollateral = (db: Db, on: boolean) =>
  db.query('update play_settings set loan_collateral=$1', [on])
/** How much they have to promise for new loans, in percent of what they borrow. */
export const setCover = (db: Db, savings: number, shares: number) =>
  db.query('update play_settings set loan_cover_savings=$1, loan_cover_shares=$2', [savings, shares])
/** Turning it off turns down what is waiting. Open loans are still paid back, but stop growing. */
export const turnBorrowing = (on: boolean) =>
  tx(async db => {
    const now = await one(db, 'select borrowing, chores from play_settings for update')
    if (now.borrowing === on) return
    if (on && !now.chores) throw new Oops('Loans are for rewards, so turn on chores first.', 409)
    await db.query('update play_settings set borrowing=$1', [on])
    if (on)
      await db.query(
        `update loans set next_interest_at=greatest(next_interest_at, now()+${WEEK}) where status='open'`,
      )
    else await db.query(`update loans set status='declined', ended_at=now() where status='waiting'`)
  })

/**
 * Asking takes nothing yet. `seen` is the price on their screen. Someone who has enough may borrow too, to keep their own
 * minutes growing somewhere else. Whether that pays off is for them to find out.
 */
export const askForLoan = (user: number, reward: number, seen: number, down: number, chosen: Chosen[] = []) =>
  tx(async db => {
    const r = await one(
      db,
      `select r.name, ${PRICE_NOW} as minutes, s.borrowing and s.chores as on, s.loan_down, s.loan_interest, s.loan_most,
        s.loan_weeks, s.loan_late, s.loan_cap, s.loan_collateral, s.bank, s.fund,
        s.loan_cover_savings, s.loan_cover_shares
        from rewards r, play_settings s where r.id=$1 and r.active for share of s`,
      [reward],
    )
    if (!r) throw new Oops('Choose a reward from the list.')
    if (!r.on) throw new Oops('Borrowing is turned off.', 409)
    if (await waitUntil(db, user))
      throw new Oops('Your last loan was late, so you cannot borrow again yet.', 409)
    if (seen !== r.minutes)
      throw new Oops(`The price just changed to ${r.minutes} minutes. Check that you still want it.`, 409)
    if (chosen.length && !(r.loan_collateral && r.bank))
      throw new Oops('You cannot promise this right now.', 409)
    const least = Math.max(
      chosen.length ? 0 : Math.ceil((r.minutes * r.loan_down) / 100), // a promise takes the place of the down payment
      r.minutes - r.loan_most,
    )
    if (down < least) throw new Oops(`Put in at least ${least} minutes of your own.`)
    if (down >= r.minutes) throw new Oops('That is the whole price, so there is nothing to borrow.')
    const have = await walletOf(db, user)
    if (have < down * USD) throw new Oops('You do not have that many minutes to put in.', 409)
    const theirs = chosen.length ? await canPledge(db, user) : []
    const { used, left } = shareOut(
      (r.minutes - down) * USD,
      theirs.filter(p => chosen.some(c => c.kind === p.id && (c.bond ?? null) === (p.bond ?? null))),
    )
    if (chosen.length && left) throw new Oops('What you promise is not enough for this loan.', 409)
    const loan = await one(
      db,
      `insert into loans (user_id, reward, price, down, borrowed, rate, weeks, late_fee, capped) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        on conflict (user_id) where status in ('waiting','open') do nothing returning id`,
      [
        user,
        r.name,
        r.minutes,
        down,
        r.minutes - down,
        r.loan_interest,
        r.loan_weeks,
        r.loan_late,
        r.loan_cap,
      ],
    )
    if (!loan) throw new Oops('You can have one loan at a time.', 409)
    for (const p of used)
      await db.query(
        'insert into loan_pledges (loan_id, kind, bond_id, covers, cover) values ($1,$2,$3,$4,$5)',
        [loan.id, p.id, p.bond ?? null, p.covers, p.cover],
      )
  })
const walletOf = async (db: Db, user: number) =>
  (await one(db, `select balance from accounts where user_id=$1 and kind='wallet' and chores`, [user]))
    .balance as number
export const takeBackRequest = async (db: Db, user: number) => {
  const r = await db.query(`delete from loans where user_id=$1 and status='waiting'`, [user])
  if (!r.rowCount) throw new Oops('This was already decided.', 409)
}

/** Nobody decides on their own loan while there is another admin. */
async function lockForAdmin(db: Db, admin: number, id: number, status: 'waiting' | 'open') {
  const loan = await one(db, 'select * from loans where id=$1 for update', [id])
  if (!loan) throw new Oops('Not found.', 404)
  if (loan.status !== status) throw new Oops('This was already decided.', 409)
  if (
    loan.user_id === admin &&
    (await one(db, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin]))
  )
    throw new Oops('Another admin has to decide this one.', 403)
  return loan
}
/** A yes takes the down payment and gives the reward. The first interest comes a week later. */
export const decideLoan = (admin: number, id: number, ok: boolean, reply = '') =>
  tx(async db => {
    await db.query('select 1 from play_settings for share') // so the Bank cannot be turned off halfway
    const loan = await lockForAdmin(db, admin, id, 'waiting')
    if (ok) {
      if ((await walletOf(db, loan.user_id)) < loan.down * USD)
        throw new Oops(`They no longer have the ${loan.down} minutes to put in.`, 409)
      const promised = await all(db, 'select * from loan_pledges where loan_id=$1 order by id', [id])
      if (promised.length) await db.query('select 1 from users where id=$1 for no key update', [loan.user_id]) // see enterBank
      for (const p of promised) {
        const locked = await amountToLock(db, loan.user_id, p as any)
        if (!locked) throw new Oops('They no longer have enough of what they promised.', 409)
        await db.query('update loan_pledges set locked=$2 where id=$1', [p.id, locked])
      }
      if (loan.down) await issue(db, 'loan_down', loan.user_id, -loan.down * USD, true)
      await db.query(
        `insert into reward_claims (user_id, name, minutes, status, decided_by) values ($1,$2,$3,'given',$4)`,
        [loan.user_id, loan.reward, loan.price, admin],
      )
    }
    await db.query(
      `update loans set status=$2, decided_by=$3, reply=$4, owed=$5,
        next_interest_at=case when $6 then now()+${WEEK} end, due_at=case when $6 then now()+weeks*${WEEK} end, ended_at=case when $6 then null else now() end where id=$1`,
      [
        id,
        ok ? 'open' : 'declined',
        admin,
        reply.trim().replace(/\s+/g, ' ') || null,
        ok ? loan.borrowed * USD : 0,
        ok,
      ],
    )
  })
/** Takes minutes off what they owe, or all of it when no number is given. What they paid so far stays paid. */
export const forgiveLoan = (admin: number, id: number, minutes: number | null = null) =>
  tx(async db => {
    const loan = await lockForAdmin(db, admin, id, 'open')
    if (minutes !== null && minutes * USD < loan.owed)
      return void (await db.query('update loans set reduced=reduced+$2, owed=owed-$2 where id=$1', [
        id,
        minutes * USD,
      ]))
    await db.query(
      `update loans set status='forgiven', reduced=reduced+owed, owed=0, next_interest_at=null, ended_at=now() where id=$1`,
      [id],
    )
  })

const openLoan = (db: Db, user: number) =>
  one(db, `select *, ${OVERDUE} overdue from loans where user_id=$1 and status='open' for update`, [user])
async function pay(db: Db, loan: any, amount: number) {
  await issue(db, 'loan_pay', loan.user_id, -amount, true)
  await db.query(
    `update loans set paid=paid+$2, owed=owed-$2, status=case when owed=$2 then 'paid' else 'open' end,
      next_interest_at=case when owed>$2 then next_interest_at end, ended_at=case when owed=$2 then now() end where id=$1`,
    [loan.id, amount],
  )
}
/** Pays some of it back early, or all of it when no number is given. Never more than is owed. */
export const payLoan = (user: number, minutes: number | null) =>
  tx(async db => {
    const loan = await openLoan(db, user)
    if (!loan) throw new Oops('You have no loan to pay back.', 409)
    await pay(db, loan, minutes === null ? loan.owed : Math.min(minutes * USD, loan.owed))
  })
/** Minutes for a chore. Half of them go to the loan, if there is one, and all of them once it is overdue. */
export async function payForChore(db: Db, user: number, minutes: number) {
  const loan = await openLoan(db, user)
  await issue(db, 'earned', user, minutes * USD, true)
  if (loan) await pay(db, loan, Math.min((minutes * USD) / (loan.overdue ? 1 : 2), loan.owed))
}

/**
 * Adds a week of interest to every loan that is due, and the late fee, once, to a loan that was not paid back in time. True when something changed. If the app was off for longer, only one
 * week is added and the next is a full week away, so nobody pays for time they could not use it.
 */
export const growLoans = () =>
  tx(async db => {
    const DUE = `l.status='open' and (l.next_interest_at <= clock_timestamp() or l.due_at <= clock_timestamp()
      and (l.fee=0 and l.late_fee>0 or exists (select 1 from loan_pledges p where p.loan_id=l.id)))`
    const on = `from play_settings where borrowing and chores`
    if (!(await one(db, `select 1 ${on} and exists (select 1 from loans l where ${DUE})`))) return false
    if (!(await one(db, `select 1 ${on} for share`))) return false
    const due = await all(
      db,
      `select l.*, l.next_interest_at <= clock_timestamp() as week_over, l.due_at <= clock_timestamp() as is_late
        from loans l where ${DUE} order by l.id for update`,
    )
    for (const l of due) {
      const interest = l.week_over ? weekOfInterest(l) : 0
      const fee = l.is_late && !l.fee ? l.late_fee * USD : 0
      await db.query(
        `update loans set interest=interest+$2, fee=fee+$3, owed=owed+$2+$3,
          next_interest_at=case when not $4 then next_interest_at when next_interest_at+${WEEK} > now() then next_interest_at+${WEEK} else now()+${WEEK} end
          where id=$1`,
        [l.id, interest, fee, l.week_over],
      )
      if (l.is_late) await takePledges(db, { ...l, owed: l.owed + interest + fee })
    }
    return due.length > 0
  })
/**
 * What was promised pays a late loan, as far as it goes. Savings go first and bonds last, because cashing one in loses its
 * growth. Anything not needed is theirs again, and anything not covered is still owed.
 */
async function takePledges(db: Db, loan: any) {
  const promised = await all(
    db,
    `delete from loan_pledges where loan_id=$1 returning kind, bond_id, locked, array_position('{savings,steady,market,wild,bond}'::text[], kind) place, id`,
    [loan.id],
  )
  if (!promised.length) return
  await db.query('select 1 from users where id=$1 for no key update', [loan.user_id])
  let got = 0
  for (const p of promised.sort((a, b) => a.place - b.place || a.id - b.id)) {
    const owed = loan.owed - got
    if (owed <= 0) break
    if (p.kind === 'savings') {
      const amount = Math.min(owed, p.locked, await savedBy(db, loan.user_id))
      if (amount > 0) await payOut(db, loan.user_id, amount)
      got += Math.max(0, amount)
    } else if (p.kind === 'bond') {
      const bond = await one(
        db,
        `select amount, pays, ends_at <= clock_timestamp() ended from bonds where id=$1 and status='open'`,
        [p.bond_id],
      )
      if (!bond) continue
      const worth = bond.ended ? bond.pays : bond.amount
      await payBond(db, p.bond_id, bond.ended ? 'paid' : 'early', worth)
      got += Math.min(owed, worth) // the rest stays in their wallet
    } else got += await sellNow(db, loan.user_id, p.kind, p.locked, owed)
  }
  if (!got) return
  await db.query('update loans set pledge_paid=$2 where id=$1', [loan.id, got])
  await pay(db, loan, got)
}
