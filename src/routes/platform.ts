// The super admin's routes. To anyone else, and in the home version, none of them exist.
import { type FastifyInstance, type FastifyRequest } from 'fastify'
import { config } from '../config.ts'
import { inFamily, Oops, pool } from '../db.ts'
import { parentWith, saveEmail, TAKEN } from '../emails.ts'
import * as families from '../families.ts'
import * as platform from '../platform.ts'
import * as users from '../users.ts'
import { COOKIE, cookieFor, cookieOptions, sessionFrom } from './signin.ts'
import { body, id, input, int, params, str } from './shared.ts'

const OWN_COOKIE = 'platform'
const ownOptions = { ...cookieOptions, maxAge: 12 * 3600 }
const admins = new WeakMap<FastifyRequest, string>()
const admin = (request: FastifyRequest) => admins.get(request)!

/** Family accounts are told there is nothing here. Someone who is not signed in at all may see the sign-in page. */
export async function mayOpenPlatform(request: FastifyRequest) {
  if (!config.manyFamilies) return false
  if (await platform.sessionAdmin(request.cookies[OWN_COOKIE])) return true
  const session = await sessionFrom(request)
  return !(session && (await inFamily(session.family, () => users.sessionUser(pool, session.token))))
}
const OPEN = ['/api/platform/login', '/api/platform/start']
/** Runs before every route here. See the first hook in server.ts. */
export async function platformOnly(request: FastifyRequest) {
  const name = config.manyFamilies && (await platform.sessionAdmin(request.cookies[OWN_COOKIE]))
  if (name) admins.set(request, name)
  else if (!OPEN.includes(request.routeOptions.url!) || !(await mayOpenPlatform(request)))
    throw new Oops('Not found.', 404)
}

export function platformRoutes(app: FastifyInstance) {
  const slow = {
    rateLimit: {
      max: 10,
      timeWindow: '1 minute',
      keyGenerator: (request: FastifyRequest) => `${request.url} ${request.ip}`,
    },
  }
  app.post(
    '/api/platform/login',
    { config: slow, schema: body({ name: str(40), password: str(200) }) },
    async (request, reply) => {
      const { name, password } = input<any>(request)
      reply.setCookie(OWN_COOKIE, await platform.login(name, password), ownOptions)
      return { ok: true }
    },
  )
  app.post(
    '/api/platform/start',
    { config: slow, schema: body({ name: str(40), code: str(100), password: str(200) }) },
    async (request, reply) => {
      const { name, code, password } = input<any>(request)
      reply.setCookie(OWN_COOKIE, await platform.choosePassword(name, code, password), ownOptions)
      return { ok: true }
    },
  )
  app.post('/api/platform/logout', async (request, reply) => {
    await platform.endSession(request.cookies[OWN_COOKIE]!)
    reply.clearCookie(OWN_COOKIE, { path: '/' })
    return { ok: true }
  })
  app.get('/api/platform', async request => ({ admin: admin(request), ...(await platform.overview()) }))
  app.get('/api/platform/users', () => platform.parents())
  for (const [what, act] of [
    ['sign-out', platform.signOutParent],
    ['reset', platform.sendReset],
  ] as const)
    app.post(
      `/api/platform/families/:id/users/:user/${what}`,
      {
        schema: {
          params: { type: 'object', properties: { id: int(), user: int() }, required: ['id', 'user'] },
        },
      },
      async request => {
        const { user } = request.params as { user: number }
        await act(admin(request), id(request), user)
        return { ok: true }
      },
    )
  app.put(
    '/api/platform/families/:id/email',
    { schema: { ...params, ...body({ email: str(200, 0) }) } },
    async request => {
      await platform.changeEmail(admin(request), id(request), input<any>(request).email)
      return { ok: true }
    },
  )
  app.post('/api/platform/test-email', { config: slow, schema: body({ to: str(200) }) }, async request => {
    await platform.testMail(admin(request), input<any>(request).to)
    return { ok: true }
  })
  app.put('/api/platform/signups', { schema: body({ on: { type: 'boolean' } }) }, async request => {
    await platform.setSignups(admin(request), input<any>(request).on)
    return { ok: true }
  })
  app.put('/api/platform/contact', { schema: body({ email: str(200, 0) }) }, async request => {
    await platform.setContact(admin(request), input<any>(request).email)
    return { ok: true }
  })
  app.put(
    '/api/platform/market-key',
    { schema: body({ key: { type: 'string', pattern: '^([A-Za-z0-9]{8,64})?$' } }) },
    async request => {
      await platform.setMarketKey(admin(request), input<any>(request).key)
      return { ok: true }
    },
  )
  app.post(
    '/api/platform/families',
    { schema: body({ name: str(40), email: str(200, 0) }, ['email']) },
    request => platform.add(admin(request), input<any>(request).name, input<any>(request).email),
  )
  app.put(
    '/api/platform/families/:id',
    {
      schema: {
        ...params,
        ...body(
          {
            status: { enum: platform.STATUSES },
            note: str(200, 0),
            trialEnds: { type: ['string', 'null'], format: 'date-time' },
          },
          ['trialEnds'],
        ),
      },
    },
    async request => {
      const { status, note, trialEnds } = input<any>(request)
      await platform.change(admin(request), id(request), status, note, trialEnds)
      return { ok: true }
    },
  )
  app.post('/api/platform/families/:id/code', { schema: params }, request =>
    platform.setupCode(admin(request), id(request)),
  )
  app.post(
    '/api/platform/families/:id/delete',
    { schema: { ...params, ...body({ name: str(40) }) } },
    async request => {
      await platform.remove(admin(request), id(request), input<any>(request).name)
      return { ok: true }
    },
  )
  app.post('/api/platform/families/:id/restore', { schema: params }, async request => {
    await platform.restore(admin(request), id(request))
    return { ok: true }
  })
}

/** A parent starts a new family and becomes its admin. Open only while the super admin allows it. */
export function signUpRoute(app: FastifyInstance) {
  app.post(
    '/api/families',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 hour',
          keyGenerator: (request: FastifyRequest) => `${request.url} ${request.ip}`,
        },
      },
      schema: body({ family: str(40), email: str(200), name: str(30), password: str(200) }),
    },
    async (request, reply) => {
      if (!config.manyFamilies || !(await platform.signupsOpen())) throw new Oops('Not found.', 404)
      const typed = input<{ family: string; email: string; name: string; password: string }>(request)
      await users.newLogin(typed.name, typed.password) // say what is wrong before making anything
      if (!typed.family.trim()) throw new Oops('Enter your last name.')
      if (!typed.email.trim()) throw new Oops('Enter your email address.')
      const email = families.tidyEmail(typed.email)!
      if (await parentWith(email)) throw new Oops(TAKEN, 409)
      const { name, code } = await platform.add('A parent', typed.family, email, true)
      try {
        const family = (await families.familyByName(name))!
        const token = await inFamily(family, async () =>
          users.startSession(
            pool,
            await users.register(code, typed.name, typed.password, true, user =>
              saveEmail(family, user, email, true),
            ),
          ),
        )
        reply.setCookie(COOKIE, cookieFor(family, token), cookieOptions)
      } catch (e) {
        await platform.undoAdd(name)
        throw e
      }
      return { ok: true, family: name } // made from their last name, so the page shows it
    },
  )
}
