// A tablet the whole family shares. It remembers only which family it belongs to, and shows everyone's name. A kid
// opens their own pages with a PIN, which works on such a tablet and nowhere else. Parents need their password.
import { createHash, randomBytes } from 'node:crypto'
import { checkOwnPassword } from './account.ts'
import { all, one, Oops, pool, tx } from './db.ts'
import { hashPassword, passwordOk } from './users.ts'

const sha = (s: string) => createHash('sha256').update(s).digest()
const newToken = () => randomBytes(32).toString('base64url')
/** The page goes back to everyone's faces after 2 minutes without a touch. This also holds if the page does not. */
const OPEN_FOR = `interval '3 minutes'`
const TRIES = 5
export type Way = 'password' | 'pin' | 'tap'

export async function addTablet(typed: string) {
  const name = typed.trim().replace(/\s+/g, ' ')
  if (!name) throw new Oops('Give the tablet a name.')
  const token = newToken()
  await pool.query('insert into tablets (token_hash, name) values ($1,$2)', [sha(token), name])
  return token
}
export const tabletOf = (token: string) =>
  one(pool, 'select id, name from tablets where token_hash=$1', [sha(token)]) as Promise<
    { id: number; name: string } | undefined
  >
export const listTablets = () =>
  all(pool, 'select id, name, created_at, used_at from tablets order by lower(name), id')
/** Whoever has it open is out at once. */
export async function removeTablet(id: number) {
  const { rowCount } = await pool.query('delete from tablets where id=$1', [id])
  if (!rowCount) throw new Oops('Tablet not found.', 404)
}

/** Kids first. Parents need their password whatever they had chosen as a kid. */
export const faces = () =>
  all(
    pool,
    `select id, name, avatar, case when role='admin' then 'password' else tablet_way end way
      from users where not is_bot order by role='admin', lower(name)`,
  )

/** The ones a brother or sister tries first. */
function checkNewPin(pin: string) {
  if (!/^\d{4}$/.test(pin)) throw new Oops('Use a PIN of 4 numbers.')
  if (/^(\d)\1{3}$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin))
    throw new Oops('That PIN is too easy to guess. Pick another one.')
}
/** A kid picks their first PIN. They came in with their password, because nothing else lets them in yet. */
export async function choosePin(user: number, pin: string) {
  checkNewPin(pin)
  const { rowCount } = await pool.query(
    `update users set tablet_way='pin', pin=$2, pin_tries=0, pin_locked_until=null
      where id=$1 and role='member' and tablet_way='new'`,
    [user, await hashPassword(pin)],
  )
  if (!rowCount) throw new Oops('Ask a parent to change your PIN.', 403)
}

/** A parent chooses how a kid gets in. What the kid had open on a tablet closes. */
export async function setWay(user: number, way: Way, pin = '') {
  if (way === 'pin') checkNewPin(pin)
  const hash = way === 'pin' ? await hashPassword(pin) : null
  await tx(async db => {
    const { rowCount } = await db.query(
      `update users set tablet_way=$2, pin=$3, pin_tries=0, pin_locked_until=null
        where id=$1 and role='member' and not is_bot`,
      [user, way, hash],
    )
    if (!rowCount) throw new Oops('Only kids have a PIN.', 404)
    await db.query('delete from sessions where user_id=$1 and tablet_id is not null', [user])
  })
}

/**
 * Every try is counted before it is checked, so many at once get no more guesses than one after the other. After 5
 * wrong ones the PIN rests for 5 minutes, and twice as long after each 5 more, up to a day.
 */
async function checkPin(user: number, typed: string) {
  const tried = await one(
    pool,
    `update users set pin_tries=pin_tries+1, pin_locked_until=case when (pin_tries+1) % ${TRIES} = 0
        then now() + least(interval '1 day', interval '5 minutes' * power(2, least((pin_tries+1) / ${TRIES} - 1, 10))) end
      where id=$1 and pin is not null and (pin_locked_until is null or pin_locked_until<=now())
      returning pin, pin_locked_until is not null as locked`,
    [user],
  )
  const wait = 'Too many wrong tries. Wait a while, or ask a parent for a new PIN.'
  if (!tried) throw new Oops(wait, 429)
  if (!(await passwordOk(typed, tried.pin)))
    throw new Oops(tried.locked ? wait : 'That is not your PIN.', 403)
  // Only if the PIN is still the same one.
  await pool.query('update users set pin_tries=0, pin_locked_until=null where id=$1 and pin=$2', [
    user,
    tried.pin,
  ])
  return tried.pin as string
}

/** Opens someone's pages on a tablet, and returns the session. */
export async function enter(tablet: number, user: number, typed: { pin?: string; password?: string }) {
  const person = await one(pool, 'select role, tablet_way from users where id=$1 and not is_bot', [user])
  if (!person) throw new Oops('Person not found.', 404)
  let pin: string | null = null
  if (typed.password !== undefined) await checkOwnPassword(user, typed.password)
  else if (person.role === 'admin' || ['new', 'password'].includes(person.tablet_way))
    throw new Oops('This needs your password.', 403)
  else if (person.tablet_way === 'pin') pin = await checkPin(user, typed.pin ?? '')
  const token = newToken()
  // Looks again at what let them in, in case a parent changed it this very moment.
  const { rowCount } = await pool.query(
    `insert into sessions (token_hash, user_id, expires_at, tablet_id)
      select $1, u.id, now()+${OPEN_FOR}, t.id from users u, tablets t where u.id=$2 and t.id=$3
        and ($4 or (u.role='member' and u.tablet_way=$5 and u.pin is not distinct from $6))`,
    [sha(token), user, tablet, typed.password !== undefined, person.tablet_way, pin],
  )
  if (!rowCount) throw new Oops('Something changed just now. Try again.', 409)
  await pool.query('update tablets set used_at=now() where id=$1', [tablet])
  return token
}
/** Someone touched the screen, so their pages stay open. */
export const stay = (token: string) =>
  pool.query(
    `update sessions set expires_at=now()+${OPEN_FOR} where token_hash=$1 and tablet_id is not null and expires_at>now()`,
    [sha(token)],
  )
/** Someone signed in on a family tablet another way, such as with a link for a new password. It closes just as soon. */
export const keepShort = (token: string, tablet: number) =>
  pool.query(`update sessions set tablet_id=$2, expires_at=now()+${OPEN_FOR} where token_hash=$1`, [
    sha(token),
    tablet,
  ])
