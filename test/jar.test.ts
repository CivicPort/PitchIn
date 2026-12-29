import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { pool } from '../src/db.ts'
import { cancelJar, currentJar, enjoyJar, myStreak, putIn, startJar, streak, validZone } from '../src/jar.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
const won = async (ps: Promise<unknown>[]) =>
  (await Promise.allSettled(ps)).filter(r => r.status === 'fulfilled').length

test('a jar fills exactly to its goal, even when everyone adds at once', async () => {
  const admin = await person(0)
  const ps = await Promise.all(Array.from({ length: 5 }, () => person(0, 30)))
  assert.equal(await won([1, 2, 3].map(() => startJar(pool, admin, 'Pizza night', 100))), 1)
  const id = (await currentJar(pool)).jar!.id
  await assert.rejects(putIn(admin, id, 1), /not have enough minutes/)
  await assert.rejects(enjoyJar(id), /not full/)
  assert.equal(await won(ps.map(p => putIn(p, id, 30))), 3)
  await assert.rejects(putIn(ps[0], id, 11), /only needs 10 more|not have enough/)
  const spare = await person(0, 30)
  await putIn(spare, id, 10)
  const j = (await currentJar(pool)).jar!
  assert.deepEqual([j.status, j.saved, await minutes(spare)], ['full', 100, 20])
  await assert.rejects(putIn(spare, id, 1), /not taking minutes/)
  await clean()
  await enjoyJar(id)
  await assert.rejects(cancelJar(id), /already finished/)
  const d = await currentJar(pool)
  assert.equal(d.jar, null)
  assert.equal(d.past[0].name, 'Pizza night')
})
test('cancelling returns exactly what each person put in, once', async () => {
  const a = await person(0, 50)
  const b = await person(0, 50)
  await startJar(pool, a, 'Beach day', 200)
  const id = (await currentJar(pool)).jar!.id
  await putIn(a, id, 10)
  await putIn(a, id, 15)
  await putIn(b, id, 40)
  assert.deepEqual([await minutes(a), await minutes(b)], [25, 10])
  assert.equal(
    await won([
      cancelJar(id),
      cancelJar(id),
      putIn(b, id, 5).then(() => {
        throw 0
      }),
    ]),
    1,
  )
  assert.deepEqual([await minutes(a), await minutes(b)], [50, 50])
  await clean()
})
test('streaks count days in a row and last until the end of the next day', () => {
  assert.deepEqual(streak([], '2027-03-02'), { now: 0, best: 0, today: false })
  assert.deepEqual(streak(['2027-03-01', '2027-02-28', '2027-02-27', '2027-03-01'], '2027-03-02'), {
    now: 3,
    best: 3,
    today: false,
  })
  assert.deepEqual(
    streak(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-05'], '2027-01-05'),
    { now: 1, best: 4, today: true },
  )
  assert.equal(streak(['2027-03-01'], '2027-03-03').now, 0)
})
test('a chore counts on the local day it was done, once it is confirmed', async () => {
  const a = await person(0)
  const add = (at: string, status = 'confirmed') =>
    pool.query(
      `insert into chore_done (user_id,name,minutes,status,created_at) values ($1,'Dishes',15,$2,$3)`,
      [a, status, at],
    )
  await add('2026-06-02T03:30:00Z')
  await add('2026-06-03T02:00:00Z')
  await add('2026-06-04T01:00:00Z', 'waiting') // evenings of June 1 and 2 in Chicago
  await add('2026-06-01T15:00:00Z')
  assert.equal((await myStreak(pool, a, 'America/Chicago')).best, 2)
  assert.equal((await myStreak(pool, a, 'UTC')).best, 3)
  assert.equal((await myStreak(pool, a, 'America/Chicago')).confirmed, 3)
  assert.equal(validZone("x'; drop"), false)
  assert.equal((await myStreak(pool, a, 'nonsense')).best, 3)
})
