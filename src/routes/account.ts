// Your settings: what each person changes about themselves.
import { type FastifyInstance, type FastifyRequest } from 'fastify'
import {
  AVATARS,
  changePassword,
  checkOwnPassword,
  COLORS,
  photoOf,
  setAvatar,
  setColor,
  setPhoto,
  setPlays,
} from '../account.ts'
import { config } from '../config.ts'
import { one, Oops, platform } from '../db.ts'
import { emailOf } from '../emails.ts'
import { changed } from '../live.ts'
import { changeOwnEmail } from '../reset.ts'
import { admin, body, id, input, params, str } from './shared.ts'
import { sessionFrom } from './signin.ts'

/** Stops guessing at the password from a phone someone left open. */
export const fewTries = {
  rateLimit: {
    max: 10,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => `${request.routeOptions.url} ${request.cookies.session}`,
  },
}

export function accountRoutes(app: FastifyInstance) {
  app.get('/api/account', async request => {
    if (!config.manyFamilies) return { avatars: AVATARS }
    const email = await emailOf(request.family, request.user.id)
    if (!email && request.user.role !== 'admin') return { avatars: AVATARS }
    const shared = await one(platform, 'select email from families where id=$1', [request.family.id])
    return {
      avatars: AVATARS,
      parent: { email, mail: !!config.mail, shared: request.user.role === 'admin' ? shared.email : null },
    }
  })
  // Asks for the password, so a phone left open is not enough to take the account over.
  app.put(
    '/api/account/email',
    { config: fewTries, schema: body({ email: str(200, 0), password: str(200) }) },
    async request => {
      if (!config.manyFamilies) throw new Oops('Not found.', 404)
      if (request.user.role !== 'admin') throw new Oops('Only parents have an email address here.', 403)
      const { email, password } = input<{ email: string; password: string }>(request)
      await checkOwnPassword(request.user.id, password)
      await changeOwnEmail(request.family, request.user, email)
      return { ok: true }
    },
  )
  app.post(
    '/api/account/password',
    { config: fewTries, schema: body({ old: str(200), password: str(200) }) },
    async request => {
      const { old, password } = input<{ old: string; password: string }>(request)
      await changePassword(request.user.id, (await sessionFrom(request))!.token, old, password)
      return { ok: true }
    },
  )
  app.put('/api/account/avatar', { schema: body({ avatar: { enum: [...AVATARS, ''] } }) }, async request => {
    await setAvatar(request.user.id, input<{ avatar: string }>(request).avatar || null)
    changed(0)
    return { ok: true }
  })
  app.put(
    '/api/account/photo',
    { config: fewTries, bodyLimit: 150_000, schema: body({ jpeg: str(140_000) }) },
    async request => {
      await setPhoto(request.user.id, input<{ jpeg: string }>(request).jpeg)
      changed(0)
      return { ok: true }
    },
  )
  app.put('/api/account/color', { schema: body({ color: { enum: [...COLORS, ''] } }) }, async request => {
    await setColor(request.user.id, input<{ color: string }>(request).color || null)
    return { ok: true }
  })
  app.put(
    '/api/account/plays',
    { preHandler: admin, schema: body({ on: { type: 'boolean' } }) },
    async request => {
      await setPlays(request.user.id, input<{ on: boolean }>(request).on)
      changed(0)
      return { ok: true }
    },
  )
  // The version is only there to make the address new when the picture is.
  app.get('/api/people/:id/photo/:version', { schema: params }, async (request, reply) => {
    const jpeg = await photoOf(id(request))
    if (!jpeg) throw new Oops('Not found.', 404)
    return reply.type('image/jpeg').header('cache-control', 'private, max-age=86400').send(jpeg)
  })
  app.delete('/api/admin/people/:id/photo', { preHandler: admin, schema: params }, async request => {
    await setAvatar(id(request), null)
    changed(0)
    return { ok: true }
  })
}
