// Placing orders, running a market from opening to payout, and personal limits.
import { type FastifyRequest, type FastifyInstance } from 'fastify'
import { one, pool } from '../db.ts'
import { settings } from '../chores.ts'
import { addStarterFor } from '../starter.ts'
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
  app.post('/api/markets/:id/quote', { schema: { ...params, ...body(orderFields) } }, request =>
    quote(pool, { ...market(request), ...input<OrderBody>(request) }),
  )
  app.post(
    '/api/markets/:id/orders',
    {
      schema: {
        ...params,
        ...body({ ...orderFields, wait: { type: 'boolean' }, key: { type: 'string', format: 'uuid' } }),
      },
    },
    async request => {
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
  /** When people can only bet on themselves, nobody else can take the other side, so a starter trader does. */
  const takeOtherSide = async (q: number) => {
    const question = await one(pool, 'select state, about_id from questions where id=$1', [q])
    if (question.state === 'OPEN' && question.about_id && (await settings(pool)).self_only)
      await addStarterFor(q)
  }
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
        },
        ['aboutId', 'maxStake'],
      ),
    },
    async request => {
      const x = input<any>(request)
      const q = await questions.createQuestion(request.user.id, { ...x, closesAt: new Date(x.closesAt) })
      await takeOtherSide(q)
      changed(0, q)
      return { id: q }
    },
  )
  const step = (path: string, schema: object, fn: (request: FastifyRequest) => Promise<unknown>) =>
    app.post(`/api/questions/:id/${path}`, { schema: { ...params, ...schema } }, async request => {
      await fn(request)
      changed(id(request))
      return { ok: true }
    })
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
      if (ok) await takeOtherSide(id(request))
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
