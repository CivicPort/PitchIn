import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setPlays } from '../src/account.ts'
import { putInBank, turnBank } from '../src/bank.ts'
import { buyBond, cashInBond, turnBonds } from '../src/bonds.ts'
import { addTo, claimReward, decideClaim, listOf, turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { all, one, pool } from '../src/db.ts'
import { buyFund, moveFund, sellFund, turnFund } from '../src/fund.ts'
import { allKids, oneKid } from '../src/kids.ts'
import { payForChore } from '../src/loans.ts'
import { closeEarly, postResult, tick } from '../src/questions.ts'
import { listUsers } from '../src/users.ts'
import { clean, market, order, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await turnBank(true)
await turnBonds(true)
await turnFund(true)

/** As if everything so far had happened that much earlier. The ledger refuses changes, so this test turns that off. */
await pool.query('alter table transfers disable trigger user')
const earlier = async (time: string) => {
  for (const [table, ...columns] of [
    ['users', 'created_at'],
    ['transfers', 'created_at'],
    ['bank_moves', 'created_at'],
    ['bonds', 'bought_at', 'closed_at', 'ends_at'],
    ['fund_orders', 'created_at', 'done_at'],
    ['fund_prices', 'at'],
  ])
    await pool.query(`update ${table} set ${columns.map(c => `${c}=${c}-interval '${time}'`).join(', ')}`)
}
const nextPrice = async (change: number) => {
  await new Promise(r => setTimeout(r, 3))
  await pool.query('update play_settings set fund_next_at=clock_timestamp()')
  assert.equal(await moveFund(() => change), true)
}

test('what a kid had yesterday, worked out from every move, is what their pages said then', async () => {
  const [kid, other] = [await person(0, 300), await person(0, 100)]
  await putInBank(kid, 40)
  await buyBond(kid, 1, 30)
  await buyBond(kid, 3, 20)
  const [bond] = await all(pool, 'select id from bonds where user_id=$1 order by id', [kid])
  await cashInBond(kid, bond.id)
  await buyFund(kid, 'wild', 50)
  await nextPrice(0)
  await sellFund(kid, 'wild', 10)
  await nextPrice(700)
  await buyFund(kid, 'steady', 15) // still waiting for a price
  const lost = await market()
  const running = await market()
  for (const bet of [lost, running]) {
    await order(other, bet.m, 'buy', 'N', 50, 20)
    await order(kid, bet.m, 'buy', 'Y', 50, 20)
  }
  await closeEarly(lost.q, lost.resolver)
  await postResult(lost.q, lost.resolver, 1)
  await pool.query('update questions set challenge_until=now() where id=$1', [lost.q])
  await tick(pool)
  const then = await oneKid(pool, kid, 'UTC')
  assert.equal(then.history.length, 1) // new here
  assert.deepEqual([then.parts.savings, then.parts.bonds], [40 * USD, 20 * USD])
  assert.equal(then.parts.bets, 10 * USD)
  assert.ok(then.parts.funds > 55 * USD)
  assert.deepEqual(then.gains.bets, { ended: 1, gain: -10 * USD }) // the one still running does not count
  await clean()

  await earlier('36 hours')
  await putInBank(kid, 5) // moves nothing out of the total
  await claimReward(kid, await reward(25))
  const now = await oneKid(pool, kid, 'UTC')
  assert.deepEqual(
    now.history.map(p => p.total),
    [then.total, then.total - 25 * USD],
  )
})
const reward = async (minutes: number) => {
  await addTo(pool, 'rewards', `Reward ${minutes}`, minutes)
  return (await listOf(pool, 'rewards')).find(r => r.name === `Reward ${minutes}`)!.id as number
}

test('gains count what was sold and paid out, and leave out what is only moved', async () => {
  const kid = await person(0, 300)
  await putInBank(kid, 40)
  await pool.query(`insert into bank_moves (user_id, kind, amount) values ($1,'growth',$2)`, [kid, 2 * USD])
  await buyBond(kid, 1, 100)
  await buyBond(kid, 3, 20)
  const [bond] = await all(pool, 'select id from bonds where user_id=$1 order by id', [kid])
  await pool.query(`update bonds set status='paid', paid=pays, closed_at=now() where id=$1`, [bond.id])
  await buyFund(kid, 'wild', 50)
  await nextPrice(0)
  await nextPrice(-1000) // down 10%, to 45
  await sellFund(kid, 'wild', null)
  await nextPrice(0)
  await buyFund(kid, 'steady', 15) // waiting, so no gain yet
  const { gains } = await oneKid(pool, kid, 'UTC')
  assert.equal(gains.savings.gain, 2 * USD)
  assert.deepEqual([gains.bonds.ended, gains.bonds.gain, gains.bonds.list.length], [1, 6 * USD, 1])
  const near = (n: number, minutes: number) => assert.ok(Math.abs(n - minutes * USD) < 100, `${n}`)
  const [steady, wild] = gains.funds
  assert.deepEqual([steady.name, steady.gain, steady.waiting], ['Steady', 0, 15 * USD])
  assert.deepEqual([wild.name, wild.worth, wild.put], ['Wild', 0, 50 * USD])
  near(wild.gain, -5)
  near(gains.gain, 3)
  assert.deepEqual(gains.bets, { ended: 0, gain: 0 })
})

test('each week adds up what was earned and spent, and a reward turned down was never spent', async () => {
  const kid = await person(0, 0)
  const parent = await person(0)
  await payForChore(pool, kid, 60)
  await claimReward(kid, await reward(20))
  await claimReward(kid, await reward(15))
  const claims = await all(pool, 'select id, minutes from reward_claims where user_id=$1', [kid])
  await decideClaim(parent, claims.find(c => c.minutes === 15)!.id, false)
  await putInBank(kid, 10) // not spent
  const { weeks } = await oneKid(pool, kid, 'America/New_York')
  assert.equal(weeks.length, 8)
  assert.deepEqual([weeks[7].earned, weeks[7].spent, weeks[0].earned], [60 * USD, 20 * USD, 0])
})

test('kids come in order of name, and parents are not among them', async () => {
  const parent = await person(0, 500)
  await pool.query(`update users set role='admin' where id=$1`, [parent])
  const kids = await allKids(pool, 'nowhere')
  assert.deepEqual(
    kids.map(k => k.name),
    kids.map(k => k.name).sort(),
  )
  assert.ok(!kids.some(k => k.id === parent))
  await assert.rejects(oneKid(pool, parent, 'UTC'), { status: 404 })
  const plays = async () => (await listUsers(pool)).find(p => p.id === parent)!.plays
  assert.equal(await plays(), false)
  await setPlays(parent, true)
  assert.equal(await plays(), true)
  await setPlays(kids[0].id, false) // a kid always plays
  assert.equal((await listUsers(pool)).find(p => p.id === kids[0].id)!.plays, true)
  assert.equal((await one(pool, 'select i_play from users where id=$1', [kids[0].id])).i_play, false)
})
