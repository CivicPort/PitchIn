import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { results, setBetCap, setBetting, turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { all, one, pool } from '../src/db.ts'
import {
  challenge,
  closeEarly,
  createQuestion,
  decideSelfBet,
  postResult,
  rule,
  stopBetting,
  tick,
} from '../src/questions.ts'
import { addStarter, runStarters } from '../src/starter.ts'
import { clean, hold, market, minutes, order, person, state, wallet } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await setBetCap(pool, 30)
const finish = async (x: any, r: number) => {
  await closeEarly(x.q, x.resolver)
  await postResult(x.q, x.resolver, r)
  await pool.query('update questions set challenge_until=now() where id=$1', [x.q])
  await tick(pool)
}
const parent = async () => {
  const id = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [id])
  return id
}
const heldMin = async (u: number) =>
  (await one(pool, `select balance from accounts where user_id=$1 and kind='hold' and chores`, [u])).balance /
  USD
/** Opens a bet on Steve. It is approved right away unless `asked` is set. */
async function room(steve: number, over: object = {}, creator = steve, asked = false) {
  const resolver = await person(0)
  const reviewer = await person(0)
  const q = await createQuestion(creator, {
    title: 'Will Steve clean his room by Friday?',
    category: 'Self',
    closesAt: new Date(Date.now() + 3600e3),
    outcomes: [],
    resolverId: resolver,
    reviewerId: reviewer,
    aboutId: steve,
    maxStake: 10,
    ...over,
  })
  if (!asked && (await state(q)) === 'ASKED') await decideSelfBet(q, await parent(), true)
  return {
    q,
    m: (await one(pool, 'select id from markets where question_id=$1', [q])).id as number,
    resolver,
    reviewer,
  }
}

test('someone can bet Yes on themselves but never No', async () => {
  const steve = await person(0, 50)
  const mom = await person(0, 50)
  const x = await room(steve)
  await assert.rejects(order(steve, x.m, 'buy', 'N', 50, 10), /only bet Yes on yourself/)
  await order(mom, x.m, 'buy', 'N', 50, 10)
  await order(steve, x.m, 'buy', 'Y', 50, 10)
  await finish(x, 0)
  assert.deepEqual([await minutes(steve), await minutes(mom)], [55, 45])
  await clean()
})
test('bets about a person have rules on who opens and decides them', async () => {
  const steve = await person(0)
  const sis = await person(0)
  const admin = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [admin])
  await assert.rejects(room(steve, {}, sis), /Only that person or an admin/)
  await room(steve, {}, admin)
  await assert.rejects(room(steve, { resolverId: steve }), /cannot decide the result/)
  await assert.rejects(room(steve, { reviewerId: steve }), /cannot decide the result/)
  await assert.rejects(room(steve, { outcomes: ['a', 'b'] }), /Yes or No question/)
  await assert.rejects(room(steve, { maxStake: 31 }), /highest limit allowed is 30/)
})
test('one parent can post the result and decide a challenge, but a kid cannot do both', async () => {
  const [kid, sis, mom] = [await person(0, 50), await person(0, 50), await parent()]
  await assert.rejects(room(kid, { resolverId: sis, reviewerId: sis }), /Only an admin can be both/)
  await assert.rejects(room(kid, { resolverId: 999_999, reviewerId: 999_999 }), /from the list/)
  const { q, m } = await room(kid, { resolverId: mom, reviewerId: mom }, kid, true)
  await decideSelfBet(q, mom, true)
  await assert.rejects(order(mom, m, 'buy', 'N', 50, 10), /cannot bet on this/)
  await order(sis, m, 'buy', 'N', 50, 10)
  await order(kid, m, 'buy', 'Y', 50, 10)
  await closeEarly(q, mom)
  await postResult(q, mom, 1)
  await challenge(q, kid, 'I did clean it')
  await assert.rejects(rule(q, kid, 0), /Only the reviewer/)
  await rule(q, mom, 0)
  assert.deepEqual([await minutes(kid), await minutes(sis)], [55, 45])
  await clean()
})
test('a bet on yourself waits for an admin, and no minutes move before that', async () => {
  const steve = await person(0, 50)
  const mom = await parent()
  const x = await room(steve, {}, steve, true)
  assert.equal(await state(x.q), 'ASKED')
  await assert.rejects(order(steve, x.m, 'buy', 'Y', 50, 2), /approve this first/)
  await assert.rejects(addStarter(null, x.m, 50, 100 * USD), /Trading is closed/)
  assert.equal(await minutes(steve), 50)
  await assert.rejects(decideSelfBet(x.q, steve, true), /Another admin/)
  await assert.rejects(decideSelfBet(x.q, await person(0), true), /Another admin/)
  await pool.query(`update users set role='admin' where id=$1`, [steve])
  await assert.rejects(decideSelfBet(x.q, steve, true), /Another admin/)
  const both = await Promise.allSettled([decideSelfBet(x.q, mom, true), decideSelfBet(x.q, mom, false)])
  assert.equal(both.filter(b => b.status === 'fulfilled').length, 1)
  await assert.rejects(decideSelfBet(x.q, mom, true), /already decided/)

  const kid = await person(0, 50)
  const yes = await room(kid, {}, kid, true)
  await decideSelfBet(yes.q, mom, true)
  await order(kid, yes.m, 'buy', 'Y', 50, 2)
  const no = await room(kid, {}, kid, true)
  await decideSelfBet(no.q, mom, false)
  await assert.rejects(order(kid, no.m, 'buy', 'Y', 50, 2), /Trading is closed/)
  const late = await room(kid, {}, kid, true)
  await pool.query(`update questions set closes_at=now() where id=$1`, [late.q])
  await assert.rejects(decideSelfBet(late.q, mom, true), /closing time/)
  await tick(pool)
  const never = await all(pool, 'select state, not_approved from questions where id=any($1)', [
    [no.q, late.q],
  ])
  assert.deepEqual(never, Array(2).fill({ state: 'VOID', not_approved: true }))
  assert.equal(await state((await room(kid, {}, mom, true)).q), 'OPEN') // an admin opened it
  assert.equal(await minutes(kid), 49)
  await clean()
})
test('nobody can lose more than the limit, however they trade', async () => {
  const steve = await person(0, 100)
  const mom = await person(0, 100)
  const x = await room(steve)
  await assert.rejects(order(steve, x.m, 'buy', 'Y', 50, 21), /most anyone can bet on this is 10 minutes/)
  await order(steve, x.m, 'buy', 'Y', 50, 12)
  await assert.rejects(order(steve, x.m, 'buy', 'Y', 50, 9), /most anyone/) // 6 waiting, 4.5 more is too much
  await order(mom, x.m, 'buy', 'N', 50, 12)
  const dad = await person(0, 100)
  await order(dad, x.m, 'buy', 'Y', 10, 12)
  await order(steve, x.m, 'sell', 'Y', 10, 12)
  assert.equal(await minutes(steve), 95.2) // lost 4.8 already
  await assert.rejects(order(steve, x.m, 'buy', 'Y', 50, 11), /most anyone/)
  await order(steve, x.m, 'buy', 'Y', 50, 10)
  const many = await person(0, 100)
  const r = await Promise.allSettled(Array.from({ length: 8 }, () => order(many, x.m, 'buy', 'Y', 30, 10)))
  assert.equal(r.filter(y => y.status === 'fulfilled').length, 3)
  await clean()
  assert.equal(
    (await one(pool, 'select max_stake from questions where id=$1', [(await market()).q])).max_stake,
    30,
  )
})
test('a starter trader can take the other side of a personal bet', async () => {
  const steve = await person(0, 50)
  const x = await room(steve)
  const admin = await person(0)
  await addStarter(admin, x.m, 50, 100 * USD)
  await runStarters()
  const t = await order(steve, x.m, 'buy', 'Y', 60, 10, false)
  assert.equal(t.filled, 10)
  await clean()
})
test('turning betting off returns waiting orders, keeps made bets and refuses new ones', async () => {
  const a = await person(0, 60)
  const b = await person(0, 60)
  const bet = await market()
  const empty = await market()
  await order(a, bet.m, 'buy', 'N', 50, 20)
  await order(b, bet.m, 'buy', 'Y', 50, 20)
  await order(a, bet.m, 'buy', 'Y', 20, 10)
  await order(b, empty.m, 'buy', 'Y', 40, 10)
  await turnChores(pool, false)
  const cash = await market()
  const c = await person(100)
  await order(c, cash.m, 'buy', 'Y', 50, 10)
  await assert.rejects(setBetting(pool, 'off'), /Turn on chores first/)
  await turnChores(pool, true)
  const race = Array.from({ length: 10 }, () => order(b, bet.m, 'buy', 'Y', 10, 1))
  const sis = await person(0)
  const asked = await room(sis, {}, sis, true)
  const off = setBetting(pool, 'off').then(() => stopBetting(pool))
  await Promise.allSettled([...race, off])
  await stopBetting(pool)
  await assert.rejects(turnChores(pool, false), /Set betting to/)
  assert.deepEqual(
    [await minutes(a), await heldMin(a), await minutes(b), await heldMin(b), await wallet(c), await hold(c)],
    [50, 0, 50, 0, 100 * USD, 0],
  )
  assert.equal(await state(asked.q), 'VOID')
  assert.deepEqual([await state(bet.q), await state(empty.q), await state(cash.q)], ['OPEN', 'VOID', 'VOID'])
  assert.equal((await all(pool, `select 1 from orders where status='open'`)).length, 0)
  await assert.rejects(order(a, bet.m, 'buy', 'Y', 50, 1), /Betting is turned off/)
  await assert.rejects(market(), /Betting is turned off/)
  assert.deepEqual(await stopBetting(pool), [])
  assert.deepEqual(await runStarters(), [])
  await finish(bet, 0)
  assert.deepEqual([await minutes(a), await minutes(b)], [50, 70])
  await clean()
  const ra = await results(pool, a)
  const rb = await results(pool, b)
  assert.deepEqual([ra.net, ra.bet, ra.markets, ra.won], [-10 * USD, 10 * USD, 1, 0])
  assert.deepEqual([rb.net, rb.won], [10 * USD, 1])
  assert.equal(ra.family.won - ra.family.lost + ra.family.starters, 0)
  await setBetting(pool, 'all')
  await market()
})
test('people can keep betting on themselves after other betting ends', async () => {
  const steve = await person(0, 50)
  const mom = await person(0, 50)
  const weather = await market()
  const own = await room(steve)
  await order(mom, weather.m, 'buy', 'Y', 40, 10)
  await order(mom, own.m, 'buy', 'N', 30, 10)
  await order(steve, own.m, 'buy', 'Y', 20, 10)
  await setBetting(pool, 'self')
  await stopBetting(pool)
  assert.deepEqual([await state(weather.q), await state(own.q)], ['VOID', 'OPEN'])
  assert.deepEqual([await minutes(mom), await heldMin(mom)], [50, 0])
  assert.equal(await heldMin(steve), 2) // his own offer stays
  assert.deepEqual(await stopBetting(pool), [])
  await assert.rejects(order(mom, own.m, 'buy', 'N', 50, 1), /only bet on yourself/)
  await assert.rejects(market(), /only bet on themselves/)
  await assert.rejects(turnChores(pool, false), /Set betting to/)
  await addStarter(null, own.m, 50, 200 * USD)
  await runStarters()
  assert.equal((await order(steve, own.m, 'buy', 'Y', 60, 10, false)).filled, 10)
  await finish(own, 0)
  await clean()
  const r = await results(pool, steve)
  assert.deepEqual([r.markets, r.own.bets, r.own.kept, r.own.net > 0], [0, 1, 1, true])
  await setBetting(pool, 'all')
})
