// Signing in, joining and signing out.
import { type FastifyReply, type FastifyRequest, type FastifyInstance } from 'fastify'
import { config } from '../config.ts'
import { inFamily, Oops, pool, type Family } from '../db.ts'
import { parentWith, saveEmail } from '../emails.ts'
import * as families from '../families.ts'
import { signupsOpen } from '../platform.ts'
import * as reset from '../reset.ts'
import { keepShort, tabletOf } from '../tablets.ts'
import * as users from '../users.ts'
import { str, body, input } from './shared.ts'

export const COOKIE = 'session'
export const TABLET = 'tablet' // which family a shared tablet belongs to. It signs nobody in
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.secureCookies,
  maxAge: 14 * 86400,
}

/** With many families the cookie is "<family>.<token>". The token is only ever looked up in that family's own tables. */
export const cookieFor = (family: Family, token: string) =>
  config.manyFamilies ? `${family.id}.${token}` : token
export async function sessionFrom(request: FastifyRequest, name = COOKIE) {
  const cookie = request.cookies[name]
  if (!cookie) return
  if (!config.manyFamilies) return { family: families.HOME, token: cookie }
  const [, id, token] = /^(\d{1,9})\.([\w-]+)$/.exec(cookie) ?? []
  const family = id && (await families.familyById(Number(id)))
  return family ? { family, token } : undefined
}
/** The family tablet this request comes from. Nothing once a parent has removed it. */
export async function tabletFrom(request: FastifyRequest) {
  const cookie = await sessionFrom(request, TABLET)
  const tablet = cookie && (await inFamily(cookie.family, () => tabletOf(cookie.token)))
  return tablet ? { family: cookie!.family, ...tablet } : undefined
}
/** Signs someone in on this device. On a family tablet that lasts only a short while, however they got in. */
async function open(request: FastifyRequest, reply: FastifyReply, family: Family, token: string) {
  const tablet = await tabletFrom(request)
  if (tablet && tablet.family.id === family.id) await inFamily(family, () => keepShort(token, tablet.id))
  reply.setCookie(COOKIE, cookieFor(family, token), cookieOptions)
}

export function signInRoutes(app: FastifyInstance) {
  // Shown before anyone logs in. With many families it says nothing about any of them.
  app.get('/api/name', async () =>
    config.manyFamilies
      ? { name: 'Pitch In', setup: false, many: true, mail: !!config.mail, signups: await signupsOpen() }
      : { name: 'Pitch In', setup: await users.needsSetup(pool), many: false },
  )
  const slow = {
    rateLimit: {
      max: 10,
      timeWindow: '1 minute',
      hook: 'preHandler' as const,
      keyGenerator: (request: FastifyRequest) => {
        const { family, name } = (request.body ?? {}) as Record<string, unknown>
        return `${request.url} ${request.ip} ${families.tidyName(String(family ?? ''))} ${String(name).toLowerCase()}`
      },
    },
  }
  type Typed = { family?: string; name: string; password: string; code?: string; email?: string }
  const creds = { family: str(40, 0), name: str(30), password: str(200) }
  const familyOf = async ({ family }: Typed) =>
    config.manyFamilies ? families.familyByName(family ?? '') : families.HOME
  const guessFamily = async (name: string) =>
    config.manyFamilies ? families.familyOfPerson(name) : families.HOME
  app.post(
    '/api/login',
    { config: slow, schema: body({ ...creds, name: str(200) }, ['family']) },
    async (request, reply) => {
      const typed = input<Typed>(request)
      // No name has an @, so this is a parent's email address, which is in one family only.
      const byEmail = config.manyFamilies && typed.name.includes('@')
      const parent = byEmail ? await parentWith(typed.name) : undefined
      if (byEmail && !parent) return users.loginNowhere(typed.password, users.NO_EMAIL_MATCH)
      const family =
        parent?.family ?? (typed.family?.trim() ? await familyOf(typed) : await guessFamily(typed.name))
      if (!family) return users.loginNowhere(typed.password)
      const token = await inFamily(family, async () =>
        users.startSession(pool, await users.login(parent?.user ?? typed.name, typed.password)),
      )
      await open(request, reply, family, token)
      return { ok: true, family: family.name } // the device remembers it
    },
  )
  app.post(
    '/api/register',
    {
      config: slow,
      schema: body({ ...creds, code: str(100, 0), email: str(200, 0) }, ['code', 'family', 'email']),
    },
    async (request, reply) => {
      const typed = input<Typed>(request)
      const code = typed.code ?? ''
      const family = await familyOf(typed)
      if (!family) throw new Oops(users.WRONG_CODE)
      if (families.stopped(family)) throw new Oops('This family is paused. Ask a parent.', 403)
      const email = config.manyFamilies ? families.tidyEmail(typed.email ?? '') : null
      const mayStart = !config.manyFamilies || (await families.setupCodeOk(family, code))
      const token = await inFamily(family, async () =>
        users.startSession(
          pool,
          await users.register(code, typed.name, typed.password, mayStart, async (user, isAdmin) => {
            if (email) await saveEmail(family, user, email, isAdmin)
          }),
        ),
      )
      await open(request, reply, family, token)
      return { ok: true }
    },
  )
  app.post(
    '/api/forgot',
    { config: slow, schema: body({ family: str(40, 0), name: str(200) }, ['family']) },
    async request => {
      const { family, name } = input<{ family?: string; name: string }>(request)
      reset.forgot(family, name)
      return { ok: true }
    },
  )
  app.post(
    '/api/reset',
    { config: slow, schema: body({ family: str(40), code: str(100), password: str(200) }) },
    async (request, reply) => {
      const typed = input<{ family: string; code: string; password: string }>(request)
      const family = config.manyFamilies ? await families.familyByName(typed.family) : families.HOME
      if (!family) throw new Oops(reset.TOO_OLD)
      const token = await inFamily(family, () => reset.useLink(typed.code, typed.password))
      await open(request, reply, family, token)
      return { ok: true }
    },
  )
  app.post('/api/logout', async (request, reply) => {
    await users.endSession(pool, (await sessionFrom(request))!.token)
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })
}
