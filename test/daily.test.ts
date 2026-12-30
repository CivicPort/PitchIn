import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { addTo, completeChore, decideDone, listOf, myChores, turnChores } from '../src/chores.ts'
import { dailyPlan, handOutDaily, planDaily, type Who } from '../src/daily.ts'
import { one, pool } from '../src/db.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())
const todo = async (u: number) => (await myChores(pool, u)).todo.map(t => t.name).sort()
const id = async (name: string) => (await listOf(pool, 'chores')).find(c => c.name === name)!.id as number
/** As if everything so far happened a day earlier. */
const nextDay = async () => {
  await pool.query(`update chores set daily_on = daily_on - 1`)
  await pool.query(`update chore_done set created_at = created_at - interval '1 day'`)
}

test('chores go out by themselves once a day: some always to the same person, some at random, some to everyone', async () => {
  await turnChores(pool, true)
  const [mom, sam, ava] = [await person(0), await person(0), await person(0)]
  await pool.query(`update users set role='admin' where id=$1`, [mom])
  await pool.query('update chores set active=false')
  for (const [name, min] of [
    ['Dishes', 10],
    ['Make your bed', 5],
    ['Bathroom', 20],
    ['Trash', 20],
    ['Wash the car', 30],
  ] as const)
    await addTo(pool, 'chores', name, min)
  const [dishes, bed, bath, trash, car] = await Promise.all(
    ['Dishes', 'Make your bed', 'Bathroom', 'Trash', 'Wash the car'].map(id),
  )
  assert.equal(await handOutDaily(), false) // off until a parent turns it on
  const plan = (dishesFor = sam, people = [sam, ava], on = true) =>
    planDaily(mom, {
      on,
      tz: 'America/Chicago',
      people,
      chores: [
        { id: dishes, who: 'some' as Who, users: [dishesFor] },
        { id: bed, who: 'all' as Who },
        { id: bath, who: 'mix' as Who },
        { id: trash, who: 'mix' as Who },
        { id: car, who: 'no' as Who },
      ],
    })
  await assert.rejects(plan(sam, []), /at least one person/)
  await assert.rejects(plan(mom), /people who play/) // a parent who does not play gets no chores
  // Today's go out when it is turned on, and only once however many ask.
  const gave = await Promise.all([plan(), plan(), plan()])
  assert.deepEqual(gave.sort(), [0, 0, 5])
  assert.deepEqual(await Promise.all([handOutDaily(), handOutDaily()]), [false, false])
  const [s, a] = [await todo(sam), await todo(ava)]
  assert.ok(s.includes('Dishes') && s.includes('Make your bed') && a.includes('Make your bed'))
  assert.equal(s.length + a.length, 5)
  assert.ok(s.length === 3 && a.length === 2) // the two at random are the same size, so each gets one

  // The next day, what is still on a list gets no second copy. Finished ones go out again, confirmed or not.
  const done = (await myChores(pool, sam)).todo.filter(t => t.name !== 'Make your bed')
  for (const t of done) await completeChore(sam, t.id)
  await decideDone(mom, done[0].id, true)
  await planDaily(mom, { on: true, tz: 'America/Chicago', people: [sam, ava], chores: [] })
  assert.equal(await handOutDaily(), false) // not again on the same day
  await nextDay()
  assert.deepEqual((await Promise.all([handOutDaily(), handOutDaily()])).sort(), [false, true])
  const names = [...(await todo(sam)), ...(await todo(ava))].sort()
  assert.deepEqual(names, ['Bathroom', 'Dishes', 'Make your bed', 'Make your bed', 'Trash'])
  assert.ok((await todo(sam)).includes('Dishes')) // still the same person

  // Someone who took a chore early that day is not given it again.
  for (const user of [sam, ava])
    for (const t of (await myChores(pool, user)).todo) await completeChore(user, t.id)
  await pool.query('update chores set daily_on = daily_on - 1')
  assert.equal(await handOutDaily(), false)
  assert.equal(await handOutDaily(), false)
  assert.equal(
    (await one(pool, `select count(*)::int n from chores where active and daily<>'no' and daily_on is null`))
      .n,
    0,
  )

  // Once a week: only on its day, and then once.
  const today = (await one(pool, `select extract(dow from now() at time zone 'America/Chicago')::int d`))
    .d as number
  const weekly = (day: number) =>
    planDaily(mom, {
      on: true,
      tz: 'America/Chicago',
      people: [sam, ava],
      chores: [
        ...[dishes, bed, bath, trash].map(id => ({ id, who: 'no' as Who })),
        { id: car, who: 'all', days: [day] },
      ],
    })
  assert.equal(await weekly((today + 1) % 7), 0)
  await nextDay()
  assert.equal(await handOutDaily(), false)
  assert.deepEqual((await dailyPlan(pool)).chores.find(c => c.id === car)!.days, [(today + 1) % 7])
  assert.equal(await weekly(today), 2)
  assert.equal(await handOutDaily(), false)
  assert.deepEqual([await todo(sam), await todo(ava)], [['Wash the car'], ['Wash the car']])

  // Several days, and several people who each do it.
  const room = async (users: number[], days: number[]) =>
    planDaily(mom, {
      on: true,
      tz: 'America/Chicago',
      people: [sam, ava],
      chores: [
        { id: car, who: 'no' },
        { id: bath, who: 'some', users, days },
      ],
    })
  const kid = await person(0)
  await assert.rejects(room([], [today]), /who does each chore/)
  await assert.rejects(room([sam, mom], [today]), /people who play/)
  assert.equal(await room([sam, ava], [(today + 1) % 7, (today + 3) % 7]), 0) // neither is today
  assert.equal(await room([sam], [today, (today + 2) % 7]), 1)
  assert.equal(await room([sam, kid], [today, (today + 2) % 7]), 1) // someone added gets it today, Sam no second one
  assert.equal(await room([sam, kid], [today, (today + 2) % 7]), 0)
  assert.deepEqual(await todo(kid), ['Bathroom'])
  assert.deepEqual([await todo(sam), await todo(ava)], [['Bathroom', 'Wash the car'], ['Wash the car']])
  for (const t of (await myChores(pool, kid)).todo) await completeChore(kid, t.id)
  await nextDay()
  await pool.query('update chores set daily_days=$2 where id=$1', [bath, [(today + 1) % 7, (today + 2) % 7]])
  assert.equal(await handOutDaily(), false) // not one of its days
  await pool.query('update chores set daily_days=$2 where id=$1', [bath, [(today + 1) % 7, today]])
  assert.equal(await handOutDaily(), true)
  assert.deepEqual(await todo(kid), ['Bathroom']) // done, so again
  assert.equal((await todo(sam)).filter(n => n === 'Bathroom').length, 1) // not done, so no second one

  // Off means off, and the choices are kept for when it is turned on again.
  await plan(ava, [ava], false)
  await nextDay()
  assert.equal(await handOutDaily(), false)
  const kept = await dailyPlan(pool)
  assert.deepEqual([kept.on, kept.people.includes(sam), kept.people.includes(ava)], [false, false, true])
  assert.deepEqual(kept.chores.find(c => c.id === dishes)!.users, [ava])
  assert.equal(await minutes(sam), done[0].minutes)
  await clean()
})
