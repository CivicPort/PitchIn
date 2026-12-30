// Badges parents make themselves. A child gets one when a parent gives it to them, with its bonus minutes.
// The badges everyone earns from chores and streaks are in web/src/badge-list.ts.
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { issue } from './users.ts'

const tidy = (text: string) => text.trim().replace(/\s+/g, ' ')

export const familyBadges = (db: Db) =>
  all(db, 'select id, name, about, minutes from family_badges where active order by lower(name), id')
export const givenLately = (db: Db) =>
  all(
    db,
    `select g.id, u.name person, g.name, g.minutes, g.message, g.created_at from badges_given g
      join users u on u.id=g.user_id order by g.id desc limit 20`,
  )
export const myFamilyBadges = (db: Db, user: number) =>
  all(
    db,
    `select g.id, g.name, g.about, g.minutes, g.badge_id, g.created_at, g.message, p.name as giver from badges_given g
      join users p on p.id=g.given_by where g.user_id=$1 order by g.id desc limit 1000`,
    [user],
  )

export async function makeBadge(db: Db, name: string, about: string, minutes: number) {
  name = tidy(name)
  if (name.length < 2) throw new Oops('Enter a name for the badge.')
  if (await one(db, 'select 1 from family_badges where active and lower(name)=lower($1)', [name]))
    throw new Oops('There already is a badge with that name.', 409)
  await db.query('insert into family_badges (name, about, minutes) values ($1,$2,$3)', [
    name,
    tidy(about),
    minutes,
  ])
}
/** Nobody can be given it from now on. Those who have it keep it. */
export const removeBadge = (db: Db, id: number) =>
  db.query('update family_badges set active=false where id=$1', [id])

/** The same badge can be given again another time, but not twice by a double tap. */
export const giveBadge = (admin: number, badgeId: number, user: number, message = '') =>
  tx(async db => {
    const person = await one(db, 'select id from users where id=$1 and not is_bot for no key update', [user])
    if (!person) throw new Oops('Person not found.', 404)
    if (
      user === admin &&
      (await one(db, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin]))
    )
      throw new Oops('Another admin has to give you a badge.', 403)
    const badge = await one(db, 'select * from family_badges where id=$1 and active for share', [badgeId])
    if (!badge) throw new Oops('Choose a badge from the list.')
    if (
      await one(
        db,
        `select 1 from badges_given where user_id=$1 and badge_id=$2 and created_at>clock_timestamp()-interval '1 minute'`,
        [user, badgeId],
      )
    )
      throw new Oops('They just got this badge. Wait a minute to give it again.', 409)
    await db.query(
      `insert into badges_given (user_id, badge_id, name, about, minutes, given_by, message, created_at)
        values ($1,$2,$3,$4,$5,$6,$7,clock_timestamp())`,
      [user, badgeId, badge.name, badge.about, badge.minutes, admin, tidy(message)],
    )
    if (badge.minutes) await issue(db, 'badge', user, badge.minutes * USD, true)
  })
