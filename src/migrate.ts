import { readdir, readFile } from 'node:fs/promises'
import { pool } from './db.ts'

export async function migrate() {
  const c = await pool.connect()
  try {
    await c.query('select pg_advisory_lock(7215)') // several pods may start together
    await c.query('create table if not exists migrations (name text primary key, at timestamptz default now())')
    const dir = new URL('../migrations/', import.meta.url)
    for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
      if ((await c.query('select 1 from migrations where name=$1', [f])).rowCount) continue
      await c.query('begin')
      try {
        await c.query(await readFile(new URL(f, dir), 'utf8'))
        await c.query('insert into migrations (name) values ($1)', [f])
        await c.query('commit')
        console.log('applied', f)
      } catch (e) { await c.query('rollback'); throw e }
    }
  } finally {
    await c.query('select pg_advisory_unlock(7215)').catch(() => {})
    c.release()
  }
}
if (import.meta.main) {
  for (let i = 0; ; i++) {
    try { await migrate(); break } catch (e: any) {
      const waiting = ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', '57P03', '57P01'].includes(e.code) || /Connection terminated/.test(e.message)
      if (!waiting || i > 240) throw e
      if (i % 10 === 0) console.log('waiting for the database')
      await new Promise(r => setTimeout(r, 500))
    }
  }
  await pool.end()
}
