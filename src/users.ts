import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { config } from './config.ts'
import { all, one, Oops, pool, tx, type Db } from './db.ts'
import { accountId, lockCash, Moves, post } from './ledger.ts'

const derive = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>
const sha = (s: string) => createHash('sha256').update(s).digest()
export const newCode = (bytes = 9) => randomBytes(bytes).toString('base64url')

export async function hashPassword(p: string) {
  const salt = randomBytes(16)
  return salt.toString('base64') + '.' + (await derive(p.normalize(), salt, 32)).toString('base64')
}
async function passwordOk(p: string, stored: string) {
  const [s, h] = stored.split('.')
  if (!h) return false
  return timingSafeEqual(await derive(p.normalize(), Buffer.from(s, 'base64'), 32), Buffer.from(h, 'base64'))
}
const decoy = hashPassword(newCode())

export async function addUser(c: Db, name: string, pass: string, role = 'member', bot = false) {
  const u = await one(c, 'insert into users (name,pass,role,is_bot) values ($1,$2,$3,$4) on conflict do nothing returning id', [name, pass, role, bot])
  if (!u) throw new Oops('That name is taken.', 409)
  await c.query(`insert into accounts (kind,user_id,chores) select k, $1, m from unnest(array['wallet','hold']) k, unnest(array[false,true]) m`, [u.id])
  return u.id as number
}

export async function register(code: string, name: string, password: string) {
  name = name.trim()
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,29}$/u.test(name)) throw new Oops('Use a name of 2 to 30 letters or numbers.')
  if (password.length < 10) throw new Oops('Use a password of 10 or more characters.')
  const pass = await hashPassword(password)
  return tx(async c => {
    if (config.setupCode && timingSafeEqual(sha(code), sha(config.setupCode))) {
      await c.query('select pg_advisory_xact_lock(7216)')
      if (await one(c, `select 1 from users where role='admin' limit 1`)) throw new Oops('The first admin already exists. Ask them for an invite.', 409)
      return addUser(c, name, pass, 'admin')
    }
    const i = await one(c, 'select * from invites where code_hash=$1 and used_by is null and expires_at>now() for update', [sha(code)])
    if (!i) throw new Oops('This invite code is not valid or was already used.')
    const id = await addUser(c, name, pass)
    await c.query('update invites set used_by=$2 where code_hash=$1', [i.code_hash, id])
    if (i.credit) await grant(c, id, i.credit)
    return id
  })
}
export async function login(name: string, password: string) {
  const u = await one(pool, 'select id, pass from users where lower(name)=lower($1) and not is_bot', [name.trim()])
  const ok = await passwordOk(password, u?.pass ?? await decoy) // same work whether or not the name exists
  if (!u || !ok) throw new Oops('That name and password do not match.', 401)
  return u.id as number
}
export async function startSession(c: Db, user: number) {
  const token = randomBytes(32).toString('base64url')
  await c.query(`insert into sessions values ($1,$2,now()+interval '14 days')`, [sha(token), user])
  return token
}
export const endSession = (c: Db, token: string) => c.query('delete from sessions where token_hash=$1', [sha(token)])
export const sessionUser = (c: Db, token: string) => one(c, `select u.id, u.name, u.role from sessions s join users u on u.id=s.user_id
  where s.token_hash=$1 and s.expires_at>now()`, [sha(token)]) as Promise<{ id: number; name: string; role: string } | undefined>

export async function invite(c: Db, admin: number, credit: number) {
  if (credit >= config.secondAdminFrom) throw new Oops('That is too much for an invite. Add the rest after they join.')
  const code = newCode()
  await c.query(`insert into invites (code_hash,created_by,credit,expires_at) values ($1,$2,$3,now()+interval '7 days')`, [sha(code), admin, credit])
  return code
}

/** Add or take away cash or minutes outside a market. Every unit is matched by the opposite entry on the issuance account. */
export async function issue(c: Db, kind: 'credit' | 'earned' | 'reward' | 'refund', user: number, amount: number, chores: boolean) {
  const w = (await lockCash(c, [user], chores)).get(user)
  if (!w) throw new Oops('Person not found.', 404)
  if (w.walletBalance + amount < 0) throw new Oops('You do not have enough minutes for this yet.', 409)
  const m = new Moves(); m.add(w.wallet, amount); m.add(await accountId(c, 'issuance'), -amount)
  await post(c, kind, null, m)
}
export const grant = (c: Db, user: number, amount: number, chores = false) => issue(c, 'credit', user, amount, chores)
export const requestCredit = (admin: number, user: number, amount: number) => tx(async c => {
  if (!await one(c, 'select 1 from users where id=$1', [user])) throw new Oops('Person not found.', 404)
  const big = amount >= config.secondAdminFrom
  await c.query('insert into credits (user_id,amount,requested_by,approved_by) values ($1,$2,$3,$4)', [user, amount, admin, big ? null : admin])
  if (!big) await grant(c, user, amount)
  return { waiting: big }
})
export const approveCredit = (admin: number, id: number) => tx(async c => {
  const r = await one(c, 'select * from credits where id=$1 for no key update', [id])
  if (!r) throw new Oops('Request not found.', 404)
  if (r.approved_by) throw new Oops('This was already approved.', 409)
  if (r.requested_by === admin) throw new Oops('A different admin has to approve this.', 403)
  await c.query('update credits set approved_by=$2 where id=$1', [id, admin])
  await grant(c, r.user_id, r.amount)
})
/** Lower limits apply now. Higher limits and removals wait 24 hours. */
export const setLimit = (user: number, amount: number | null) => tx(async c => {
  const u = await one(c, 'select daily_limit, next_daily_limit, next_limit_at<=now() due from users where id=$1 for no key update', [user])
  const now = u.due ? u.next_daily_limit : u.daily_limit
  const lower = amount !== null && amount <= (now ?? Infinity)
  if (lower) await c.query('update users set daily_limit=$2, next_daily_limit=null, next_limit_at=null where id=$1', [user, amount])
  else await c.query(`update users set daily_limit=$2, next_daily_limit=$3, next_limit_at=now()+interval '24 hours' where id=$1`, [user, now, amount])
  return { appliesNow: lower }
})
/** Pauses can be made longer but not shorter. */
export const pause = (c: Db, user: number, days: number) =>
  c.query(`update users set paused_until=greatest(coalesce(paused_until,now()), now()+make_interval(days=>$2)) where id=$1`, [user, days])
export const listUsers = (c: Db) => all(c, 'select id, name, role from users where not is_bot order by lower(name)')
