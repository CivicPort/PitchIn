import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setBankRate, turnBank } from '../src/bank.ts'
import { buyBond, cashInBond, myBonds, payEndedBonds, setBondRates, turnBonds } from '../src/bonds.ts'
import { turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { pool } from '../src/db.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
/** Pretends a bond was bought earlier, by moving its dates instead of waiting. */
const moveBack = (user: number, time: string) =>
  pool.query(
    'update bonds set bought_at=bought_at-$2::interval, ends_at=ends_at-$2::interval where user_id=$1',
    [user, time],
  )

test('bonds need the bank, and start off', async () => {
  const a = await person(0, 100)
  await assert.rejects(turnBonds(true), /Bank first/)
  await turnBank(true)
  await assert.rejects(buyBond(a, 1, 10), /Bonds are turned off/)
  await turnBonds(true)
})
test('a bond pays its own rate once at the end, even after the rates change', async () => {
  const a = await person(0, 100)
  await assert.rejects(buyBond(a, 3, 101), /not have enough/)
  await buyBond(a, 3, 100)
  await setBondRates(pool, 10, 11, 12)
  assert.equal(await payEndedBonds(), false)
  await moveBack(a, '3 months 3 days')
  const paid = await Promise.all([payEndedBonds(), payEndedBonds()]) // two workers at once
  assert.deepEqual(paid.sort(), [false, true])
  assert.equal(await minutes(a), Math.floor(100 * USD * 1.07 ** 3) / USD)
  assert.deepEqual((await myBonds(pool, a)).list, [])
  await setBondRates(pool, 6, 7, 8)
  await clean()
})
test('a bond bought at the end of a long month ends on the last day of a short one', async () => {
  const { rows } = await pool.query(
    `select (timestamptz '2027-01-31 12:00Z' + make_interval(months => 1))::text = (timestamptz '2027-02-28 12:00Z')::text ok`,
  )
  assert.equal(rows[0].ok, true)
})
test('cashing in early returns exactly what was put in, once', async () => {
  const [a, b] = [await person(0, 50), await person(0, 50)]
  await buyBond(a, 6, 40)
  await moveBack(a, '2 months')
  const { id } = (await myBonds(pool, a)).list[0]
  await assert.rejects(cashInBond(b, id), /already paid/)
  const tries = await Promise.allSettled([cashInBond(a, id), cashInBond(a, id), cashInBond(a, id)])
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1)
  assert.equal(await minutes(a), 50)
  await clean()
})
test('longer bonds always pay more, and all of them more than savings', async () => {
  await assert.rejects(setBondRates(pool, 5, 7, 8), /more than savings/)
  await assert.rejects(setBondRates(pool, 6, 6, 8), /more than savings/)
  await setBankRate(pool, 20)
  const { rates } = await myBonds(pool, 0)
  assert.deepEqual(rates, { 1: 21, 3: 22, 6: 23 })
  await setBankRate(pool, 5)
  await setBondRates(pool, 6, 7, 8)
})
test('turning the bank off pays each bond its growth so far', async () => {
  const a = await person(0, 100)
  await buyBond(a, 1, 100)
  await pool.query(
    `update bonds set bought_at=clock_timestamp()-interval '15 days', ends_at=clock_timestamp()+interval '15 days'
      where user_id=$1 and status='open'`,
    [a],
  )
  await turnBank(false)
  assert.ok(Math.abs((await minutes(a)) - 103) < 0.001)
  assert.equal((await myBonds(pool, a)).on, false)
  await assert.rejects(buyBond(a, 1, 1), /turned off/)
  await clean()
})
