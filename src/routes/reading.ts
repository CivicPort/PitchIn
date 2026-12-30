// What the pages show: the signed-in person, markets and a portfolio.
import { type FastifyInstance } from 'fastify'
import * as chores from '../chores.ts'
import { categories, config } from '../config.ts'
import { all, one, Oops, pool } from '../db.ts'
import { stopped } from '../families.ts'
import { MAX_BUDGET } from '../starter.ts'
import * as users from '../users.ts'
import { int, params, id } from './shared.ts'

/** Every market with its best offers, and the chance to show for it. */
const MARKETS = `select m.id, m.question_id, m.idx, m.name, m.last_y as last, m.volume, a.balance as escrow,
  b.bid, b.ask,
  case when b.ask - b.bid <= 10 then round((b.ask + b.bid)/2.0)::int else m.last_y end as chance
  from markets m join accounts a on a.market_id=m.id
  left join lateral (select (select max(y) from orders where market_id=m.id and status='open' and bid) as bid,
  (select min(y) from orders where market_id=m.id and status='open' and not bid) as ask) b on true`
/** True when the signed-in person has something to do in this market. */
const NEEDS = `(
    (q.state='CLOSED' and q.resolver_id=$1)
    or (q.state='ASKED' and q.about_id<>$1 and exists (select 1 from users where id=$1 and role='admin'))
    or (q.state in ('REVIEW','APPROVAL') and q.reviewer_id=$1)
    or (q.state='POSTED' and exists (
      select 1 from positions p join markets m on m.id=p.market_id
      where m.question_id=q.id and p.user_id=$1 and p.yes+p.no>0)))`

const LEDGER_PAGE = 20

export function readingRoutes(app: FastifyInstance) {
  app.get('/api/me', async request => {
    if (stopped(request.family)) {
      const { status, note } = request.family
      return { ...request.user, paused: request.user.role === 'admin' ? { status, note } : {} }
    }
    const person = await one(
      pool,
      `select u.id, u.name, u.role, u.avatar, w.balance wallet, h.balance hold, mw.balance minutes,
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
    const shares = await one(
      pool,
      `select coalesce(sum(v) filter (where not chores),0)::bigint*1000 v,
        coalesce(sum(v) filter (where chores),0)::bigint*1000 mv from (
        select q.chores, (p.yes+p.yes_held)*coalesce(x.chance,50)+(p.no+p.no_held)*(100-coalesce(x.chance,50)) v
        from positions p join (${MARKETS}) x on x.id=p.market_id join questions q on q.id=x.question_id
          where p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0) y`,
      [request.user.id],
    )
    const set = await chores.settings(pool)
    const unsettled = (
      await one(pool, `select exists (select 1 from questions where state not in ('PAID','VOID')) x`)
    ).x
    return {
      ...person,
      trialEnds: (request.user.role === 'admin' && request.family.trialEnds) || null,
      shares: shares.v,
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
      const cols = `q.id, q.title, q.category, q.state, q.result, q.closes_at, q.chores, q.not_approved, ${NEEDS} as needs`
      const match = `strpos(lower(q.title), lower($2)) > 0 and (
        $3='all'
        or ($3='open' and q.state='OPEN')
        or ($3='done' and q.state in ('PAID','VOID'))
        or ($3='mine' and (
          exists (select 1 from positions p join markets m on m.id=p.market_id
            where m.question_id=q.id and p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0)
          or exists (select 1 from orders o join markets m on m.id=o.market_id
            where m.question_id=q.id and o.user_id=$1 and o.status='open')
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
      `select q.*, ab.name about, c.name creator, s.name resolver, v.name reviewer, ${NEEDS} as needs
        from questions q join users c on c.id=q.creator_id
        join users s on s.id=q.resolver_id join users v on v.id=q.reviewer_id
          left join users ab on ab.id=q.about_id where q.id=$2`,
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
    async request => {
      const lines = await all(
        pool,
        `select t.id, t.kind, t.created_at, sum(e.amount)::bigint amount, q.title, a.chores, t.note, b.name as by from entries e
          join accounts a on a.id=e.account_id join transfers t on t.id=e.transfer_id
          left join markets m on m.id=t.market_id left join questions q on q.id=m.question_id
          left join users b on b.id=t.by_user
            where a.user_id=$1 and a.kind='wallet' and t.id<$2
            group by t.id, q.title, a.chores, b.name order by t.id desc limit ${LEDGER_PAGE + 1}`,
        [request.user.id, (request.query as { before?: number }).before ?? Number.MAX_SAFE_INTEGER],
      )
      return { lines: lines.slice(0, LEDGER_PAGE), more: lines.length > LEDGER_PAGE }
    },
  )
}
