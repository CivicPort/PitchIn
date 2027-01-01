// The super admin's side, for a copy that holds many families. A super admin is not in any family, and sees each
// family's license and who its parents are, but never how many people it has, who the kids are or what anyone does.
// Command: node src/platform.ts admin <name> prints a code to choose a password with, the first time or after forgetting it.
import { createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { config } from './config.ts'
import { all, inFamily, one, Oops, platform, platformTx as tx, pool, roleOf, type Family } from './db.ts'
import { addFamily, newSetupCode, tidyEmail, tidyName } from './families.ts'
import { changed } from './live.ts'
import { send } from './mail.ts'
import { alone } from './migrate.ts'
import { marketStatus } from './shared-market.ts'
import { mailLink, setEmail } from './reset.ts'
import { hashPassword, loginNowhere, passwordOk } from './users.ts'

export const STATUSES = ['trial', 'active', 'overdue', 'paused', 'canceled'] as const
export type Status = (typeof STATUSES)[number]
export const KEEP_DAYS = 30
const sha = (s: string) => createHash('sha256').update(s.trim()).digest()

const write = (db: Pick<pg.Pool, 'query'>, who: string, family: string, what: string) =>
  db.query('insert into platform.log (who, family, what) values ($1,$2,$3)', [who, family, what])

// --- super admins
/** Only someone who can run commands on the server gets here. It works once, for an hour. */
export async function adminCode(typed: string) {
  const name = tidyName(typed)
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(name))
    throw new Oops('Use a name of 3 to 30 letters, numbers or dashes.')
  const code = randomBytes(12).toString('base64url')
  await platform.query(
    `insert into admins (name, code_hash, code_expires_at) values ($1,$2,now()+interval '1 hour')
      on conflict (name) do update set code_hash=excluded.code_hash, code_expires_at=excluded.code_expires_at`,
    [name, sha(code)],
  )
  return { name, code }
}
/** Chooses a password with a code, and signs every other device out. */
export async function choosePassword(name: string, code: string, password: string) {
  if (password.length < 12) throw new Oops('Use a password of 12 or more characters.')
  const pass = await hashPassword(password)
  return tx(async db => {
    const admin = await one(
      db,
      `update admins set pass=$3, code_hash=null, code_expires_at=null
        where name=$1 and code_hash=$2 and code_expires_at>now() returning id`,
      [tidyName(name), sha(code), pass],
    )
    if (!admin) throw new Oops('That name and code do not match, or the code is too old.', 401)
    await db.query('delete from admin_sessions where admin_id=$1', [admin.id])
    await write(db, tidyName(name), '', 'Chose a new password')
    return startSession(db, admin.id)
  })
}
export async function login(name: string, password: string) {
  const admin = await one(platform, 'select id, pass from admins where name=$1', [tidyName(name)])
  if (!admin?.pass) return loginNowhere(password, 'That name and password do not match.')
  if (!(await passwordOk(password, admin.pass))) throw new Oops('That name and password do not match.', 401)
  return startSession(platform, admin.id)
}
async function startSession(db: Pick<pg.Pool, 'query'>, admin: number) {
  const token = randomBytes(32).toString('base64url')
  await db.query('delete from admin_sessions where expires_at<now()')
  await db.query(`insert into admin_sessions values ($1,$2,now()+interval '12 hours')`, [sha(token), admin])
  return token
}
export const endSession = (token: string) =>
  platform.query('delete from admin_sessions where token_hash=$1', [sha(token)])
/** The super admin's name, if the token is theirs. */
export const sessionAdmin = async (token: string | undefined): Promise<string | undefined> =>
  token &&
  (
    await one(
      platform,
      `select a.name from admin_sessions s join admins a on a.id=s.admin_id
        where s.token_hash=$1 and s.expires_at>now()`,
      [sha(token)],
    )
  )?.name

// --- families
export async function overview() {
  const families = await all(
    platform,
    `select id, name, schema_name, status, note, email, trial_ends_at, created_at, deleted_at,
      deleted_at + make_interval(days => $1) as erased_at from families order by name`,
    [KEEP_DAYS],
  )
  // A family nobody has joined yet can be given a new setup code. How many people are in one is not looked up.
  const joined = families.length
    ? await all(
        platform,
        families
          .map(
            f =>
              `select ${f.id}::int id, exists(select 1 from "${f.schema_name}".users where not is_bot) started`,
          )
          .join(' union all '),
      )
    : []
  const started = new Map(joined.map(j => [j.id, j.started]))
  return {
    signups: await signupsOpen(),
    contact: await contact(),
    market: await marketStatus(),
    mail: config.mail && { from: config.mail.from, link: config.mail.link },
    families: families.map(({ schema_name, ...f }) => ({
      ...f,
      started: started.get(f.id),
      first: schema_name === 'public',
    })),
    log: await all(platform, 'select id, who, family, what, created_at from log order by id desc limit 100'),
  }
}
/** The parents of every family. Nothing about its kids leaves the family's tables, not even how many there are. */
export async function parents() {
  const families = await all(
    platform,
    'select id, name, schema_name from families where deleted_at is null order by name',
  )
  if (!families.length) return { users: [] }
  const users = await all(
    platform,
    families
      .map(
        ({ id, schema_name: schema }) => `select ${Number(id)}::int family_id, u.id, u.name, u.created_at,
          (select count(*)::int from "${schema}".sessions s where s.user_id=u.id and s.expires_at>now()) devices,
          (select email from parent_emails e where e.family_id=${Number(id)} and e.user_id=u.id) email
          from "${schema}".users u where u.role='admin' and not u.is_bot`,
      )
      .join(' union all '),
  )
  const nameOf = new Map(families.map(f => [Number(f.id), f.name]))
  return {
    users: users
      .map(u => ({ ...u, family: nameOf.get(u.family_id) }))
      .sort((a: any, b: any) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name)),
  }
}
/** For a lost phone. Their password still works. A kid's account is not found here. */
export async function signOutParent(who: string, id: number, user: number) {
  const f = await tx(db => find(db, id))
  await inFamily(f, async () => {
    if (!(await one(pool, `select 1 from users where id=$1 and role='admin' and not is_bot`, [user])))
      throw new Oops('Parent not found.', 404)
    await pool.query('delete from sessions where user_id=$1', [user])
  })
  await write(platform, who, f.name, 'Signed a parent out on every device')
  tell(f)
}
export async function changeEmail(who: string, id: number, email: string) {
  const f = await tx(db => find(db, id))
  if (await setEmail(f, email)) await write(platform, who, f.name, 'Changed the email address')
}
/** Goes to the parent's address, or the family's if they have none, and the super admin never sees the link. */
export async function sendReset(who: string, id: number, user: number) {
  if (!config.mail) throw new Oops('Email is not set up on this server.', 409)
  const f = await tx(db => find(db, id))
  if (!(await mailLink(f, { id: user })))
    throw new Oops(
      'It could not be sent. The parent needs an email address, and can get 5 links an hour.',
      409,
    )
  await write(platform, who, f.name, 'Sent a parent a password link')
}
export async function testMail(who: string, to: string) {
  if (!config.mail) throw new Oops('Email is not set up on this server.', 409)
  const address = tidyEmail(to)
  if (!address) throw new Oops('Enter an email address.')
  try {
    await send(address, 'Pitch In can send email', [
      'This is a test. Parents can now reset their password by email.',
    ])
  } catch (e: any) {
    throw new Oops(`The mail server did not take it (${e.code ?? 'no reason given'}). Check mail.env.`, 502)
  }
  await write(platform, who, '', 'Sent a test email')
}
export const signupsOpen = async () =>
  (await one(platform, 'select signups from settings')).signups as boolean
export const setSignups = (who: string, on: boolean) =>
  tx(async db => {
    const r = await db.query('update settings set signups=$1 where signups<>$1', [on])
    if (r.rowCount) await write(db, who, '', on ? 'Opened sign-ups' : 'Closed sign-ups')
  })

/** Where parents write when their trial is ending. Kids are never shown it. */
export const contact = async () =>
  (await one(platform, 'select contact from settings')).contact as string | null
export const setContact = (who: string, typed: string) =>
  tx(async db => {
    await db.query('update settings set contact=$1', [tidyEmail(typed)])
    await write(db, who, '', 'Changed the contact address')
  })

/** Without a key, families that follow the real market keep the prices they have. */
export const setMarketKey = (who: string, key: string) =>
  tx(async db => {
    await db.query(
      `update settings set market_key=$1, market_look_at=now(), market_looked_at=null, market_trouble=null`,
      [key || null],
    )
    await write(db, who, '', key ? 'Set the real market key' : 'Removed the real market key')
  })

export async function add(who: string, typed: string, email?: string, pick = false) {
  const made = await addFamily(typed, email, pick)
  await write(platform, who, made.name, 'Added the family')
  return made
}
type Row = Family & { name: string; status: Status; note: string; trial_ends_at: Date | null }
/** The family, locked until the change is finished. */
async function find(db: pg.PoolClient, id: number, deleted = false) {
  const f = await one(
    db,
    `select id, name, schema_name as schema, status, note, trial_ends_at from families
      where id=$1 and (deleted_at is not null)=$2 for update`,
    [id, deleted],
  )
  if (!f) throw new Oops('Family not found.', 404)
  return f as Row
}
/** Pages the family has open look again, so a pause shows at once. */
const tell = (family: Family) => inFamily(family, () => changed(0))

/** Without `trialEnds` the date stays as it is, and null takes it away. */
export async function change(
  who: string,
  id: number,
  status: Status,
  note: string,
  trialEnds?: string | null,
) {
  note = note.trim()
  const family = await tx(async db => {
    const f = await find(db, id)
    const ends = trialEnds === undefined ? f.trial_ends_at : trialEnds ? new Date(trialEnds) : null
    const moved = (ends?.getTime() ?? 0) !== (f.trial_ends_at?.getTime() ?? 0)
    if (moved && ends && ends.getTime() <= Date.now())
      throw new Oops('Choose today or a later day. To stop a family now, choose Paused.')
    await db.query('update families set status=$2, note=$3, trial_ends_at=$4 where id=$1', [
      id,
      status,
      note,
      ends,
    ])
    if (moved)
      await write(db, who, f.name, ends ? 'Changed when the trial ends' : 'Took away the end of the trial')
    if (status !== f.status) await write(db, who, f.name, `Changed the status from ${f.status} to ${status}`)
    if (note !== f.note) await write(db, who, f.name, 'Changed the message to parents')
    return f
  })
  tell(family)
}
export async function setupCode(who: string, id: number) {
  const f = await tx(db => find(db, id))
  const started = await inFamily(f, () => one(pool, 'select 1 from users where not is_bot limit 1'))
  if (started) throw new Oops('This family already has an admin, so a setup code would not work.', 409)
  const code = await newSetupCode(f.name)
  await write(platform, who, f.name, 'Made a new setup code')
  return { name: f.name, code }
}
/** Nobody can sign in from now on. The tables stay for a while, in case it was a mistake. */
export async function remove(who: string, id: number, typed: string) {
  const family = await tx(async db => {
    const f = await find(db, id)
    if (typed.trim() !== f.name) throw new Oops(`Type ${f.name} to delete this family.`)
    if (f.schema === 'public')
      throw new Oops('This family was here before the others, and cannot be deleted from this page.', 409)
    await db.query('update families set deleted_at=now() where id=$1', [id])
    await write(db, who, f.name, 'Deleted the family')
    return f
  })
  tell(family)
}
export const restore = (who: string, id: number) =>
  tx(async db => {
    const f = await find(db, id, true)
    await db.query('update families set deleted_at=null where id=$1', [id])
    await write(db, who, f.name, 'Brought the family back')
  })

/** Removes the family and everything in it for good. */
const erase = (id: number, only: string, what: string) =>
  alone(async db => {
    await db.query('begin')
    const f = await one(
      db,
      `select id, name, schema_name as schema from platform.families
        where id=$1 and schema_name<>'public' and ${only} for update`,
      [id],
    )
    if (f) {
      await db.query(`drop schema "${f.schema}" cascade; savepoint gone`)
      // An older copy of the database on the same server may still mention the role. It can open nothing, so it may stay.
      await db.query(`drop role if exists "${roleOf(f)}"`).catch(() => db.query('rollback to savepoint gone'))
      await db.query('delete from platform.families where id=$1', [id])
      await write(db, 'Pitch In', f.name, what)
    }
    await db.query('commit')
  })
const DUE = `deleted_at < now() - interval '${KEEP_DAYS} days'`
/** Run by the worker. */
export async function eraseOld() {
  for (const { id } of await all(platform, `select id from families where ${DUE}`))
    await erase(id, DUE, `Erased for good, ${KEEP_DAYS} days after it was deleted`)
}
/** For a sign-up that failed halfway, so the name is free again. */
export const undoAdd = async (name: string) => {
  const f = await one(platform, 'select id from families where name=$1', [name])
  if (f) await erase(f.id, 'true', 'Undid a sign-up that failed')
}

if (import.meta.main) {
  const [what, name] = process.argv.slice(2)
  try {
    if (!config.manyFamilies) throw new Oops('This is the home version, which has no super admin.')
    if (what !== 'admin' || !name) throw new Oops('Use: admin <name>')
    const made = await adminCode(name)
    console.log(`${made.name}\t${made.code}`)
    console.error(
      'Open /platform, choose "Use a code", and set a password. The code works once, for an hour.',
    )
  } catch (e) {
    if (!(e instanceof Oops)) throw e
    console.error(e.message)
    process.exitCode = 1
  }
  await pool.end()
}
