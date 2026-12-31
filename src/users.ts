import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { config, USD } from './config.ts'
import { all, lockNumber, one, Oops, pool, tx, type Db } from './db.ts'
import { accountId, lockCash, Moves, post } from './ledger.ts'

const derive = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>
const sha = (s: string) => createHash('sha256').update(s).digest()
export const newCode = (bytes = 9) => randomBytes(bytes).toString('base64url')

export async function hashPassword(p: string) {
  const salt = randomBytes(16)
  return salt.toString('base64') + '.' + (await derive(p.normalize(), salt, 32)).toString('base64')
}
export async function passwordOk(p: string, stored: string) {
  const [s, h] = stored.split('.')
  if (!h) return false
  return timingSafeEqual(await derive(p.normalize(), Buffer.from(s, 'base64'), 32), Buffer.from(h, 'base64'))
}
/** Kids always play. A parent does when they turned it on for themselves. */
export const PLAYS = `(u.role<>'admin' or u.i_play)`
const decoy = hashPassword(newCode())

export async function addUser(db: Db, name: string, pass: string, role = 'member', bot = false) {
  const user = await one(
    db,
    'insert into users (name,pass,role,is_bot) values ($1,$2,$3,$4) on conflict do nothing returning id',
    [name, pass, role, bot],
  )
  if (!user) throw new Oops('That name is taken.', 409)
  await db.query(
    `insert into accounts (kind,user_id,chores) select k, $1, m
      from unnest(array['wallet','hold']) k, unnest(array[false,true]) m`,
    [user.id],
  )
  return user.id as number
}

// 8 characters from 31, so it cannot be guessed. Letters and digits that look alike are left out.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.replace('L', '')
const plainCode = (s: string) => s.toUpperCase().replace(/[\s-]/g, '')
const shown = (s: string | null) => s && `${s.slice(0, 4)}-${s.slice(4)}`
export const familyCode = async (db: Db) =>
  shown((await one(db, 'select family_code from play_settings')).family_code)
/** A new code replaces the old one at once. People who already joined keep their accounts. */
export async function setFamilyCode(db: Db, on: boolean) {
  const code = on ? Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('') : null
  await db.query('update play_settings set family_code=$1', [code])
  return shown(code)
}

/** Nobody has an account yet, so the next person to sign up sets the app up and becomes its admin. */
export const needsSetup = async (db: Db) => !(await one(db, 'select 1 from users where not is_bot limit 1'))

export function checkPassword(password: string) {
  if (password.length < 10) throw new Oops('Use a password of 10 or more characters.')
}
/** Checks a new name and password, and returns them ready to store. */
export async function newLogin(name: string, password: string) {
  name = name.trim()
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,29}$/u.test(name))
    throw new Oops('Use a name of 2 to 30 letters or numbers.')
  checkPassword(password)
  return { name, pass: await hashPassword(password) }
}

/** An admin makes an account for someone else. */
export async function addPerson(name: string, password: string, role: string) {
  const login = await newLogin(name, password)
  return tx(db => addUser(db, login.name, login.pass, role))
}

export const WRONG_CODE = 'This code is not valid. Ask an admin for the current one.'
/**
 * With many families, only someone with a new family's setup code may be its first admin (mayStart). At home, whoever
 * comes first is. `also` runs last, with the new person's number.
 */
export async function register(
  code: string,
  typedName: string,
  password: string,
  mayStart = true,
  also: (user: number, isAdmin: boolean) => Promise<unknown> = async () => {},
) {
  const { name, pass } = await newLogin(typedName, password)
  const join = async (db: Db) => {
    if (mayStart && (await needsSetup(db))) {
      // Two people may try at the same moment, so look again once it is this one's turn.
      await db.query('select pg_advisory_xact_lock($1)', [lockNumber(7216)])
      if (await needsSetup(db)) return addUser(db, name, pass, 'admin')
    }
    if (!code) throw new Oops('Enter a family code or invite code. An admin can give you one.')
    const family = (await one(db, 'select family_code from play_settings for share')).family_code
    if (family && timingSafeEqual(sha(plainCode(code)), sha(family))) return addUser(db, name, pass)
    const invite = await one(
      db,
      'select * from invites where code_hash=$1 and used_by is null and expires_at>now() for update',
      [sha(code)],
    )
    if (!invite) throw new Oops(WRONG_CODE)
    const id = await addUser(db, name, pass)
    await db.query('update invites set used_by=$2 where code_hash=$1', [invite.code_hash, id])
    if (invite.credit) await grant(db, id, invite.credit)
    return id
  }
  // Nobody joins unless the rest works too.
  return tx(async db => {
    const id = await join(db)
    await also(id, (await one(db, 'select role from users where id=$1', [id])).role === 'admin')
    return id
  })
}
/** Takes as long as a real try, so nobody can find out which families exist. */
export async function loginNowhere(password: string, message = NO_MATCH): Promise<never> {
  await passwordOk(password, await decoy)
  throw new Oops(message, 401)
}
const NO_MATCH = config.manyFamilies
  ? 'That name and password do not match. Check your family name too.'
  : 'That name and password do not match.'
export const NO_EMAIL_MATCH = 'That email and password do not match.'
/** By name, or by number for a parent who typed their email address. */
export async function login(who: string | number, password: string) {
  const u = await (typeof who === 'number'
    ? one(pool, 'select id, pass from users where id=$1 and not is_bot', [who])
    : one(pool, 'select id, pass from users where lower(name)=lower($1) and not is_bot', [who.trim()]))
  const ok = await passwordOk(password, u?.pass ?? (await decoy)) // same work whether or not the name exists
  if (!u || !ok) throw new Oops(typeof who === 'number' ? NO_EMAIL_MATCH : NO_MATCH, 401)
  return u.id as number
}
export async function startSession(db: Db, user: number) {
  const token = randomBytes(32).toString('base64url')
  await db.query(`insert into sessions values ($1,$2,now()+interval '14 days')`, [sha(token), user])
  return token
}
export const endSession = (db: Db, token: string) =>
  db.query('delete from sessions where token_hash=$1', [sha(token)])
export const sessionUser = (db: Db, token: string) =>
  one(
    db,
    `select u.id, u.name, u.role, s.tablet_id tablet from sessions s join users u on u.id=s.user_id
  where s.token_hash=$1 and s.expires_at>now()`,
    [sha(token)],
  ) as Promise<{ id: number; name: string; role: string; tablet: number | null } | undefined>

/** Someone who is not a parent, ready to be looked at by one. */
export const kidUser = (db: Db, id: number) =>
  one(db, `select id, name, role from users where id=$1 and role='member' and not is_bot`, [id]) as Promise<
    { id: number; name: string; role: string } | undefined
  >

export async function invite(db: Db, admin: number, credit: number) {
  if (credit >= config.secondAdminFrom)
    throw new Oops('That is too much for an invite. Add the rest after they join.')
  const code = newCode()
  await db.query(
    `insert into invites (code_hash,created_by,credit,expires_at) values ($1,$2,$3,now()+interval '7 days')`,
    [sha(code), admin, credit],
  )
  return code
}

type IssueKind =
  | 'credit'
  | 'earned'
  | 'reward'
  | 'refund'
  | 'jar'
  | 'jar_back'
  | 'badge'
  | 'loan_down'
  | 'loan_pay'
  | 'bank_in'
  | 'bank_out'
  | 'bond_in'
  | 'bond_out'
  | 'fund_in'
  | 'fund_out'
  | 'fund_back'

/** Add or take away cash or minutes outside a market. Every unit is matched by the opposite entry on the issuance account. */
export async function issue(db: Db, kind: IssueKind, user: number, amount: number, chores: boolean) {
  const w = (await lockCash(db, [user], chores)).get(user)
  if (!w) throw new Oops('Person not found.', 404)
  if (w.walletBalance + amount < 0) throw new Oops('You do not have enough minutes for this yet.', 409)
  const m = new Moves()
  m.add(w.wallet, amount)
  m.add(await accountId(db, 'issuance'), -amount)
  await post(db, kind, null, m)
}
export const grant = (db: Db, user: number, amount: number, chores = false) =>
  issue(db, 'credit', user, amount, chores)
/** A parent adds minutes, or takes them away when `minutes` is below zero. Only minutes that are free to use can go. */
export async function adjustMinutes(admin: number, user: number, minutes: number, typed: string) {
  const note = typed.trim().replace(/\s+/g, ' ')
  if (note.length < 2) throw new Oops('Say why, like “Birthday”.')
  if (!minutes) throw new Oops('Enter how many minutes.')
  await tx(async db => {
    if (!(await one(db, 'select chores from play_settings for share')).chores)
      throw new Oops('Turn on chores first.', 409)
    const person = await one(db, 'select name from users where id=$1 and not is_bot', [user])
    if (!person) throw new Oops('Person not found.', 404)
    const w = (await lockCash(db, [user], true)).get(user)!
    if (w.walletBalance + minutes * USD < 0)
      throw new Oops(`${person.name} has only ${Math.floor(w.walletBalance / USD)} minutes to use now.`, 409)
    const m = new Moves()
    m.add(w.wallet, minutes * USD)
    m.add(await accountId(db, 'issuance'), -minutes * USD)
    await post(db, 'adjust', null, m, { note, by: admin })
  })
}
export const requestCredit = (admin: number, user: number, amount: number) =>
  tx(async db => {
    if (!(await one(db, 'select 1 from users where id=$1', [user]))) throw new Oops('Person not found.', 404)
    const big = amount >= config.secondAdminFrom
    await db.query('insert into credits (user_id,amount,requested_by,approved_by) values ($1,$2,$3,$4)', [
      user,
      amount,
      admin,
      big ? null : admin,
    ])
    if (!big) await grant(db, user, amount)
    return { waiting: big }
  })
export const approveCredit = (admin: number, id: number) =>
  tx(async db => {
    const r = await one(db, 'select * from credits where id=$1 for no key update', [id])
    if (!r) throw new Oops('Request not found.', 404)
    if (r.approved_by) throw new Oops('This was already approved.', 409)
    if (r.requested_by === admin) throw new Oops('A different admin has to approve this.', 403)
    await db.query('update credits set approved_by=$2 where id=$1', [id, admin])
    await grant(db, r.user_id, r.amount)
  })
/** Lower limits apply now. Higher limits and removals wait 24 hours. */
export const setLimit = (user: number, amount: number | null) =>
  tx(async db => {
    const u = await one(
      db,
      'select daily_limit, next_daily_limit, next_limit_at<=now() due from users where id=$1 for no key update',
      [user],
    )
    const now = u.due ? u.next_daily_limit : u.daily_limit
    const lower = amount !== null && amount <= (now ?? Infinity)
    if (lower)
      await db.query(
        'update users set daily_limit=$2, next_daily_limit=null, next_limit_at=null where id=$1',
        [user, amount],
      )
    else
      await db.query(
        `update users set daily_limit=$2, next_daily_limit=$3, next_limit_at=now()+interval '24 hours' where id=$1`,
        [user, now, amount],
      )
    return { appliesNow: lower }
  })
/** Pauses can be made longer but not shorter. */
export const pause = (db: Db, user: number, days: number) =>
  db.query(
    `update users set paused_until=greatest(coalesce(paused_until,now()), now()+make_interval(days=>$2)) where id=$1`,
    [user, days],
  )
export const listUsers = (db: Db) =>
  all(db, `select id, name, role, avatar, ${PLAYS} plays from users u where not is_bot order by lower(name)`)
