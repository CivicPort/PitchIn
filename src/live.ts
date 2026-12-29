// Tells open browsers which markets changed. Sent after the trade commits and grouped every 200 ms,
// because Postgres makes transactions that send notifications commit one at a time.
import pg from 'pg'
import { config } from './config.ts'
import { anyFamily, familyId } from './db.ts'

const pending = new Map<number, Set<number>>() // by family, because ids repeat between families
let timer: NodeJS.Timeout | undefined
export async function flush() {
  clearTimeout(timer)
  timer = undefined
  const messages = [...pending].map(([family, ids]) => (family ? `${family}:` : '') + [...ids].join(','))
  pending.clear()
  for (const message of messages)
    await anyFamily
      .query(`select pg_notify('changed', $1)`, [message])
      .catch(e => console.error('notify failed:', e.message))
}
export function changed(...ids: number[]) {
  if (!ids.length) return
  const family = familyId()
  const waiting = pending.get(family) ?? new Set<number>()
  pending.set(family, waiting)
  for (const i of ids) waiting.add(i)
  timer ??= setTimeout(flush, 200)
}
/** Family is null when messages may have been missed, so every page has to look again. */
export function listen(onChange: (family: number | null, ids: string) => void) {
  let stopped = false
  let client: pg.Client | undefined
  const connect = async () => {
    if (stopped) return
    client = new pg.Client({ connectionString: config.databaseUrl, keepAlive: true })
    let again = false
    const retry = () => {
      if (!again && !stopped) {
        again = true
        setTimeout(connect, 1000)
      }
    }
    client.on('error', retry)
    client.on('end', retry)
    client.on('notification', n => {
      const [, family, ids] = /^(?:(\d+):)?(.*)$/.exec(n.payload ?? '')!
      onChange(Number(family ?? 0), ids)
    })
    try {
      await client.connect()
      await client.query('listen changed')
      onChange(null, 'all')
    } catch {
      client.end().catch(() => {})
      retry()
    }
  }
  void connect()
  return async () => {
    stopped = true
    await client?.end().catch(() => {})
  }
}
