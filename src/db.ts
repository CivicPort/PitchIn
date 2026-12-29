import pg from 'pg'
import { config } from './config.ts'

// bigint columns arrive as text. All our values fit in a safe integer; fail loudly if one does not.
pg.types.setTypeParser(20, v => {
  const n = Number(v)
  if (!Number.isSafeInteger(n)) throw new Error(`integer out of range: ${v}`)
  return n
})
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.poolSize })
pool.on('error', e => console.error('database connection lost:', e.message))
export type Db = pg.PoolClient | pg.Pool

export class Oops extends Error {
  status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.connect()
    let broken: Error | undefined
    try {
      await c.query('begin')
      const r = await fn(c)
      await c.query('commit')
      return r
    } catch (e: any) {
      await c.query('rollback').catch(x => { broken = x })
      if ((e.code === '40P01' || e.code === '40001') && attempt < 4) continue
      throw e
    } finally { c.release(broken) }
  }
}
export const one = async (c: Db, sql: string, args: unknown[] = []) => (await c.query(sql, args)).rows[0]
export const all = async (c: Db, sql: string, args: unknown[] = []) => (await c.query(sql, args)).rows
