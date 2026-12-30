// What people change about themselves: their password, and an avatar or picture.
import { createHash, randomBytes } from 'node:crypto'
import { one, Oops, pool, tx } from './db.ts'
import { checkPassword, hashPassword, passwordOk } from './users.ts'

export const AVATARS = [
  ...['🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐶', '🐱', '🐵', '🐧', '🦉', '🐢'],
  ...['🦖', '🐝', '🦋', '🐬', '🚀', '⚽', '🎸', '🎨', '🌈', '🌻', '🍕', '⭐'],
]
const MOST_BYTES = 100_000

/** Asked for before anything important, so a phone left open is not enough. */
export async function checkOwnPassword(user: number, typed: string) {
  const { pass } = await one(pool, 'select pass from users where id=$1', [user])
  if (!(await passwordOk(typed, pass))) throw new Oops('That is not your password.', 403)
  return pass as string
}

/** Every other device is logged out, and links for a new password stop working. */
export async function changePassword(user: number, session: string, old: string, typed: string) {
  checkPassword(typed)
  const was = await checkOwnPassword(user, old)
  const pass = await hashPassword(typed)
  await tx(async db => {
    const { rowCount } = await db.query('update users set pass=$2 where id=$1 and pass=$3', [user, pass, was])
    if (!rowCount) throw new Oops('Your password was just changed somewhere else. Try again.', 409)
    const here = createHash('sha256').update(session).digest()
    await db.query('delete from sessions where user_id=$1 and token_hash<>$2', [user, here])
    await db.query('delete from resets where user_id=$1', [user])
  })
}

/** Without an avatar, the first letter of the name is shown. */
export const setAvatar = (user: number, avatar: string | null) =>
  tx(async db => {
    await db.query('delete from photos where user_id=$1', [user])
    await db.query('update users set avatar=$2 where id=$1', [user, avatar])
  })

/** The page has already made it small and square, which also leaves out where a phone took it. */
export async function setPhoto(user: number, base64: string) {
  const jpeg = Buffer.from(base64, 'base64')
  if (jpeg.length > MOST_BYTES) throw new Oops('This picture is too big.')
  if (jpeg.length < 100 || jpeg.readUIntBE(0, 3) !== 0xffd8ff) throw new Oops('Choose a picture.')
  await tx(async db => {
    await db.query(
      'insert into photos (user_id, jpeg) values ($1,$2) on conflict (user_id) do update set jpeg=$2',
      [user, jpeg],
    )
    // A new name each time, so no browser keeps showing the old one.
    await db.query('update users set avatar=$2 where id=$1', [
      user,
      `photo-${randomBytes(6).toString('base64url')}`,
    ])
  })
}
export const photoOf = async (user: number) =>
  (await one(pool, 'select jpeg from photos where user_id=$1', [user]))?.jpeg as Buffer | undefined

export const COLORS = ['teal', 'blue', 'purple', 'pink', 'green', 'orange']
/** The color of their minutes card. Nothing means yellow. */
export const setColor = (user: number, color: string | null) =>
  pool.query('update users set color=$2 where id=$1', [user, color])
export const setPlays = (user: number, on: boolean) =>
  pool.query(`update users set i_play=$2 where id=$1 and role='admin'`, [user, on])
