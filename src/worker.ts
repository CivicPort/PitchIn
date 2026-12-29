import { writeFile } from 'node:fs/promises'
import { pool } from './db.ts'
import { audit } from './ledger.ts'
import { changed, flush } from './live.ts'
import { tick } from './questions.ts'
import { runStarters } from './starter.ts'

let stop = false
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { stop = true })
console.log('worker started')
while (!stop) {
  try {
    changed(...await tick(pool), ...await runStarters())
    // One snapshot for the whole audit, so trades happening meanwhile cannot look like errors.
    const c = await pool.connect()
    try {
      await c.query('begin isolation level repeatable read')
      const due = (await c.query(`select not exists (select 1 from audits where created_at > now()-interval '1 hour') and pg_try_advisory_xact_lock(7218) ok`)).rows[0].ok
      if (due) {
        const problems = await audit(c)
        await c.query('insert into audits (problems) values ($1)', [JSON.stringify(problems)])
        if (problems.length) console.error('LEDGER PROBLEMS', problems); else console.log('ledger check passed')
        await c.query(`delete from sessions where expires_at < now()`)
        await c.query(`delete from requests where created_at < now()-interval '7 days'`)
      }
      await c.query('commit')
    } catch (e) { await c.query('rollback').catch(() => {}); throw e } finally { c.release() }
    await writeFile('/tmp/betlocal-worker', String(Date.now())) // read by the liveness check
  } catch (e) { console.error('worker error:', e) }
  await new Promise(r => setTimeout(r, 1000))
}
await flush()
await pool.end()
