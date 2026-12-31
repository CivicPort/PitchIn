import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import limit from '@fastify/rate-limit'
import files from '@fastify/static'
import Fastify from 'fastify'
import { config } from './config.ts'
import { anyFamily, inFamily, Oops, pool } from './db.ts'
import { stopped } from './families.ts'
import { flush, listen } from './live.ts'
import { accountRoutes } from './routes/account.ts'
import { adminRoutes } from './routes/admin.ts'
import { bankRoutes } from './routes/bank.ts'
import { choreRoutes } from './routes/chores.ts'
import { mayOpenPlatform, platformOnly, platformRoutes, signUpRoute } from './routes/platform.ts'
import { readingRoutes } from './routes/reading.ts'
import { lookAs } from './routes/shared.ts'
import { sessionFrom, signInRoutes, tabletFrom } from './routes/signin.ts'
import { tabletRoutes } from './routes/tablets.ts'
import { tradingRoutes } from './routes/trading.ts'
import * as users from './users.ts'

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'warn' },
  bodyLimit: 20_000,
  forceCloseConnections: true,
  trustProxy: (_address, hop) => hop < config.proxies,
})
app.removeContentTypeParser('text/plain')
await app.register(cookie)
await app.register(limit, {
  max: 1200,
  timeWindow: '1 minute',
  keyGenerator: request => request.cookies.session ?? request.ip,
})

// These need no account. A paused family can still open the second list, which is enough to say that it is paused.
const OPEN = [
  ...['/api/login', '/api/register', '/api/name', '/api/families', '/api/forgot', '/api/reset'],
  ...['/api/tablet', '/api/tablet/enter'],
]
const WHILE_PAUSED = ['/api/me', '/api/logout', '/api/stream', '/api/tablet/stay']
const PHOTO = '/api/people/:id/photo/:version'
app.addHook('onRequest', async (request, reply) => {
  reply
    .header('x-content-type-options', 'nosniff')
    .header('referrer-policy', 'same-origin')
    .header('x-frame-options', 'DENY')
    .header(
      'content-security-policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
    )
  // The route, not the address as typed: /%61pi/me reaches the same route as /api/me.
  const route = request.routeOptions.url
  if (!route?.startsWith('/api/')) return
  reply.header('cache-control', 'no-store')
  // Other sites cannot send this header without permission, so they cannot act for a signed-in person.
  if (request.method !== 'GET' && request.headers['x-pitchin'] !== '1')
    throw new Oops('Request refused.', 403)
  if (route === '/api/platform' || route.startsWith('/api/platform/')) return platformOnly(request)
  if (OPEN.includes(route)) return
  const session = await sessionFrom(request)
  const user = session && (await inFamily(session.family, () => users.sessionUser(pool, session.token)))
  // A family tablet shows everyone's picture before anyone is signed in.
  const tablet = !user && route === PHOTO && (await tabletFrom(request))
  if (tablet) {
    request.family = tablet.family
    return
  }
  if (!user) throw new Oops('Please log in.', 401)
  if (stopped(session.family) && !WHILE_PAUSED.includes(route))
    throw new Oops('This family is paused. Ask a parent.', 403)
  const { tablet: on, ...person } = user
  // A PIN is enough to play, but not to change how someone gets in or looks everywhere else.
  if (on && user.role !== 'admin' && request.method !== 'GET' && route.startsWith('/api/account/'))
    throw new Oops('Change this on your own device, not on the family tablet.', 403)
  request.user = person
  request.tablet = on
  request.family = session.family
  await lookAs(request, kid => inFamily(session.family, () => users.kidUser(pool, kid)))
})
// Every route runs inside the family of the person asking, and only there.
app.addHook('onRoute', route => {
  const answer = route.handler
  route.handler = function (request, reply) {
    return request.family
      ? inFamily(request.family, () => answer.call(this, request, reply))
      : answer.call(this, request, reply)
  }
})
app.setErrorHandler((e: any, request, reply) => {
  if (e instanceof Oops) return reply.code(e.status).send({ ...e.more, error: e.message })
  if (e.validation) return reply.code(400).send({ error: 'Check what you entered and try again.' })
  if (e.statusCode === 429)
    return reply.code(429).send({ error: 'Too many requests. Wait a minute and try again.' })
  if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'Request refused.' })
  request.log.error(e)
  return reply.code(500).send({ error: 'Something went wrong. Nothing was changed.' })
})

signInRoutes(app)
readingRoutes(app)
tradingRoutes(app)
choreRoutes(app)
bankRoutes(app)
adminRoutes(app)
accountRoutes(app)
tabletRoutes(app)
platformRoutes(app)
signUpRoute(app)

// --- live updates and health
const streams = new Map<import('node:http').ServerResponse, number>() // each open page, and its family
const send = (family: number | null, ids: string) => {
  for (const [page, its] of streams) if (family === null || family === its) page.write(`data: ${ids}\n\n`)
}
const stopListening = listen(send)
const beat = setInterval(() => {
  for (const s of streams.keys()) s.write(': still here\n\n')
}, 20_000)
app.get('/api/stream', (request, reply) => {
  reply.hijack()
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  reply.raw.write('retry: 2000\n\n')
  streams.set(reply.raw, request.family.id)
  reply.raw.on('close', () => streams.delete(reply.raw))
})
app.get('/healthz', { config: { rateLimit: false } }, () => ({ ok: true }))
app.get('/readyz', { config: { rateLimit: false } }, async () => {
  await anyFamily.query('select 1')
  return { ok: true }
})

const web = fileURLToPath(new URL('../dist/', import.meta.url))
if (existsSync(web)) {
  // The super admin's page. Everyone else is told there is nothing here.
  const page = await readFile(web + 'platform.html', 'utf8')
  app.get('/platform', async (request, reply) =>
    (await mayOpenPlatform(request))
      ? reply.type('text/html').header('cache-control', 'no-cache').send(page)
      : reply.callNotFound(),
  )
  await app.register(files, {
    root: web,
    allowedPath: path => !path.includes('platform.html'),
    setHeaders: (res, path) => {
      res.header(
        'cache-control',
        path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      )
    },
  })
}

// During an update the page can come from one pod and ask another, on a different version, for its files.
// Load the page again shortly instead of leaving it blank.
app.setNotFoundHandler((request, reply) => {
  if (/^\/assets\/[\w-]+\.js$/.test(request.url))
    return reply
      .header('cache-control', 'no-store')
      .type('text/javascript')
      .send('setTimeout(() => location.reload(), 1500)')
  return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found.' })
})

for (const s of ['SIGTERM', 'SIGINT'] as const)
  process.on(s, async () => {
    clearInterval(beat)
    for (const x of streams.keys()) x.end()
    await app.close()
    await flush()
    await stopListening()
    await pool.end()
    process.exit(0)
  })
await app.listen({ port: config.port, host: '0.0.0.0' })
console.log(`listening on ${config.port}`)
