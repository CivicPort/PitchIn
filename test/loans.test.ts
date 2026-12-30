import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  addTo,
  adminChores,
  claimReward,
  decideDone,
  listOf,
  markDone,
  setPerDay,
  turnChores,
} from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { all, one, pool } from '../src/db.ts'
import {
  allowCollateral,
  askForLoan,
  canPledge,
  decideLoan,
  familyLoans,
  forgiveLoan,
  limitInterest,
  growLoans,
  loanTerms,
  myLoan,
  payLoan,
  setCover,
  setLoanTerms,
  takeBackRequest,
  turnBorrowing,
  waitUntil,
} from '../src/loans.ts'
import { buyBond, cashInBond, myBonds, payEndedBonds, turnBonds } from '../src/bonds.ts'
import { putInBank, savedBy, takeFromBank, turnBank } from '../src/bank.ts'
import { buyFund, lastWeek, moveFund, sellFund, turnFund } from '../src/fund.ts'
import { grant } from '../src/users.ts'
import { leastDown, owedAfter, roomToFall } from '../web/src/loan-math.ts'
import { clean, market, minutes, order, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await addTo(pool, 'rewards', 'Stay up late', 45)
await addTo(pool, 'rewards', 'Big trip', 200)
await addTo(pool, 'chores', 'Rake leaves', 25)
const reward = async (name: string) => (await listOf(pool, 'rewards')).find(r => r.name === name)!
const [late, trip] = [(await reward('Stay up late')).id, (await reward('Big trip')).id]
const rake = (await listOf(pool, 'chores')).find(c => c.name === 'Rake leaves')!.id
await setPerDay(pool, rake, 10)
const parent = async () => {
  const id = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [id])
  return id
}
const [mom, dad] = [await parent(), await parent()]
const loan = (user: number) => myLoan(pool, user)
const owes = async (user: number) => (await loan(user)).owed / USD
const wins = async (tries: Promise<unknown>[]) =>
  (await Promise.allSettled(tries)).filter(t => t.status === 'fulfilled').length
const borrower = async (have: number, down: number) => {
  const kid = await person(0, have)
  await askForLoan(kid, late, 45, down)
  await decideLoan(mom, (await loan(kid)).id, true)
  return kid
}
const chore = async (kid: number) => {
  await markDone(kid, rake)
  return (await adminChores(pool)).done.findLast(d => d.user_id === kid)!.id as number
}
const aWeekGoesBy = (kid: number, days = 7) =>
  pool.query(
    `update loans set next_interest_at=next_interest_at-make_interval(days=>$2) where user_id=$1 and status='open'`,
    [kid, days],
  )

test('borrowing is off until a parent turns it on', async () => {
  const kid = await person(0, 10)
  assert.equal((await loanTerms(pool)).on, false)
  await assert.rejects(askForLoan(kid, late, 45, 9), /turned off/)
  await turnBorrowing(true)
  assert.deepEqual(await loanTerms(pool), {
    on: true,
    down: 20,
    interest: 10,
    most: 60,
    weeks: 4,
    late: 5,
    capped: false,
    collateral: false,
    savings: 105,
    shares: 150,
    wait: 2,
  })
})
test('asking follows the terms, and takes nothing', async () => {
  const kid = await person(0, 10)
  await assert.rejects(askForLoan(kid, late, 45, 8), /at least 9/)
  await assert.rejects(askForLoan(kid, late, 45, 11), /not have that many/)
  await assert.rejects(askForLoan(kid, late, 45, 45), /whole price/)
  await assert.rejects(askForLoan(kid, late, 40, 9), /price just changed/)
  await assert.rejects(askForLoan(kid, 999_999, 45, 9), /from the list/)
  const rich = await person(0, 45) // has enough, and may borrow to keep their own minutes growing
  await askForLoan(rich, late, 45, 9)
  await decideLoan(mom, (await loan(rich)).id, true)
  assert.deepEqual([await minutes(rich), await owes(rich)], [36, 36])
  await assert.rejects(askForLoan(await person(0, 150), trip, 200, 100), /at least 140/) // 60 is the most to borrow
  assert.equal(leastDown(200, { down: 20, most: 60 }), 140)
  assert.equal(await wins([1, 2, 3].map(() => askForLoan(kid, late, 45, 9))), 1)
  assert.deepEqual([await minutes(kid), (await loan(kid)).status, (await loan(kid)).owed], [10, 'waiting', 0])
  await takeBackRequest(pool, kid)
  assert.equal(await loan(kid), null)
  await assert.rejects(takeBackRequest(pool, kid), /already decided/)
  await clean()
})
test('nothing happens until a parent says yes, and only once', async () => {
  const kid = await person(0, 10)
  await askForLoan(kid, late, 45, 9)
  const { id } = await loan(kid)
  await assert.rejects(payLoan(kid, 5), /no loan/)
  assert.equal(
    await wins([
      decideLoan(mom, id, true, ' Ok  then '),
      decideLoan(dad, id, true),
      decideLoan(dad, id, true),
    ]),
    1,
  )
  assert.deepEqual([await minutes(kid), await owes(kid)], [1, 36])
  const got = await all(pool, 'select name, minutes, status from reward_claims where user_id=$1', [kid])
  assert.deepEqual(got, [{ name: 'Stay up late', minutes: 45, status: 'given' }])
  await assert.rejects(askForLoan(kid, trip, 200, 140), /not have that many|one loan/)
  await grant(pool, kid, 150 * USD, true)
  await assert.rejects(askForLoan(kid, trip, 200, 140), /one loan at a time/)

  const no = await person(0, 10)
  await askForLoan(no, late, 45, 9)
  await decideLoan(dad, (await loan(no)).id, false, 'Save up this time')
  assert.deepEqual(
    [await minutes(no), (await loan(no)).status, (await loan(no)).reply],
    [10, 'declined', 'Save up this time'],
  )
  await askForLoan(no, late, 45, 9) // asking again is fine

  const spent = await person(0, 10)
  await askForLoan(spent, late, 45, 10)
  await grant(pool, spent, -5 * USD, true)
  await assert.rejects(decideLoan(mom, (await loan(spent)).id, true), /no longer have/)
  assert.equal(await minutes(spent), 5)

  await grant(pool, mom, 10 * USD, true)
  await askForLoan(mom, late, 45, 9)
  await assert.rejects(decideLoan(mom, (await loan(mom)).id, true), /Another admin/)
  await decideLoan(dad, (await loan(mom)).id, true)
  await assert.rejects(forgiveLoan(mom, (await loan(mom)).id), /Another admin/)
  await clean()
})
test('interest is added each week, as shown beforehand, until it is paid', async () => {
  const kid = await borrower(10, 9)
  await growLoans()
  assert.equal(await owes(kid), 36) // the first week is free
  for (let week = 1; week <= 8; week++) {
    await aWeekGoesBy(kid)
    await Promise.all([growLoans(), growLoans()]) // two workers at once add it once
    assert.equal(await owes(kid), owedAfter(36, 10, week), `week ${week}`)
  }
  assert.deepEqual([owedAfter(36, 10, 1), owedAfter(36, 10, 2)], [39.6, 43.6]) // interest on interest
  assert.ok((await owes(kid)) > 36 * 2)
  await pool.query(
    // forgotten for years
    `update loans set interest=interest+$2-owed, owed=$2 where user_id=$1`,
    [kid, 99_999 * USD],
  )
  for (let i = 0; i < 3; i++) {
    await aWeekGoesBy(kid)
    await growLoans()
  }
  assert.equal(await owes(kid), 100_000)
  await clean()

  const away = await borrower(10, 9)
  await aWeekGoesBy(away, 50) // the app was off for weeks
  while (await growLoans());
  assert.equal(await owes(away), 39.6)
  const { days } = await one(
    pool,
    `select round(extract(epoch from next_interest_at-now())/86400)::int days from loans where user_id=$1 and status='open'`,
    [away],
  )
  assert.equal(days, 7)
})
test('half of each chore pays it back, and never more than is owed', async () => {
  const kid = await borrower(10, 9)
  await decideDone(mom, await chore(kid), true)
  assert.deepEqual([await minutes(kid), await owes(kid)], [13.5, 23.5])
  await decideDone(mom, await chore(kid), false) // not accepted, so nothing is paid
  assert.equal(await owes(kid), 23.5)
  const [one_, two] = [await chore(kid), await chore(kid)]
  await Promise.all([decideDone(mom, one_, true), decideDone(dad, two, true)])
  const end = await loan(kid)
  assert.deepEqual([end.status, end.owed, end.paid / USD, await minutes(kid)], ['paid', 0, 36, 1 + 75 - 36])
  await decideDone(mom, await chore(kid), true)
  assert.equal(await minutes(kid), 65) // all of it is theirs again
  await clean()
})
test('paying early works in parts or all at once', async () => {
  const kid = await borrower(10, 9)
  await assert.rejects(payLoan(kid, 5), /not enough|not have enough/)
  await assert.rejects(payLoan(kid, null), /not enough|not have enough/)
  await grant(pool, kid, 100 * USD, true)
  await payLoan(kid, 10)
  assert.equal(await owes(kid), 26)
  await aWeekGoesBy(kid)
  await growLoans()
  assert.equal(await owes(kid), 28.6) // interest is only on what is left
  assert.equal(await wins([1, 2, 3].map(() => payLoan(kid, null))), 1)
  assert.deepEqual([(await loan(kid)).status, await minutes(kid)], ['paid', 101 - 10 - 28.6])
  const other = await borrower(10, 9)
  await grant(pool, other, 100 * USD, true)
  await payLoan(other, 99)
  assert.equal(await minutes(other), 65) // 99 was more than was owed
  await clean()
})
test('chores, paying and interest at the same moment all add up', async () => {
  const kid = await borrower(10, 9)
  await grant(pool, kid, 30 * USD, true)
  const done = [await chore(kid), await chore(kid)]
  await aWeekGoesBy(kid)
  const results = await Promise.allSettled([
    decideDone(mom, done[0], true),
    payLoan(kid, 3),
    growLoans(),
    decideDone(dad, done[1], true),
    payLoan(kid, 4),
    growLoans(),
  ])
  assert.deepEqual(
    results.filter(r => r.status === 'rejected'),
    [],
  )
  const l = await loan(kid)
  assert.equal(l.owed, 36 * USD + l.interest - l.paid)
  await clean()
})
test('an overdue loan takes every chore minute and stops rewards and bets until it is paid', async () => {
  const kid = await borrower(10, 9)
  await addTo(pool, 'rewards', 'Sticker', 1)
  const sticker = (await reward('Sticker')).id
  const { m } = await market()
  await grant(pool, kid, 20 * USD, true)
  const { days } = await one(
    pool,
    `select round(extract(epoch from due_at-now())/86400)::int days from loans where user_id=$1`,
    [kid],
  )
  assert.deepEqual([days, (await loan(kid)).overdue], [28, false])
  await claimReward(kid, sticker) // all is normal before the date
  await order(kid, m, 'buy', 'Y', 50, 2)
  const late_now = (who: number) =>
    pool.query(`update loans set due_at=now()-interval '1 second' where user_id=$1`, [who])
  await late_now(kid)
  assert.equal((await loan(kid)).overdue, true)
  await assert.rejects(claimReward(kid, sticker), /overdue/)
  await assert.rejects(order(kid, m, 'buy', 'Y', 50, 2), /overdue/)
  const before = await minutes(kid)
  await decideDone(mom, await chore(kid), true)
  assert.deepEqual([await minutes(kid), await owes(kid)], [before, 11]) // all 25 went to the loan
  await decideDone(mom, await chore(kid), true)
  assert.deepEqual([await minutes(kid), (await loan(kid)).status], [before + 14, 'paid'])
  await claimReward(kid, sticker) // and everything is open again
  await order(kid, m, 'buy', 'Y', 50, 2)

  const let_go = await borrower(10, 9)
  await late_now(let_go)
  await assert.rejects(claimReward(let_go, sticker), /overdue/)
  await forgiveLoan(mom, (await loan(let_go)).id)
  await claimReward(let_go, sticker)
  await clean()
})
test('a parent can limit the interest, for new loans only', async () => {
  const before = await borrower(10, 9)
  await limitInterest(pool, true)
  const kid = await borrower(10, 9)
  await limitInterest(pool, false)
  for (let week = 1; week <= 8; week++) {
    for (const who of [before, kid]) await aWeekGoesBy(who)
    await growLoans()
    assert.deepEqual(
      [await owes(before), await owes(kid)],
      [owedAfter(36, 10, week), owedAfter(36, 10, week, true)],
    )
  }
  assert.equal(await owes(kid), 54)
  assert.ok((await owes(before)) > 70)
  for (const who of [before, kid]) await forgiveLoan(mom, (await loan(who)).id)
  await clean()
})
test('a parent can take some minutes off a loan', async () => {
  const kid = await borrower(10, 9)
  const { id } = await loan(kid)
  await Promise.all([forgiveLoan(mom, id, 10), forgiveLoan(dad, id, 6), growLoans()])
  assert.deepEqual([await owes(kid), (await loan(kid)).reduced / USD, await minutes(kid)], [20, 16, 1])
  await aWeekGoesBy(kid)
  await growLoans()
  assert.equal(await owes(kid), 22) // interest is only on what is left
  await grant(pool, kid, 50 * USD, true)
  await payLoan(kid, null)
  assert.deepEqual([(await loan(kid)).status, await minutes(kid)], ['paid', 29])
  await assert.rejects(forgiveLoan(mom, id, 1), /already decided/)

  const all_of_it = await borrower(10, 9)
  await forgiveLoan(mom, (await loan(all_of_it)).id, 99) // more than is owed
  assert.deepEqual([(await loan(all_of_it)).status, await owes(all_of_it)], ['forgiven', 0])
  await clean()
})
test('the loan can be held against what the funds did last week', async () => {
  const kid = await person(0, 10)
  assert.deepEqual(await lastWeek(pool, kid), []) // the funds are off
  await turnBank(true)
  await turnFund(true)
  const names = async () => (await lastWeek(pool, kid)).map(f => [f.name, f.week, f.mine])
  assert.deepEqual(await names(), [
    ['Steady', null, false],
    ['Market', null, false],
    ['Wild', null, false],
  ])
  await pool.query('delete from fund_prices')
  await pool.query(`insert into fund_prices (fund, at, price, change)
    select id, now()-interval '20 days', price*3, 0 from funds union all
    select id, now()-interval '8 days', case id when 'wild' then price*2 else round(price/1.05) end, 0 from funds union all
    select id, now()-interval '2 days', price*9, 0 from funds`)
  assert.deepEqual(await names(), [
    ['Steady', 5, false],
    ['Market', 5, false],
    ['Wild', -50, false],
  ])
  await turnFund(false)
  await clean()
})
test('a late loan gets the fee it was agreed with, once', async () => {
  const is_late = (who: number) =>
    pool.query(`update loans set due_at=now()-interval '1 second' where user_id=$1`, [who])
  const [kid, old] = [await borrower(10, 9), await borrower(10, 9)]
  await pool.query('update loans set late_fee=0 where user_id=$1', [old]) // from before there was a fee
  await growLoans()
  assert.equal(await owes(kid), 36) // not late yet
  await is_late(kid)
  await is_late(old)
  await Promise.all([growLoans(), growLoans(), growLoans()])
  await growLoans()
  assert.deepEqual([await owes(kid), await owes(old)], [41, 36])
  assert.equal((await loan(kid)).interest, 0) // the fee does not bring interest forward
  await aWeekGoesBy(kid)
  await growLoans()
  assert.equal(await owes(kid), 45.1)
  for (let i = 0; i < 9; i++) {
    await aWeekGoesBy(kid)
    await growLoans()
  }
  const owed = owedAfter(45.1, 10, 9)
  assert.equal(await owes(kid), owed)
  await grant(pool, kid, 200 * USD, true)
  await payLoan(kid, null)
  const left = Math.round((await minutes(kid)) * 10) / 10
  assert.deepEqual([(await loan(kid)).status, left], ['paid', Math.round((201 - owed) * 10) / 10])

  const both = await borrower(10, 9) // the last week and the due date come at the same moment
  await is_late(both)
  await aWeekGoesBy(both)
  await growLoans()
  assert.equal(await owes(both), 36 + 3.6 + 5)
  await forgiveLoan(mom, (await loan(both)).id)
  await forgiveLoan(mom, (await loan(old)).id)
  await clean()
})
test('a parent can forgive a loan, and turning borrowing off is gentle', async () => {
  const [let_off, still, asking] = [await borrower(10, 9), await borrower(10, 9), await person(0, 10)]
  await askForLoan(asking, late, 45, 9)
  await forgiveLoan(mom, (await loan(let_off)).id)
  assert.deepEqual(
    [(await loan(let_off)).status, (await loan(let_off)).owed, await minutes(let_off)],
    ['forgiven', 0, 1],
  )
  await turnBorrowing(false)
  assert.equal((await loan(asking)).status, 'declined')
  await aWeekGoesBy(still)
  await growLoans()
  assert.equal(await owes(still), 36) // no more interest
  await decideDone(mom, await chore(still), true)
  assert.equal(await owes(still), 23.5) // still paid back
  await turnBorrowing(true)
  await growLoans()
  assert.equal(await owes(still), 23.5) // no interest for the time it was off
  await setLoanTerms(pool, 50, 25, 10, 2, 0, 0)
  assert.equal((await loan(still)).rate, 10) // terms already agreed to stay
  await assert.rejects(askForLoan(asking, late, 45, 10), /at least 35/)
  assert.ok((await familyLoans(pool)).every(l => ['waiting', 'open'].includes(l.status)))
  await clean()
})

/** What everything they promised is worth now. */
const lockedFor = (l: any) => l.pledges.reduce((sum: number, p: any) => sum + p.worth, 0)
const isLate = (who: number) =>
  pool.query(`update loans set due_at=now()-interval '1 second' where user_id=$1 and status='open'`, [who])
const saver = async (saved: number) => {
  const kid = await person(0, saved)
  await putInBank(kid, saved)
  return kid
}
const saved = async (kid: number) => (await savedBy(pool, kid)) / USD
const secured = async (kid: number, pledge: 'savings' | 'steady' | 'wild') => {
  await askForLoan(kid, late, 45, 0, [{ kind: pledge }])
  await decideLoan(mom, (await loan(kid)).id, true)
}
const setPrice = (fund: string, price: number) =>
  pool.query('update funds set price=$2 where id=$1', [fund, price])
/** Fills waiting orders at a price that does not move. */
const nextDay = async () => {
  await pool.query(`update fund_orders set created_at=created_at-interval '2 days' where status='waiting'`)
  await pool.query('delete from fund_prices')
  await pool.query(`update play_settings set fund_next_at=now()-interval '1 second'`)
  await moveFund(() => 0)
}
const investor = async (fund: 'steady' | 'wild', put: number) => {
  await setPrice(fund, 1_000_000)
  const kid = await person(0, put)
  await buyFund(kid, fund, put)
  await nextDay()
  return kid
}
const sharesWorth = async (kid: number) =>
  (
    await one(
      pool,
      `select coalesce(sum(floor(h.shares::numeric*f.price/1000000)),0)::bigint n from fund_holdings h
        join funds f on f.id=h.fund where user_id=$1`,
      [kid],
    )
  ).n / USD

test('collateral is off until a parent turns it on', async () => {
  await setLoanTerms(pool, 20, 10, 60, 4, 5, 0)
  await setCover(pool, 100, 150)
  await turnBank(true)
  await turnFund(true)
  const kid = await saver(60)
  assert.deepEqual(await canPledge(pool, kid), [])
  await assert.rejects(askForLoan(kid, late, 45, 0, [{ kind: 'savings' }]), /cannot promise/)
  await allowCollateral(pool, true)
  assert.deepEqual(
    (await canPledge(pool, kid)).map(p => [p.id, p.most]),
    [['savings', 60]],
  )
  await assert.rejects(askForLoan(kid, late, 45, 0), /at least 9/) // only a promise replaces the down payment
  await assert.rejects(askForLoan(kid, late, 45, 0, [{ kind: 'wild' }]), /not enough|not have enough/)
  await assert.rejects(
    askForLoan(await saver(44), late, 45, 0, [{ kind: 'savings' }]),
    /not enough|not have enough/,
  )
})
test('promised savings stay locked until the loan is paid', async () => {
  const kid = await saver(60)
  await askForLoan(kid, late, 45, 0, [{ kind: 'savings' }])
  await takeFromBank(kid, 20) // nothing is locked before a parent says yes
  await assert.rejects(decideLoan(mom, (await loan(kid)).id, true), /no longer have/)
  await putInBank(kid, 20)
  await decideLoan(mom, (await loan(kid)).id, true)
  assert.deepEqual([await minutes(kid), await saved(kid), await owes(kid)], [0, 60, 45])
  await assert.rejects(takeFromBank(kid, 16), /promised/)
  assert.equal(await wins([1, 2, 3].map(() => takeFromBank(kid, 15))), 1)
  await assert.rejects(takeFromBank(kid, null), /promised/)
  assert.equal(await saved(kid), 45)
  await grant(pool, kid, 45 * USD, true)
  await payLoan(kid, null)
  await takeFromBank(kid, null)
  assert.deepEqual([await saved(kid), await minutes(kid)], [0, 60])
  await clean()
})
test('taking savings out at the moment of the yes cannot get around the lock', async () => {
  for (let i = 0; i < 8; i++) {
    const kid = await saver(45)
    await askForLoan(kid, late, 45, 0, [{ kind: 'savings' }])
    const { id } = await loan(kid)
    const [yes, out] = await Promise.allSettled([decideLoan(mom, id, true), takeFromBank(kid, 45)])
    assert.equal([yes, out].filter(x => x.status === 'fulfilled').length, 1)
  }
  await clean()
})
test('a late loan is paid from promised savings, and the rest is still owed', async () => {
  const kid = await saver(60)
  await secured(kid, 'savings')
  await isLate(kid)
  await Promise.all([growLoans(), growLoans()])
  const l = await loan(kid)
  assert.deepEqual(
    [
      l.status,
      l.owed / USD,
      l.pledges[0]?.kind ?? null,
      l.pledge_paid / USD,
      await saved(kid),
      await minutes(kid),
    ],
    ['open', 5, null, 45, 15, 0], // 45 and the late fee of 5
  )
  await grant(pool, kid, 5 * USD, true)
  await payLoan(kid, null)
  assert.equal((await loan(kid)).status, 'paid')

  const nearly = await saver(60) // most is paid already, so only what is owed is taken
  await secured(nearly, 'savings')
  await grant(pool, nearly, 40 * USD, true)
  await payLoan(nearly, 40)
  await isLate(nearly)
  await growLoans()
  assert.deepEqual([(await loan(nearly)).status, await saved(nearly)], ['paid', 50])
  await clean()
})
test('promised shares cannot be sold, and are sold for a late loan', async () => {
  const kid = await investor('steady', 100)
  assert.deepEqual(
    (await canPledge(pool, kid)).map(p => [p.id, p.most]),
    [['steady', 66]],
  )
  await askForLoan(kid, late, 45, 0, [{ kind: 'steady' }])
  await sellFund(kid, 'steady', null) // already waiting when the parent says yes
  await decideLoan(mom, (await loan(kid)).id, true)
  await nextDay()
  assert.deepEqual([await minutes(kid), await sharesWorth(kid)], [32.5, 67.5]) // 45 and half as much again
  await assert.rejects(sellFund(kid, 'steady', 1), /promised/)
  await setPrice('steady', 1_200_000) // the price rose, so fewer shares are needed
  await isLate(kid)
  await growLoans()
  const l = await loan(kid)
  assert.deepEqual([l.status, l.pledge_paid / USD, await minutes(kid)], ['paid', 50, 32.5])
  assert.ok(Math.abs((await sharesWorth(kid)) - (81 - 50)) < 0.01)
  await sellFund(kid, 'steady', null) // the rest is theirs again
  await clean()
})
test('shares that lost their value do not cover the loan', async () => {
  const kid = await investor('wild', 70)
  await secured(kid, 'wild')
  await setPrice('wild', 400_000)
  assert.equal(lockedFor(await loan(kid)) / USD, 27)
  await isLate(kid)
  await growLoans()
  const l = await loan(kid)
  assert.deepEqual([l.status, l.owed / USD, l.pledge_paid / USD, l.overdue], ['open', 23, 27, true])
  await forgiveLoan(mom, l.id)
  await clean()
})
test('a parent sets how much collateral a loan needs', async () => {
  const [kid, late_one] = [await saver(60), await saver(90)]
  await setCover(pool, 125, 200)
  assert.equal((await canPledge(pool, kid))[0].most, 48)
  await askForLoan(kid, late, 45, 0, [{ kind: 'savings' }])
  await setCover(pool, 300, 300) // too late for this one, which was asked for at 1.25
  await decideLoan(mom, (await loan(kid)).id, true)
  assert.equal(lockedFor(await loan(kid)) / USD, 56.25)
  await assert.rejects(askForLoan(late_one, late, 45, 0, [{ kind: 'savings' }]), /not enough|not have enough/)
  await setCover(pool, 125, 200)
  await secured(late_one, 'savings')
  await isLate(late_one)
  await growLoans() // 1.25 times the loan is enough for the late fee too
  assert.deepEqual([(await loan(late_one)).status, await saved(late_one)], ['paid', 40])

  const investing = await investor('wild', 100)
  assert.equal((await canPledge(pool, investing))[0].most, 50)
  await secured(investing, 'wild')
  assert.equal(lockedFor(await loan(investing)) / USD, 90)
  await setPrice('wild', 500_000) // half its value is gone, and it still covers the loan
  assert.equal(lockedFor(await loan(investing)) / USD, 45)
  assert.deepEqual([100, 125, 150, 200, 300].map(roomToFall), [0, 20, 33, 50, 66])
  for (const who of [kid, investing]) await forgiveLoan(mom, (await loan(who)).id)
  await setCover(pool, 100, 150)
  await clean()
})
test('someone who paid late waits before borrowing again', async () => {
  const [kid, good, let_off] = [await saver(200), await saver(200), await saver(200)]
  await setLoanTerms(pool, 20, 10, 60, 4, 5, 3)
  for (const who of [kid, good, let_off]) await secured(who, 'savings')
  await grant(pool, good, 45 * USD, true)
  await payLoan(good, null) // in time
  await isLate(kid)
  await isLate(let_off)
  await forgiveLoan(mom, (await loan(let_off)).id) // forgiven, but late all the same
  await growLoans()
  assert.equal((await loan(kid)).status, 'open') // the late fee is left
  await grant(pool, kid, 5 * USD, true)
  await payLoan(kid, null)
  assert.equal(await waitUntil(pool, good), null)
  await askForLoan(good, late, 45, 0, [{ kind: 'savings' }])
  for (const who of [kid, let_off]) {
    const days = ((await waitUntil(pool, who))!.getTime() - Date.now()) / 86_400_000
    assert.ok(days > 20.9 && days < 21.1, `${days} days`)
    await assert.rejects(askForLoan(who, late, 45, 0, [{ kind: 'savings' }]), /was late/)
  }
  await pool.query(`update loans set ended_at=ended_at-interval '21 days' where user_id=$1`, [kid])
  assert.equal(await waitUntil(pool, kid), null)
  await askForLoan(kid, late, 45, 0, [{ kind: 'savings' }])
  await setLoanTerms(pool, 20, 10, 60, 4, 5, 0) // a parent ends the wait
  await askForLoan(let_off, late, 45, 0, [{ kind: 'savings' }])
  await clean()
})
const bondOf = async (kid: number) => (await myBonds(pool, kid)).list[0]
/** Someone with only a bond, promised for a loan of 45 if they are told to. */
const bondHolder = async (minutes: number, borrow = true) => {
  const kid = await person(0, minutes)
  await buyBond(kid, 1, minutes)
  const { id } = await bondOf(kid)
  if (borrow) {
    await askForLoan(kid, late, 45, 0, [{ kind: 'bond', bond: id }])
    await decideLoan(mom, (await loan(kid)).id, true)
  }
  return { kid, id }
}
const endBond = (id: number) =>
  pool.query(
    `update bonds set bought_at=bought_at-interval '2 months', ends_at=ends_at-interval '2 months' where id=$1`,
    [id],
  )
test('a promised bond cannot be cashed in until the loan is paid', async () => {
  await turnBonds(true)
  const { kid, id } = await bondHolder(60, false)
  const small = await bondHolder(44, false)
  assert.deepEqual(
    (await canPledge(pool, kid)).map(p => [p.id, p.most]),
    [['bond', 60]],
  )
  await assert.rejects(
    askForLoan(small.kid, late, 45, 0, [{ kind: 'bond', bond: small.id }]),
    /not enough|not have enough/,
  )
  await assert.rejects(
    askForLoan(small.kid, late, 45, 0, [{ kind: 'bond', bond: id }]),
    /not enough|not have enough/,
  ) // someone else's
  await assert.rejects(askForLoan(kid, late, 45, 0, [{ kind: 'bond' }]), /not enough|not have enough/)
  await askForLoan(kid, late, 45, 0, [{ kind: 'bond', bond: id }])
  await decideLoan(mom, (await loan(kid)).id, true)
  assert.deepEqual([lockedFor(await loan(kid)) / USD, (await bondOf(kid)).promised], [60, true])
  await assert.rejects(cashInBond(kid, id), /promised/)
  await grant(pool, kid, 45 * USD, true)
  await payLoan(kid, null)
  await cashInBond(kid, id)
  assert.equal(await minutes(kid), 60)
  for (let i = 0; i < 8; i++) {
    const racer = await bondHolder(45, false)
    await askForLoan(racer.kid, late, 45, 0, [{ kind: 'bond', bond: racer.id }])
    const l = await loan(racer.kid)
    assert.equal(await wins([decideLoan(mom, l.id, true), cashInBond(racer.kid, racer.id)]), 1)
  }
  await clean()
})
test('a late loan cashes the bond in early, without its growth', async () => {
  const { kid } = await bondHolder(60)
  await isLate(kid)
  await growLoans()
  const l = await loan(kid)
  assert.deepEqual([l.status, l.pledge_paid / USD, await minutes(kid)], ['paid', 50, 10]) // 45 and the late fee
  assert.deepEqual((await myBonds(pool, kid)).list, [])
  await clean()
})
test('a promised bond that ends moves what the loan needs to savings, still locked', async () => {
  const { kid, id } = await bondHolder(60)
  const { pays } = await bondOf(kid)
  await endBond(id)
  await assert.rejects(cashInBond(kid, id), /promised/)
  await Promise.all([payEndedBonds(), payEndedBonds(), payLoan(kid, 1).catch(() => {})])
  const l = await loan(kid)
  assert.deepEqual([l.pledges[0]?.kind ?? null, lockedFor(l) / USD, await saved(kid)], ['savings', 45, 45])
  const paidOne = (45 * USD - l.owed) / USD
  assert.equal(await minutes(kid), pays / USD - 45 - paidOne)
  await assert.rejects(takeFromBank(kid, 1), /promised/)

  const both = await bondHolder(60) // ended and late at once
  const worth = (await bondOf(both.kid)).pays / USD
  await endBond(both.id)
  await isLate(both.kid)
  await Promise.all([growLoans(), payEndedBonds()])
  await growLoans()
  assert.ok((await owes(both.kid)) <= 5) // at most the late fee is left
  assert.ok((await minutes(both.kid)) + (await saved(both.kid)) <= worth - 45)
  await clean()
})
test('turning bonds off gives a promised one back', async () => {
  const { kid } = await bondHolder(60)
  await turnBonds(false)
  assert.deepEqual([(await loan(kid)).pledges[0]?.kind ?? null, await owes(kid)], [null, 45])
  assert.ok((await minutes(kid)) >= 60)
  await clean()
})
test('turning the funds or the Bank off gives back what was promised', async () => {
  const [kid, other] = [await investor('steady', 70), await saver(50)]
  await secured(kid, 'steady')
  await secured(other, 'savings')
  await Promise.all([turnFund(false), payLoan(kid, 1).catch(() => {}), growLoans()])
  assert.deepEqual([(await loan(kid)).pledges[0]?.kind ?? null, await sharesWorth(kid)], [null, 0])
  assert.equal((await loan(other)).pledges[0]?.kind ?? null, 'savings')
  await turnBank(false)
  assert.deepEqual(
    [(await loan(other)).pledges[0]?.kind ?? null, await saved(other), await minutes(other)],
    [null, 0, 50],
  )
  assert.equal(await owes(other), 45)
  await clean()
})

test('a loan can be covered by several things at once', async () => {
  await turnBank(true)
  await turnBonds(true)
  await turnFund(true)
  await setPrice('wild', 1_000_000)
  await setPrice('steady', 1_000_000)
  const mixed = async () => {
    const kid = await person(0, 75)
    await putInBank(kid, 15)
    await buyBond(kid, 1, 10)
    await buyBond(kid, 1, 5)
    await buyFund(kid, 'wild', 45)
    await nextDay()
    const bonds = (await myBonds(pool, kid)).list.map(b => ({ kind: 'bond' as const, bond: b.id as number }))
    return { kid, bonds, all: [{ kind: 'wild' as const }, { kind: 'savings' as const }, ...bonds] }
  }
  const { kid, bonds, all: everything } = await mixed()
  await assert.rejects(askForLoan(kid, late, 45, 0, bonds), /not enough/)
  await assert.rejects(
    askForLoan(kid, late, 45, 0, [bonds[0], bonds[0], bonds[0], bonds[0], bonds[0]]),
    /not enough/,
  )
  await askForLoan(kid, late, 45, 0, everything)
  await decideLoan(mom, (await loan(kid)).id, true)
  // Both bonds and all savings stand for 30, so 1.5 times the last 15 is locked in the fund.
  assert.deepEqual(
    (await loan(kid)).pledges.map((p: any) => [p.kind, p.worth / USD]),
    [
      ['bond', 10],
      ['bond', 5],
      ['savings', 15],
      ['wild', 22.5],
    ],
  )
  await assert.rejects(takeFromBank(kid, 1), /promised/)
  await assert.rejects(cashInBond(kid, bonds[1].bond), /promised/)
  await sellFund(kid, 'wild', null)
  await nextDay()
  assert.deepEqual([await sharesWorth(kid), await minutes(kid)], [22.5, 22.5])

  // The small bond ends first, so its part joins the savings.
  const small = (await myBonds(pool, kid)).list.find(b => b.amount === 5 * USD)
  await endBond(small.id)
  await payEndedBonds()
  assert.deepEqual((await loan(kid)).pledges.map((p: any) => [p.kind, p.worth / USD]).sort(), [
    ['bond', 10],
    ['savings', 20],
    ['wild', 22.5],
  ])
  // Late: 50 is owed. Savings pay 20, the fund 22.5 and the bond the last 7.5. The rest of the bond is theirs.
  const before = await minutes(kid)
  await isLate(kid)
  await Promise.all([growLoans(), growLoans()])
  const l = await loan(kid)
  assert.deepEqual(
    [l.status, l.pledge_paid / USD, await saved(kid), await sharesWorth(kid)],
    ['paid', 50, 0, 0],
  )
  assert.equal((await minutes(kid)) - before, 2.5)

  // With most of it paid, savings are enough, and the bonds are left alone.
  const nearly = await mixed()
  await askForLoan(nearly.kid, late, 45, 0, nearly.all)
  await decideLoan(mom, (await loan(nearly.kid)).id, true)
  await grant(pool, nearly.kid, 40 * USD, true)
  await payLoan(nearly.kid, 40)
  await isLate(nearly.kid)
  await growLoans()
  assert.deepEqual([(await loan(nearly.kid)).status, await saved(nearly.kid)], ['paid', 5])
  assert.deepEqual(
    (await myBonds(pool, nearly.kid)).list.map(b => b.promised),
    [false, false],
  )
  await clean()
})
