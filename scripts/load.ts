// Load test: 200 people online, 200 orders a second overall with 50 a second in one market, for 25 seconds.
import { BASE, invited, setup, sleep, USD, type Person } from './client.ts'
const PEOPLE = 200, SECONDS = 25, RATE = Number(process.env.RATE ?? 200), HOT = RATE / 4
const admin = await setup(), staff = [await invited(admin, 'Resolver', 0), await invited(admin, 'Reviewer', 0)], ps: Person[] = []
for (let i = 0; i < PEOPLE; i += 10) ps.push(...await Promise.all(Array.from({ length: 10 }, (_, j) => invited(admin, `Load ${i + j}`, 4999))))
const ms: number[] = []
for (let i = 0; i < 10; i++) { const { id } = await admin.call('/questions', { title: `Load market ${i}`, category: 'Sports', closesAt: new Date(Date.now() + 36e5).toISOString(), outcomes: [], resolverId: staff[0].id, reviewerId: staff[1].id }); ms.push((await admin.call(`/questions/${id}`)).markets[0].id) }
let updates = 0
for (const p of ps) void fetch(BASE + '/api/stream', { headers: { cookie: p.cookie } }).then(async r => { for await (const _ of r.body as any) updates++ }).catch(() => {})
await sleep(1000); console.log(`${PEOPLE} people connected; sending ${RATE} orders a second`)
const times: number[] = [], refused = new Map<string, number>(), work: Promise<void>[] = []; let broken = 0, filled = 0, views = 0
const rnd = (n: number) => Math.floor(Math.random() * n), start = performance.now()
for (let n = 0; n < RATE * SECONDS; n++) {
  const due = start + n * 1000 / RATE, wait = due - performance.now(); if (wait > 1) await sleep(wait)
  const p = ps[rnd(PEOPLE)], m = n % RATE < HOT ? ms[0] : ms[1 + rnd(9)], side = rnd(2) ? 'Y' : 'N'
  work.push(p.order(m, 'buy', side, 44 + rnd(12), 1 + rnd(5)).then(r => { if (r.filled) filled++ }, e => { if (!e.status || e.status >= 500) broken++; refused.set(e.message, (refused.get(e.message) ?? 0) + 1) }).then(() => { times.push(performance.now() - due) }))
  if (n % 4 === 0) { views++; void ps[rnd(PEOPLE)].call('/questions').catch(() => { broken++ }) }
}
const sendFor = (performance.now() - start) / 1000; await Promise.all(work); const all = (performance.now() - start) / 1000
times.sort((a, b) => a - b); const at = (q: number) => Math.round(times[Math.floor(times.length * q)])
console.log({ orders: times.length, traded: filled, broken, refused: Object.fromEntries(refused), sentOver: `${sendFor.toFixed(1)}s`, finishedPerSecond: Math.round(times.length / all), ms: { median: at(.5), p95: at(.95), p99: at(.99), slowest: at(.9999) }, pageViews: views, liveUpdates: updates })
console.log('ledger problems:', (await admin.call('/admin/audit', {})).problems)
process.exit(broken || at(.95) >= 300 ? 1 : 0)
