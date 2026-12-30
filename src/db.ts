import { AsyncLocalStorage } from 'node:async_hooks'
import pg from 'pg'
import { config } from './config.ts'

// bigint columns arrive as text. All our values fit in a safe integer; fail loudly if one does not.
pg.types.setTypeParser(20, v => {
  const n = Number(v)
  if (!Number.isSafeInteger(n)) throw new Error(`integer out of range: ${v}`)
  return n
})
const connections = new pg.Pool({ ...config.database, max: config.poolSize })
/** For the list of families, and for things that belong to no family. Only used when there are many. */
const platformConnections = new pg.Pool({
  ...config.database,
  max: 3,
  options: '-c search_path=platform',
})
for (const p of [connections, platformConnections])
  p.on('error', e => console.error('database connection lost:', e.message))
export const platform: pg.Pool = platformConnections
/** Reaches the database without choosing a family, for health checks and messages between copies of the app. */
export const anyFamily: pg.Pool = config.manyFamilies ? platformConnections : connections

export type Family = {
  id: number
  name?: string
  schema: string
  status?: string
  note?: string
  trialEnds?: Date | null
}
const current = new AsyncLocalStorage<Family>()
/** Everything `work` does with the database happens in this family's own tables. */
export const inFamily = <T>(family: Family, work: () => T): T => current.run(family, work)
function chosen() {
  const family = current.getStore()
  if (!family) throw new Error('no family was chosen for this database work') // never guess
  return family
}
/** 0 in the home version. */
export const familyId = () => (config.manyFamilies ? chosen().id : 0)
/** Postgres locks are shared by the whole database, so each family gets its own number for the same lock. */
export const lockNumber = (n: number) => n + familyId() * 10_000_000

/** The database role that can open only this family's tables. */
export const roleOf = (family: { id: number }) => `family_${family.id}`
const openTo = new WeakMap<pg.PoolClient, number>()
async function connect(): Promise<pg.PoolClient> {
  if (!config.manyFamilies) return connections.connect()
  const family = chosen()
  if (!/^(public|family_\d+)$/.test(family.schema)) throw new Error('unexpected schema name')
  const db = await connections.connect()
  if (openTo.get(db) === family.id) return db
  openTo.delete(db)
  try {
    await db.query(`set role "${roleOf(family)}"; set search_path to "${family.schema}"`)
  } catch (e: any) {
    db.release(e) // closes it, so it can never be used half set up
    throw e
  }
  openTo.set(db, family.id)
  return db
}
/** The database, as the current family sees it. In the home version there is only one family. */
export const pool = {
  connect,
  async query(sql: string, args?: unknown[]): Promise<pg.QueryResult> {
    if (!config.manyFamilies) return connections.query(sql, args)
    const db = await connect()
    try {
      return await db.query(sql, args)
    } finally {
      db.release()
    }
  },
  async end() {
    await Promise.all([connections.end(), platformConnections.end()])
  },
}
export type Db = { query(sql: string, args?: unknown[]): Promise<pg.QueryResult> }

export class Oops extends Error {
  status: number
  more: object // anything else the page needs to help the person
  constructor(message: string, status = 400, more = {}) {
    super(message)
    this.status = status
    this.more = more
  }
}

export async function tx<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const db = await connect()
    let broken: Error | undefined
    try {
      await db.query('begin')
      const r = await fn(db)
      await db.query('commit')
      return r
    } catch (e: any) {
      await db.query('rollback').catch(x => {
        broken = x
      })
      if ((e.code === '40P01' || e.code === '40001') && attempt < 4) continue
      throw e
    } finally {
      db.release(broken)
    }
  }
}
/** The same for the list of families and what belongs to no family. */
export async function platformTx<T>(work: (db: pg.PoolClient) => Promise<T>) {
  const db = await platform.connect()
  try {
    await db.query('begin')
    const r = await work(db)
    await db.query('commit')
    return r
  } catch (e) {
    await db.query('rollback').catch(() => {})
    throw e
  } finally {
    db.release()
  }
}
export const one = async (db: Db, sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0]
export const all = async (db: Db, sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows
