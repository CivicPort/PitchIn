// The House page: people, invites, cash, starter traders and the ledger check.
import { device, leave } from '../device.ts'
import { type FastifyInstance } from 'fastify'
import { config } from '../config.ts'
import { all, one, Oops, pool } from '../db.ts'
import { audit, ledgerPage } from '../ledger.ts'
import * as kids from '../kids.ts'
import { changed } from '../live.ts'
import { setPassword } from '../reset.ts'
import { addStarter } from '../starter.ts'
import * as users from '../users.ts'
import { int, str, body, params, id, input, admin } from './shared.ts'

export function adminRoutes(app: FastifyInstance) {
  app.get('/api/admin', { preHandler: admin }, async () => ({
    people: await all(
      pool,
      `select u.id, u.name, u.role, u.avatar, u.tablet_way, ${users.PLAYS} plays, a.balance wallet, b.balance minutes from users u
        join accounts a on a.user_id=u.id and a.kind='wallet' and not a.chores
        join accounts b on b.user_id=u.id and b.kind='wallet' and b.chores where not is_bot
          order by lower(u.name)`,
    ),
    credits: await all(
      pool,
      `select c.id, c.amount, c.requested_by, u.name, a.name asked_by from credits c
        join users u on u.id=c.user_id join users a on a.id=c.requested_by where c.approved_by is null
        order by c.id`,
    ),
    selfBets: await all(
      pool,
      `select q.id, q.title, q.max_stake, q.closes_at, q.about_id, q.private, u.name about, c.name creator, r.name resolver
        from questions q join users c on c.id=q.creator_id left join users u on u.id=q.about_id join users r on r.id=q.resolver_id
        where q.state='ASKED' order by q.id`,
    ),
    house: await one(
      pool,
      `select coalesce(sum(house_fees),0)::bigint fees, coalesce(sum(rebates),0)::bigint rebates,
        coalesce(sum(volume),0)::bigint volume from markets m join questions q on q.id=m.question_id
        where not q.chores`,
    ),
    byQuestion: await all(
      pool,
      `select q.id, q.title, q.category, q.fee_rate, sum(m.volume)::bigint volume,
        sum(m.house_fees)::bigint fees from questions q join markets m on m.question_id=q.id where not q.chores
        group by q.id order by fees desc, q.id desc limit 50`,
    ),
    audit: (await one(pool, 'select problems, created_at from audits order by id desc limit 1')) ?? null,
  }))
  app.get('/api/admin/device', { preHandler: admin }, async () => device())
  app.put(
    '/api/admin/device',
    {
      preHandler: admin,
      schema: body({ automatic: { type: 'boolean' }, beta: { type: 'boolean' }, now: { const: true } }, [
        'automatic',
        'beta',
        'now',
      ]),
    },
    async request => {
      if (!config.deviceDir) throw new Oops('This is not a device.', 404)
      const { automatic, beta, now } = input<{ automatic?: boolean; beta?: boolean; now?: true }>(request)
      if (automatic !== undefined) await leave('off', !automatic)
      if (beta !== undefined) await leave('beta', beta)
      if (now) await leave('now', true)
      return { ok: true }
    },
  )
  const timed = { type: 'object', properties: { tz: str(60), before: int() } }
  app.get('/api/admin/kids', { preHandler: admin, schema: { querystring: timed } }, request =>
    kids.allKids(pool, (request.query as { tz?: string }).tz ?? 'UTC'),
  )
  app.get('/api/admin/kids/:id', { preHandler: admin, schema: { ...params, querystring: timed } }, request =>
    kids.oneKid(pool, id(request), (request.query as { tz?: string }).tz ?? 'UTC'),
  )
  app.get(
    '/api/admin/kids/:id/ledger',
    { preHandler: admin, schema: { ...params, querystring: timed } },
    async request => {
      await kids.findKid(pool, id(request))
      return ledgerPage(pool, id(request), (request.query as { before?: number }).before)
    },
  )
  app.post('/api/admin/audit', { preHandler: admin }, async () => {
    const db = await pool.connect()
    try {
      await db.query('begin isolation level repeatable read')
      const problems = await audit(db)
      await db.query('insert into audits (problems) values ($1)', [JSON.stringify(problems)])
      await db.query('commit')
      return { problems }
    } catch (e) {
      await db.query('rollback')
      throw e
    } finally {
      db.release()
    }
  })
  app.get('/api/admin/family-code', { preHandler: admin }, async request => ({
    code: await users.familyCode(pool),
    family: config.manyFamilies ? request.family.name : null, // for the link that fills it in
  }))
  app.put(
    '/api/admin/family-code',
    { preHandler: admin, schema: body({ on: { type: 'boolean' } }) },
    async request => ({ code: await users.setFamilyCode(pool, input<any>(request).on) }),
  )
  app.post('/api/admin/invites', { preHandler: admin, schema: body({ credit: int(0) }) }, async request => ({
    code: await users.invite(pool, request.user.id, input<any>(request).credit),
  }))
  app.post(
    '/api/admin/people',
    {
      preHandler: admin,
      schema: body({ name: str(30), password: str(200), role: { enum: ['member', 'admin'] } }),
    },
    async request => {
      const person = input<{ name: string; password: string; role: string }>(request)
      return { id: await users.addPerson(person.name, person.password, person.role) }
    },
  )
  app.post(
    '/api/admin/people/:id/role',
    { preHandler: admin, schema: { ...params, ...body({ role: { enum: ['member', 'admin'] } }) } },
    async request => {
      if (id(request) === request.user.id) throw new Oops('Another admin has to change your role.')
      // Someone who becomes an admin was playing until now, and keeps what they had in sight.
      await pool.query(
        `update users set role=$2, i_play=(role='member' or i_play) where id=$1 and not is_bot`,
        [id(request), input<any>(request).role],
      )
      // They may have come in with a PIN, which is not enough for a parent.
      await pool.query('delete from sessions where user_id=$1 and tablet_id is not null', [id(request)])
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/people/:id/password',
    { preHandler: admin, schema: { ...params, ...body({ password: str(200) }) } },
    async request => {
      await setPassword(id(request), input<any>(request).password)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/people/:id/minutes',
    { preHandler: admin, schema: { ...params, ...body({ minutes: int(-1000, 1000), reason: str(60) }) } },
    async request => {
      const { minutes, reason } = input<{ minutes: number; reason: string }>(request)
      await users.adjustMinutes(request.user.id, id(request), minutes, reason)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/credits',
    { preHandler: admin, schema: body({ userId: int(), amount: int(1, 1e14) }) },
    request => users.requestCredit(request.user.id, input<any>(request).userId, input<any>(request).amount),
  )
  app.post('/api/admin/credits/:id/approve', { preHandler: admin, schema: params }, async request => {
    await users.approveCredit(request.user.id, id(request))
    return { ok: true }
  })
  app.post(
    '/api/admin/markets/:id/starter',
    { preHandler: admin, schema: { ...params, ...body({ price: int(5, 95), budget: int() }) } },
    async request => {
      changed(
        await addStarter(request.user.id, id(request), input<any>(request).price, input<any>(request).budget),
      )
      return { ok: true }
    },
  )
}
