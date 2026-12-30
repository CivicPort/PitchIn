import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { USD } from '../src/config.ts'
import { all, pool } from '../src/db.ts'
import {
  familyBadges,
  giveBadge,
  givenLately,
  makeBadge,
  myFamilyBadges,
  removeBadge,
} from '../src/family-badges.ts'
import { addPerson } from '../src/users.ts'
import { clean, minutes, person } from './helpers.ts'
after(() => pool.end())

test('a parent makes a badge and gives it, with its bonus minutes once', async () => {
  const [mom, dad] = [
    await addPerson('Mom', 'a long password', 'admin'),
    await addPerson('Dad', 'a long password', 'admin'),
  ]
  const [kid, other] = [await person(), await person()]
  await makeBadge(pool, '  Kind   Heart ', 'Helped a sister', 15)
  await makeBadge(pool, 'Just for show', '', 0)
  await assert.rejects(makeBadge(pool, 'kind heart', '', 5), /already is a badge/)
  await assert.rejects(makeBadge(pool, '   ', '', 5), /Enter a name/)
  const [show, heart] = await familyBadges(pool)
  assert.deepEqual([heart.name, heart.minutes, show.minutes], ['Kind Heart', 15, 0])

  const taps = await Promise.allSettled([1, 2, 3].map(() => giveBadge(mom, heart.id, kid)))
  assert.equal(taps.filter(t => t.status === 'fulfilled').length, 1)
  assert.equal(await minutes(kid), 15)
  await giveBadge(mom, show.id, kid, '  So   proud of you! ')
  assert.equal(await minutes(kid), 15)
  assert.deepEqual(
    (await myFamilyBadges(pool, kid)).map(b => b.name),
    ['Just for show', 'Kind Heart'],
  )
  assert.deepEqual(
    (await myFamilyBadges(pool, kid)).map(b => [b.message, b.giver]),
    [
      ['So proud of you!', 'Mom'],
      ['', 'Mom'],
    ],
  )
  assert.equal((await givenLately(pool))[0].message, 'So proud of you!')
  assert.equal((await myFamilyBadges(pool, other)).length, 0)
  const paid = await all(
    pool,
    `select e.amount from transfers t join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id
      where t.kind='badge' and a.user_id=$1`,
    [kid],
  )
  assert.deepEqual(
    paid.map(p => p.amount),
    [15 * USD],
  )

  await assert.rejects(giveBadge(mom, heart.id, mom), /Another admin/)
  await giveBadge(dad, heart.id, mom)
  await pool.query(`update badges_given set created_at=created_at-interval '1 day'`)
  await giveBadge(mom, heart.id, kid) // earned again another day
  assert.equal(await minutes(kid), 30)
  await removeBadge(pool, heart.id)
  await assert.rejects(giveBadge(mom, heart.id, other), /Choose a badge/)
  assert.equal((await myFamilyBadges(pool, kid)).length, 3) // they keep what they have
  assert.equal((await givenLately(pool)).length, 4)
  await assert.rejects(giveBadge(mom, show.id, 999_999), /Person not found/)
  // A badge given again and again is counted in full.
  await pool.query(
    `insert into badges_given (user_id, badge_id, name, about, minutes, given_by)
      select $1, $2, 'Just for show', '', 0, $3 from generate_series(1, 60)`,
    [other, show.id, mom],
  )
  assert.equal((await myFamilyBadges(pool, other)).length, 60)
  await clean()
})
