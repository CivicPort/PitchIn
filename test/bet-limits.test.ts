// Bet limits are for bets. Someone at every limit can still do everything else.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { myBank, putInBank, takeFromBank, turnBank } from '../src/bank.ts'
import {
  addTo,
  adminChores,
  claimReward,
  decideDone,
  listOf,
  markDone,
  setBetCap,
  turnChores,
} from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { pool } from '../src/db.ts'
import { currentJar, putIn, startJar } from '../src/jar.ts'
import { addPerson, pause, setLimit } from '../src/users.ts'
import { clean, market, minutes, order, person } from './helpers.ts'
after(() => pool.end())

test('limits and breaks stop bets, and nothing else', async () => {
  await turnChores(pool, true)
  await turnBank(true)
  await setBetCap(pool, 5)
  const admin = await addPerson('Boss', 'a long password', 'admin')
  const kid = await person(0, 100)
  const { m } = await market()
  await assert.rejects(order(kid, m, 'buy', 'Y', 50, 12), /most anyone can bet on this is 5 minutes/)
  await order(kid, m, 'buy', 'Y', 50, 2) // one minute, which is allowed
  assert.equal(await minutes(kid), 99)
  await setLimit(kid, 0)
  await pause(pool, kid, 1)
  await assert.rejects(order(kid, m, 'buy', 'Y', 50, 2), /break|paused/i)

  await addTo(pool, 'chores', 'Wash the car', 60) // far more than the bet limit, each time
  await addTo(pool, 'rewards', 'Movie night', 60)
  const car = (await listOf(pool, 'chores')).find(c => c.name === 'Wash the car')!.id
  await markDone(kid, car)
  await decideDone(admin, (await adminChores(pool)).done.find(d => d.user_id === kid)!.id, true)
  assert.equal(await minutes(kid), 159)
  await claimReward(kid, (await listOf(pool, 'rewards')).find(r => r.name === 'Movie night')!.id)
  assert.equal(await minutes(kid), 99)
  await putInBank(kid, 50)
  assert.equal((await myBank(pool, kid)).saved, 50 * USD)
  await takeFromBank(kid, 50)
  await startJar(pool, admin, 'Pizza night', 100)
  await putIn(kid, (await currentJar(pool)).jar.id, 40)
  assert.equal(await minutes(kid), 59)
  await clean()
})
