import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'
import { config } from './config.ts'
import { one, pool, roleOf } from './db.ts'

/** Runs `work` alone: several copies of the app may start together, and a family may be added meanwhile. */
export async function alone<T>(work: (db: pg.Client) => Promise<T>) {
  const db = new pg.Client({ connectionString: config.databaseUrl })
  await db.connect()
  try {
    await db.query('select pg_advisory_lock(7215)')
    return await work(db)
  } finally {
    await db.end().catch(() => {}) // also lets go of the lock
  }
}

/** Brings one set of tables up to date. Leaves the connection set to that schema. */
export async function update(db: pg.Client, schema: string, folder = '../migrations/') {
  await db.query(`set search_path to "${schema}"`)
  await db.query(
    'create table if not exists migrations (name text primary key, at timestamptz default now())',
  )
  const dir = new URL(folder, import.meta.url)
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
    if ((await db.query('select 1 from migrations where name=$1', [f])).rowCount) continue
    await db.query('begin')
    try {
      await db.query(await readFile(new URL(f, dir), 'utf8'))
      await db.query('insert into migrations (name) values ($1)', [f])
      await db.query('commit')
      console.log('applied', schema === 'public' ? f : `${schema} ${f}`)
    } catch (e) {
      await db.query('rollback')
      throw e
    }
  }
}

/** Gives the family's role its own tables and nothing else. Done at every start, because backups do not hold roles. */
export async function allow(db: pg.Client, family: { id: number; schema: string }) {
  const role = `"${roleOf(family)}"`
  const schema = `"${family.schema}"`
  if (!(await one(db, 'select 1 from pg_roles where rolname=$1', [roleOf(family)])))
    await db.query(`create role ${role} nologin`)
  await db.query(`
    revoke all on schema ${schema} from public;
    grant ${role} to current_user;
    grant usage on schema ${schema} to ${role};
    grant select, insert, update, delete on all tables in schema ${schema} to ${role};
    revoke insert, update, delete on ${schema}.migrations from ${role};
    grant usage, select on all sequences in schema ${schema} to ${role}`)
}

export const migrate = () =>
  alone(async db => {
    const listed = (await one(db, `select to_regclass('platform.families') is not null as yes`)).yes
    if (!config.manyFamilies) {
      // The home version would show one family and hide the rest, so stop instead.
      if (listed && (await one(db, `select 1 from platform.families where schema_name<>'public' limit 1`)))
        throw new Error('This database holds many families. Start it with FAMILIES=many.')
      return update(db, 'public')
    }
    await db.query('create schema if not exists platform')
    await update(db, 'platform', '../migrations/platform/')
    // A database that was used at home becomes the first family. Its tables stay where they are.
    if (
      (await one(db, `select to_regclass('public.users') is not null as yes`)).yes &&
      !(await one(db, 'select 1 from platform.families limit 1'))
    )
      await db.query(
        `insert into platform.families (name, schema_name, status) values ('home', 'public', 'active')`,
      )
    const { rows } = await db.query('select id, schema_name as schema from platform.families order by id')
    for (const family of rows) {
      await update(db, family.schema)
      await allow(db, family)
    }
  })

if (import.meta.main) {
  for (let i = 0; ; i++) {
    try {
      await migrate()
      break
    } catch (e: any) {
      const waiting =
        ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', '57P03', '57P01'].includes(e.code) ||
        /Connection terminated/.test(e.message)
      if (!waiting || i > 240) throw e
      if (i % 10 === 0) console.log('waiting for the database')
      await new Promise(r => setTimeout(r, 500))
    }
  }
  await pool.end()
}
