import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import limit from '@fastify/rate-limit'
import files from '@fastify/static'
import Fastify, { type FastifyRequest } from 'fastify'
import { categories, config } from './config.ts'
import * as C from './chores.ts'
import { all, one, Oops, pool } from './db.ts'
import { audit } from './ledger.ts'
import { changed, flush, listen } from './live.ts'
import { cancelOrder, place, quote, type Act, type Side } from './matching.ts'
import * as Q from './questions.ts'
import { addStarter, MAX_BUDGET } from './starter.ts'
import * as U from './users.ts'

declare module 'fastify' { interface FastifyRequest { user: { id: number; name: string; role: string } } }
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'warn' }, bodyLimit: 20_000, forceCloseConnections: true })
app.removeContentTypeParser('text/plain')
await app.register(cookie)
await app.register(limit, { max: 1200, timeWindow: '1 minute', keyGenerator: r => r.cookies.session ?? r.ip })

const COOKIE = 'session'
const cookieOptions = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure: config.secureCookies, maxAge: 14 * 86400 }
app.addHook('onRequest', async (r, reply) => {
  reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'same-origin').header('x-frame-options', 'DENY')
    .header('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
  if (!r.url.startsWith('/api/')) return
  reply.header('cache-control', 'no-store')
  // Other sites cannot send this header without permission, so they cannot act for a signed-in person.
  if (r.method !== 'GET' && r.headers['x-betlocal'] !== '1') throw new Oops('Request refused.', 403)
  if (['/api/login', '/api/register'].includes(r.url)) return
  const u = r.cookies[COOKIE] && await U.sessionUser(pool, r.cookies[COOKIE])
  if (!u) throw new Oops('Please log in.', 401)
  r.user = u
})
app.setErrorHandler((e: any, r, reply) => {
  if (e instanceof Oops) return reply.code(e.status).send({ error: e.message })
  if (e.validation) return reply.code(400).send({ error: 'Check what you entered and try again.' })
  if (e.statusCode === 429) return reply.code(429).send({ error: 'Too many requests. Wait a minute and try again.' })
  if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'Request refused.' })
  r.log.error(e); return reply.code(500).send({ error: 'Something went wrong. Nothing was changed.' })
})

const int = (minimum = 1, maximum = Number.MAX_SAFE_INTEGER) => ({ type: 'integer', minimum, maximum })
const str = (maxLength: number, minLength = 1) => ({ type: 'string', minLength, maxLength })
const body = (properties: Record<string, object>, optional: string[] = []) => ({ body: { type: 'object', additionalProperties: false, properties, required: Object.keys(properties).filter(k => !optional.includes(k)) } })
const params = { params: { type: 'object', properties: { id: int() }, required: ['id'] } }
const id = (r: FastifyRequest) => (r.params as { id: number }).id
const b = <T,>(r: FastifyRequest) => r.body as T
const admin = async (r: FastifyRequest) => { if (r.user.role !== 'admin') throw new Oops('Only an admin can do this.', 403) }

// --- signing in
const slow = { rateLimit: { max: 10, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: (r: FastifyRequest) => `${r.url} ${r.ip} ${String((r.body as any)?.name).toLowerCase()}` } }
const creds = { name: str(30), password: str(200) }
app.post('/api/login', { config: slow, schema: body(creds) }, async (r, reply) => {
  const { name, password } = b<{ name: string; password: string }>(r)
  reply.setCookie(COOKIE, await U.startSession(pool, await U.login(name, password)), cookieOptions); return { ok: true }
})
app.post('/api/register', { config: slow, schema: body({ ...creds, code: str(100) }) }, async (r, reply) => {
  const x = b<{ name: string; password: string; code: string }>(r)
  reply.setCookie(COOKIE, await U.startSession(pool, await U.register(x.code, x.name, x.password)), cookieOptions); return { ok: true }
})
app.post('/api/logout', async (r, reply) => { await U.endSession(pool, r.cookies[COOKIE]!); reply.clearCookie(COOKIE, { path: '/' }); return { ok: true } })

// --- reading
const MARKETS = `select m.id, m.question_id, m.idx, m.name, m.last_y as last, m.volume, a.balance as escrow, b.bid, b.ask,
    case when b.ask - b.bid <= 10 then round((b.ask + b.bid)/2.0)::int else m.last_y end as chance
  from markets m join accounts a on a.market_id=m.id
  left join lateral (select (select max(y) from orders where market_id=m.id and status='open' and bid) as bid,
                            (select min(y) from orders where market_id=m.id and status='open' and not bid) as ask) b on true`
const NEEDS = `((q.state='CLOSED' and q.resolver_id=$1) or (q.state in ('REVIEW','APPROVAL') and q.reviewer_id=$1)
  or (q.state='POSTED' and exists (select 1 from positions p join markets m on m.id=p.market_id where m.question_id=q.id and p.user_id=$1 and p.yes+p.no>0)))`

app.get('/api/me', async r => {
  const m = await one(pool, `select u.id, u.name, u.role, w.balance wallet, h.balance hold, mw.balance minutes, mh.balance minutes_hold, u.paused_until,
      case when u.next_limit_at<=now() then u.next_daily_limit else u.daily_limit end daily_limit,
      case when u.next_limit_at>now() then u.next_daily_limit end next_daily_limit, case when u.next_limit_at>now() then u.next_limit_at end next_limit_at
    from users u join accounts w on w.user_id=u.id and w.kind='wallet' and not w.chores join accounts h on h.user_id=u.id and h.kind='hold' and not h.chores
      join accounts mw on mw.user_id=u.id and mw.kind='wallet' and mw.chores join accounts mh on mh.user_id=u.id and mh.kind='hold' and mh.chores where u.id=$1`, [r.user.id])
  const s = await one(pool, `select coalesce(sum(v) filter (where not chores),0)::bigint*1000 v, coalesce(sum(v) filter (where chores),0)::bigint*1000 mv from (
    select q.chores, (p.yes+p.yes_held)*coalesce(x.chance,50)+(p.no+p.no_held)*(100-coalesce(x.chance,50)) v
    from positions p join (${MARKETS}) x on x.id=p.market_id join questions q on q.id=x.question_id where p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0) y`, [r.user.id])
  return { ...m, shares: s.v, minutes_shares: s.mv, settings: { chores: await C.choresOn(pool), categories, confirmFrom: config.confirmFrom, approveFrom: config.approveFrom, maxDaily: config.maxDaily, maxAtStake: config.maxAtStake, rebatePercent: config.rebatePercent, maxBudget: MAX_BUDGET, secondAdminFrom: config.secondAdminFrom } }
})
app.get('/api/people', () => U.listUsers(pool))
app.get('/api/questions', { schema: { querystring: { type: 'object', properties: { search: { type: 'string', maxLength: 80 }, filter: { enum: ['all', 'open', 'mine', 'done'] }, before: int() } } } }, async r => {
  const { search = '', filter = 'all', before = null } = r.query as { search?: string; filter?: string; before?: number }
  const cols = `q.id, q.title, q.category, q.state, q.result, q.closes_at, q.chores, ${NEEDS} as needs`
  const match = `strpos(lower(q.title), lower($2)) > 0 and ($3='all' or ($3='open' and q.state='OPEN') or ($3='done' and q.state in ('PAID','VOID'))
    or ($3='mine' and (exists (select 1 from positions p join markets m on m.id=p.market_id where m.question_id=q.id and p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0)
      or exists (select 1 from orders o join markets m on m.id=o.market_id where m.question_id=q.id and o.user_id=$1 and o.status='open')
      or exists (select 1 from settlements s where s.question_id=q.id and s.user_id=$1))))`
  const page = await all(pool, `select ${cols} from questions q where ${match} and ($4::bigint is null or q.id<$4) order by q.id desc limit 31`, [r.user.id, search, filter, before])
  const more = page.length > 30; if (more) page.pop()
  // Things waiting on this person appear on the first page however old they are.
  const urgent = before ? [] : await all(pool, `select ${cols} from questions q where ${match} and ${NEEDS} order by q.id desc limit 30`, [r.user.id, search, filter])
  const qs = [...urgent, ...page.filter(q => !urgent.some(u => u.id === q.id))]
  const ms = await all(pool, `${MARKETS} where m.question_id=any($1) order by m.idx`, [qs.map(q => q.id)])
  return { questions: qs.map(q => ({ ...q, markets: ms.filter(m => m.question_id === q.id) })), next: more ? page.at(-1)!.id : null }
})
app.get('/api/questions/:id', { schema: params }, async r => {
  const q = await one(pool, `select q.*, c.name creator, s.name resolver, v.name reviewer, ${NEEDS} as needs from questions q join users c on c.id=q.creator_id
    join users s on s.id=q.resolver_id join users v on v.id=q.reviewer_id where q.id=$2`, [r.user.id, id(r)])
  if (!q) throw new Oops('Market not found.', 404)
  const ms = await all(pool, `${MARKETS} where m.question_id=$1 order by m.idx`, [q.id]), ids = ms.map(m => m.id)
  const [book, pos, orders, events, points, mine, starters] = await Promise.all([
    all(pool, `select market_id, bid, y, sum(qty-filled)::bigint qty from orders where market_id=any($1) and status='open' group by 1,2,3 order by y`, [ids]),
    all(pool, 'select * from positions where market_id=any($1) and user_id=$2', [ids, r.user.id]),
    all(pool, `select id, market_id, act, side, px, qty-filled as "left" from orders where market_id=any($1) and user_id=$2 and status='open' order by id`, [ids, r.user.id]),
    all(pool, 'select e.id, u.name, e.text, e.created_at from events e left join users u on u.id=e.user_id where question_id=$1 order by e.id', [q.id]),
    // The last trade in each of up to 120 equal slices of the market's life.
    all(pool, `select distinct on (market_id, slot) market_id, y, at from (select t.market_id, t.y, t.created_at at, t.id,
        width_bucket(extract(epoch from t.created_at), extract(epoch from $2::timestamptz), extract(epoch from now())+1, 120) slot
      from trades t where t.market_id=any($1)) x order by market_id, slot, id desc`, [ids, q.created_at]),
    one(pool, 'select paid_in, received from settlements where question_id=$1 and user_id=$2', [q.id, r.user.id]),
    all(pool, 'select s.market_id, s.user_id from starters s where s.market_id=any($1)', [ids]),
  ])
  return { ...q, events, mine: mine ?? null, lost: q.chores && q.state === 'PAID' ? await C.lostIn(pool, r.user.id, q.id) : 0, markets: ms.map(m => ({ ...m, starter: starters.some(s => s.market_id === m.id),
    book: book.filter(x => x.market_id === m.id), position: pos.find(p => p.market_id === m.id) ?? null,
    orders: orders.filter(o => o.market_id === m.id), points: points.filter(p => p.market_id === m.id) })) }
})
app.get('/api/portfolio', async r => ({
  positions: await all(pool, `select p.market_id, p.yes+p.yes_held yes, p.no+p.no_held no, p.yes_cost, p.no_cost, x.chance, x.name, q.id question_id, q.title, q.chores,
      (select count(*) from markets where question_id=q.id) outcomes from positions p join (${MARKETS}) x on x.id=p.market_id join questions q on q.id=x.question_id
    where p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0 order by q.id desc, x.idx`, [r.user.id]),
  orders: await all(pool, `select o.id, o.act, o.side, o.px, o.qty-o.filled as "left", m.name, q.id question_id, q.title, q.chores, (select count(*) from markets where question_id=q.id) outcomes
    from orders o join markets m on m.id=o.market_id join questions q on q.id=m.question_id where o.user_id=$1 and o.status='open' order by o.id desc`, [r.user.id]),
  statement: await all(pool, `select t.id, t.kind, t.created_at, sum(e.amount)::bigint amount, q.title, a.chores from entries e join accounts a on a.id=e.account_id join transfers t on t.id=e.transfer_id
    left join markets m on m.id=t.market_id left join questions q on q.id=m.question_id where a.user_id=$1 and a.kind='wallet' group by t.id, q.title, a.chores order by t.id desc limit 100`, [r.user.id]),
}))

// --- trading
const market = (r: FastifyRequest) => ({ userId: r.user.id, marketId: id(r) })
const orderFields = { act: { enum: ['buy', 'sell'] }, side: { enum: ['Y', 'N'] }, px: int(1, 99), qty: int(1, 100_000) }
type OrderBody = { act: Act; side: Side; px: number; qty: number }
app.post('/api/markets/:id/quote', { schema: { ...params, ...body(orderFields) } }, r => quote(pool, { ...market(r), ...b<OrderBody>(r) }))
app.post('/api/markets/:id/orders', { schema: { ...params, ...body({ ...orderFields, wait: { type: 'boolean' }, key: { type: 'string', format: 'uuid' } }) } }, async r => {
  const p = await place({ ...market(r), ...b<OrderBody & { wait: boolean; key: string }>(r) }); changed(p.questionId); return p
})
app.delete('/api/orders/:id', { schema: params }, async r => { changed((await cancelOrder(r.user.id, id(r))).questionId); return { ok: true } })

// --- running a market
app.post('/api/questions', { schema: body({ title: str(160, 5), category: str(30), closesAt: { type: 'string', format: 'date-time' }, outcomes: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 100 } }, resolverId: int(), reviewerId: int() }) }, async r => {
  const x = b<any>(r), q = await Q.createQuestion(r.user.id, { ...x, closesAt: new Date(x.closesAt) }); changed(q); return { id: q }
})
const step = (path: string, schema: object, fn: (r: FastifyRequest) => Promise<unknown>) =>
  app.post(`/api/questions/:id/${path}`, { schema: { ...params, ...schema } }, async r => { await fn(r); changed(id(r)); return { ok: true } })
step('close', {}, r => Q.closeEarly(id(r), r.user.id))
step('result', body({ result: int(0, 7) }), r => Q.postResult(id(r), r.user.id, b<any>(r).result))
step('challenge', body({ reason: str(300) }), r => Q.challenge(id(r), r.user.id, b<any>(r).reason))
step('approve', body({ ok: { type: 'boolean' } }), r => Q.approve(id(r), r.user.id, b<any>(r).ok))
step('rule', body({ result: { ...int(0, 7), type: ['integer', 'null'] } }), r => Q.rule(id(r), r.user.id, b<any>(r).result))

// --- own limits
app.put('/api/me/limit', { schema: body({ amount: { type: ['integer', 'null'], minimum: 0 } }) }, r => U.setLimit(r.user.id, b<any>(r).amount))
app.put('/api/me/pause', { schema: body({ days: int(1, 365) }) }, async r => { await U.pause(pool, r.user.id, b<any>(r).days); return { ok: true } })

// --- chores. Market 0 does not exist: it only tells open pages to refresh.
app.get('/api/chores', r => C.myChores(pool, r.user.id))
app.post('/api/chores/done', { schema: body({ choreId: int() }) }, async r => { await C.markDone(r.user.id, b<any>(r).choreId); changed(0); return { ok: true } })
app.get('/api/admin/chores', { preHandler: admin }, () => C.adminChores(pool))
app.put('/api/admin/play', { preHandler: admin, schema: body({ chores: { type: 'boolean' } }) }, async r => {
  await C.turnChores(pool, b<any>(r).chores); changed(0); return { ok: true }
})
for (const [list, max] of [['chores', 240], ['rewards', 600]] as const) {
  app.post(`/api/admin/${list}`, { preHandler: admin, schema: body({ name: { ...str(60, 2), pattern: '\\S.*\\S' }, minutes: int(1, max) }) }, async r => { await C.addTo(pool, list, b<any>(r).name.trim(), b<any>(r).minutes); changed(0); return { ok: true } })
  app.delete(`/api/admin/${list}/:id`, { preHandler: admin, schema: params }, async r => { await C.removeFrom(pool, list, id(r)); changed(0); return { ok: true } })
  app.post(`/api/admin/${list}/decide/:id`, { preHandler: admin, schema: { ...params, ...body({ ok: { type: 'boolean' } }) } }, async r => { await (list === 'chores' ? C.decideDone : C.decideClaim)(r.user.id, id(r), b<any>(r).ok); changed(0); return { ok: true } })
}
app.post('/api/rewards/claim', { schema: body({ rewardId: int() }) }, async r => { await C.claimReward(r.user.id, b<any>(r).rewardId); changed(0); return { ok: true } })

// --- admin
app.get('/api/admin', { preHandler: admin }, async () => ({
  people: await all(pool, `select u.id, u.name, u.role, a.balance wallet, b.balance minutes from users u join accounts a on a.user_id=u.id and a.kind='wallet' and not a.chores
    join accounts b on b.user_id=u.id and b.kind='wallet' and b.chores where not is_bot order by lower(u.name)`),
  credits: await all(pool, `select c.id, c.amount, c.requested_by, u.name, a.name asked_by from credits c join users u on u.id=c.user_id join users a on a.id=c.requested_by where c.approved_by is null order by c.id`),
  house: (await one(pool, 'select coalesce(sum(house_fees),0)::bigint fees, coalesce(sum(rebates),0)::bigint rebates, coalesce(sum(volume),0)::bigint volume from markets m join questions q on q.id=m.question_id where not q.chores')),
  byQuestion: await all(pool, `select q.id, q.title, q.category, q.fee_rate, sum(m.volume)::bigint volume, sum(m.house_fees)::bigint fees from questions q join markets m on m.question_id=q.id where not q.chores group by q.id order by fees desc, q.id desc limit 50`),
  audit: await one(pool, 'select problems, created_at from audits order by id desc limit 1') ?? null,
}))
app.post('/api/admin/audit', { preHandler: admin }, async () => {
  const c = await pool.connect()
  try {
    await c.query('begin isolation level repeatable read')
    const problems = await audit(c)
    await c.query('insert into audits (problems) values ($1)', [JSON.stringify(problems)]); await c.query('commit'); return { problems }
  } catch (e) { await c.query('rollback'); throw e } finally { c.release() }
})
app.post('/api/admin/invites', { preHandler: admin, schema: body({ credit: int(0) }) }, async r => ({ code: await U.invite(pool, r.user.id, b<any>(r).credit) }))
app.post('/api/admin/people/:id/role', { preHandler: admin, schema: { ...params, ...body({ role: { enum: ['member', 'admin'] } }) } }, async r => {
  if (id(r) === r.user.id) throw new Oops('Another admin has to change your role.')
  await pool.query('update users set role=$2 where id=$1 and not is_bot', [id(r), b<any>(r).role]); return { ok: true }
})
app.post('/api/admin/credits', { preHandler: admin, schema: body({ userId: int(), amount: int(1, 1e14) }) }, r => U.requestCredit(r.user.id, b<any>(r).userId, b<any>(r).amount))
app.post('/api/admin/credits/:id/approve', { preHandler: admin, schema: params }, async r => { await U.approveCredit(r.user.id, id(r)); return { ok: true } })
app.post('/api/admin/markets/:id/starter', { preHandler: admin, schema: { ...params, ...body({ price: int(5, 95), budget: int() }) } }, async r => {
  changed(await addStarter(r.user.id, id(r), b<any>(r).price, b<any>(r).budget)); return { ok: true }
})

// --- live updates and health
const streams = new Set<import('node:http').ServerResponse>()
const send = (ids: string) => { for (const s of streams) s.write(`data: ${ids}\n\n`) }
const stopListening = listen(send)
const beat = setInterval(() => { for (const s of streams) s.write(': still here\n\n') }, 20_000)
app.get('/api/stream', (r, reply) => {
  reply.hijack()
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
  reply.raw.write('retry: 2000\n\n'); streams.add(reply.raw)
  reply.raw.on('close', () => streams.delete(reply.raw))
})
app.get('/healthz', { config: { rateLimit: false } }, () => ({ ok: true }))
app.get('/readyz', { config: { rateLimit: false } }, async () => { await pool.query('select 1'); return { ok: true } })

const web = fileURLToPath(new URL('../dist/', import.meta.url))
if (existsSync(web)) await app.register(files, { root: web, setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache') } })

// During an update the page can come from one pod and ask another, on a different version, for its files.
// Load the page again shortly instead of leaving it blank.
app.setNotFoundHandler((r, reply) => {
  if (/^\/assets\/[\w-]+\.js$/.test(r.url)) return reply.header('cache-control', 'no-store').type('text/javascript').send('setTimeout(() => location.reload(), 1500)')
  return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found.' })
})

for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, async () => {
  clearInterval(beat); for (const x of streams) x.end()
  await app.close(); await flush(); await stopListening(); await pool.end(); process.exit(0)
})
await app.listen({ port: config.port, host: '0.0.0.0' })
console.log(`listening on ${config.port}`)
