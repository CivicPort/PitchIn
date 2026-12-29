import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  addTo,
  adminChores,
  claimReward,
  decideClaim,
  decideDone,
  listOf,
  lostIn,
  markDone,
  MAX_WAITING,
  myChores,
  setAutomatic,
  setBetCap,
  setPerDay,
  turnChores,
} from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { one, pool } from '../src/db.ts'
import { cancelOrder } from '../src/matching.ts'
import { closeEarly, postResult, rule, challenge, tick } from '../src/questions.ts'
import { addStarter, runStarters } from '../src/starter.ts'
import { invite, register, setLimit } from '../src/users.ts'
import { clean, market, minutes, order, person, wallet } from './helpers.ts'
after(() => pool.end())
await setBetCap(pool, 600) // these tests are not about the limit
const turn = (on: boolean) => turnChores(pool, on)
const player = (mins = 100) => person(1000, mins)
const finish = async (x: any, r: number) => {
  await closeEarly(x.q, x.resolver)
  await postResult(x.q, x.resolver, r)
  await pool.query('update questions set challenge_until=now() where id=$1', [x.q])
  await tick(pool)
}
const admins = async () => {
  const a = [await person(0), await person(0)]
  await pool.query(`update users set role='admin' where id=any($1)`, [a])
  return a
}
const won = async (ps: Promise<unknown>[]) =>
  (await Promise.allSettled(ps)).filter(r => r.status === 'fulfilled').length

test('nobody gets free minutes, whether they were here before or join later', async () => {
  const a = await person()
  await turn(true)
  const late = await register(await invite(pool, a, 0), 'Late Joiner', 'a long password')
  assert.deepEqual([await minutes(a), await minutes(late)], [0, 0])
  const x = await market()
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 1), /You have 0 min/)
})
test('a confirmed chore earns its minutes once, and a declined one earns nothing', async () => {
  const [admin, other] = await admins()
  const a = await person()
  await addTo(pool, 'chores', 'Rake leaves', 20)
  const rake = (await listOf(pool, 'chores')).find(c => c.name === 'Rake leaves')!.id
  await setPerDay(pool, rake, 10)
  const mine = async () => (await adminChores(pool)).done.filter(w => w.user_id === a).map(w => w.id)
  assert.equal(await won(Array.from({ length: 8 }, () => markDone(a, rake))), MAX_WAITING)
  await assert.rejects(markDone(a, rake), /5 chores waiting/)
  assert.equal(await minutes(a), 0)
  const ids = await mine()
  await decideDone(admin, ids[0], false)
  assert.equal(await minutes(a), 0)
  assert.equal(await won([admin, other, admin].map(x => decideDone(x, ids[1], true))), 1)
  assert.equal(await minutes(a), 20)
  await markDone(admin, rake)
  const own = (await adminChores(pool)).done.find(w => w.user_id === admin)!.id
  await assert.rejects(decideDone(admin, own, true), /Another admin/)
  await decideDone(other, own, true)
  assert.equal(await minutes(admin), 20)
  assert.equal(await wallet(a), 1000 * USD)
  await clean()
})
test('a chore counts once a day for each person, unless an admin allows more', async () => {
  const [admin] = await admins()
  const [a, b] = [await person(), await person()]
  await addTo(pool, 'chores', 'Vacuum the hall', 20)
  const vacuum = (await listOf(pool, 'chores')).find(c => c.name === 'Vacuum the hall')!.id
  const left = async (who: number, tz?: string) =>
    (await myChores(pool, who, tz)).chores.find(c => c.id === vacuum)!.left
  const latest = async () => (await one(pool, 'select max(id) id from chore_done where user_id=$1', [a])).id
  assert.equal(await won([1, 2, 3].map(() => markDone(a, vacuum))), 1) // even three taps at once
  await assert.rejects(markDone(a, vacuum), /once a day/)
  assert.deepEqual([await left(a), await left(b)], [0, 1])
  await markDone(b, vacuum)
  await decideDone(admin, await latest(), false) // not accepted, so they may finish it and try again
  assert.equal(await left(a), 1)
  await markDone(a, vacuum)
  await decideDone(admin, await latest(), true)
  await assert.rejects(markDone(a, vacuum), /once a day/) // being paid does not start it over
  await setPerDay(pool, vacuum, 2)
  await markDone(a, vacuum)
  await assert.rejects(markDone(a, vacuum), /2 times today/)
  await pool.query(`update chore_done set created_at=created_at-interval '1 day' where user_id=$1`, [a])
  assert.equal(await left(a), 2) // a new day
  assert.equal(await left(a, 'not a zone'), 2)
  await clean()
})
test('a reward takes minutes at once, cannot be overspent, and gives them back only if turned down', async () => {
  const [admin, other] = await admins()
  const a = await player(50)
  await addTo(pool, 'rewards', 'Movie night', 20)
  const movie = (await listOf(pool, 'rewards')).find(r => r.name === 'Movie night')!.id
  assert.equal(await won([1, 2, 3, 4].map(() => claimReward(a, movie))), 2)
  assert.equal(await minutes(a), 10)
  await assert.rejects(claimReward(a, movie), /not have enough minutes/)
  const [c1, c2] = (await adminChores(pool)).claims.filter(c => c.user_id === a).map(c => c.id)
  await decideClaim(admin, c1, true)
  assert.equal(await minutes(a), 10)
  assert.equal(await won([decideClaim(admin, c2, false), decideClaim(other, c2, false)]), 1)
  assert.equal(await minutes(a), 30)
  await clean()
})
test('an automatic reward is redeemed at once, with no admin', async () => {
  const a = await player(50)
  await addTo(pool, 'rewards', 'Screen time', 20)
  const screen = (await listOf(pool, 'rewards')).find(r => r.name === 'Screen time')!
  assert.equal(screen.automatic, false) // only when an admin chooses it
  await claimReward(a, screen.id)
  await setAutomatic(pool, screen.id, true)
  await claimReward(a, screen.id)
  assert.deepEqual(
    (await myChores(pool, a)).claims.map(c => c.status),
    ['given', 'waiting'],
  )
  assert.equal(await minutes(a), 10)
  const { claims, redeemed } = await adminChores(pool)
  assert.equal(claims.filter(c => c.user_id === a).length, 1)
  assert.deepEqual([redeemed[0].name, redeemed[0].automatic], ['Screen time', true])
  await assert.rejects(claimReward(a, screen.id), /not have enough minutes/)
  await assert.rejects(setAutomatic(pool, 999_999, true), /Not found/)
  await clean()
})
test('a chores market moves earned minutes and never cash, with no fee', async () => {
  await turn(true)
  const x = await market()
  const [a, b, c] = await Promise.all([player(), player(), player()])
  await order(a, x.m, 'buy', 'N', 40, 50)
  const t = await order(b, x.m, 'buy', 'Y', 60, 50)
  assert.deepEqual([t.cost, t.fee], [30 * USD, 0])
  await order(c, x.m, 'buy', 'Y', 25, 50)
  await order(b, x.m, 'sell', 'Y', 25, 50)
  await finish(x, 0)
  assert.deepEqual([await minutes(a), await minutes(b), await minutes(c)], [80, 82.5, 137.5]) // what two lost is exactly what one won
  assert.deepEqual(
    [await lostIn(pool, a, x.q), await lostIn(pool, b, x.q), await lostIn(pool, c, x.q)],
    [20 * USD, 17.5 * USD, 0],
  )
  for (const p of [a, b, c]) assert.equal(await wallet(p), 1000 * USD)
  await clean()
})
test('nobody can bet minutes they do not have, and cancelling returns them', async () => {
  await turn(true)
  const x = await market()
  const a = await player(60)
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 121), /needs 60\.5 min\. You have 60 min/)
  const o = await order(a, x.m, 'buy', 'Y', 50, 120)
  assert.equal(await minutes(a), 0)
  await clean()
  await cancelOrder(a, o.orderId)
  assert.equal(await minutes(a), 60)
  await clean()
})
test('open markets keep what they started with, and minutes do not use up a cash limit', async () => {
  await turn(false)
  const cash = await market([], 'Geopolitics')
  await turn(true)
  const chores = await market()
  await turn(false)
  const a = await player()
  const b = await player()
  await setLimit(b, 60 * USD)
  await order(a, chores.m, 'buy', 'N', 50, 100)
  await order(b, chores.m, 'buy', 'Y', 50, 100)
  await order(a, cash.m, 'buy', 'N', 50, 100)
  await order(b, cash.m, 'buy', 'Y', 50, 100)
  await clean()
  await finish(chores, 0)
  await finish(cash, 0)
  assert.deepEqual(
    [await wallet(a), await minutes(a), await wallet(b), await minutes(b)],
    [950 * USD, 50, 1050 * USD, 150],
  )
  await clean()
})
test('void markets split evenly, and starter traders use their own minutes', async () => {
  await turn(true)
  const x = await market()
  const a = await player()
  const b = await player()
  await order(a, x.m, 'buy', 'N', 40, 100)
  await order(b, x.m, 'buy', 'Y', 60, 100)
  await closeEarly(x.q, x.resolver)
  await postResult(x.q, x.resolver, 0)
  await challenge(x.q, a, 'it was a draw')
  await rule(x.q, x.reviewer, null)
  assert.deepEqual([await minutes(a), await minutes(b)], [110, 90])
  const y = await market()
  await addStarter(a, y.m, 50, 100 * USD)
  await runStarters()
  await order(b, y.m, 'buy', 'Y', 52, 10, false)
  assert.equal(await minutes(b), 84.8)
  await clean()
})
