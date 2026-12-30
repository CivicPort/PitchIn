// Choosing a new password after forgetting the old one. A parent gets a link by email, a kid asks a parent, and whoever
// runs the server can make a link with: node src/reset.ts <name> [family]
import { createHash, randomBytes } from 'node:crypto'
import { config } from './config.ts'
import { inFamily, one, Oops, platform, pool, tx, type Family } from './db.ts'
import { emailOf, parentWith, saveEmail } from './emails.ts'
import { familyByName, familyOfPerson, HOME, tidyEmail } from './families.ts'
import { sendLater } from './mail.ts'
import { checkPassword, hashPassword, startSession } from './users.ts'

const sha = (s: string) => createHash('sha256').update(s).digest()
const MOST = 5 // links a family can have open at once, so nobody can fill a parent's inbox
export const TOO_OLD = 'This link is too old or was already used. Ask for a new one.'

/** Works in the current family. Nothing when it has too many open already. */
const newLink = (user: number, familyName: string, most = Infinity) =>
  tx(async db => {
    await db.query('lock table resets in share row exclusive mode') // one at a time, so the limit holds
    await db.query('delete from resets where expires_at<now()')
    if ((await one(db, 'select count(*)::int n from resets')).n >= most) return
    const code = randomBytes(24).toString('base64url')
    await db.query('insert into resets (code_hash, user_id) values ($1,$2)', [sha(code), user])
    // After the #, so it is never sent to a server or written in its log.
    return `${config.mail?.link ?? ''}/#/reset/${familyName}/${code}`
  })

/** Only ever goes to the parent's own address, whoever asks. A parent who has none yet uses the family's. */
export async function mailLink(family: Family, find: { name: string } | { id: number }) {
  if (!config.mail) return false
  const { name, email: shared } = await one(platform, 'select name, email from families where id=$1', [
    family.id,
  ])
  return inFamily(family, async () => {
    const parent = await ('id' in find
      ? one(pool, 'select id, name, role from users where id=$1 and not is_bot', [find.id])
      : one(pool, 'select id, name, role from users where lower(name)=lower($1) and not is_bot', [
          find.name.trim(),
        ]))
    if (!parent) return false
    const email = (await emailOf(family, parent.id)) ?? (parent.role === 'admin' ? shared : null)
    const link = email && (await newLink(parent.id, name, MOST))
    if (!link) return false
    sendLater(email, 'Choose a new Pitch In password', [
      `Someone asked for a new password for ${parent.name} in the family ${name}. To choose one, open this link within an hour:`,
      link,
      'If it was not you, do nothing. The old password still works.',
    ])
    return true
  })
}
/** Says nothing about whether the family or the name exists, and does not take longer when they do. */
export function forgot(familyName: string | undefined, name: string) {
  const work = async () => {
    if (!config.mail) return
    if (config.manyFamilies && name.includes('@')) {
      const parent = await parentWith(name)
      if (parent) await mailLink(parent.family, { id: parent.user })
      return
    }
    const family = await (familyName?.trim() ? familyByName(familyName) : familyOfPerson(name))
    if (family) await mailLink(family, { name })
  }
  work().catch(e => console.error('a password link could not be made:', e.message))
}

/** Everyone who was signed in as this person has to sign in again, and older links stop working. */
async function change(db: Parameters<Parameters<typeof tx>[0]>[0], user: number, pass: string) {
  await db.query('update users set pass=$2 where id=$1', [user, pass])
  await db.query('delete from sessions where user_id=$1', [user])
  await db.query('delete from resets where user_id=$1', [user])
}
/** Works in the current family. Returns a new session. */
export async function useLink(code: string, password: string) {
  checkPassword(password)
  const pass = await hashPassword(password)
  return tx(async db => {
    const reset = await one(
      db,
      'delete from resets where code_hash=$1 and expires_at>now() returning user_id',
      [sha(code)],
    )
    if (!reset) throw new Oops(TOO_OLD)
    await change(db, reset.user_id, pass)
    return startSession(db, reset.user_id)
  })
}
/** A parent does this for a kid. Another parent has to use their own email, so parents cannot act as each other. */
export async function setPassword(user: number, password: string) {
  checkPassword(password)
  const pass = await hashPassword(password)
  await tx(async db => {
    const person = await one(db, 'select role from users where id=$1 and not is_bot for update', [user])
    if (!person) throw new Oops('Person not found.', 404)
    if (person.role === 'admin') throw new Oops('Admins choose their own password.', 403)
    await change(db, user, pass)
  })
}

const tellOld = (old: string | null | undefined, whose: string) => {
  if (old && config.mail)
    sendLater(old, 'Your Pitch In email address changed', [
      `Password links for ${whose} no longer come to this address.`,
      'If you did not expect this, log in and check Your settings.',
    ])
}
/** A parent changes their own. Links sent to the old address stop working, and it is told. */
export async function changeOwnEmail(family: Family, user: { id: number; name: string }, typed: string) {
  const email = tidyEmail(typed)
  const old = await emailOf(family, user.id)
  if ((old ?? null) === email) return
  await saveEmail(family, user.id, email, true)
  await pool.query('delete from resets where user_id=$1', [user.id])
  tellOld(old, user.name)
}
/** The super admin changes the family's address. If it was also a parent's own, theirs changes too, so they can get in. */
export async function setEmail(family: Family, typed: string) {
  const email = tidyEmail(typed)
  const old = await one(platform, 'select name, email from families where id=$1', [family.id])
  if (!old) throw new Oops('Family not found.', 404)
  if (old.email === email) return false
  const owner =
    old.email &&
    (await one(platform, 'select user_id from parent_emails where family_id=$1 and email=lower($2)', [
      family.id,
      old.email,
    ]))
  if (owner) await saveEmail(family, owner.user_id, email, true)
  await platform.query('update families set email=$2 where id=$1', [family.id, email])
  await inFamily(family, () => pool.query('delete from resets'))
  tellOld(old.email, `the family ${old.name}`)
  return true
}

if (import.meta.main) {
  const [name, familyName = 'home'] = process.argv.slice(2)
  try {
    if (!name) throw new Oops('Use: <name> [family]')
    const family = config.manyFamilies ? await familyByName(familyName) : HOME
    if (!family) throw new Oops('There is no family with that name.')
    await inFamily(family, async () => {
      const person = await one(pool, 'select id from users where lower(name)=lower($1) and not is_bot', [
        name,
      ])
      if (!person) throw new Oops('There is nobody with that name.')
      console.log(await newLink(person.id, familyName))
    })
    console.error(
      config.mail
        ? 'Give this link to them. It works once, for an hour.'
        : 'Put this after the address you open Pitch In at. It works once, for an hour.',
    )
  } catch (e) {
    if (!(e instanceof Oops)) throw e
    console.error(e.message)
    process.exitCode = 1
  }
  await pool.end()
}
