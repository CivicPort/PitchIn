import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addChore, adminChores, choreList, decideDone, markDone, myChores, owed, savePlaySettings } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { all, one, pool } from '../src/db.ts'
import { cancelOrder } from '../src/matching.ts'
import { closeEarly, postResult, rule, challenge, tick } from '../src/questions.ts'
import { addStarter, runStarters } from '../src/starter.ts'
import { invite, register, setLimit } from '../src/users.ts'
import { clean, market, minutes, order, person, wallet } from './helpers.ts'
after(() => pool.end())
const turn = (on: boolean, start = 60) => savePlaySettings(on, start)
const finish = async (x: any, r: number) => { await closeEarly(x.q, x.resolver); await postResult(x.q, x.resolver, r); await pool.query('update questions set challenge_until=now() where id=$1', [x.q]); await tick(pool) }
const debts = async (q: number) => Object.fromEntries((await all(pool, 'select user_id, minutes from chore_debts where question_id=$1', [q])).map(d => [d.user_id, d.minutes]))
const player = async (mins = 100) => { const p = await person(1000, mins); await pool.query('update users set chores_started=true where id=$1', [p]); return p }

test('turning chores on gives everyone their first minutes once, and new people when they join', async () => {
  const a = await person(), pw = 'a long password'; await turn(false, 45); assert.equal(await minutes(a), 0)
  await Promise.all([turn(true, 45), turn(true, 45)]); await turn(false, 45); await turn(true, 45); assert.equal(await minutes(a), 45)
  const late = await register(await invite(pool, a, 0), 'Late Joiner', pw); assert.equal(await minutes(late), 45)
  await turn(false); const cash = await register(await invite(pool, a, 0), 'Cash Joiner', pw); assert.equal(await minutes(cash), 0); await turn(true); assert.equal(await minutes(cash), 60); await clean()
})
test('a chores market moves minutes and never cash, with no fee, and losses become chores', async () => {
  await turn(true); const x = await market(), [a, b, c] = await Promise.all([player(), player(), player()])
  await order(a, x.m, 'buy', 'N', 40, 50); const t = await order(b, x.m, 'buy', 'Y', 60, 50); assert.deepEqual([t.cost, t.fee], [30 * USD, 0])
  await order(c, x.m, 'buy', 'Y', 25, 50); await order(b, x.m, 'sell', 'Y', 25, 50)   // b sells at a loss before the end
  await finish(x, 0)
  assert.deepEqual([await minutes(a), await minutes(b), await minutes(c)], [80, 82.5, 137.5]); assert.deepEqual(await debts(x.q), { [a]: 20, [b]: 18 })
  for (const p of [a, b, c]) assert.equal(await wallet(p), 1000 * USD); await clean()
})
test('nobody can bet minutes they do not have, and cancelling returns them', async () => {
  await turn(true); const x = await market(), a = await player(60)
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 121), /needs 60\.5 min\. You have 60 min/)
  const o = await order(a, x.m, 'buy', 'Y', 50, 120); assert.equal(await minutes(a), 0); await clean(); await cancelOrder(a, o.orderId); assert.equal(await minutes(a), 60); await clean()
})
test('open markets keep what they started with, and minutes do not use up a cash limit', async () => {
  await turn(false); const cash = await market([], 'Geopolitics'); await turn(true); const chores = await market(); await turn(false)
  const a = await player(), b = await player(); await setLimit(b, 60 * USD)
  await order(a, chores.m, 'buy', 'N', 50, 100); await order(b, chores.m, 'buy', 'Y', 50, 100)
  await order(a, cash.m, 'buy', 'N', 50, 100); await order(b, cash.m, 'buy', 'Y', 50, 100); await clean()
  await finish(chores, 0); await finish(cash, 0); assert.deepEqual(await debts(cash.q), {}); assert.deepEqual(await debts(chores.q), { [a]: 50 })
  assert.deepEqual([await wallet(a), await minutes(a), await wallet(b), await minutes(b)], [950 * USD, 50, 1050 * USD, 150]); await clean()
})
test('a void market costs nobody chores or minutes', async () => {
  await turn(true); const x = await market(), a = await player(), b = await player()
  await order(a, x.m, 'buy', 'N', 10, 100); await order(b, x.m, 'buy', 'Y', 90, 100); await closeEarly(x.q, x.resolver); await postResult(x.q, x.resolver, 0)
  await challenge(x.q, a, 'it was a draw'); await rule(x.q, x.reviewer, null); assert.deepEqual(await debts(x.q), {}); assert.equal(await minutes(b), 100); await clean()
})
test('starter traders bet their own minutes and owe no chores', async () => {
  await turn(true); const x = await market(), a = await player(); await addStarter(a, x.m, 50, 100 * USD); await runStarters()
  await order(a, x.m, 'buy', 'Y', 52, 10, false); assert.equal(await minutes(a), 94.8); await clean(); await finish(x, 0); assert.deepEqual(await debts(x.q), {}); await clean()
})
test('chores count once, only when an admin confirms, and give the minutes back', async () => {
  await turn(true); const x = await market(), a = await player(), b = await player(), [admin, other] = [await person(0), await person(0)]
  await pool.query(`update users set role='admin' where id=any($1)`, [[admin, other]])
  await order(a, x.m, 'buy', 'N', 50, 50); await order(b, x.m, 'buy', 'Y', 50, 50); await finish(x, 0); assert.equal(await owed(pool, a), 25); assert.equal(await minutes(a), 75)
  await addChore(pool, 'Rake leaves', 20); const rake = (await choreList(pool)).find(c => c.name === 'Rake leaves')!.id
  await assert.rejects(markDone(b, rake), /do not owe/)
  await markDone(a, rake); await markDone(a, rake); await assert.rejects(markDone(a, rake), /already cover/)
  const [d1, d2] = (await adminChores(pool)).waiting.filter(w => w.user_id === a).map(w => w.id)
  await decideDone(admin, d1, false); assert.equal(await owed(pool, a), 25); await decideDone(admin, d2, true); assert.equal(await owed(pool, a), 5); assert.equal(await minutes(a), 95)
  await markDone(a, rake); const d3 = (await myChores(pool, a)).done[0].id
  assert.equal((await Promise.allSettled([decideDone(admin, d3, true), decideDone(other, d3, true)])).filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(await owed(pool, a), 0); assert.equal(await minutes(a), 100)
  await pool.query('insert into chore_debts values ($1,$2,100000,5)', [x.q, admin]); await markDone(admin, rake); const own = (await myChores(pool, admin)).done[0].id
  await assert.rejects(decideDone(admin, own, true), /Another admin/); await decideDone(other, own, true); await clean()
})
