// The tablet a family shares: everyone's faces, getting in, and the list of tablets parents see.
import { type FastifyInstance, type FastifyRequest } from 'fastify'
import { inFamily, Oops, pool } from '../db.ts'
import { changed } from '../live.ts'
import * as tablets from '../tablets.ts'
import { endSession } from '../users.ts'
import { admin, body, id, input, int, params, str } from './shared.ts'
import { COOKIE, cookieFor, cookieOptions, sessionFrom, TABLET, tabletFrom } from './signin.ts'

const tabletCookie = { ...cookieOptions, maxAge: 400 * 86400 } // as long as browsers allow
const tries = {
  rateLimit: {
    max: 10,
    timeWindow: '1 minute',
    hook: 'preHandler' as const,
    keyGenerator: (request: FastifyRequest) =>
      `${request.routeOptions.url} ${request.ip} ${(request.body as { user?: number } | undefined)?.user}`,
  },
}

export function tabletRoutes(app: FastifyInstance) {
  // Open without signing in, but only a family's own tablet is told anything.
  app.get('/api/tablet', async (request, reply) => {
    const here = await tabletFrom(request)
    if (!here) return { tablet: null }
    reply.setCookie(TABLET, request.cookies[TABLET]!, tabletCookie) // a tablet in use never runs out
    return { tablet: here.name, people: await inFamily(here.family, tablets.faces) }
  })
  app.post(
    '/api/tablet/enter',
    {
      config: tries,
      schema: body({ user: int(), pin: str(4), password: str(200) }, ['pin', 'password']),
    },
    async (request, reply) => {
      const here = await tabletFrom(request)
      if (!here) throw new Oops('This is not a family tablet any more. Load the page again.', 404)
      const { user, ...typed } = input<{ user: number; pin?: string; password?: string }>(request)
      const token = await inFamily(here.family, () => tablets.enter(here.id, user, typed))
      reply.setCookie(COOKIE, cookieFor(here.family, token), cookieOptions)
      return { ok: true }
    },
  )
  app.post('/api/tablet/stay', async request => {
    await tablets.stay((await sessionFrom(request))!.token)
    return { ok: true }
  })
  app.post('/api/tablet/pin', { schema: body({ pin: str(4) }) }, async request => {
    if (!request.tablet) throw new Oops('Do this on the family tablet.', 403)
    await tablets.choosePin(request.user.id, input<{ pin: string }>(request).pin)
    changed(0)
    return { ok: true }
  })

  app.get('/api/admin/tablets', { preHandler: admin }, async request => {
    const list = await tablets.listTablets()
    return list.map(t => ({ ...t, here: t.id === request.tablet }))
  })
  // Turns the device the parent is holding into a family tablet, and signs them out on it.
  app.post(
    '/api/admin/tablets',
    { preHandler: admin, schema: body({ name: str(30) }) },
    async (request, reply) => {
      if (request.tablet) throw new Oops('This is already a family tablet.', 409)
      const token = await tablets.addTablet(input<{ name: string }>(request).name)
      await endSession(pool, (await sessionFrom(request))!.token)
      reply.clearCookie(COOKIE, { path: '/' })
      reply.setCookie(TABLET, cookieFor(request.family, token), tabletCookie)
      return { ok: true }
    },
  )
  app.delete('/api/admin/tablets/:id', { preHandler: admin, schema: params }, async request => {
    await tablets.removeTablet(id(request))
    changed(0)
    return { ok: true }
  })
  app.put(
    '/api/admin/people/:id/tablet',
    {
      preHandler: admin,
      schema: { ...params, ...body({ way: { enum: ['password', 'pin', 'tap'] }, pin: str(4) }, ['pin']) },
    },
    async request => {
      const { way, pin } = input<{ way: tablets.Way; pin?: string }>(request)
      await tablets.setWay(id(request), way, pin)
      changed(0)
      return { ok: true }
    },
  )
}
