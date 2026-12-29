import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import {
  addTo,
  adminChores,
  assignChore,
  completeChore,
  deal,
  decideDone,
  listOf,
  markDone,
  myChores,
  splitChores,
  unassignChore,
} from '../src/chores.ts'
import { pool } from '../src/db.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
const won = async (ps: Promise<unknown>[]) =>
  (await Promise.allSettled(ps)).filter(r => r.status === 'fulfilled').length
const boss = async () => {
  const a = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [a])
  return a
}
const todo = async (u: number) => (await myChores(pool, u)).todo

test('an assigned chore pays once, only after it is completed and confirmed', async () => {
  const admin = await boss()
  const kid = await person(0)
  const other = await person(0)
  await addTo(pool, 'chores', 'Wash the car', 25)
  const car = (await listOf(pool, 'chores')).find(c => c.name === 'Wash the car')!.id
  assert.equal(await won([1, 2, 3].map(() => assignChore(admin, kid, car))), 1)
  const [t] = await todo(kid)
  assert.equal(await minutes(kid), 0)
  await assert.rejects(decideDone(admin, t.id, true), /already decided/)
  await assert.rejects(completeChore(other, t.id), /not on your list/)
  assert.equal(await won([completeChore(kid, t.id), completeChore(kid, t.id)]), 1)
  await assert.rejects(unassignChore(pool, t.id), /already completed/)
  await decideDone(admin, t.id, false)
  assert.equal((await todo(kid))[0].sent_back, true)
  await markDone(kid, car)
  assert.equal((await todo(kid)).length, 0) // picking it from the list finishes the assigned one
  const mine = (await adminChores(pool)).done.filter(d => d.user_id === kid)
  assert.equal(mine.length, 1)
  await decideDone(admin, mine[0].id, true)
  assert.equal(await minutes(kid), 25)
  await clean()
})
test('a random split gives each chore to one person and skips ones already given out', async () => {
  const admin = await boss()
  const kids = await Promise.all([person(0), person(0), person(0)])
  const list = await listOf(pool, 'chores')
  await assignChore(admin, kids[0], list[0].id)
  await assert.rejects(splitChores(admin, [999_999]), /Choose who/)
  assert.equal(await won([splitChores(admin, kids), splitChores(admin, kids)]), 1)
  const all = (await Promise.all(kids.map(todo))).flat()
  assert.deepEqual(all.map(x => x.name).sort(), list.map(x => x.name).sort())
  for (const x of all) await unassignChore(pool, x.id)
  await clean()
})
test('a random split of picked chores leaves the others alone', async () => {
  const admin = await boss()
  const kid = await person(0)
  const [first, second, ...rest] = (await adminChores(pool)).free
  assert.equal(await splitChores(admin, [kid], [first, second]), 2)
  assert.deepEqual((await adminChores(pool)).free.sort(), rest.sort())
  await assert.rejects(splitChores(admin, [kid], [first]), /Those chores are already/)
  assert.equal(await splitChores(admin, [kid], [first, rest[0]]), 1) // only the one nobody has
  for (const x of await todo(kid)) await unassignChore(pool, x.id)
  await clean()
})
test('dealing is fair and really random', () => {
  const chores = [30, 25, 20, 15, 15, 10, 5].map(minutes => ({ minutes }))
  const people = [1, 2, 3].map(id => ({ id, load: 0 }))
  const biggest = new Set<number>()
  for (let i = 0; i < 300; i++) {
    const d = deal(chores, people)
    const sums = people.map(p => d.filter(x => x.user === p.id).reduce((n, x) => n + x.chore.minutes, 0))
    assert.equal(d.length, 7)
    assert.ok(Math.max(...sums) - Math.min(...sums) <= 15, String(sums))
    biggest.add(d[0].user)
  }
  assert.equal(biggest.size, 3)
  assert.ok(
    deal(
      [{ minutes: 10 }],
      [
        { id: 1, load: 40 },
        { id: 2, load: 0 },
      ],
    )[0].user === 2,
  )
})
