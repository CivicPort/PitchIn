import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addTo, claimReward, decideClaim, listOf, turnChores } from '../src/chores.ts'
import { one, pool } from '../src/db.ts'
import {
  currentPrices,
  raisePrices,
  setInflationRate,
  setPricesVary,
  turnInflation,
  variedChange,
} from '../src/prices.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
const movie = async () => (await listOf(pool, 'rewards')).find(r => r.name === 'Movie night')!
/** Pretends the last rise was due this many months ago, instead of waiting. */
const due = (monthsAgo: number) =>
  pool.query(
    `update play_settings set prices_rise_at=clock_timestamp() - make_interval(months => $1) - interval '1 hour'`,
    [monthsAgo],
  )

test('prices stay put until an admin turns rising prices on, and then for a month', async () => {
  await assert.rejects(turnInflation(true), /chores first/)
  await turnChores(pool, true)
  await addTo(pool, 'rewards', 'Movie night', 100)
  assert.equal(await raisePrices(), false)
  await turnInflation(true)
  assert.equal(await raisePrices(), false)
  const { on, rate, next } = await currentPrices(pool)
  assert.deepEqual([on, rate], [true, 3])
  const days = (+next! - Date.now()) / 864e5
  assert.ok(days > 27 && days < 32, String(days))
  assert.equal((await movie()).minutes, 100)
})
test('two workers raise each missed month once, and rises build on each other', async () => {
  await setInflationRate(pool, 10)
  await due(2)
  assert.deepEqual((await Promise.all([raisePrices(), raisePrices()])).sort(), [false, true])
  assert.deepEqual([(await movie()).minutes, (await movie()).list_price], [133, 100]) // 10% three times
  assert.ok((await currentPrices(pool)).next! > new Date())
})
test('people pay the price they were shown, and a refund gives back what they paid', async () => {
  const [admin, kid] = [await person(0), await person(0, 200)]
  const { id } = await movie()
  await assert.rejects(claimReward(kid, id, 100), /changed to 133/)
  assert.equal(await minutes(kid), 200)
  await claimReward(kid, id, 133)
  assert.equal(await minutes(kid), 67)
  await turnInflation(false)
  assert.equal((await movie()).minutes, 100)
  const claim = await one(pool, 'select id from reward_claims where user_id=$1', [kid])
  await decideClaim(admin, claim.id, false)
  assert.equal(await minutes(kid), 200)
  await clean()
})
test('prices stop at ten times the list price', async () => {
  await turnInflation(true)
  await due(40)
  await raisePrices()
  assert.equal((await movie()).minutes, 1000)
  await turnInflation(false)
})
test('when prices vary, most months rise, one in ten dips a little, and it averages out to the rate', () => {
  const changes = Array.from({ length: 1000 }, (_, i) => variedChange(3, (i + 0.5) / 1000))
  assert.equal(changes.filter(c => c < 0).length, 100)
  assert.ok(Math.min(...changes) >= -1.5 && Math.max(...changes) <= 6)
  assert.ok(Math.abs(changes.reduce((sum, c) => sum + c) / 1000 - 3) < 0.05)
})
test('each month gets its own change, and a dip never goes below the list price', async () => {
  await turnInflation(true)
  await setInflationRate(pool, 10)
  await setPricesVary(pool, true)
  const rolls = [0.05, 0.99, 0.05] // a dip with nowhere to go, a big rise, and a dip
  await due(2)
  assert.equal(await raisePrices(() => rolls.shift()!), true)
  assert.equal(rolls.length, 0)
  const { recent, risen } = await currentPrices(pool)
  assert.equal(recent[0].percent, 0)
  assert.ok(recent[1].percent > 19 && recent[1].percent < 20)
  assert.ok(Math.abs(recent[2].percent + 3) < 0.01)
  assert.equal(risen, 16)
  assert.equal((await movie()).minutes, 116)
  await setPricesVary(pool, false)
  await due(0)
  await raisePrices(() => assert.fail('a fixed rate needs no roll'))
  assert.ok(Math.abs((await currentPrices(pool)).recent.at(-1)!.percent - 10) < 0.01)
  await turnInflation(false)
  assert.deepEqual((await currentPrices(pool)).recent, [])
})
