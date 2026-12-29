import { randomUUID } from 'node:crypto'
export const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:18081'
export const USD = 100_000
export class Person {
  cookie = ''; id = 0; name: string
  constructor(name: string) { this.name = name }
  async call(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<any> {
    const r = await fetch(BASE + '/api' + path, { method, headers: { cookie: this.cookie, 'x-betlocal': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) })
    const c = r.headers.getSetCookie()[0]; if (c) this.cookie = c.split(';')[0]
    const d: any = await r.json()
    if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status })
    return d
  }
  async join(code: string) { await this.call('/register', { name: this.name, password: `test-only-${this.name}`, code }); this.id = (await this.call('/me')).id; return this }
  order(market: number, act: string, side: string, px: number, qty: number, wait = true, key: string = randomUUID()) { return this.call(`/markets/${market}/orders`, { act, side, px, qty, wait, key }) }
  wallet = async () => (await this.call('/me')).wallet as number
}
const run = randomUUID().slice(0, 4)
/** The first admin, whether or not an earlier script already created it. */
export async function setup() {
  const a = new Person('Test Admin')
  await a.join('betlocal-test-only').catch(async e => { if (e.status !== 409) throw e; await a.call('/login', { name: a.name, password: `test-only-${a.name}` }); a.id = (await a.call('/me')).id })
  return a
}
export const invited = async (admin: Person, name: string, dollars: number) => new Person(`${name} ${run}`).join((await admin.call('/admin/invites', { credit: dollars * USD })).code)
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export async function until(what: string, fn: () => Promise<unknown>, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) if (await fn().catch(() => false)) return
  throw new Error(`timed out waiting for: ${what}`)
}
