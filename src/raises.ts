// Asking for a raise: someone says what a chore should pay and why, and an admin answers.
import { all, one, Oops, tx, type Db } from './db.ts'

const tidy = (text: string) => text.trim().replace(/\s+/g, ' ')

export const myRaises = (db: Db, user: number) =>
  all(
    db,
    `select r.id, c.name chore, r.old_minutes, r.minutes, r.reason, r.status, r.reply, r.created_at
      from raises r join chores c on c.id=r.chore_id where r.user_id=$1 order by r.id desc limit 5`,
    [user],
  )
export const waitingRaises = (db: Db) =>
  all(
    db,
    `select r.id, r.user_id, u.name person, c.name chore, c.minutes now, r.minutes, r.reason, r.created_at
      from raises r join chores c on c.id=r.chore_id join users u on u.id=r.user_id
      where r.status='waiting' order by r.id`,
  )

export const askForRaise = (user: number, choreId: number, minutes: number, reason: string) =>
  tx(async db => {
    const chore = await one(db, 'select minutes from chores where id=$1 and active', [choreId])
    if (!chore) throw new Oops('Choose a chore from the list.')
    if (minutes <= chore.minutes)
      throw new Oops(`This chore already pays ${chore.minutes} minutes. Ask for more than that.`)
    reason = tidy(reason)
    if (reason.length < 10) throw new Oops('Say a bit more about why you should get a raise.')
    const { rowCount } = await db.query(
      `insert into raises (user_id, chore_id, old_minutes, minutes, reason) values ($1,$2,$3,$4,$5)
        on conflict (user_id, chore_id) where status='waiting' do nothing`,
      [user, choreId, chore.minutes, minutes, reason],
    )
    if (!rowCount) throw new Oops('You already asked about this chore. Wait for an answer first.', 409)
  })

/** A yes changes what the chore pays everyone from now on, including chores already handed out but not done yet. */
export const decideRaise = (admin: number, id: number, ok: boolean, reply = '') =>
  tx(async db => {
    const raise = await one(db, 'select * from raises where id=$1 for update', [id])
    if (!raise) throw new Oops('Not found.', 404)
    if (raise.status !== 'waiting') throw new Oops('This was already decided.', 409)
    if (
      raise.user_id === admin &&
      (await one(db, `select 1 from users where role='admin' and id<>$1 limit 1`, [admin]))
    )
      throw new Oops('Another admin has to decide this one.', 403)
    if (ok) {
      const chore = await one(
        db,
        'update chores set minutes=$2 where id=$1 and active and minutes<$2 returning name',
        [raise.chore_id, raise.minutes],
      )
      if (!chore) throw new Oops('This chore is gone or already pays that much, so say no instead.', 409)
      await db.query(`update chore_done set minutes=$2 where name=$1 and status='assigned' and minutes<$2`, [
        chore.name,
        raise.minutes,
      ])
    }
    await db.query('update raises set status=$2, decided_by=$3, reply=$4 where id=$1', [
      id,
      ok ? 'approved' : 'declined',
      admin,
      tidy(reply) || null,
    ])
  })
