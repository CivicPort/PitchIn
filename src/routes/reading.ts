// What the pages show: the signed-in person, markets and a portfolio.
import { type FastifyInstance } from 'fastify'
import * as chores from '../chores.ts'
import { categories, config } from '../config.ts'
import { cheersFor } from '../bets.ts'
import { all, one, Oops, pool } from '../db.ts'
import { stopped } from '../families.ts'
import * as platform from '../platform.ts'
import { ledgerPage } from '../ledger.ts'
import { MAX_BUDGET } from '../starter.ts'
import { betWorth, MARKETS } from '../market-prices.ts'
import * as users from '../users.ts'
import { MAY_SEE } from '../questions.ts'
import { int, params, id } from './shared.ts'

/** True when the signed-in person has something to do in this market. */
const NEEDS = `(
    (q.state='CLOSED' and q.resolver_id=$1)
    or (q.state='ASKED' and q.about_id is distinct from $1 and exists (select 1 from users where id=$1 and role='admin'))
    or (q.state in ('REVIEW','APPROVAL') and q.reviewer_id=$1)
    or (q.state='POSTED' and exists (
      select 1 from positions p join markets m on m.id=p.market_id
      where m.question_id=q.id and p.user_id=$1 and p.yes+p.no>0
      union all select 1 from bets where question_id=q.id and user_id=$1)))`

/** How many minutes were bet on each answer, without saying by whom. */
const BET_ON = `(select coalesce(json_agg(json_build_object('outcome', outcome, 'amount', amount) order by outcome), '[]') from
  (select outcome, sum(amount)::bigint amount from bets where question_id=q.id group by 1) b)`

/** Who promised to add minutes, and how many. */
const BACKED = `(select coalesce(json_agg(json_build_object('id', b.parent_id, 'name', u.name, 'amount', b.amount, 'paid_in', b.paid_in, 'status', b.status)
  order by b.created_at), '[]') from backings b join users u on u.id=b.parent_id where b.question_id=q.id)`

/** How many things wait for this parent, for the number next to Home. */
const waitingFor = async (admin: number) =>
  (
    await one(
      pool,
      `select (select count(*) from chore_done where status='waiting')
        + (select count(*) from reward_claims where status='waiting')
        + (select count(*) from raises where status='waiting')
        + (select count(*) from loans where status='waiting')
        + (select count(*) from questions q where ${NEEDS} and q.state<>'POSTED') n`,
      [admin],
    )
  ).n as number

export function readingRoutes(app: FastifyInstance) {
  app.get('/api/me', async request => {
    const parent = request.user.role === 'admin'
    // Only parents are told about the trial or the license.
    const contact = parent && config.manyFamilies ? await platform.contact() : null
    if (stopped(request.family)) {
      const { status, note } = request.family
      return { ...request.user, tablet: !!request.tablet, paused: parent ? { status, note, contact } : {} }
    }
    const person = await one(
      pool,
      `select u.id, u.name, u.role, u.avatar, u.color, u.tablet_way, ${users.PLAYS} plays, w.balance wallet, h.balance hold, mw.balance minutes,
        mh.balance minutes_hold,
        (select count(*)::int from chore_done where user_id=u.id and status='assigned') todo, u.paused_until,
        case when u.next_limit_at<=now() then u.next_daily_limit else u.daily_limit end daily_limit,
        case when u.next_limit_at>now() then u.next_daily_limit end next_daily_limit,
          case when u.next_limit_at>now() then u.next_limit_at end next_limit_at
        from users u join accounts w on w.user_id=u.id and w.kind='wallet' and not w.chores
          join accounts h on h.user_id=u.id and h.kind='hold' and not h.chores
        join accounts mw on mw.user_id=u.id and mw.kind='wallet' and mw.chores
          join accounts mh on mh.user_id=u.id and mh.kind='hold' and mh.chores where u.id=$1`,
      [request.user.id],
    )
    const shares = await betWorth(pool, request.user.id)
    const set = await chores.settings(pool)
    const unsettled = (
      await one(pool, `select exists (select 1 from questions where state not in ('PAID','VOID')) x`)
    ).x
    const { tablet_way, ...shown } = person
    return {
      ...shown,
      tablet: !!request.tablet,
      choosePin: !!request.tablet && !parent && tablet_way === 'new',
      waiting: parent ? await waitingFor(request.user.id) : 0,
      trialEnds: (parent && request.family.trialEnds) || null,
      license: parent && config.manyFamilies ? { status: request.family.status, contact } : null,
      shares: shares.v,
      cheers: await cheersFor(pool, request.user.id),
      minutes_shares: shares.mv,
      settings: {
        chores: set.chores,
        betting: set.betting,
        selfOnly: set.self_only,
        bank: set.bank,
        bonds: set.bonds,
        fund: set.fund,
        inflation: set.inflation,
        borrowing: set.borrowing,
        betCap: set.bet_cap,
        unsettled,
        categories,
        confirmFrom: config.confirmFrom,
        approveFrom: config.approveFrom,
        maxDaily: config.maxDaily,
        maxAtStake: config.maxAtStake,
        rebatePercent: config.rebatePercent,
        maxBudget: MAX_BUDGET,
        secondAdminFrom: config.secondAdminFrom,
      },
    }
  })
  app.get('/api/people', () => users.listUsers(pool))
  app.get(
    '/api/questions',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            search: { type: 'string', maxLength: 80 },
            filter: { enum: ['all', 'open', 'mine', 'done'] },
            before: int(),
          },
        },
      },
    },
    async request => {
      const {
        search = '',
        filter = 'all',
        before = null,
      } = request.query as { search?: string; filter?: string; before?: number }
      const cols = `q.id, q.title, q.category, q.state, q.result, q.closes_at, q.chores, q.private, q.about_id, q.not_approved, ${BET_ON} as bets, ${BACKED} as backers, ${NEEDS} as needs`
      const match = `${MAY_SEE} and strpos(lower(q.title), lower($2)) > 0 and (
        $3='all'
        or ($3='open' and q.state='OPEN')
        or ($3='done' and q.state in ('PAID','VOID'))
        or ($3='mine' and (
          exists (select 1 from positions p join markets m on m.id=p.market_id
            where m.question_id=q.id and p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0)
          or exists (select 1 from orders o join markets m on m.id=o.market_id
            where m.question_id=q.id and o.user_id=$1 and o.status='open')
          or exists (select 1 from bets b where b.question_id=q.id and b.user_id=$1)
          or exists (select 1 from backings b where b.question_id=q.id and b.parent_id=$1)
          or exists (select 1 from settlements s where s.question_id=q.id and s.user_id=$1))))`
      const page = await all(
        pool,
        `select ${cols} from questions q where ${match} and ($4::bigint is null or q.id<$4) order by q.id desc limit 31`,
        [request.user.id, search, filter, before],
      )
      const more = page.length > 30
      if (more) page.pop()
      // Things waiting on this person appear on the first page however old they are.
      const urgent = before
        ? []
        : await all(
            pool,
            `select ${cols} from questions q where ${match} and ${NEEDS} order by q.id desc limit 30`,
            [request.user.id, search, filter],
          )
      const found = [...urgent, ...page.filter(q => !urgent.some(u => u.id === q.id))]
      const markets = await all(pool, `${MARKETS} where m.question_id=any($1) order by m.idx`, [
        found.map(q => q.id),
      ])
      return {
        questions: found.map(q => ({ ...q, markets: markets.filter(m => m.question_id === q.id) })),
        next: more ? page.at(-1)!.id : null,
      }
    },
  )
  app.get('/api/questions/:id', { schema: params }, async request => {
    const question = await one(
      pool,
      `select q.*, ab.name about, c.name creator, s.name resolver, v.name reviewer, ${BET_ON} as bets, ${BACKED} as backers, ${NEEDS} as needs,
        (select json_build_object('outcome', min(outcome), 'amount', sum(amount), 'pays', sum(pays)) from bets
          where question_id=q.id and user_id=$1 having count(*)>0) as bet
        from questions q join users c on c.id=q.creator_id
        join users s on s.id=q.resolver_id join users v on v.id=q.reviewer_id
          left join users ab on ab.id=q.about_id where q.id=$2 and ${MAY_SEE}`,
      [request.user.id, id(request)],
    )
    if (!question) throw new Oops('Bet not found.', 404)
    const markets = await all(pool, `${MARKETS} where m.question_id=$1 order by m.idx`, [question.id])
    const ids = markets.map(m => m.id)
    const [book, positions, orders, events, points, mine, starters] = await Promise.all([
      all(
        pool,
        `select market_id, bid, y, sum(qty-filled)::bigint qty from orders
          where market_id=any($1) and status='open' group by 1,2,3 order by y`,
        [ids],
      ),
      all(pool, 'select * from positions where market_id=any($1) and user_id=$2', [ids, request.user.id]),
      all(
        pool,
        `select id, market_id, act, side, px, qty-filled as "left" from orders
          where market_id=any($1) and user_id=$2 and status='open' order by id`,
        [ids, request.user.id],
      ),
      all(
        pool,
        `select e.id, u.name, e.text, e.created_at from events e left join users u on u.id=e.user_id
          where question_id=$1 order by e.id`,
        [question.id],
      ),
      // The last trade in each of up to 120 equal slices of the market's life.
      all(
        pool,
        `select distinct on (market_id, slot) market_id, y, at
          from (select t.market_id, t.y, t.created_at at, t.id,
          width_bucket(extract(epoch from t.created_at), extract(epoch from $2::timestamptz),
            extract(epoch from now())+1, 120) slot
          from trades t where t.market_id=any($1)) x order by market_id, slot, id desc`,
        [ids, question.created_at],
      ),
      one(pool, 'select paid_in, received from settlements where question_id=$1 and user_id=$2', [
        question.id,
        request.user.id,
      ]),
      all(pool, 'select s.market_id, s.user_id from starters s where s.market_id=any($1)', [ids]),
    ])
    return {
      ...question,
      events,
      mine: mine ?? null,
      lost:
        question.chores && question.state === 'PAID'
          ? await chores.lostIn(pool, request.user.id, question.id)
          : 0,
      markets: markets.map(m => ({
        ...m,
        starter: starters.some(s => s.market_id === m.id),
        book: book.filter(x => x.market_id === m.id),
        position: positions.find(p => p.market_id === m.id) ?? null,
        orders: orders.filter(o => o.market_id === m.id),
        points: points.filter(p => p.market_id === m.id),
      })),
    }
  })
  app.get('/api/portfolio', async request => ({
    positions: await all(
      pool,
      `select p.market_id, p.yes+p.yes_held yes, p.no+p.no_held no, p.yes_cost, p.no_cost, x.chance, x.name,
        q.id question_id, q.title, q.chores,
        (select count(*) from markets where question_id=q.id) outcomes from positions p
          join (${MARKETS}) x on x.id=p.market_id join questions q on q.id=x.question_id
        where p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0 order by q.id desc, x.idx`,
      [request.user.id],
    ),
    orders: await all(
      pool,
      `select o.id, o.act, o.side, o.px, o.qty-o.filled as "left", m.name, q.id question_id, q.title, q.chores,
        (select count(*) from markets where question_id=q.id) outcomes
        from orders o join markets m on m.id=o.market_id join questions q on q.id=m.question_id
          where o.user_id=$1 and o.status='open' order by o.id desc`,
      [request.user.id],
    ),
  }))
  // Everything in and out of someone's wallet, newest first, a page at a time. `before` is the last line already seen.
  app.get(
    '/api/ledger',
    { schema: { querystring: { type: 'object', properties: { before: int() } } } },
    request => ledgerPage(pool, request.user.id, (request.query as { before?: number }).before),
  )
}
