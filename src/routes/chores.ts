// Chores, rewards, the family jar and the betting switch. changed(0) names no market: it only tells open pages to refresh.
import { type FastifyInstance } from 'fastify'
import * as chores from '../chores.ts'
import { dailyPlan, planDaily, type Plan } from '../daily.ts'
import { pool } from '../db.ts'
import * as badges from '../family-badges.ts'
import * as jar from '../jar.ts'
import { changed } from '../live.ts'
import { lastWeek } from '../fund.ts'
import { canPledge, familyLoans, loanTerms, myLoan, waitUntil } from '../loans.ts'
import { currentPrices } from '../prices.ts'
import * as questions from '../questions.ts'
import * as raises from '../raises.ts'
import { int, str, body, params, id, input, admin } from './shared.ts'

export function choreRoutes(app: FastifyInstance) {
  app.get(
    '/api/chores',
    { schema: { querystring: { type: 'object', properties: { tz: { type: 'string', maxLength: 60 } } } } },
    async request => ({
      ...(await chores.myChores(pool, request.user.id, (request.query as { tz?: string }).tz)),
      badges: await badges.myFamilyBadges(pool, request.user.id),
      prices: await currentPrices(pool),
      raises: await raises.myRaises(pool, request.user.id),
      borrowing: {
        ...(await loanTerms(pool)),
        funds: await lastWeek(pool, request.user.id),
        pledges: await canPledge(pool, request.user.id),
        waitUntil: await waitUntil(pool, request.user.id),
      },
      loan: await myLoan(pool, request.user.id),
      ...(await jar.currentJar(pool)),
      streak: await jar.myStreak(pool, request.user.id, (request.query as { tz?: string }).tz ?? 'UTC'),
    }),
  )
  app.post(
    '/api/jars/:id/minutes',
    { schema: { ...params, ...body({ minutes: int(1, 10_000) }) } },
    async request => {
      await jar.putIn(request.user.id, id(request), input<any>(request).minutes)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/jars',
    {
      preHandler: admin,
      schema: body({ name: { ...str(60, 2), pattern: '\\S.*\\S' }, goal: int(10, 10_000) }),
    },
    async request => {
      await jar.startJar(pool, request.user.id, input<any>(request).name.trim(), input<any>(request).goal)
      changed(0)
      return { ok: true }
    },
  )
  app.post('/api/admin/jars/:id/cancel', { preHandler: admin, schema: params }, async request => {
    await jar.cancelJar(id(request))
    changed(0)
    return { ok: true }
  })
  app.post('/api/admin/jars/:id/enjoy', { preHandler: admin, schema: params }, async request => {
    await jar.enjoyJar(id(request))
    changed(0)
    return { ok: true }
  })
  app.post('/api/chores/done', { schema: body({ choreId: int(), tz: str(60) }, ['tz']) }, async request => {
    await chores.markDone(request.user.id, input<any>(request).choreId, input<any>(request).tz)
    changed(0)
    return { ok: true }
  })
  app.get('/api/admin/chores', { preHandler: admin }, async () => ({
    ...(await chores.adminChores(pool)),
    daily: await dailyPlan(pool),
    raises: await raises.waitingRaises(pool),
    loans: await familyLoans(pool),
    badges: await badges.familyBadges(pool),
    badgesGiven: await badges.givenLately(pool),
    ...(await jar.currentJar(pool)),
  }))
  app.put(
    '/api/admin/play',
    { preHandler: admin, schema: body({ chores: { type: 'boolean' } }) },
    async request => {
      await chores.turnChores(pool, input<any>(request).chores)
      changed(0)
      return { ok: true }
    },
  )
  for (const [list, max] of [
    ['chores', 240],
    ['rewards', 600],
  ] as const) {
    app.post(
      `/api/admin/${list}`,
      {
        preHandler: admin,
        schema: body({ name: { ...str(60, 2), pattern: '\\S.*\\S' }, minutes: int(1, max) }),
      },
      async request => {
        await chores.addTo(pool, list, input<any>(request).name.trim(), input<any>(request).minutes)
        changed(0)
        return { ok: true }
      },
    )
    app.delete(`/api/admin/${list}/:id`, { preHandler: admin, schema: params }, async request => {
      await chores.removeFrom(pool, list, id(request))
      changed(0)
      return { ok: true }
    })
    app.post(
      `/api/admin/${list}/decide/:id`,
      { preHandler: admin, schema: { ...params, ...body({ ok: { type: 'boolean' } }) } },
      async request => {
        await (list === 'chores' ? chores.decideDone : chores.decideClaim)(
          request.user.id,
          id(request),
          input<any>(request).ok,
        )
        changed(0)
        return { ok: true }
      },
    )
  }
  app.post('/api/chores/:id/complete', { schema: params }, async request => {
    await chores.completeChore(request.user.id, id(request))
    changed(0)
    return { ok: true }
  })
  app.put(
    '/api/admin/betting',
    { preHandler: admin, schema: body({ mode: { enum: ['all', 'self', 'off'] } }) },
    async request => {
      await chores.setBetting(pool, input<{ mode: chores.Betting }>(request).mode)
      changed(0, ...(await questions.stopBetting(pool)))
      return { ok: true }
    },
  )
  app.put(
    '/api/admin/bet-cap',
    { preHandler: admin, schema: body({ minutes: int(1, 600) }) },
    async request => {
      await chores.setBetCap(pool, input<any>(request).minutes)
      changed(0)
      return { ok: true }
    },
  )
  app.get('/api/results', request => chores.results(pool, request.user.id))
  app.post(
    '/api/admin/assigned',
    { preHandler: admin, schema: body({ userId: int(), choreId: int() }) },
    async request => {
      await chores.assignChore(request.user.id, input<any>(request).userId, input<any>(request).choreId)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/assigned/split',
    {
      preHandler: admin,
      schema: body(
        {
          userIds: { type: 'array', items: int(), minItems: 1, maxItems: 200 },
          choreIds: { type: 'array', items: int(), minItems: 1, maxItems: 500 },
        },
        ['choreIds'],
      ),
    },
    async request => {
      const { userIds, choreIds } = input<any>(request)
      const given = await chores.splitChores(request.user.id, userIds, choreIds)
      changed(0)
      return { given }
    },
  )
  app.put(
    '/api/admin/daily',
    {
      preHandler: admin,
      schema: body({
        on: { type: 'boolean' },
        tz: str(60),
        people: { type: 'array', items: int(), maxItems: 200 },
        chores: {
          type: 'array',
          maxItems: 500,
          items: {
            type: 'object',
            required: ['id', 'who'],
            additionalProperties: false,
            properties: {
              id: int(),
              who: { enum: ['no', 'mix', 'all', 'some'] },
              users: { type: 'array', items: int(), minItems: 1, maxItems: 200 },
              days: { type: 'array', items: int(0, 6), minItems: 1, maxItems: 7, uniqueItems: true },
            },
          },
        },
      }),
    },
    async request => {
      const given = await planDaily(request.user.id, input<Plan>(request))
      changed(0)
      return { given }
    },
  )
  app.delete('/api/admin/assigned/:id', { preHandler: admin, schema: params }, async request => {
    await chores.unassignChore(pool, id(request))
    changed(0)
    return { ok: true }
  })
  app.post(
    '/api/raises',
    { schema: body({ choreId: int(), minutes: int(1, 240), reason: str(300) }) },
    async request => {
      const { choreId, minutes, reason } = input<any>(request)
      await raises.askForRaise(request.user.id, choreId, minutes, reason)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/raises/:id',
    {
      preHandler: admin,
      schema: {
        ...params,
        ...body({ ok: { type: 'boolean' }, reply: { type: 'string', maxLength: 200 } }, ['reply']),
      },
    },
    async request => {
      const { ok, reply } = input<any>(request)
      await raises.decideRaise(request.user.id, id(request), ok, reply)
      changed(0)
      return { ok: true }
    },
  )
  app.put(
    '/api/admin/chores/:id/per-day',
    { preHandler: admin, schema: { ...params, ...body({ times: int(1, 10) }) } },
    async request => {
      await chores.setPerDay(pool, id(request), input<any>(request).times)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/badges',
    {
      preHandler: admin,
      schema: body({ name: str(30, 2), about: str(80, 0), minutes: int(0, 600) }, ['about', 'minutes']),
    },
    async request => {
      const { name, about, minutes } = input<any>(request)
      await badges.makeBadge(pool, name, about ?? '', minutes ?? 0)
      changed(0)
      return { ok: true }
    },
  )
  app.delete('/api/admin/badges/:id', { preHandler: admin, schema: params }, async request => {
    await badges.removeBadge(pool, id(request))
    changed(0)
    return { ok: true }
  })
  app.post(
    '/api/admin/badges/:id/give',
    {
      preHandler: admin,
      schema: { ...params, ...body({ userId: int(), message: str(200, 0) }, ['message']) },
    },
    async request => {
      const { userId, message } = input<any>(request)
      await badges.giveBadge(request.user.id, id(request), userId, message)
      changed(0)
      return { ok: true }
    },
  )
  app.put(
    '/api/admin/rewards/:id/automatic',
    { preHandler: admin, schema: { ...params, ...body({ on: { type: 'boolean' } }) } },
    async request => {
      await chores.setAutomatic(pool, id(request), input<any>(request).on)
      changed(0)
      return { ok: true }
    },
  )
  app.post(
    '/api/rewards/claim',
    { schema: body({ rewardId: int(), minutes: int() }, ['minutes']) },
    async request => {
      const { rewardId, minutes } = input<any>(request)
      await chores.claimReward(request.user.id, rewardId, minutes)
      changed(0)
      return { ok: true }
    },
  )
}
