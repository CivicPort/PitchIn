// Placing orders, running a market from opening to payout, and personal limits.
import { type FastifyRequest, type FastifyInstance } from 'fastify'
import { one, Oops, pool } from '../db.ts'
import { backBet, lostBucket, placeBet, sawCheer } from '../bets.ts'
import { changed } from '../live.ts'
import { cancelOrder, place, quote, type Act, type Side } from '../matching.ts'
import * as questions from '../questions.ts'
import * as users from '../users.ts'
import { int, str, body, params, id, input, admin } from './shared.ts'

export function tradingRoutes(app: FastifyInstance) {
  const market = (request: FastifyRequest) => ({ userId: request.user.id, marketId: id(request) })
  const orderFields = {
    act: { enum: ['buy', 'sell'] },
    side: { enum: ['Y', 'N'] },
    px: int(1, 99),
    qty: int(1, 100_000),
  }
  type OrderBody = { act: Act; side: Side; px: number; qty: number }
  const seenMarket = async (request: FastifyRequest) => {
    const found = await one(pool, 'select question_id from markets where id=$1', [id(request)])
    if (!found) throw new Oops('Bet not found.', 404)
    await questions.mustSee(pool, request.user.id, found.question_id)
  }
  app.post('/api/markets/:id/quote', { schema: { ...params, ...body(orderFields) } }, async request => {
    await seenMarket(request)
    return quote(pool, { ...market(request), ...input<OrderBody>(request) })
  })
  app.post(
    '/api/markets/:id/orders',
    {
      schema: {
        ...params,
        ...body({ ...orderFields, wait: { type: 'boolean' }, key: { type: 'string', format: 'uuid' } }),
      },
    },
    async request => {
      await seenMarket(request)
      const p = await place({
        ...market(request),
        ...input<OrderBody & { wait: boolean; key: string }>(request),
      })
      changed(p.questionId)
      return p
    },
  )
  app.delete('/api/orders/:id', { schema: params }, async request => {
    changed((await cancelOrder(request.user.id, id(request))).questionId)
    return { ok: true }
  })

  // --- running a market
  app.post(
    '/api/questions',
    {
      schema: body(
        {
          title: str(160, 5),
          category: str(30),
          closesAt: { type: 'string', format: 'date-time' },
          outcomes: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 100 } },
          resolverId: int(),
          reviewerId: int(),
          aboutId: int(),
          maxStake: int(1, 600),
          private: { type: 'boolean' },
        },
        ['aboutId', 'maxStake', 'private'],
      ),
    },
    async request => {
      const x = input<any>(request)
      const q = await questions.createQuestion(request.user.id, { ...x, closesAt: new Date(x.closesAt) })
      changed(0, q)
      return { id: q }
    },
  )
  const seen = (request: FastifyRequest) => questions.mustSee(pool, request.user.id, id(request))
  const step = (path: string, schema: object, fn: (request: FastifyRequest) => Promise<unknown>) =>
    app.post(`/api/questions/:id/${path}`, { schema: { ...params, ...schema } }, async request => {
      await seen(request)
      await fn(request)
      changed(id(request))
      return { ok: true }
    })
  step(
    'bet',
    body({ outcome: int(0, 7), minutes: int(1, 600), key: { type: 'string', format: 'uuid' } }),
    r => {
      const { outcome, minutes, key } = input<any>(r)
      return placeBet(r.user.id, id(r), outcome, minutes, key)
    },
  )
  app.post(
    '/api/cheers/seen',
    { schema: body({ question: int(), parent: int(), amount: int() }) },
    async request => {
      const { question, parent, amount } = input<any>(request)
      await sawCheer(pool, request.user.id, question, parent, amount)
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/bets/:id/back',
    { preHandler: admin, schema: { ...params, ...body({ minutes: int(1, 600) }) } },
    async request => {
      await backBet(request.user.id, id(request), input<any>(request).minutes)
      changed(id(request))
      return { ok: true }
    },
  )
  app.post(
    '/api/admin/bets/:id/limit',
    { preHandler: admin, schema: { ...params, ...body({ minutes: int(1, 600) }) } },
    async request => {
      await questions.raiseLimit(id(request), request.user.id, input<any>(request).minutes)
      changed(id(request))
      return { ok: true }
    },
  )
  app.get('/api/bets/lost', request => lostBucket(pool, request.user.id))
  step('close', {}, request => questions.closeEarly(id(request), request.user.id))
  step('result', body({ result: int(0, 7) }), request =>
    questions.postResult(id(request), request.user.id, input<any>(request).result),
  )
  step('challenge', body({ reason: str(300) }), request =>
    questions.challenge(id(request), request.user.id, input<any>(request).reason),
  )
  app.post(
    '/api/admin/self-bets/:id',
    { preHandler: admin, schema: { ...params, ...body({ ok: { type: 'boolean' } }) } },
    async request => {
      const { ok } = input<any>(request)
      await questions.decideSelfBet(id(request), request.user.id, ok)
      changed(0, id(request))
      return { ok: true }
    },
  )
  step('approve', body({ ok: { type: 'boolean' } }), request =>
    questions.approve(id(request), request.user.id, input<any>(request).ok),
  )
  step('rule', body({ result: { ...int(0, 7), type: ['integer', 'null'] } }), request =>
    questions.rule(id(request), request.user.id, input<any>(request).result),
  )

  // --- own limits
  app.put('/api/me/limit', { schema: body({ amount: { type: ['integer', 'null'], minimum: 0 } }) }, request =>
    users.setLimit(request.user.id, input<any>(request).amount),
  )
  app.put('/api/me/pause', { schema: body({ days: int(1, 365) }) }, async request => {
    await users.pause(pool, request.user.id, input<any>(request).days)
    return { ok: true }
  })
}
