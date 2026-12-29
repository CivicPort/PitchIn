// Plays every path through the real app in the cluster, including pods dying mid-use.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { BASE, invited, Person, setup, sleep, until, USD } from './client.ts'
const kube = async (...a: string[]) => (await promisify(execFile)('kubectl', ['--context', 'kind-betlocal', '-n', 'betlocal-test', ...a])).stdout
const ok = (s: string) => console.log('ok  ', s)

const admin = await setup()
const [sam, riley, jordan, casey] = await Promise.all(['Sam', 'Riley', 'Jordan', 'Casey'].map(n => invited(admin, n, 1000)))
const make = async (outcomes: string[] = [], category = 'Sports', seconds = 3600) => {
  const { id } = await sam.call('/questions', { title: `Test ${randomUUID().slice(0, 6)}?`, category, closesAt: new Date(Date.now() + seconds * 1000).toISOString(), outcomes, resolverId: jordan.id, reviewerId: casey.id })
  return { id: id as number, ms: (await sam.call(`/questions/${id}`)).markets.map((m: any) => m.id) as number[] }
}
const state = async (id: number) => (await sam.call(`/questions/${id}`)).state
const balanced = async () => assert.deepEqual((await admin.call('/admin/audit', {})).problems, [])

const nobody = new Person('Nobody')
await assert.rejects(nobody.call('/questions'), { status: 401 }); await assert.rejects(sam.call('/admin'), { status: 403 })
assert.equal((await fetch(BASE + '/api/logout', { method: 'POST', headers: { cookie: sam.cookie } })).status, 403)
await assert.rejects(nobody.call('/login', { name: sam.name, password: 'wrong' }), { status: 401 })
assert.match(await (await fetch(BASE)).text(), /<div id="root">/); ok('signing in, permissions and web page')

const heard: string[] = [], stop = new AbortController()
void (async () => { const r = await fetch(BASE + '/api/stream', { headers: { cookie: riley.cookie }, signal: stop.signal }); const d = new TextDecoder(); for await (const c of r.body as any) heard.push(d.decode(c)) })().catch(() => {})
await until('live connection', async () => heard.join('').includes('data: all') || heard.length > 0)
const a = await make(); await riley.order(a.ms[0], 'buy', 'N', 40, 50)
const q = await sam.call(`/markets/${a.ms[0]}/quote`, { act: 'buy', side: 'Y', px: 99, qty: 50 }), t = await sam.order(a.ms[0], 'buy', 'Y', q.worst, 50, false)
assert.deepEqual([t.filled, t.cost, t.fee], [50, 30 * USD, 0.6 * USD]); assert.equal(q.fee, t.fee)
await until('live update', async () => heard.join('').split('data: ').some(x => x.trim().split(',').includes(String(a.id)))); stop.abort(); ok('trade, fee and live update')
await jordan.call(`/questions/${a.id}/close`, {}); await jordan.call(`/questions/${a.id}/result`, { result: 0 })
await until('payout', async () => await state(a.id) === 'PAID')
assert.equal(await sam.wallet(), 1000 * USD - 30 * USD - 0.6 * USD + 50 * USD); await balanced(); ok('result, quiet window and payout')

const v = await make(['Red', 'Blue'], 'Geopolitics'), before = [await sam.wallet(), await riley.wallet()]
await riley.order(v.ms[1], 'buy', 'N', 20, 10); await sam.order(v.ms[1], 'buy', 'Y', 80, 10)
await jordan.call(`/questions/${v.id}/close`, {}); await jordan.call(`/questions/${v.id}/result`, { result: 1 }); await riley.call(`/questions/${v.id}/challenge`, { reason: 'It was a draw' })
await casey.call(`/questions/${v.id}/rule`, { result: null }); assert.deepEqual([await sam.wallet() - before[0], await riley.wallet() - before[1]], [-3 * USD, 3 * USD]); await balanced(); ok('challenge and void')

const big = await make([], 'Geopolitics'); await riley.order(big.ms[0], 'buy', 'N', 50, 100); await sam.order(big.ms[0], 'buy', 'Y', 50, 100)
await jordan.call(`/questions/${big.id}/close`, {}); await jordan.call(`/questions/${big.id}/result`, { result: 1 }); await until('approval', async () => await state(big.id) === 'APPROVAL')
await assert.rejects(jordan.call(`/questions/${big.id}/approve`, { ok: true }), { status: 403 }); await casey.call(`/questions/${big.id}/approve`, { ok: true }); assert.equal(await state(big.id), 'PAID'); await balanced(); ok('large payout needs the reviewer')

const cash = [await sam.wallet(), await riley.wallet()], min = async (p: Person) => (await p.call('/me')).minutes / USD
await admin.call('/admin/play', { chores: true }, 'PUT'); const ch = await make(); await admin.call('/admin/play', { chores: false }, 'PUT'); assert.equal(await min(sam), 0)
const lists = await sam.call('/chores'), bath = lists.chores.find((c: any) => c.minutes === 30), skip = lists.rewards.find((c: any) => c.minutes === 20)
await assert.rejects(sam.order(ch.ms[0], 'buy', 'Y', 50, 40), { status: 400 })
for (const p of [sam, riley]) await p.call('/chores/done', { choreId: bath.id })
await assert.rejects(riley.call('/admin/chores'), { status: 403 }); await assert.rejects(riley.call('/admin/play', { chores: true }, 'PUT'), { status: 403 })
for (const w of (await admin.call('/admin/chores')).done) { await assert.rejects(riley.call(`/admin/chores/decide/${w.id}`, { ok: true }), { status: 403 }); await admin.call(`/admin/chores/decide/${w.id}`, { ok: true }) }
await riley.order(ch.ms[0], 'buy', 'N', 50, 40); await sam.order(ch.ms[0], 'buy', 'Y', 50, 40)
await jordan.call(`/questions/${ch.id}/close`, {}); await jordan.call(`/questions/${ch.id}/result`, { result: 0 }); await until('chores payout', async () => await state(ch.id) === 'PAID')
assert.deepEqual([await min(sam), await min(riley), (await riley.call(`/questions/${ch.id}`)).lost], [50, 10, 20 * USD])
await assert.rejects(riley.call('/rewards/claim', { rewardId: skip.id }), { status: 409 }); await sam.call('/rewards/claim', { rewardId: skip.id }); assert.equal(await min(sam), 30)
const claim = (await admin.call('/admin/chores')).claims.find((c: any) => c.user_id === sam.id); await admin.call(`/admin/rewards/decide/${claim.id}`, { ok: true })
assert.deepEqual([await sam.wallet(), await riley.wallet(), await min(sam)], [...cash, 30]); await balanced(); ok('chores instead of money: earn minutes, bet them, spend them on a reward')

const short = await make([], 'Weather', 4), w0 = await sam.wallet(); await sam.order(short.ms[0], 'buy', 'Y', 30, 10); assert.equal(await sam.wallet(), w0 - 3 * USD)
await until('closing time', async () => await state(short.id) === 'CLOSED'); assert.equal(await sam.wallet(), w0); ok('closing time returns waiting orders')

const st = await make([], 'Culture'); await admin.call(`/admin/markets/${st.ms[0]}/starter`, { price: 50, budget: 100 * USD })
await until('starter offers', async () => { const m = (await sam.call(`/questions/${st.id}`)).markets[0]; return m.bid === 48 && m.ask === 52 })
await sam.order(st.ms[0], 'buy', 'Y', 52, 10, false); await until('starter moves its price', async () => { const m = (await sam.call(`/questions/${st.id}`)).markets[0]; return m.bid === 50 && m.ask === 54 })
await sam.order(st.ms[0], 'sell', 'Y', 50, 10, false); await balanced(); ok('starter trader')

const live = await make([], 'Sports'), key = randomUUID(); await riley.order(live.ms[0], 'buy', 'N', 45, 20); await sam.order(live.ms[0], 'buy', 'Y', 55, 20, true, key)
const saved = [await sam.wallet(), await riley.wallet()]
await kube('delete', 'pod', 'postgres-0', '--wait=true'); await until('database back', async () => (await sam.wallet()) > 0, 90)
assert.deepEqual([await sam.wallet(), await riley.wallet()], saved)
await sam.order(live.ms[0], 'buy', 'Y', 55, 20, true, key); assert.deepEqual([await sam.wallet(), await riley.wallet()], saved); await balanced(); ok('database pod restart keeps balances, and a repeated order does nothing')

let sent = 0, on = true; const failed: string[] = []
const steady = Promise.all([sam, riley, jordan, casey].map(async p => { while (on) { sent++; try { await p.call('/questions') } catch (e: any) { failed.push(`${e.status ?? e.cause?.code} ${e.message}`) } await sleep(60) } }))
await kube('rollout', 'restart', 'deploy/app'); await kube('rollout', 'status', 'deploy/app', '--timeout=90s'); on = false; await steady
assert.ok(sent > 100, `only ${sent} requests were sent`); assert.deepEqual([...new Set(failed)], [], `${failed.length} of ${sent} requests failed`); ok(`app update with no failed requests out of ${sent}`)
await until('worker', async () => !/0\/1/.test(await kube('get', 'pods', '-l', 'app=worker', '--no-headers'))); await balanced()
console.log('All paths passed.')
process.exit(0)
