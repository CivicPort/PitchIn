import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { USD } from '../src/config.ts'
import { all, one, Oops, pool, tx } from '../src/db.ts'
import { approve, challenge, closeEarly, postResult, rule, tick } from '../src/questions.ts'
import { approveCredit, invite, login, register, requestCredit, setLimit } from '../src/users.ts'
import { clean, escrow, hold, market, order, person, state, wallet } from './helpers.ts'
after(() => pool.end())
const skipWait = (q: number) => pool.query(`update questions set challenge_until=now() where id=$1`, [q])

test('winning shares pay a dollar after a quiet challenge window', async () => {
  const x = await market([], 'Geopolitics'), a = await person(), b = await person()
  await order(a, x.m, 'buy', 'N', 40, 100); await order(b, x.m, 'buy', 'Y', 60, 100); await order(a, x.m, 'buy', 'Y', 10, 50)
  await closeEarly(x.q, x.resolver); assert.equal(await hold(a), 0)
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 1), /closed/)
  await assert.rejects(postResult(x.q, b, 0), /Only the resolver/)
  await assert.rejects(postResult(x.q, x.resolver, 2), /Choose one/)
  await postResult(x.q, x.resolver, 0); await tick(pool); assert.equal(await state(x.q), 'POSTED')
  await skipWait(x.q); await Promise.all([tick(pool), tick(pool), tick(pool)])
  assert.equal(await state(x.q), 'PAID'); assert.equal(await escrow(x.m), 0)
  assert.equal(await wallet(b), 1040 * USD); assert.equal(await wallet(a), 960 * USD); await clean()
})
test('with several outcomes, Yes on the winner and No on the others pay', async () => {
  const x = await market(['A', 'B', 'C'], 'Geopolitics'), a = await person(), b = await person()
  for (const m of x.ms) { await order(a, m, 'buy', 'N', 60, 10); await order(b, m, 'buy', 'Y', 40, 10) }
  await closeEarly(x.q, x.resolver); await postResult(x.q, x.resolver, 1); await skipWait(x.q); await tick(pool)
  assert.equal(await wallet(a), (1000 - 18 + 20) * USD); assert.equal(await wallet(b), (1000 - 12 + 10) * USD); await clean()
})
test('a challenge goes to the reviewer, whose void pays 50 cents a share', async () => {
  const x = await market([], 'Geopolitics'), a = await person(), b = await person(), out = await person()
  await order(a, x.m, 'buy', 'N', 10, 100); await order(b, x.m, 'buy', 'Y', 90, 100)
  await closeEarly(x.q, x.resolver); await postResult(x.q, x.resolver, 0)
  await assert.rejects(challenge(x.q, out, 'not right'), /holding shares/)
  await challenge(x.q, a, 'that never happened'); await skipWait(x.q); await tick(pool); assert.equal(await state(x.q), 'REVIEW')
  await assert.rejects(rule(x.q, x.resolver, null), /Only the reviewer/)
  await rule(x.q, x.reviewer, null)
  assert.equal(await wallet(a), 1040 * USD); assert.equal(await wallet(b), 960 * USD); assert.equal(await state(x.q), 'VOID')
  await assert.rejects(rule(x.q, x.reviewer, 0), (e: Oops) => e.status === 409); await clean()
})
test('large payouts wait for the reviewer and pay once', async () => {
  const x = await market([], 'Geopolitics'), ps = await Promise.all(Array.from({ length: 4 }, () => person(5000)))
  await order(ps[0], x.m, 'buy', 'N', 50, 2500); await order(ps[1], x.m, 'buy', 'Y', 50, 2500)
  await order(ps[2], x.m, 'buy', 'N', 50, 2500); await order(ps[3], x.m, 'buy', 'Y', 50, 2500)
  await closeEarly(x.q, x.resolver); await postResult(x.q, x.resolver, 1); await skipWait(x.q); await tick(pool)
  assert.equal(await state(x.q), 'APPROVAL')
  const r = await Promise.allSettled([1, 2, 3].map(() => approve(x.q, x.reviewer, true)))
  assert.equal(r.filter(y => y.status === 'fulfilled').length, 1)
  assert.equal(await wallet(ps[0]), 6250 * USD); assert.equal(await wallet(ps[1]), 3750 * USD); await clean()
})
test('closing time stops trading even before the worker notices, while orders race the close', async () => {
  const x = await market(), a = await person(), ps = await Promise.all(Array.from({ length: 10 }, () => person()))
  const race = ps.map((p, i) => order(p, x.m, 'buy', i % 2 ? 'Y' : 'N', 50, 10).catch(e => { if (!(e instanceof Oops)) throw e }))
  await Promise.all([...race, closeEarly(x.q, x.resolver)])
  assert.equal((await one(pool, `select count(*) n from orders where market_id=$1 and status='open'`, [x.m])).n, 0); await clean()
  const y = await market(); await pool.query('update questions set closes_at=now() where id=$1', [y.q])
  await assert.rejects(order(a, y.m, 'buy', 'Y', 50, 1), /closed/); await tick(pool); assert.equal(await state(y.q), 'CLOSED')
  await pool.query(`update questions set closed_at=now()-interval '8 days' where id=$1`, [y.q]); await tick(pool); assert.equal(await state(y.q), 'REVIEW')
})
test('setup code makes one admin, invites work once, large credits need a second admin', async () => {
  const pw = 'correct horse'
  const admin = await register('test-setup-code', 'First Admin', pw)
  await assert.rejects(register('test-setup-code', 'Second Admin', pw), /already exists/)
  const code = await invite(pool, admin, 100 * USD), u = await register(code, 'Newcomer', pw)
  assert.equal(await wallet(u), 100 * USD); await assert.rejects(register(code, 'Another', pw), /not valid/)
  assert.equal(await login('newcomer', pw), u); await assert.rejects(login('newcomer', 'wrong password'), /do not match/)
  const other = await person(0)
  assert.equal((await requestCredit(admin, u, 5000 * USD)).waiting, true); assert.equal(await wallet(u), 100 * USD)
  const c = (await all(pool, 'select id from credits where approved_by is null'))[0].id
  await assert.rejects(approveCredit(admin, c), /different admin/); await approveCredit(other, c)
  await assert.rejects(approveCredit(other, c), /already approved/); assert.equal(await wallet(u), 5100 * USD); await clean()
})
test('lower personal limits apply now and higher ones wait', async () => {
  const x = await market(), a = await person()
  assert.equal((await setLimit(a, 10 * USD)).appliesNow, true)
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 21), /limit for today/)
  assert.equal((await setLimit(a, 100 * USD)).appliesNow, false)
  await assert.rejects(order(a, x.m, 'buy', 'Y', 50, 21), /limit for today/)
  await pool.query('update users set next_limit_at=now() where id=$1', [a]); await order(a, x.m, 'buy', 'Y', 50, 21)
  await tx(async c => { await c.query('select 1') })
})
