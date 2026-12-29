// Tells open browsers which markets changed. Sent after the trade commits and grouped every 200 ms,
// because Postgres makes transactions that send notifications commit one at a time.
import pg from 'pg'
import { config } from './config.ts'
import { pool } from './db.ts'

const pending = new Set<number>()
let timer: NodeJS.Timeout | undefined
export async function flush() {
  clearTimeout(timer); timer = undefined
  const ids = [...pending]; pending.clear()
  if (ids.length) await pool.query(`select pg_notify('changed', $1)`, [ids.join(',')]).catch(e => console.error('notify failed:', e.message))
}
export function changed(...ids: number[]) {
  for (const i of ids) pending.add(i)
  timer ??= setTimeout(flush, 200)
}
export function listen(onChange: (ids: string) => void) {
  let stopped = false, client: pg.Client | undefined
  const connect = async () => {
    if (stopped) return
    client = new pg.Client({ connectionString: config.databaseUrl, keepAlive: true })
    let again = false
    const retry = () => { if (!again && !stopped) { again = true; setTimeout(connect, 1000) } }
    client.on('error', retry); client.on('end', retry)
    client.on('notification', n => onChange(n.payload ?? ''))
    try { await client.connect(); await client.query('listen changed'); onChange('all') } catch { client.end().catch(() => {}); retry() }
  }
  void connect()
  return async () => { stopped = true; await client?.end().catch(() => {}) }
}
