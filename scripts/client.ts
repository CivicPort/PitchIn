import { randomUUID } from 'node:crypto'
export const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:18081'
export const USD = 100_000
/** Set when the copy being tested holds many families. */
const FAMILY = process.env.FAMILY
export class Person {
  cookie = ''
  id = 0
  name: string
  family?: string
  constructor(name: string, family = FAMILY) {
    this.name = name
    this.family = family
  }
  async call(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<any> {
    const r = await fetch(BASE + '/api' + path, {
      method,
      headers: {
        cookie: this.cookie,
        'x-pitchin': '1',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const c = r.headers.getSetCookie()[0]
    if (c) this.cookie = c.split(';')[0]
    const d: any = await r.json()
    if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status })
    return d
  }
  async join(code?: string) {
    await this.call('/register', {
      family: this.family,
      name: this.name,
      password: `test-only-${this.name}`,
      code,
    })
    this.id = (await this.call('/me')).id
    return this
  }
  order(
    market: number,
    act: string,
    side: string,
    px: number,
    qty: number,
    wait = true,
    key: string = randomUUID(),
  ) {
    return this.call(`/markets/${market}/orders`, { act, side, px, qty, wait, key })
  }
  wallet = async () => (await this.call('/me')).wallet as number
}
const run = randomUUID().slice(0, 4)
/** The first admin, whether or not an earlier script already created it. */
export async function setup() {
  const a = new Person('Test Admin')
  const { setup, many } = await a.call('/name')
  if (setup) return a.join() // the first person needs no code
  if (many && process.env.SETUP_CODE) return a.join(process.env.SETUP_CODE)
  await a.call('/login', { family: a.family, name: a.name, password: `test-only-${a.name}` })
  a.id = (await a.call('/me')).id
  return a
}
export const invited = async (admin: Person, name: string, dollars: number) =>
  new Person(`${name} ${run}`, admin.family).join(
    (await admin.call('/admin/invites', { credit: dollars * USD })).code,
  )
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export async function until(what: string, fn: () => Promise<unknown>, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250))
    if (await fn().catch(() => false)) return
  throw new Error(`timed out waiting for: ${what}`)
}
