import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addTo, claimReward, decideClaim, listOf, turnChores } from '../src/chores.ts'
import { one, pool } from '../src/db.ts'
import { currentPrices, raisePrices, setInflationRate, turnInflation } from '../src/prices.ts'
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
