import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { USD } from '../src/config.ts'
import { all, one, Oops, pool } from '../src/db.ts'
import { cancelOrder, feeOf, quote } from '../src/matching.ts'
import { clean, escrow, hold, market, order, person, wallet } from './helpers.ts'
after(() => pool.end())

test('fees match the published table', () => {
  assert.equal(feeOf(100, 5, 50), 1.25 * USD)
  assert.equal(feeOf(100, 5, 90), 0.45 * USD)
  assert.equal(feeOf(100, 1, 50), 0.25 * USD)
  assert.equal(feeOf(100, 5, 30), feeOf(100, 5, 70))
  assert.equal(feeOf(100, 0, 50), 0)
})
test('two buyers make a pair, and the taker alone pays the fee', async () => {
  const { m } = await market()
  const a = await person()
  const b = await person()
  await order(a, m, 'buy', 'N', 38, 100)
  assert.equal(await hold(a), 38 * USD)
  const r = await order(b, m, 'buy', 'Y', 62, 100, false)
  assert.equal(r.filled, 100)
  assert.equal(r.cost, 62 * USD)
  const fee = feeOf(100, 5, 62)
  assert.equal(await escrow(m), 100 * USD)
  assert.equal(await wallet(b), (1000 - 62) * USD - fee)
  assert.equal(await wallet(a), (1000 - 38) * USD + Math.floor(fee * 0.15))
  await clean()
})
test('resale moves shares without touching escrow, and two sellers cancel a pair', async () => {
  const { m } = await market([], 'Geopolitics')
  const a = await person()
  const b = await person()
  const d = await person()
  await order(a, m, 'buy', 'N', 40, 50)
  await order(b, m, 'buy', 'Y', 60, 50)
  await order(b, m, 'sell', 'Y', 70, 50)
  await order(d, m, 'buy', 'Y', 75, 50, false)
  assert.equal(await escrow(m), 50 * USD)
  assert.equal(await wallet(b), 1005 * USD)
  assert.equal(await wallet(d), 965 * USD)
  await order(a, m, 'sell', 'N', 20, 50)
  await order(d, m, 'sell', 'Y', 80, 50, false)
  assert.equal(await escrow(m), 0)
  assert.equal(await wallet(a), 990 * USD)
  assert.equal(await wallet(d), 1005 * USD)
  await clean()
})
test('best price goes first, then the oldest order', async () => {
  const { m } = await market([], 'Geopolitics')
  const a = await person()
  const b = await person()
  const d = await person()
  const t = await person()
  const x = await order(a, m, 'buy', 'N', 40, 10)
  const y = await order(b, m, 'buy', 'N', 42, 10)
  const z = await order(d, m, 'buy', 'N', 42, 10)
  const q = await quote(pool, { userId: t, marketId: m, act: 'buy', side: 'Y', px: 99, qty: 15 })
  assert.deepEqual([q.filled, q.cost, q.worst], [15, 870_000, 58])
  await order(t, m, 'buy', 'Y', 99, 15, false)
  const f = Object.fromEntries(
    (
      await all(pool, 'select id, filled from orders where id=any($1)', [[x.orderId, y.orderId, z.orderId]])
    ).map(r => [r.id, r.filled]),
  )
  assert.deepEqual([f[y.orderId], f[z.orderId], f[x.orderId]], [10, 5, 0])
})
test('a repeated request has no extra effect, and a reused key is refused', async () => {
  const { m } = await market()
  const a = await person()
  const key = randomUUID()
  const rs = await Promise.all([1, 2, 3].map(() => order(a, m, 'buy', 'Y', 50, 10, true, key)))
  assert.equal(new Set(rs.map(r => r.orderId)).size, 1)
  assert.equal(await hold(a), 5 * USD)
  await assert.rejects(order(a, m, 'buy', 'Y', 50, 11, true, key), (e: Oops) => e.status === 409)
})
test('nobody can overspend, oversell or trade with themselves', async () => {
  const { m, resolver, reviewer } = await market()
  const a = await person(10)
  const b = await person()
  await assert.rejects(order(a, m, 'buy', 'Y', 50, 21), /This needs/)
  await assert.rejects(order(a, m, 'sell', 'Y', 50, 1), /You have 0 Yes/)
  await assert.rejects(order(resolver, m, 'buy', 'Y', 50, 1), /cannot bet on this/)
  await assert.rejects(order(reviewer, m, 'buy', 'Y', 50, 1), /cannot bet on this/)
  await assert.rejects(order(b, m, 'buy', 'Y', 50, 1, false), /Nobody is offering/)
  const o = await order(b, m, 'buy', 'N', 50, 10)
  await order(b, m, 'buy', 'Y', 50, 10)
  assert.equal((await one(pool, 'select status from orders where id=$1', [o.orderId])).status, 'cancelled')
  assert.equal(await escrow(m), 0)
  assert.equal(await hold(b), 5 * USD)
  const all20 = await Promise.allSettled(Array.from({ length: 20 }, () => order(a, m, 'buy', 'Y', 40, 5)))
  assert.equal(all20.filter(r => r.status === 'fulfilled').length, 5)
  assert.equal(await wallet(a), 0)
  await clean()
})
test('limits count shares, waiting orders and other outcomes', async () => {
  const { ms } = await market(['A', 'B'])
  const a = await person(20_000)
  await order(a, ms[0], 'buy', 'Y', 50, 4000)
  await assert.rejects(order(a, ms[1], 'buy', 'Y', 50, 1001), /at stake/)
  await order(a, ms[1], 'buy', 'Y', 50, 1000)
  const two = await market()
  await order(a, two.m, 'buy', 'Y', 50, 5000)
  await assert.rejects(order(a, (await market()).m, 'buy', 'Y', 50, 1), /limit for today/)
})
test('cancelling returns cash, and only the owner can cancel', async () => {
  const { m } = await market()
  const a = await person()
  const b = await person()
  const o = await order(a, m, 'buy', 'Y', 30, 100)
  await assert.rejects(cancelOrder(b, o.orderId), /not found/)
  await cancelOrder(a, o.orderId)
  assert.equal(await wallet(a), 1000 * USD)
  assert.equal(await hold(a), 0)
  await assert.rejects(cancelOrder(a, o.orderId), /already finished/)
})
test('the database itself refuses bad ledger rows', async () => {
  await assert.rejects(pool.query('update entries set amount=1'), /cannot be changed/)
  await assert.rejects(pool.query('delete from transfers'), /cannot be changed/)
  await assert.rejects(
    pool.query(`with t as (insert into transfers (kind) values ('credit') returning id)
    insert into entries (transfer_id,account_id,amount) select t.id, a.id, 5 from t, accounts a where kind='house'`),
    /add up to zero/,
  )
})
test('3,000 random orders at once keep every ledger rule', async () => {
  const people = await Promise.all(Array.from({ length: 25 }, () => person(500)))
  const ms = [...(await market(['A', 'B', 'C'], 'Culture')).ms, (await market()).m]
  let seed = 11
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.floor(seed / 65536) % n
  }
  const bad: unknown[] = []
  const placed: { u: number; id: number }[] = []
  let done = 0
  const jobs = Array.from(
    { length: 3000 },
    () =>
      ({
        u: people[rnd(25)],
        m: ms[rnd(4)],
        act: rnd(5) < 3 ? 'buy' : 'sell',
        side: rnd(2) ? 'Y' : 'N',
        px: 20 + rnd(60),
        qty: 1 + rnd(25),
        wait: rnd(3) > 0,
        cancel: rnd(6) === 0,
      }) as const,
  )
  await Promise.all(
    Array.from({ length: 15 }, async () => {
      for (let j; (j = jobs.pop());)
        try {
          if (j.cancel && placed.length) {
            const o = placed.pop()!
            await cancelOrder(o.u, o.id)
          }
          const r = await order(j.u, j.m, j.act, j.side, j.px, j.qty, j.wait)
          done++
          if (r.waiting) placed.push({ u: j.u, id: r.orderId })
        } catch (e) {
          if (!(e instanceof Oops)) bad.push(e)
        }
    }),
  )
  assert.deepEqual(bad, [])
  assert.ok(done > 1000, `only ${done} orders went through`)
  const t = await one(pool, 'select count(*) n from trades where market_id=any($1)', [ms])
  assert.ok(t.n > 500, `only ${t.n} trades`)
  await clean()
})
