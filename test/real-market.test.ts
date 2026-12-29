import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { turnBank } from '../src/bank.ts'
import { turnChores } from '../src/chores.ts'
import { Oops, pool } from '../src/db.ts'
import { buyFund, followMarket, moveFund, myFund, setFundSource, turnFund } from '../src/fund.ts'
import { closeOf, readDays, type MarketDay } from '../src/real-market.ts'
import { clean, person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await turnBank(true)
await turnFund(true)
const mine = async (id: number, fund = 'market') => {
  const all = (await myFund(pool, id)) as any
  return { ...all, ...all.funds.find((f: any) => f.id === fund) }
}
const KEY = 'TESTKEY12345'
const look = () => pool.query('update play_settings set fund_look_at=clock_timestamp()')
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
const answer = (closes: Record<string, unknown>, symbol = 'SPY') =>
  JSON.stringify({
    'Meta Data': { '2. Symbol': symbol },
    'Time Series (Daily)': Object.fromEntries(
      Object.entries(closes).map(([day, close]) => [day, { '4. close': close }]),
    ),
  })

test('reads daily changes, oldest first, with the right closing time', () => {
  const days = readDays(
    answer({ '2026-12-28': '99.0000', '2026-12-24': '100.0000', '2026-12-29': '101.4750' }),
  )
  assert.deepEqual(days, [
    { closed: new Date('2026-12-28T21:00:00Z'), change: -100 },
    { closed: new Date('2026-12-29T21:00:00Z'), change: 250 },
  ])
  assert.equal(closeOf('2026-07-01').toISOString(), '2026-07-01T20:00:00.000Z')
})
test('refuses anything it does not understand, and never repeats the key', () => {
  for (const bad of [
    'not json',
    'null',
    '{}',
    JSON.stringify({ Information: `Your key ${KEY} reached its limit` }),
    JSON.stringify({ 'Error Message': `apikey ${KEY} is invalid` }),
    answer({ '2026-12-28': '100' }),
    answer({ '2026-12-28': '100', '2026-12-29': 'abc' }),
    answer({ '2026-12-28': '100', '2026-12-29': '-1' }),
    answer({ '2026-12-28': '100', nonsense: '101' }),
    answer({ '2026-12-28': '100', '2026-12-29': '10' }), // a split
    answer({ '2026-12-28': '100', '2026-12-29': '101' }, 'IBM'),
  ])
    assert.throws(
      () => readDays(bad),
      (e: any) => e instanceof Oops && !e.message.includes(KEY),
    )
})
test('nothing is looked up until an admin chooses the real market', async () => {
  let looked = 0
  const count = async () => (looked++, [])
  assert.equal(await followMarket(count), false)
  await assert.rejects(setFundSource(true), /Enter your/)
  assert.equal(looked, 0)
})
test('follows real days once, only from when it was chosen, and fills orders made before the close', async () => {
  const [a, b] = [await person(0, 100), await person(0, 100)]
  await setFundSource(true, KEY)
  await buyFund(a, 'market', 100)
  await buyFund(b, 'market', 100)
  const { price } = await mine(a)
  const [steady, wild] = [await mine(a, 'steady'), await mine(a, 'wild')]
  await pool.query('update play_settings set fund_after=$1', [ago(50)])
  await pool.query('update fund_orders set created_at=$1 where user_id=$2', [ago(40), a])
  await pool.query('update fund_orders set created_at=$1 where user_id=$2', [ago(20), b]) // after the close, so it waits
  const days: MarketDay[] = [
    { closed: ago(60), change: 900 }, // before it was chosen
    { closed: ago(30), change: 200 },
    { closed: ago(-60), change: 700 }, // not closed yet
  ]
  const keys: string[] = []
  const lookUp = async (key: string) => (keys.push(key), days)
  await look()
  const both = await Promise.all([followMarket(lookUp), followMarket(lookUp)])
  assert.deepEqual([both.sort(), keys], [[false, true], [KEY]])
  await look()
  await followMarket(lookUp) // the same days again change nothing
  assert.equal((await mine(a)).price, Math.round(price * 1.02))
  assert.equal((await mine(a, 'steady')).price, Math.round(steady.price * 1.01)) // half as much
  assert.equal((await mine(a, 'wild')).price, Math.round(wild.price * 1.06)) // three times as much
  assert.deepEqual([(await mine(a)).waiting.length, (await mine(b)).waiting.length], [0, 1])
  assert.equal(JSON.stringify(await mine(a)).includes(KEY), false)
  await pool.query('update play_settings set fund_next_at=$1', [ago(1)])
  assert.equal(await moveFund(), false) // no made-up prices meanwhile
  await clean()
})
test('with no internet the price stays, and it says so', async () => {
  const a = await person(0, 10)
  const before = await mine(a)
  await look()
  await followMarket(async () => {
    throw new Oops('The market data service could not be reached.', 502)
  })
  const now = await mine(a)
  assert.equal(now.price, before.price)
  assert.match(now.trouble, /could not be reached/)
  await look()
  await followMarket(async () => [])
  assert.equal((await mine(a)).trouble, null)
})
test('going back offline deletes the key and ignores a late answer', async () => {
  const a = await person(0, 10)
  const { price } = await mine(a)
  await pool.query('update play_settings set fund_after=$1', [ago(5)])
  await look()
  await followMarket(async () => {
    await setFundSource(false)
    return [{ closed: ago(1), change: 500 }]
  })
  const row = (await pool.query('select fund_real, fund_key, fund_next_at > now() ok from play_settings'))
    .rows[0]
  assert.deepEqual([row.fund_real, row.fund_key, row.ok], [false, null, true])
  assert.equal((await mine(a)).price, price)
  await clean()
})
