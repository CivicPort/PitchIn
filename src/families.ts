// Many families in one copy of the app, turned on with FAMILIES=many. Each family has its own full set of tables and a
// database role that can open only those, so a mistake in a query cannot show one family another's data.
// Commands: node src/families.ts list, add <name>..., code <name>
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { config } from './config.ts'
import { all, one, Oops, platform, pool, type Db, type Family } from './db.ts'
import { allow, alone, update } from './migrate.ts'

/** What the home version uses in place of a family. Nothing reads it there. */
export const HOME: Family = { id: 0, schema: 'public' }
const ENDED = `(status='trial' and trial_ends_at is not null and trial_ends_at<=now())`
/** A trial that is over has the status `ended`, which is not stored but follows from its date. */
const COLUMNS = `id, name, schema_name as schema, note, case when ${ENDED} then 'ended' else status end as status,
  case when status='trial' then trial_ends_at end as "trialEnds"`
/** A paused family, or one whose trial is over, keeps its data, but only the page that says so can be opened. */
export const stopped = (family: Family) => ['paused', 'canceled', 'ended'].includes(family.status ?? '')

export const tidyName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-')
/** Every family the worker looks after. Nothing moves in the others until they are back. */
export const allFamilies = async () =>
  config.manyFamilies
    ? ((await all(
        platform,
        `select ${COLUMNS} from families where deleted_at is null and status not in ('paused','canceled') and not ${ENDED} order by id`,
      )) as Family[])
    : [HOME]
export const familyByName = (name: string) =>
  one(platform, `select ${COLUMNS} from families where name=$1 and deleted_at is null`, [
    tidyName(name),
  ]) as Promise<Family | undefined>
/**
 * The only family with someone of this name, so most people never type their family's name. When several have one, or
 * none does, there is no answer, and signing in must not say which it was.
 */
export async function familyOfPerson(person: string) {
  const families = (await all(
    platform,
    `select ${COLUMNS} from families where deleted_at is null`,
  )) as Family[]
  if (!families.length) return
  const found = await all(
    platform,
    families
      .map(
        f =>
          `select ${Number(f.id)}::int id where exists(select 1 from "${f.schema}".users where lower(name)=lower($1) and not is_bot)`,
      )
      .join(' union all '),
    [person.trim()],
  )
  return found.length === 1 ? families.find(f => Number(f.id) === found[0].id) : undefined
}
export const familyById = (id: number) =>
  one(platform, `select ${COLUMNS} from families where id=$1 and deleted_at is null`, [id]) as Promise<
    Family | undefined
  >

const sha = (code: string) => createHash('sha256').update(code.trim()).digest()
/** Whether this code lets someone be the first admin of a new family. */
export async function setupCodeOk(family: Family, code: string) {
  const { setup_hash } = await one(platform, 'select setup_hash from families where id=$1', [family.id])
  return !!setup_hash && timingSafeEqual(sha(code), setup_hash)
}
/** A new setup code, which replaces the last one. It only works until the family has its first person. */
export async function newSetupCode(name: string) {
  const code = randomBytes(12).toString('base64url')
  const { rowCount } = await platform.query('update families set setup_hash=$2 where name=$1', [
    tidyName(name),
    sha(code),
  ])
  if (!rowCount) throw new Oops('There is no family with that name.', 404)
  return code
}

export function tidyEmail(typed: string) {
  const email = typed.trim().toLowerCase() || null
  if (email && !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(email))
    throw new Oops('Check the email address.')
  return email
}

const LETTERS: Record<string, string> = {
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
}
/** A free ID made from a last name: smith, then smith-family, smith-home and smith-482. Call it in the same lock that
 * adds the family. A deleted family keeps its ID, because it can come back. */
async function freeId(db: Db, lastName: string) {
  const base = lastName
    .toLowerCase()
    .replace(/[ßøæœłđðþı]/g, letter => LETTERS[letter])
    .normalize('NFKD')
    .replace(/[\p{M}'’‘`]/gu, '') // García is garcia, and O'Brien is obrien
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 22)
    .replace(/^-+|-+$/g, '')
  const numbered = Array.from({ length: 30 }, () => `${base || 'family'}-${randomInt(100, 1000)}`)
  const ideas = base ? [base, `${base}-family`, `${base}-home`, ...numbered] : numbered
  const used = await all(db, 'select name from platform.families where name=any($1)', [ideas])
  const free = ideas.find(idea => idea.length > 2 && !used.some(f => f.name === idea))
  if (!free) throw new Oops('That did not work. Please try again.', 409)
  return free
}

const TRIAL_DAYS = 60
/**
 * Makes the family's tables, then lists it. It cannot be signed in to before everything is ready. What is typed is the
 * family's ID, or with `pick` a last name to make a free one from.
 */
export async function addFamily(typed: string, typedEmail = '', pick = false) {
  let name = tidyName(typed)
  if (!pick && !/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(name))
    throw new Oops('Use a family ID of 3 to 30 letters, numbers or dashes.')
  const email = tidyEmail(typedEmail)
  await alone(async db => {
    if (pick) name = await freeId(db, typed)
    else if (await one(db, 'select 1 from platform.families where name=$1', [name]))
      throw new Oops('That family ID is taken. Try a different one.', 409)
    const { id } = await one(
      db,
      `select nextval(pg_get_serial_sequence('platform.families', 'id'))::int as id`,
    )
    const family = { id, schema: `family_${id}` }
    await db.query(`create schema "${family.schema}"`)
    await update(db, family.schema)
    await allow(db, family)
    await db.query(
      `insert into platform.families (id, name, schema_name, email, trial_ends_at) overriding system value
        values ($1,$2,$3,$4, now() + make_interval(days => $5))`,
      [id, name, family.schema, email, TRIAL_DAYS],
    )
  })
  return { name, code: await newSetupCode(name) }
}

if (import.meta.main) {
  const [what, ...names] = process.argv.slice(2)
  try {
    if (!config.manyFamilies) throw new Oops('This is the home version, for one family.')
    console.log = console.error // progress goes to one side, so the output below is only the answer
    const say = (line: string) => process.stdout.write(line + '\n')
    if (what === 'list')
      for (const f of await all(
        platform,
        'select name, created_at from families where deleted_at is null order by id',
      ))
        say(`${f.name}\t${f.created_at.toISOString().slice(0, 10)}`)
    else if (what === 'add' && names.length)
      for (const n of names) {
        const { name, code } = await addFamily(n)
        say(`${name}\t${code}`)
      }
    else if (what === 'code' && names.length === 1)
      say(`${tidyName(names[0])}\t${await newSetupCode(names[0])}`)
    else throw new Oops('Use: list, add <name>... or code <name>')
  } catch (e) {
    if (!(e instanceof Oops)) throw e
    console.error(e.message)
    process.exitCode = 1
  }
  await pool.end()
}
