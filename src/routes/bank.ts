// The Bank: savings, bonds and the funds, and borrowing for a reward. changed(0) names no market: it only tells open pages to refresh.
import { type FastifyInstance, type FastifyRequest } from 'fastify'
import * as bank from '../bank.ts'
import * as bonds from '../bonds.ts'
import { pool } from '../db.ts'
import * as fund from '../fund.ts'
import { changed } from '../live.ts'
import * as loans from '../loans.ts'
import * as prices from '../prices.ts'
import { admin, body, id, input, int, params, str } from './shared.ts'

const minutes = int(1, 100_000)
const minutesOrAll = { ...minutes, type: ['integer', 'null'] } // null means everything
const whichFund = { enum: fund.fundIds }
const onOff = { on: { type: 'boolean' } }

export function bankRoutes(app: FastifyInstance) {
  const add = (
    method: 'POST' | 'PUT' | 'DELETE',
    url: string,
    schema: object,
    run: (request: FastifyRequest) => Promise<unknown>,
  ) =>
    app.route({
      method,
      url,
      schema,
      preHandler: url.startsWith('/api/admin/') ? admin : [],
      handler: async request => {
        await run(request)
        changed(0)
        return { ok: true }
      },
    })
  const me = (request: FastifyRequest) => request.user.id

  app.get('/api/bank', async request => ({
    savings: await bank.myBank(pool, me(request)),
    bonds: await bonds.myBonds(pool, me(request)),
    fund: await fund.myFund(pool, me(request)),
    prices: await prices.currentPrices(pool),
    borrowing: await loans.loanTerms(pool),
  }))
  add('POST', '/api/bank/in', body({ minutes }), r => bank.putInBank(me(r), input<any>(r).minutes))
  add('POST', '/api/bank/out', body({ minutes: minutesOrAll }), r =>
    bank.takeFromBank(me(r), input<any>(r).minutes),
  )
  add('POST', '/api/bonds', body({ months: { enum: [1, 3, 6] }, minutes }), r =>
    bonds.buyBond(me(r), input<any>(r).months, input<any>(r).minutes),
  )
  add('POST', '/api/bonds/:id/cash-in', params, r => bonds.cashInBond(me(r), id(r)))
  add('POST', '/api/fund/buy', body({ fund: whichFund, minutes }), r =>
    fund.buyFund(me(r), input<any>(r).fund, input<any>(r).minutes),
  )
  add('POST', '/api/fund/sell', body({ fund: whichFund, minutes: minutesOrAll }), r =>
    fund.sellFund(me(r), input<any>(r).fund, input<any>(r).minutes),
  )
  add('POST', '/api/fund/orders/:id/cancel', params, r => fund.cancelFundOrder(me(r), id(r)))

  const asked = {
    ...{ rewardId: int(), minutes: int(1, 100_000), down: int(0, 100_000) },
    pledges: {
      type: 'array',
      maxItems: 24,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { kind: { enum: loans.pledges }, bond: int() },
        required: ['kind'],
      },
    },
  }
  add('POST', '/api/loans', body(asked, ['pledges']), r => {
    const { rewardId, minutes, down, pledges } = input<any>(r)
    return loans.askForLoan(me(r), rewardId, minutes, down, pledges)
  })
  add('DELETE', '/api/loans', {}, r => loans.takeBackRequest(pool, me(r)))
  add('POST', '/api/loans/pay', body({ minutes: minutesOrAll }), r =>
    loans.payLoan(me(r), input<any>(r).minutes),
  )

  // --- for admins
  add('PUT', '/api/admin/loan-collateral', body(onOff), r => loans.allowCollateral(pool, input<any>(r).on))
  add('PUT', '/api/admin/loan-cover', body({ savings: int(100, 300), shares: int(100, 300) }), r =>
    loans.setCover(pool, input<any>(r).savings, input<any>(r).shares),
  )
  add('PUT', '/api/admin/loan-limit', body(onOff), r => loans.limitInterest(pool, input<any>(r).on))
  add('PUT', '/api/admin/borrowing', body(onOff), r => loans.turnBorrowing(input<any>(r).on))
  add(
    'PUT',
    '/api/admin/loan-terms',
    body({
      down: int(5, 90),
      interest: int(1, 25),
      most: int(5, 600),
      weeks: int(1, 12),
      late: int(0, 60),
      wait: int(0, 52),
    }),
    r =>
      loans.setLoanTerms(
        pool,
        input<any>(r).down,
        input<any>(r).interest,
        input<any>(r).most,
        input<any>(r).weeks,
        input<any>(r).late,
        input<any>(r).wait,
      ),
  )
  add(
    'POST',
    '/api/admin/loans/:id',
    { ...params, ...body({ ok: { type: 'boolean' }, reply: str(200, 0) }, ['reply']) },
    r => loans.decideLoan(me(r), id(r), input<any>(r).ok, input<any>(r).reply),
  )
  add('POST', '/api/admin/loans/:id/reduce', { ...params, ...body({ minutes: int(1, 100_000) }) }, r =>
    loans.forgiveLoan(me(r), id(r), input<any>(r).minutes),
  )
  add('POST', '/api/admin/loans/:id/forgive', params, r => loans.forgiveLoan(me(r), id(r)))
  add('PUT', '/api/admin/bank', body(onOff), r => bank.turnBank(input<any>(r).on))
  add('PUT', '/api/admin/bank-rate', body({ percent: int(1, 20) }), r =>
    bank.setBankRate(pool, input<any>(r).percent),
  )
  add('PUT', '/api/admin/bonds', body(onOff), r => bonds.turnBonds(input<any>(r).on))
  add('PUT', '/api/admin/bond-rates', body({ one: int(1, 25), three: int(1, 25), six: int(1, 25) }), r =>
    bonds.setBondRates(pool, input<any>(r).one, input<any>(r).three, input<any>(r).six),
  )
  add(
    'PUT',
    '/api/admin/fund-source',
    body({ real: { type: 'boolean' }, key: { type: 'string', pattern: '^[A-Za-z0-9]{8,64}$' } }, ['key']),
    r => fund.setFundSource(input<any>(r).real, input<any>(r).key),
  )
  add('PUT', '/api/admin/inflation', body(onOff), r => prices.turnInflation(input<any>(r).on))
  add('PUT', '/api/admin/inflation-rate', body({ percent: int(1, 10) }), r =>
    prices.setInflationRate(pool, input<any>(r).percent),
  )
  add('PUT', '/api/admin/prices-vary', body(onOff), r => prices.setPricesVary(pool, input<any>(r).on))
  add('PUT', '/api/admin/fund', body(onOff), r => fund.turnFund(input<any>(r).on))
}
