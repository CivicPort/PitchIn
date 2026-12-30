// Plays every path through the real app, including parts of it restarting mid-use. Runs against the test copy in the cluster,
// or against a simple version when SIMPLE=1 and BASE_URL are set.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { BASE, invited, Person, setup, sleep, until, USD } from './client.ts'
const kube = async (...a: string[]) =>
  (await promisify(execFile)('kubectl', ['--context', 'kind-pitchin', '-n', 'pitchin-test', ...a])).stdout
const simple = process.env.SIMPLE === '1'
const compose = (...a: string[]) =>
  promisify(execFile)('docker-compose', ['--env-file', process.env.ENV_FILE!, ...a])
/** Changes the test copy's database directly, to bring a date closer instead of waiting for it. */
const sql = (query: string) => {
  // With many families, FAMILY_SCHEMA says whose tables to change.
  const psql = [
    'psql',
    '-U',
    'pitchin',
    '-c',
    `set search_path to ${process.env.FAMILY_SCHEMA ?? 'public'}`,
    '-c',
    query,
  ]
  return simple ? compose('exec', '-T', 'postgres', ...psql) : kube('exec', 'postgres-0', '--', ...psql)
}
const ok = (s: string) => console.log('ok  ', s)

const admin = await setup()
// Start from a known state, whatever an earlier run or a person left in the test copy.
await admin.call('/admin/betting', { mode: 'all' }, 'PUT')
await admin.call('/admin/inflation', { on: false }, 'PUT')
await admin.call('/admin/bank', { on: false }, 'PUT')
await admin.call('/admin/play', { chores: false }, 'PUT')
{
  const { jar, todo } = await admin.call('/admin/chores')
  if (jar) await admin.call(`/admin/jars/${jar.id}/cancel`, {})
  for (const t of todo) await admin.call(`/admin/assigned/${t.id}`, undefined, 'DELETE')
}
const [sam, riley, jordan, casey] = await Promise.all(
  ['Sam', 'Riley', 'Jordan', 'Casey'].map(n => invited(admin, n, 1000)),
)
const make = async (outcomes: string[] = [], category = 'Sports', seconds = 3600) => {
  const { id } = await sam.call('/questions', {
    title: `Test ${randomUUID().slice(0, 6)}?`,
    category,
    closesAt: new Date(Date.now() + seconds * 1000).toISOString(),
    outcomes,
    resolverId: jordan.id,
    reviewerId: casey.id,
  })
  if ((await state(id)) === 'ASKED') await admin.call(`/admin/self-bets/${id}`, { ok: true })
  return {
    id: id as number,
    ms: (await sam.call(`/questions/${id}`)).markets.map((m: any) => m.id) as number[],
  }
}
const state = async (id: number) => (await sam.call(`/questions/${id}`)).state
const balanced = async () => assert.deepEqual((await admin.call('/admin/audit', {})).problems, [])

const nobody = new Person('Nobody')
await assert.rejects(nobody.call('/questions'), { status: 401 })
await assert.rejects(sam.call('/admin'), { status: 403 })
assert.equal(
  (await fetch(BASE + '/api/logout', { method: 'POST', headers: { cookie: sam.cookie } })).status,
  403,
)
await assert.rejects(nobody.call('/login', { family: sam.family, name: sam.name, password: 'wrong' }), {
  status: 401,
})
assert.match(await (await fetch(BASE)).text(), /<div id="root">/)
ok('signing in, permissions and web page')

const heard: string[] = []
const stop = new AbortController()
void (async () => {
  const r = await fetch(BASE + '/api/stream', { headers: { cookie: riley.cookie }, signal: stop.signal })
  const d = new TextDecoder()
  for await (const c of r.body as any) heard.push(d.decode(c))
})().catch(() => {})
await until('live connection', async () => heard.join('').includes('data: all') || heard.length > 0)
const a = await make()
await riley.order(a.ms[0], 'buy', 'N', 40, 50)
const q = await sam.call(`/markets/${a.ms[0]}/quote`, { act: 'buy', side: 'Y', px: 99, qty: 50 })
const t = await sam.order(a.ms[0], 'buy', 'Y', q.worst, 50, false)
assert.deepEqual([t.filled, t.cost, t.fee], [50, 30 * USD, 0.6 * USD])
assert.equal(q.fee, t.fee)
await until('live update', async () =>
  heard
    .join('')
    .split('data: ')
    .some(x => x.trim().split(',').includes(String(a.id))),
)
stop.abort()
ok('trade, fee and live update')
await jordan.call(`/questions/${a.id}/close`, {})
await jordan.call(`/questions/${a.id}/result`, { result: 0 })
await until('payout', async () => (await state(a.id)) === 'PAID')
assert.equal(await sam.wallet(), 1000 * USD - 30 * USD - 0.6 * USD + 50 * USD)
await balanced()
ok('result, quiet window and payout')

const v = await make(['Red', 'Blue'], 'Geopolitics')
const before = [await sam.wallet(), await riley.wallet()]
await riley.order(v.ms[1], 'buy', 'N', 20, 10)
await sam.order(v.ms[1], 'buy', 'Y', 80, 10)
await jordan.call(`/questions/${v.id}/close`, {})
await jordan.call(`/questions/${v.id}/result`, { result: 1 })
await riley.call(`/questions/${v.id}/challenge`, { reason: 'It was a draw' })
await casey.call(`/questions/${v.id}/rule`, { result: null })
assert.deepEqual([(await sam.wallet()) - before[0], (await riley.wallet()) - before[1]], [-3 * USD, 3 * USD])
await balanced()
ok('challenge and void')

const big = await make([], 'Geopolitics')
await riley.order(big.ms[0], 'buy', 'N', 50, 100)
await sam.order(big.ms[0], 'buy', 'Y', 50, 100)
await jordan.call(`/questions/${big.id}/close`, {})
await jordan.call(`/questions/${big.id}/result`, { result: 1 })
await until('approval', async () => (await state(big.id)) === 'APPROVAL')
await assert.rejects(jordan.call(`/questions/${big.id}/approve`, { ok: true }), { status: 403 })
await casey.call(`/questions/${big.id}/approve`, { ok: true })
assert.equal(await state(big.id), 'PAID')
await balanced()
ok('large payout needs the reviewer')

const cash = [await sam.wallet(), await riley.wallet()]
const min = async (p: Person) => (await p.call('/me')).minutes / USD
await admin.call('/admin/play', { chores: true }, 'PUT')
const ch = await make()
await admin.call('/admin/play', { chores: false }, 'PUT')
assert.equal(await min(sam), 0)
const lists = await sam.call('/chores')
const bath = lists.chores.find((c: any) => c.minutes === 30)
const skip = lists.rewards.find((c: any) => c.minutes === 20)
await assert.rejects(sam.order(ch.ms[0], 'buy', 'Y', 50, 40), { status: 400 })
await admin.call(`/admin/chores/${bath.id}/per-day`, { times: 1 }, 'PUT')
for (const p of [sam, riley]) await p.call('/chores/done', { choreId: bath.id })
await assert.rejects(sam.call('/chores/done', { choreId: bath.id }), { status: 409 }) // once a day
await admin.call(`/admin/chores/${bath.id}/per-day`, { times: 3 }, 'PUT')
await assert.rejects(riley.call('/admin/chores'), { status: 403 })
await assert.rejects(riley.call('/admin/play', { chores: true }, 'PUT'), { status: 403 })
for (const w of (await admin.call('/admin/chores')).done) {
  await assert.rejects(riley.call(`/admin/chores/decide/${w.id}`, { ok: true }), { status: 403 })
  await admin.call(`/admin/chores/decide/${w.id}`, { ok: true })
}
await riley.order(ch.ms[0], 'buy', 'N', 50, 40)
await sam.order(ch.ms[0], 'buy', 'Y', 50, 40)
await jordan.call(`/questions/${ch.id}/close`, {})
await jordan.call(`/questions/${ch.id}/result`, { result: 0 })
await until('chores payout', async () => (await state(ch.id)) === 'PAID')
assert.deepEqual(
  [await min(sam), await min(riley), (await riley.call(`/questions/${ch.id}`)).lost],
  [50, 10, 20 * USD],
)
await assert.rejects(riley.call('/rewards/claim', { rewardId: skip.id }), { status: 409 })
await sam.call('/rewards/claim', { rewardId: skip.id })
assert.equal(await min(sam), 30)
const claim = (await admin.call('/admin/chores')).claims.find((c: any) => c.user_id === sam.id)
await admin.call(`/admin/rewards/decide/${claim.id}`, { ok: true })
assert.deepEqual([await sam.wallet(), await riley.wallet(), await min(sam)], [...cash, 30])
await balanced()
{
  const mine = async () => (await sam.call('/chores')).claims[0].status
  assert.equal(await mine(), 'given')
  await admin.call(`/admin/rewards/${skip.id}/automatic`, { on: true }, 'PUT')
  assert.equal((await sam.call('/chores')).rewards.find((r: any) => r.id === skip.id).automatic, true)
  await admin.call(`/admin/rewards/${skip.id}/automatic`, { on: false }, 'PUT')
  await assert.rejects(sam.call(`/admin/rewards/${skip.id}/automatic`, { on: true }, 'PUT'), { status: 403 })
}
ok('chores instead of money: earn minutes, bet them, spend them on a reward')
await assert.rejects(sam.call('/admin/jars', { name: 'Pizza night', goal: 30 }), { status: 403 })
await admin.call('/admin/jars', { name: 'Pizza night', goal: 30 })
await assert.rejects(admin.call('/admin/jars', { name: 'Second', goal: 30 }), { status: 409 })
let jar = (await sam.call('/chores?tz=America/Chicago')).jar
await sam.call(`/jars/${jar.id}/minutes`, { minutes: 12 })
await riley.call(`/jars/${jar.id}/minutes`, { minutes: 10 })
assert.deepEqual([await min(sam), await min(riley)], [18, 0])
await assert.rejects(sam.call(`/admin/jars/${jar.id}/cancel`, {}), { status: 403 })
await admin.call(`/admin/jars/${jar.id}/cancel`, {})
assert.deepEqual([await min(sam), await min(riley)], [30, 10])
await admin.call('/admin/jars', { name: 'Beach day', goal: 30 })
jar = (await sam.call('/chores')).jar
await sam.call(`/jars/${jar.id}/minutes`, { minutes: 30 })
assert.equal((await sam.call('/chores')).jar.status, 'full')
await admin.call(`/admin/jars/${jar.id}/enjoy`, {})
const after = await sam.call('/chores?tz=America/Chicago')
assert.deepEqual(
  [after.jar, after.past[0].name, after.streak.now, after.streak.confirmed],
  [null, 'Beach day', 1, 1],
)
await balanced()
ok('family jar and chore streak')

await assert.rejects(sam.call('/admin/family-code'), { status: 403 })
await assert.rejects(sam.call('/admin/family-code', { on: true }, 'PUT'), { status: 403 })
const { code: family } = await admin.call('/admin/family-code', { on: true }, 'PUT')
const helper = new Person(`Helper ${Date.now() % 1e6}`)
await admin.call('/admin/people', { name: helper.name, password: `test-only-${helper.name}`, role: 'admin' })
await helper.call('/login', {
  family: helper.family,
  name: helper.name,
  password: `test-only-${helper.name}`,
})
await helper.call('/admin')
await assert.rejects(new Person('Nobody Yet').join(), { status: 400 })
await assert.rejects(sam.call('/admin/people', { name: 'Sneaky', password: 'x'.repeat(12), role: 'admin' }), {
  status: 403,
})
ok('adding a person, and no second free admin')
const kid = await new Person(`Kid ${Date.now() % 1e6}`).join(family.toLowerCase())
const kidMe = await kid.call('/me')
assert.deepEqual([kidMe.role, kidMe.wallet, kidMe.minutes], ['member', 0, 0])
await admin.call('/admin/family-code', { on: false }, 'PUT')
await assert.rejects(new Person(`Late ${Date.now() % 1e6}`).join(family), { status: 400 })
ok('family code sign-up')

const count = (await admin.call('/admin/chores')).chores.length
const team = [sam.id, riley.id, kidMe.id]
await assert.rejects(sam.call('/admin/assigned', { userId: riley.id, choreId: bath.id }), { status: 403 })
await assert.rejects(sam.call('/admin/assigned/split', { userIds: team }), { status: 403 })
{
  const [pick] = (await admin.call('/admin/chores')).free
  assert.equal((await admin.call('/admin/assigned/split', { userIds: team, choreIds: [pick] })).given, 1)
  assert.ok(!(await admin.call('/admin/chores')).free.includes(pick))
}
assert.equal((await admin.call('/admin/assigned/split', { userIds: team })).given, count - 1)
await assert.rejects(admin.call('/admin/assigned/split', { userIds: team }), { status: 409 })
const given = (await admin.call('/admin/chores')).todo.filter((t: any) => team.includes(t.user_id))
const first = given.find((t: any) => t.user_id === kidMe.id)
assert.equal(given.length, count)
assert.equal((await kid.call('/me')).todo, given.filter((t: any) => t.user_id === kidMe.id).length)
await assert.rejects(sam.call(`/chores/${first.id}/complete`, {}), { status: 409 })
await kid.call(`/chores/${first.id}/complete`, {})
await admin.call(`/admin/chores/decide/${first.id}`, { ok: false })
assert.equal((await kid.call('/chores')).todo.find((t: any) => t.id === first.id).sent_back, true)
await kid.call(`/chores/${first.id}/complete`, {})
await admin.call(`/admin/chores/decide/${first.id}`, { ok: true })
assert.equal(await min(kid), first.minutes)
for (const t of given) if (t.id !== first.id) await admin.call(`/admin/assigned/${t.id}`, undefined, 'DELETE')
await balanced()
await assert.rejects(sam.call('/admin/daily', { on: false, tz: 'UTC', people: [], chores: [] }, 'PUT'), {
  status: 403,
})
const daily = {
  tz: 'UTC',
  people: [riley.id],
  chores: [{ id: bath.id, who: 'some', users: [riley.id], days: [0, 1, 2, 3, 4, 5, 6] }],
}
const others = (await admin.call('/admin/chores')).chores.filter((c: any) => c.id !== bath.id)
const rest = others.map((c: any) => ({ id: c.id, who: 'no' }))
await admin.call('/admin/daily', { ...daily, on: true, chores: [...daily.chores, ...rest] }, 'PUT')
assert.equal((await admin.call('/admin/chores')).daily.on, true)
await admin.call('/admin/daily', { ...daily, on: false }, 'PUT')
for (const t of (await admin.call('/admin/chores')).todo)
  if (t.id !== first.id) await admin.call(`/admin/assigned/${t.id}`, undefined, 'DELETE')
ok('assigned chores, random split and daily chores')

await admin.call('/admin/play', { chores: true }, 'PUT')
await admin.call('/admin/bet-cap', { minutes: 30 }, 'PUT')
const about = (who: number, extra = {}) => ({
  title: 'Will Sam clean the room by Friday?',
  category: 'Sports',
  closesAt: new Date(Date.now() + 36e5).toISOString(),
  outcomes: [],
  resolverId: jordan.id,
  reviewerId: kidMe.id,
  aboutId: who,
  maxStake: 5,
  ...extra,
})
await assert.rejects(riley.call('/questions', about(sam.id)), { status: 403 })
await assert.rejects(sam.call('/questions', about(sam.id, { maxStake: 31 })), { status: 400 })
const { id: pid } = await sam.call('/questions', about(sam.id))
const pm = (await sam.call(`/questions/${pid}`)).markets[0].id
assert.equal(await state(pid), 'ASKED')
await assert.rejects(sam.order(pm, 'buy', 'Y', 50, 1), { status: 409 })
await assert.rejects(sam.call(`/admin/self-bets/${pid}`, { ok: true }), { status: 403 })
await admin.call(`/admin/self-bets/${pid}`, { ok: true })
await sam.call('/chores/done', { choreId: bath.id })
for (const w of (await admin.call('/admin/chores')).done)
  if (w.user_id === sam.id) await admin.call(`/admin/chores/decide/${w.id}`, { ok: true })
await assert.rejects(sam.order(pm, 'buy', 'N', 50, 2), { status: 403 })
await assert.rejects(sam.order(pm, 'buy', 'Y', 50, 11), { status: 400 })
const start = [await min(sam), await min(riley)]
await riley.order(pm, 'buy', 'N', 50, 6)
await sam.order(pm, 'buy', 'Y', 50, 6)
for (const [path, b] of [
  ['/admin/betting', { mode: 'off' }],
  ['/admin/bet-cap', { minutes: 5 }],
] as const)
  await assert.rejects(sam.call(path, b, 'PUT'), { status: 403 })
await riley.order(pm, 'buy', 'N', 20, 5)
await admin.call('/admin/betting', { mode: 'off' }, 'PUT')
assert.equal(await min(riley), start[1] - 3)
await assert.rejects(sam.order(pm, 'buy', 'Y', 50, 1), { status: 409 })
await assert.rejects(sam.call('/questions', about(sam.id)), { status: 409 })
await jordan.call(`/questions/${pid}/close`, {})
await jordan.call(`/questions/${pid}/result`, { result: 0 })
await until('personal payout', async () => (await state(pid)) === 'PAID')
assert.deepEqual([await min(sam), await min(riley)], [start[0] + 3, start[1] - 3])
assert.equal((await riley.call('/results')).net < 0, true)
await admin.call('/admin/betting', { mode: 'self' }, 'PUT')
await assert.rejects(make(), { status: 409 })
{
  const pledge = await admin.call('/questions', {
    title: 'Will Riley read tonight?',
    category: 'Education',
    closesAt: new Date(Date.now() + 3600e3).toISOString(),
    outcomes: [],
    resolverId: jordan.id,
    reviewerId: casey.id,
    aboutId: riley.id,
    maxStake: 5,
  })
  const put = (minutes: number, outcome = 0) => ({ outcome, minutes, key: randomUUID() })
  {
    const { id: secret } = await riley.call('/questions', {
      ...about(riley.id),
      title: 'Will Riley save a surprise?',
      reviewerId: casey.id,
      private: true,
    })
    await admin.call(`/admin/self-bets/${secret}`, { ok: true })
    const m = (await riley.call(`/questions/${secret}`)).markets[0].id
    const listed = async (who: Person) =>
      (await who.call('/questions?search=surprise')).questions.some((q: any) => q.id === secret)
    assert.deepEqual([await listed(riley), await listed(admin), await listed(sam)], [true, true, false])
    const hidden = { status: 404 }
    await assert.rejects(sam.call(`/questions/${secret}`), hidden)
    await assert.rejects(sam.call(`/questions/${secret}/bet`, put(1)), hidden)
    await assert.rejects(sam.call(`/questions/${secret}/challenge`, { reason: 'let me see' }), hidden)
    await assert.rejects(sam.call(`/markets/${m}/quote`, { act: 'buy', side: 'Y', px: 50, qty: 1 }), hidden)
    await assert.rejects(sam.order(m, 'buy', 'Y', 50, 1), hidden)
    ok('a private bet stays out of sight')
  }
  await assert.rejects(sam.call(`/questions/${pledge.id}/bet`, put(1)), { status: 403 })
  await assert.rejects(riley.call(`/questions/${pledge.id}/bet`, put(1, 1)), { status: 403 })
  const had = await min(riley)
  const bucket = async () => (await riley.call('/bets/lost')).total
  const lost = await bucket()
  await riley.call(`/questions/${pledge.id}/bet`, put(2))
  assert.equal(await min(riley), had - 2)
  const mine = await riley.call('/questions', {
    ...about(riley.id),
    title: 'Will Riley practice?',
    reviewerId: casey.id,
  })
  assert.ok((await admin.call('/admin')).selfBets.some((bet: any) => bet.id === mine.id))
  await admin.call(`/admin/self-bets/${mine.id}`, { ok: true })
  await riley.call(`/questions/${mine.id}/bet`, put(1))
  await assert.rejects(sam.call(`/admin/bets/${mine.id}/back`, { minutes: 3 }), { status: 403 })
  await admin.call(`/admin/bets/${mine.id}/back`, { minutes: 3 })
  await assert.rejects(sam.call(`/admin/bets/${mine.id}/limit`, { minutes: 90 }), { status: 403 })
  await admin.call(`/admin/bets/${mine.id}/limit`, { minutes: 90 })
  assert.equal((await riley.call(`/questions/${mine.id}`)).max_stake, 90)
  for (const [q, result] of [
    [pledge.id, 1],
    [mine.id, 0],
  ] as const) {
    await jordan.call(`/questions/${q}/close`, {})
    await jordan.call(`/questions/${q}/result`, { result })
    await until('a bet without another side ends', async () => (await state(q)) === 'PAID')
  }
  assert.equal(await min(riley), had - 1 + 3) // lost 2, won 1, and a parent added 3
  assert.equal(await bucket(), lost + 2 * USD)
  await balanced()
  ok('betting only on yourself, with nobody on the other side, and the lost bucket')
}
await admin.call('/admin/bank', { on: true }, 'PUT')
{
  const before = (await riley.call('/me')).minutes
  await riley.call('/bank/in', { minutes: 1 })
  assert.equal((await riley.call('/bank')).savings.saved, USD)
  assert.equal((await riley.call('/me')).minutes, before - USD)
  await riley.call('/bank/out', { minutes: null })
  await admin.call('/admin/bonds', { on: true }, 'PUT')
  await assert.rejects(riley.call('/admin/fund', { on: true }, 'PUT'), { status: 403 })
  await admin.call('/admin/fund', { on: true }, 'PUT')
  const inFund = async () => (await riley.call('/bank')).fund.funds.find((f: any) => f.id === 'wild')
  await riley.call('/bonds', { months: 1, minutes: 1 })
  await riley.call('/fund/buy', { fund: 'wild', minutes: 1 })
  assert.equal((await inFund()).waiting.length, 1)
  await sql(
    `update bonds set bought_at=bought_at-interval '2 months', ends_at=ends_at-interval '2 months' where status='open'`,
  )
  await sql(`update play_settings set fund_next_at=clock_timestamp()`)
  await until('the worker pays the bond and makes a price', async () => {
    const { bonds } = await riley.call('/bank')
    const fund = await inFund()
    return !bonds.list.length && !fund.waiting.length && fund.worth > 0
  })
  await balanced()
  const fund = await inFund()
  const held = (await riley.call('/me')).minutes
  assert.equal(held, before - USD + 0.06 * USD)
  await admin.call('/admin/bank', { on: false }, 'PUT')
  assert.equal((await riley.call('/me')).minutes, held + fund.worth)
  await assert.rejects(riley.call('/bank/in', { minutes: 1 }), { status: 409 })
  await balanced()
  ok('bank: savings, bonds and the funds, then switched off')
}
{
  const chore = (await sam.call('/chores')).chores[0]
  const ask = { choreId: chore.id, minutes: chore.minutes + 5, reason: 'It takes me longer than it pays.' }
  await sam.call('/raises', ask)
  await assert.rejects(sam.call('/raises', ask), { status: 409 })
  const mine = (await admin.call('/admin/chores')).raises.find((r: any) => r.user_id === sam.id)
  await assert.rejects(sam.call(`/admin/raises/${mine.id}`, { ok: true }), { status: 403 })
  await admin.call(`/admin/raises/${mine.id}`, { ok: true, reply: 'Good point' })
  const now = await sam.call('/chores')
  assert.equal(now.chores.find((c: any) => c.id === chore.id).minutes, chore.minutes + 5)
  assert.deepEqual([now.raises[0].status, now.raises[0].reply], ['approved', 'Good point'])
  ok('asking for a raise')
}
await admin.call('/admin/borrowing', { on: true }, 'PUT')
{
  const borrower = await invited(admin, 'Borrower', 0)
  const name = `Kite ${Date.now() % 1e6}`
  await admin.call('/admin/rewards', { name, minutes: 200 })
  const badge = `Start ${Date.now() % 1e6}`
  await admin.call('/admin/badges', { name: badge, minutes: 150 })
  const { id: badgeId } = (await admin.call('/admin/chores')).badges.find((b: any) => b.name === badge)
  await admin.call(`/admin/badges/${badgeId}/give`, { userId: borrower.id, message: 'Well done!' })
  assert.equal((await borrower.call('/chores')).badges[0].message, 'Well done!')
  const { id: rewardId } = (await borrower.call('/chores')).rewards.find((r: any) => r.name === name)
  await assert.rejects(borrower.call('/admin/borrowing', { on: false }, 'PUT'), { status: 403 })
  await assert.rejects(borrower.call('/loans', { rewardId, minutes: 200, down: 100 }), { status: 400 })
  await borrower.call('/loans', { rewardId, minutes: 200, down: 140 })
  const asked = (await admin.call('/admin/chores')).loans.find((l: any) => l.user_id === borrower.id)
  await assert.rejects(borrower.call(`/admin/loans/${asked.id}`, { ok: true }), { status: 403 })
  assert.equal(await min(borrower), 150) // nothing is taken before a parent says yes
  await admin.call(`/admin/loans/${asked.id}`, { ok: true, reply: 'Have fun' })
  const mine = async () => (await borrower.call('/chores')).loan
  assert.deepEqual([await min(borrower), (await mine()).owed], [10, 60 * USD])
  await sql(`update loans set next_interest_at=clock_timestamp() where id=${asked.id}`)
  await until('the worker adds interest', async () => (await mine()).owed === 66 * USD)
  await borrower.call('/loans/pay', { minutes: 6 })
  assert.deepEqual([await min(borrower), (await mine()).owed], [4, 60 * USD])
  await assert.rejects(borrower.call('/loans/pay', { minutes: null }), { status: 409 })
  await sql(`update loans set due_at=clock_timestamp() where id=${asked.id}`)
  assert.equal((await mine()).overdue, true)
  await until('the worker adds the late fee', async () => (await mine()).owed === 65 * USD)
  await admin.call('/admin/rewards', { name: `${name} tail`, minutes: 1 })
  const tail = (await borrower.call('/chores')).rewards.find((r: any) => r.name === `${name} tail`)
  const claim = () => borrower.call('/rewards/claim', { rewardId: tail.id, minutes: 1 })
  await assert.rejects(claim(), { status: 409 })
  await assert.rejects(borrower.call(`/admin/loans/${asked.id}/reduce`, { minutes: 5 }), { status: 403 })
  await admin.call(`/admin/loans/${asked.id}/reduce`, { minutes: 5 })
  assert.equal((await mine()).owed, 60 * USD)
  await admin.call(`/admin/loans/${asked.id}/forgive`, {})
  await claim()
  assert.equal((await mine()).status, 'forgiven')
  await admin.call('/admin/borrowing', { on: false }, 'PUT')
  await balanced()
  ok('borrowing for a reward')

  await assert.rejects(borrower.call(`/admin/people/${sam.id}/password`, { password: 'test-only-new' }), {
    status: 403,
  })
  await admin.call(`/admin/people/${borrower.id}/password`, { password: 'test-only-new' })
  await assert.rejects(borrower.call('/me'), { status: 401 })
  await borrower.call('/login', { family: borrower.family, name: borrower.name, password: 'test-only-new' })
  assert.equal((await borrower.call('/me')).id, borrower.id)
  ok('a parent gives someone a new password')
}
await admin.call('/admin/inflation', { on: true }, 'PUT')
{
  const costs = async () => (await sam.call('/chores')).rewards.find((r: any) => r.id === skip.id).minutes
  await assert.rejects(sam.call('/admin/inflation', { on: false }, 'PUT'), { status: 403 })
  await admin.call('/admin/inflation-rate', { percent: 10 }, 'PUT')
  await sql(`update play_settings set prices_rise_at=clock_timestamp()`)
  await until('the worker raises prices', async () => (await costs()) === 22)
  await assert.rejects(sam.call('/rewards/claim', { rewardId: skip.id, minutes: 20 }), { status: 409 })
  await assert.rejects(sam.call('/admin/prices-vary', { on: true }, 'PUT'), { status: 403 })
  await admin.call('/admin/prices-vary', { on: true }, 'PUT')
  await sql(`update play_settings set prices_rise_at=clock_timestamp()`)
  const prices = async () => (await sam.call('/chores')).prices
  await until('the worker changes prices again', async () => (await prices()).recent.length === 2)
  const { vary, recent } = await prices()
  assert.ok(vary && recent[1].percent >= -5 && recent[1].percent <= 20)
  await admin.call('/admin/prices-vary', { on: false }, 'PUT')
  await admin.call('/admin/inflation', { on: false }, 'PUT')
  assert.equal(await costs(), 20)
  ok('rising prices')
}
// The app is called Pitch In for everyone. No family can rename it.
await assert.rejects(admin.call('/admin/name', { name: 'Team Home' }, 'PUT'), { status: 404 })
assert.equal((await new Person('Nobody').call('/name')).name, 'Pitch In')
await admin.call('/admin/betting', { mode: 'all' }, 'PUT')
await admin.call('/admin/play', { chores: false }, 'PUT')
await balanced()
ok('bet on yourself, limits, ending betting and one app name')

const short = await make([], 'Weather', 4)
const w0 = await sam.wallet()
await sam.order(short.ms[0], 'buy', 'Y', 30, 10)
assert.equal(await sam.wallet(), w0 - 3 * USD)
await until('closing time', async () => (await state(short.id)) === 'CLOSED')
assert.equal(await sam.wallet(), w0)
ok('closing time returns waiting orders')

const st = await make([], 'Culture')
await admin.call(`/admin/markets/${st.ms[0]}/starter`, { price: 50, budget: 100 * USD })
await until('starter offers', async () => {
  const m = (await sam.call(`/questions/${st.id}`)).markets[0]
  return m.bid === 48 && m.ask === 52
})
await sam.order(st.ms[0], 'buy', 'Y', 52, 10, false)
await until('starter moves its price', async () => {
  const m = (await sam.call(`/questions/${st.id}`)).markets[0]
  return m.bid === 50 && m.ask === 54
})
await sam.order(st.ms[0], 'sell', 'Y', 50, 10, false)
await balanced()
ok('starter trader')

const live = await make([], 'Sports')
const key = randomUUID()
await riley.order(live.ms[0], 'buy', 'N', 45, 20)
await sam.order(live.ms[0], 'buy', 'Y', 55, 20, true, key)
const saved = [await sam.wallet(), await riley.wallet()]
await (simple ? compose('restart', 'postgres') : kube('delete', 'pod', 'postgres-0', '--wait=true'))
await until('database back', async () => (await sam.wallet()) > 0, 90)
assert.deepEqual([await sam.wallet(), await riley.wallet()], saved)
await sam.order(live.ms[0], 'buy', 'Y', 55, 20, true, key)
assert.deepEqual([await sam.wallet(), await riley.wallet()], saved)
await balanced()
ok('database restart keeps balances, and a repeated order does nothing')

// Every page of the ledger together: each line once, newest first, and they add up to what the person has.
{
  const lines: any[] = []
  let page = await sam.call('/ledger')
  for (lines.push(...page.lines); page.more; lines.push(...page.lines)) {
    assert.equal(page.lines.length, 20)
    page = await sam.call(`/ledger?before=${lines.at(-1).id}`)
  }
  assert.ok(lines.length > 20, `only ${lines.length} lines`)
  assert.ok(lines.every((l, i) => !i || l.id < lines[i - 1].id))
  const sum = (chores: boolean) => lines.filter(l => l.chores === chores).reduce((n, l) => n + l.amount, 0)
  const me = await sam.call('/me')
  assert.deepEqual([sum(false), sum(true)], [me.wallet, me.minutes])
  await assert.rejects(sam.call('/ledger?before=x'), { status: 400 })
  ok(`ledger pages, ${lines.length} lines`)
}
if (simple) {
  // one copy of the app, so a restart is a short pause instead of seamless
  await compose('restart', 'app', 'worker')
  await until('app back', async () => (await sam.wallet()) >= 0, 60)
  assert.deepEqual([await sam.wallet(), await riley.wallet()], saved)
  await balanced()
  ok('app restart keeps balances')
  console.log('All paths passed.')
  process.exit(0)
}
let sent = 0
let on = true
const failed: string[] = []
const steady = Promise.all(
  [sam, riley, jordan, casey].map(async p => {
    while (on) {
      sent++
      try {
        await p.call('/questions')
      } catch (e: any) {
        failed.push(`${e.status ?? e.cause?.code} ${e.message}`)
      }
      await sleep(60)
    }
  }),
)
await kube('rollout', 'restart', 'deploy/app')
await kube('rollout', 'status', 'deploy/app', '--timeout=90s')
on = false
await steady
assert.ok(sent > 100, `only ${sent} requests were sent`)
assert.deepEqual([...new Set(failed)], [], `${failed.length} of ${sent} requests failed`)
ok(`app update with no failed requests out of ${sent}`)
await until('worker', async () => !/0\/1/.test(await kube('get', 'pods', '-l', 'app=worker', '--no-headers')))
await balanced()
console.log('All paths passed.')
process.exit(0)
