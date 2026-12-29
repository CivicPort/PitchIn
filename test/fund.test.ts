import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { turnBank } from '../src/bank.ts'
import { turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { pool } from '../src/db.ts'
import {
  buyFund,
  cancelFundOrder,
  dailyChange,
  FUNDS,
  fundIds,
  moveFund,
  myFund,
  nextPriceTime,
  sellFund,
  turnFund,
} from '../src/fund.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
/** What someone has in one fund. */
const mine = async (id: number, fund = 'market') => {
  const { on, funds } = (await myFund(pool, id)) as any
  return on ? funds.find((f: any) => f.id === fund) : { on }
}
/** Makes the next price due now, and gives it this change (in hundredths of a percent). */
const nextDay = async (change: number) => {
  await new Promise(r => setTimeout(r, 3)) // dates keep whole milliseconds, so let the last order fall before this
  await pool.query('update play_settings set fund_next_at=clock_timestamp()')
  assert.equal(await moveFund(() => change), true)
}

test('riskier funds pay more on average, lose more often, and stay within their limits', () => {
  const months = 10_000
  const seen = fundIds.map(fund => {
    const { average, most, losing } = FUNDS[fund]
    let [sum, lower] = [0, 0]
    for (let month = 0; month < months; month++) {
      let price = 1
      for (let day = 0; day < 30; day++) {
        const change = dailyChange(fund)
        assert.ok(Number.isInteger(change) && Math.abs(change) <= most)
        sum += change
        price *= 1 + change / 10_000
      }
      if (price < 1) lower++
    }
    assert.ok(Math.abs(sum / months / 30 - average) < 4, `${fund} average ${sum / months / 30}`)
    // The screen tells people this number, so it has to stay true.
    assert.ok(Math.abs((lower / months) * 100 - losing) < 2.5, `${fund} loses ${(lower / months) * 100}`)
    assert.equal(
      dailyChange(fund, () => 1e-300),
      most,
    )
    return average
  })
  assert.deepEqual(
    seen,
    [...seen].sort((a, b) => a - b),
  )
})
test('each fund has its own price, holdings and orders', async () => {
  await turnBank(true)
  await turnFund(true)
  const a = await person(0, 100)
  const start = Object.fromEntries(
    await Promise.all(fundIds.map(async f => [f, (await mine(a, f)).price] as const)),
  )
  await buyFund(a, 'steady', 40)
  await buyFund(a, 'wild', 40)
  await assert.rejects(sellFund(a, 'wild', null), /nothing in this fund/)
  await nextDay(0)
  await assert.rejects(sellFund(a, 'market', null), /nothing in this fund/)
  await new Promise(r => setTimeout(r, 3))
  await pool.query('update play_settings set fund_next_at=clock_timestamp()')
  await moveFund(fund => ({ steady: 100, market: 0, wild: -1000 })[fund])
  const [steady, market, wild] = [await mine(a, 'steady'), await mine(a), await mine(a, 'wild')]
  assert.ok(Math.abs(steady.worth / USD - 40.4) < 0.001 && Math.abs(wild.worth / USD - 36) < 0.001)
  assert.deepEqual([market.worth, market.price], [0, start.market])
  assert.deepEqual(
    [steady.price, wild.price],
    [Math.round(start.steady * 1.01), Math.round(start.wild * 0.9)],
  )
  await sellFund(a, 'wild', null)
  await nextDay(0)
  assert.equal((await mine(a, 'wild')).worth, 0)
  assert.equal((await mine(a, 'steady')).worth, steady.worth)
  await turnFund(false) // pays what is left, each fund at its own price
  assert.ok(Math.abs((await minutes(a)) - 96.4) < 0.001)
  await clean()
  await turnBank(false)
  // The tests below expect the usual starting price.
  await pool.query('update funds set price=1000000')
})
test('one price a day, at the same hour', () => {
  const next = (t: string) => nextPriceTime(new Date(t)).toISOString()
  assert.equal(next('2027-01-31T20:59:59Z'), '2027-01-31T21:00:00.000Z')
  assert.equal(next('2027-01-31T21:00:00Z'), '2027-02-01T21:00:00.000Z')
})
test('orders wait for the next price and can be cancelled until then', async () => {
  const a = await person(0, 100)
  await assert.rejects(turnFund(true), /Bank first/)
  await turnBank(true)
  await assert.rejects(buyFund(a, 'market', 10), /funds are turned off/)
  await turnFund(true)
  await assert.rejects(buyFund(a, 'market', 101), /not have enough/)
  await assert.rejects(sellFund(a, 'market', null), /nothing in this fund/)
  await buyFund(a, 'market', 60)
  assert.equal(await moveFund(), false) // not due yet
  let f = await mine(a)
  assert.deepEqual([f.worth, f.waiting.length, await minutes(a)], [0, 1, 40])
  const id = f.waiting[0].id
  const tries = await Promise.allSettled([cancelFundOrder(a, id), cancelFundOrder(a, id)])
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1)
  assert.equal(await minutes(a), 100)
  await buyFund(a, 'market', 100)
  await nextDay(400) // bought after this rise, not before it
  f = await mine(a)
  assert.deepEqual([f.price, f.waiting.length, f.cost], [1_040_000, 0, 100 * USD])
  assert.ok(100 * USD - f.worth <= 2)
  await nextDay(-300)
  f = await mine(a)
  assert.ok(Math.abs(f.worth / USD - 97) < 0.001)
  await clean()
})
test('an order made after a price was due waits for the one after', async () => {
  const a = await person(0, 10)
  await pool.query(`update play_settings set fund_next_at=clock_timestamp()-interval '1 second'`)
  await buyFund(a, 'market', 10)
  assert.equal(await moveFund(() => 100), true)
  assert.equal((await mine(a)).waiting.length, 1)
  await nextDay(0)
  assert.equal((await mine(a)).waiting.length, 0)
})
test('selling part keeps the rest, and asking for too much sells it all', async () => {
  const a = await person(0, 100)
  await buyFund(a, 'market', 100)
  await nextDay(0)
  await sellFund(a, 'market', 40)
  await nextDay(0)
  let f = await mine(a)
  assert.equal(await minutes(a), 40)
  assert.ok(Math.abs(f.worth / USD - 60) < 0.001 && Math.abs(f.cost / USD - 60) < 0.001)
  await sellFund(a, 'market', 60)
  await sellFund(a, 'market', null)
  await nextDay(-500)
  f = await mine(a)
  assert.deepEqual([f.worth, f.cost, f.waiting.length], [0, 0, 0])
  assert.ok(Math.abs((await minutes(a)) - 97) < 0.001)
  await clean()
})
test('two workers make each missed price once', async () => {
  const count = async () => (await pool.query('select count(*) n from fund_prices')).rows[0].n
  const before = await count()
  const missed = new Date(+nextPriceTime(new Date()) - 3 * 864e5)
  await pool.query('update play_settings set fund_next_at=$1', [missed])
  await Promise.all([moveFund(), moveFund()])
  assert.equal((await count()) - before, 3 * fundIds.length)
  assert.equal(await moveFund(), false)
  await clean()
})
test('turning it off returns waiting minutes and pays what shares are worth', async () => {
  const [a, b] = [await person(0, 100), await person(0, 100)]
  await buyFund(a, 'market', 100)
  await nextDay(0)
  await nextDay(-200)
  await buyFund(b, 'market', 30)
  await sellFund(a, 'market', 10)
  const { price } = await mine(a)
  await turnFund(false)
  assert.ok(Math.abs((await minutes(a)) - 98) < 0.001)
  assert.equal(await minutes(b), 100)
  assert.equal((await mine(a)).on, false)
  await clean()
  await turnFund(true)
  assert.equal((await mine(a)).price, price) // starts again where it stopped
  await buyFund(a, 'market', 20)
  await turnBank(false)
  assert.ok(Math.abs((await minutes(a)) - 98) < 0.001)
  await clean()
})
