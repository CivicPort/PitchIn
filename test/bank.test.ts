import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { myBank, payMonthlyGrowth, putInBank, setBankRate, takeFromBank, turnBank } from '../src/bank.ts'
import { turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { pool } from '../src/db.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
const saved = async (id: number) => (await myBank(pool, id)).saved / USD
/** Pretends everything so far happened earlier, by moving the dates instead of waiting. */
const setDates = async (paidUntil: string, moves: [number, string][]) => {
  await pool.query('update play_settings set bank_paid_until=$1', [paidUntil])
  for (const [user, at] of moves)
    await pool.query('update bank_moves set created_at=$2 where user_id=$1', [user, at])
}

test('the bank is off until an admin turns it on', async () => {
  const a = await person(0, 100)
  assert.equal((await myBank(pool, a)).on, false)
  await assert.rejects(putInBank(a, 10), /turned off/)
})
test('minutes go in and out, never more than someone has', async () => {
  await turnBank(true)
  const a = await person(0, 50)
  await assert.rejects(putInBank(a, 51), /not have enough/)
  await putInBank(a, 40)
  assert.deepEqual([await minutes(a), await saved(a)], [10, 40])
  await assert.rejects(takeFromBank(a, 41), /that many/)
  const tries = await Promise.allSettled(Array.from({ length: 6 }, () => takeFromBank(a, 15)))
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 2)
  assert.deepEqual([await minutes(a), await saved(a)], [40, 10])
  await takeFromBank(a, null)
  assert.deepEqual([await minutes(a), await saved(a)], [50, 0])
  await assert.rejects(takeFromBank(a, null), /that many/)
  await clean()
})
test('growth is paid once a month, for the time minutes were there, and builds on itself', async () => {
  const month = async (n: number) =>
    (await pool.query(`select date_trunc('month', now()) - make_interval(months => $1) d`, [n])).rows[0]
      .d as Date
  const [start, last, now] = [await month(2), await month(1), await month(0)]
  const whole = await person(0, 100)
  const half = await person(0, 100)
  await putInBank(whole, 100)
  await putInBank(half, 100)
  const middle = new Date((+start + +last) / 2)
  await setDates(start.toISOString(), [
    [whole, start.toISOString()],
    [half, middle.toISOString()],
  ])
  const paid = await Promise.all([payMonthlyGrowth(), payMonthlyGrowth()]) // two workers at once
  assert.deepEqual(paid.sort(), [false, true])
  assert.equal(await saved(whole), 110.25) // 5% twice
  assert.ok(Math.abs((await saved(half)) - 102.5 * 1.05) < 0.01)
  assert.equal(await payMonthlyGrowth(), false)
  assert.equal(+(await pool.query('select bank_paid_until d from play_settings')).rows[0].d, +now)
  await clean()
})
test('turning it off gives everything back, and on again starts fresh', async () => {
  const a = await person(0, 100)
  await putInBank(a, 100)
  await assert.rejects(turnChores(pool, false), /turn the Bank off/)
  await turnBank(false)
  assert.equal(await saved(a), 0)
  const back = await minutes(a)
  assert.ok(back >= 100 && back < 100.01, String(back))
  await assert.rejects(takeFromBank(a, 1), /turned off/)
  await turnBank(true)
  await setBankRate(pool, 10)
  assert.equal(await payMonthlyGrowth(), false)
  assert.deepEqual([await saved(a), await minutes(a)], [0, back])
  await turnBank(false)
  await clean()
})
