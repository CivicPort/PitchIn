import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addTo, assignChore, listOf, myChores, removeFrom, turnChores } from '../src/chores.ts'
import { pool } from '../src/db.ts'
import { askForRaise, decideRaise, myRaises, waitingRaises } from '../src/raises.ts'
import { person } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await addTo(pool, 'chores', 'Wash the car', 20)
const car = async () => (await listOf(pool, 'chores')).find(c => c.name === 'Wash the car')!
const WHY = 'It takes me   almost an hour.'
const parent = async () => {
  const id = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [id])
  return id
}
const latest = async (user: number) => (await waitingRaises(pool)).findLast(r => r.user_id === user)!.id

test('a raise needs a higher amount, a real reason, and one request at a time', async () => {
  const kid = await person(0)
  const { id } = await car()
  await assert.rejects(askForRaise(kid, id, 20, WHY), /already pays 20/)
  await assert.rejects(askForRaise(kid, id, 30, '  because  '), /a bit more/)
  await assert.rejects(askForRaise(kid, 999_999, 30, WHY), /from the list/)
  const tries = await Promise.allSettled([askForRaise(kid, id, 30, WHY), askForRaise(kid, id, 40, WHY)])
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1)
  assert.equal((await myRaises(pool, kid))[0].reason, 'It takes me almost an hour.')
  assert.equal((await car()).minutes, 20) // nothing changes until someone says yes
})
test('a yes changes the chore for everyone, also where it was handed out, and is decided once', async () => {
  const [mom, dad, kid] = [await parent(), await parent(), await person(0)]
  const { id } = await car()
  await assignChore(mom, kid, id)
  await askForRaise(kid, id, 35, WHY)
  const raise = await latest(kid)
  const both = await Promise.allSettled([
    decideRaise(mom, raise, true, ' Fair! '),
    decideRaise(dad, raise, true),
  ])
  assert.equal(both.filter(b => b.status === 'fulfilled').length, 1)
  assert.equal((await car()).minutes, 35)
  const mine = await myChores(pool, kid)
  assert.equal(mine.todo[0].minutes, 35)
  assert.equal((await myRaises(pool, kid))[0].status, 'approved')
})
test('a no changes nothing, and admins cannot give themselves a raise', async () => {
  const [mom, kid] = [await parent(), await person(0)]
  const { id } = await car()
  await askForRaise(kid, id, 60, WHY)
  await decideRaise(mom, await latest(kid), false, 'Try again next month')
  assert.deepEqual(
    [(await car()).minutes, (await myRaises(pool, kid))[0].reply],
    [35, 'Try again next month'],
  )
  await askForRaise(mom, id, 60, WHY)
  await assert.rejects(decideRaise(mom, await latest(mom), true), /Another admin/)
  await askForRaise(kid, id, 50, WHY) // asking again after a no is fine
  await removeFrom(pool, 'chores', id)
  await assert.rejects(decideRaise(mom, await latest(kid), true), /say no instead/)
  await decideRaise(mom, await latest(kid), false)
})
