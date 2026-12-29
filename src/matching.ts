import { createHash } from 'node:crypto'
import { config, CENT, USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { accountId, escrowOf, lockCash, Moves, post } from './ledger.ts'

export type Act = 'buy' | 'sell'
export type Side = 'Y' | 'N'
export type NewOrder = { userId: number; marketId: number; act: Act; side: Side; px: number; qty: number; wait: boolean; key: string }

export const feeOf = (qty: number, rate: number, y: number) => Math.round(qty * rate * y * (100 - y) / 10)
export const usd = (u: number) => '$' + (u / USD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** An amount in what the market is played for. */
export const amount = (u: number, chores: boolean) => chores ? `${(u / USD).toLocaleString('en-US', { maximumFractionDigits: 2 })} min` : usd(u)
const isBid = (o: { act: Act; side: Side }) => (o.side === 'Y') === (o.act === 'buy')
const ownPrice = (side: Side, y: number) => side === 'Y' ? y : 100 - y

/** Waiting orders this one could trade with, best price first, then oldest. */
const opposing = (c: Db, o: { marketId: number; act: Act; side: Side; px: number }) => {
  const b = isBid(o), y = ownPrice(o.side, o.px)
  return all(c, `select id, user_id, act, side, px, y, qty-filled as "left" from orders
    where market_id=$1 and status='open' and bid=$2 and y ${b ? '<=' : '>='} $3
    order by y ${b ? 'asc' : 'desc'}, id`, [o.marketId, !b, y])
}

export async function quote(c: Db, o: Omit<NewOrder, 'key' | 'wait'>) {
  const m = await one(c, 'select q.fee_rate from markets m join questions q on q.id=m.question_id where m.id=$1', [o.marketId])
  if (!m) throw new Oops('Market not found.', 404)
  let left = o.qty, cost = 0, fee = 0, worst = o.px
  for (const k of await opposing(c, o)) {
    if (!left) break
    if (k.user_id === o.userId) continue
    const n = Math.min(left, k.left)
    worst = ownPrice(o.side, k.y); cost += worst * CENT * n; fee += feeOf(n, m.fee_rate, k.y); left -= n
  }
  return { filled: o.qty - left, left, cost, fee, worst }
}

type Pos = { user_id: number; yes: number; no: number; yes_held: number; no_held: number; yes_cost: number; no_cost: number }
const free = { Y: 'yes', N: 'no' } as const, held = { Y: 'yes_held', N: 'no_held' } as const, cost = { Y: 'yes_cost', N: 'no_cost' } as const

async function lockPositions(c: Db, market: number, users: number[]) {
  await c.query(`insert into positions (market_id, user_id) select $1, u from unnest($2::bigint[]) u on conflict do nothing`, [market, users])
  return new Map<number, Pos>((await all(c, 'select * from positions where market_id=$1 and user_id=any($2)', [market, users])).map(p => [p.user_id, p]))
}
const savePositions = (c: Db, market: number, ps: Pos[]) => c.query(`update positions p set yes=x.a, no=x.b, yes_held=x.c, no_held=x.d, yes_cost=x.e, no_cost=x.f
  from unnest($2::bigint[],$3::int[],$4::int[],$5::int[],$6::int[],$7::bigint[],$8::bigint[]) x(u,a,b,c,d,e,f)
  where p.market_id=$1 and p.user_id=x.u`,
  [market, ps.map(p => p.user_id), ps.map(p => p.yes), ps.map(p => p.no), ps.map(p => p.yes_held), ps.map(p => p.no_held), ps.map(p => p.yes_cost), ps.map(p => p.no_cost)])

/** Lock the market first, then read its question in a new statement so a just-committed close is seen. */
async function lockMarket(c: Db, id: number) {
  const m = await one(c, 'select * from markets where id=$1 for no key update', [id])
  if (!m) throw new Oops('Market not found.', 404)
  const q = await one(c, `select *, closes_at > clock_timestamp() as in_time from questions where id=$1`, [m.question_id])
  return { m, q }
}

export type Placed = { orderId: number; questionId: number; filled: number; waiting: number; cost: number; fee: number }

export const place = (o: NewOrder): Promise<Placed> => tx(async c => {
  const hash = createHash('sha256').update(JSON.stringify([o.marketId, o.act, o.side, o.px, o.qty, o.wait])).digest('hex')
  const fresh = await c.query('insert into requests (user_id, key, hash) values ($1,$2,$3) on conflict do nothing', [o.userId, o.key, hash])
  if (!fresh.rowCount) {
    const r = await one(c, 'select hash, response from requests where user_id=$1 and key=$2', [o.userId, o.key])
    if (r.hash !== hash) throw new Oops('This request was already used for a different order.', 409)
    return r.response
  }

  const { m, q } = await lockMarket(c, o.marketId)
  if (q.state !== 'OPEN' || !q.in_time) throw new Oops('Trading is closed.', 409)
  if (o.userId === q.resolver_id || o.userId === q.reviewer_id) throw new Oops('The resolver and reviewer cannot trade in this market.', 403)

  // Decide the fills. Nothing else can touch this market's orders while we hold its lock.
  let left = o.qty
  const fills: { k: any; n: number; fee: number; rebate: number }[] = [], ownCancelled: any[] = []
  for (const k of await opposing(c, o)) {
    if (!left) break
    if (k.user_id === o.userId) { ownCancelled.push(k); continue }
    const n = Math.min(left, k.left), fee = feeOf(n, q.fee_rate, k.y)
    fills.push({ k, n, fee, rebate: Math.floor(fee * config.rebatePercent / 100) }); left -= n
  }
  const filled = o.qty - left, waiting = o.wait ? left : 0
  if (!filled && !waiting) throw new Oops('Nobody is offering this right now. Name your price to post your own offer.', 409)

  const people = [...new Set([o.userId, ...fills.map(f => f.k.user_id)])]
  const cash = await lockCash(c, people, q.chores), pos = await lockPositions(c, m.id, people)
  const escrow = await escrowOf(c, m.id), house = await accountId(c, 'house')
  const user = await one(c, 'select daily_limit, next_daily_limit, next_limit_at <= now() as next_due, paused_until > now() as paused from users where id=$1', [o.userId])
  if (user.paused && o.act === 'buy') throw new Oops('You have paused your own buying. You can still sell.', 403)

  const mv = new Moves(), mine = cash.get(o.userId)!, myPos = pos.get(o.userId)!
  for (const k of ownCancelled) {
    if (k.act === 'buy') { const a = k.px * CENT * k.left; mv.add(mine.hold, -a); mv.add(mine.wallet, a) }
    else { myPos[held[k.side as Side]] -= k.left; myPos[free[k.side as Side]] += k.left }
  }
  if (o.act === 'sell' && myPos[free[o.side]] < o.qty) throw new Oops(`You have ${myPos[free[o.side]]} ${o.side === 'Y' ? 'Yes' : 'No'} shares free to sell.`)

  let made = { Y: 0, N: 0 }, total = 0, fees = 0, rebates = 0
  const trades: any[] = []
  for (const f of fills) {
    const bought = [0, 0]
    for (const [i, x] of [{ user: f.k.user_id, act: f.k.act as Act, side: f.k.side as Side }, { user: o.userId, act: o.act, side: o.side }].entries()) {
      const maker = i === 0, p = pos.get(x.user)!, a = cash.get(x.user)!, paid = ownPrice(x.side, f.k.y) * CENT * f.n
      if (x.act === 'buy') {
        mv.add(maker ? a.hold : a.wallet, -paid); mv.add(escrow.id, paid)
        p[free[x.side]] += f.n; p[cost[x.side]] += paid; made[x.side] += f.n; bought[i] = paid
      } else {
        const had = p[free[x.side]] + p[held[x.side]]
        p[cost[x.side]] = Math.round(p[cost[x.side]] * (had - f.n) / had)
        p[maker ? held[x.side] : free[x.side]] -= f.n
        mv.add(a.wallet, paid); mv.add(escrow.id, -paid); made[x.side] -= f.n
      }
      if (!maker) total += paid
    }
    mv.add(mine.wallet, -f.fee); mv.add(cash.get(f.k.user_id)!.wallet, f.rebate); mv.add(house, f.fee - f.rebate)
    fees += f.fee; rebates += f.rebate
    trades.push([f.k.id, f.k.user_id, f.k.y, f.n, bought[0], bought[1], f.fee, f.rebate])
  }
  if (waiting) {
    if (o.act === 'buy') { const a = o.px * CENT * waiting; mv.add(mine.wallet, -a); mv.add(mine.hold, a) }
    else { myPos[free[o.side]] -= waiting; myPos[held[o.side]] += waiting }
  }
  if (mine.walletBalance + mv.get(mine.wallet) < 0) throw new Oops(`This needs ${amount(-mv.get(mine.wallet), q.chores)}. You have ${amount(mine.walletBalance, q.chores)} available.`)
  // Each Yes and No pair must be backed by exactly one dollar, or one minute.
  if (made.Y !== made.N || mv.get(escrow.id) !== made.Y * USD) throw new Error('escrow would not match shares')

  const order = await one(c, `insert into orders (market_id,user_id,act,side,px,qty,filled,status) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [m.id, o.userId, o.act, o.side, o.px, o.qty, filled, waiting ? 'open' : left ? 'cancelled' : 'filled'])
  if (ownCancelled.length) await c.query(`update orders set status='cancelled' where id=any($1)`, [ownCancelled.map(k => k.id)])
  if (fills.length) {
    await c.query(`update orders o set filled=o.filled+x.n, status=case when o.filled+x.n=o.qty then 'filled' else 'open' end
      from unnest($1::bigint[],$2::int[]) x(id,n) where o.id=x.id`, [fills.map(f => f.k.id), fills.map(f => f.n)])
    const col = (i: number) => trades.map(t => t[i])
    await c.query(`insert into trades (market_id,taker_order,taker_id,maker_order,maker_id,y,qty,maker_bought,taker_bought,fee,rebate)
      select $1,$2,$3,x.* from unnest($4::bigint[],$5::bigint[],$6::smallint[],$7::int[],$8::bigint[],$9::bigint[],$10::bigint[],$11::bigint[]) x`,
      [m.id, order.id, o.userId, col(0), col(1), col(2), col(3), col(4), col(5), col(6), col(7)])
    await c.query('update markets set last_y=$2, volume=volume+$3, house_fees=house_fees+$4, rebates=rebates+$5 where id=$1',
      [m.id, fills.at(-1)!.k.y, total, fees - rebates, rebates])
  }
  await savePositions(c, m.id, [...pos.values()])
  await post(c, 'order', m.id, mv)

  if (waiting) {
    const n = await one(c, `select count(*) n from orders where market_id=$1 and user_id=$2 and status='open'`, [m.id, o.userId])
    if (n.n > config.maxOpenOrders) throw new Oops(`You can have up to ${config.maxOpenOrders} waiting orders in a market.`)
  }
  if (o.act === 'buy' && !q.chores) await checkLimits(c, o.userId, q.id, user)

  const res: Placed = { orderId: order.id, questionId: q.id, filled, waiting, cost: total, fee: fees }
  await c.query('update requests set response=$3 where user_id=$1 and key=$2', [o.userId, o.key, JSON.stringify(res)])
  return res
})

/** Cash only: in a chores market nobody can risk more than the minutes they have.
 *  Runs after the order is written; throwing undoes the whole order. The wallet lock keeps one person's orders in turn. */
const IN_CHORES = '(select q.chores from markets m join questions q on q.id=m.question_id where m.id=trades.market_id)'
async function checkLimits(c: Db, userId: number, questionId: number, user: any) {
  const own = user.next_due ? user.next_daily_limit : user.daily_limit
  const daily = Math.min(config.maxDaily, own ?? config.maxDaily)
  const r = await one(c, `select
    (select coalesce(sum(p.yes_cost+p.no_cost),0) from positions p join markets m on m.id=p.market_id where p.user_id=$1 and m.question_id=$2)::bigint
    + (select coalesce(sum(o.px::bigint*(o.qty-o.filled)*1000),0) from orders o join markets m on m.id=o.market_id
       where o.user_id=$1 and o.status='open' and o.act='buy' and m.question_id=$2)::bigint as stake,
    (select coalesce(sum(taker_bought),0) from trades where taker_id=$1 and not ${IN_CHORES} and created_at >= date_trunc('day', now()))::bigint
    + (select coalesce(sum(maker_bought),0) from trades where maker_id=$1 and not ${IN_CHORES} and created_at >= date_trunc('day', now()))::bigint
    + (select balance from accounts where user_id=$1 and kind='hold' and not chores) as spent,
    (select coalesce(sum(a.balance),0) from accounts a join markets m on m.id=a.market_id where m.question_id=$2)::bigint as escrow`, [userId, questionId])
  if (r.stake > config.maxAtStake) throw new Oops(`The most you can have at stake here is ${usd(config.maxAtStake)}.`)
  if (r.spent > daily) throw new Oops(`This is over your ${usd(daily)} limit for today, counting waiting orders.`)
  if (r.escrow > config.maxEscrow) throw new Oops('This market has reached its size limit.')
}

export const cancelOrder = (userId: number, orderId: number) => tx(async c => {
  const o0 = await one(c, 'select market_id from orders where id=$1 and user_id=$2', [orderId, userId])
  if (!o0) throw new Oops('Order not found.', 404)
  const { m, q } = await lockMarket(c, o0.market_id)
  const done = await releaseOrders(c, m.id, q.chores, `and id=${Number(orderId)}`, 'cancel')
  if (!done) throw new Oops('This order already finished.', 409)
  return { questionId: m.question_id as number }
})

/** Cancel waiting orders and give back what they set aside. The caller holds the market lock. */
export async function releaseOrders(c: Db, market: number, chores: boolean, where: string, kind: 'cancel' | 'close') {
  const os = await all(c, `update orders set status='cancelled' where market_id=$1 and status='open' ${where} returning user_id, act, side, px, qty-filled as "left"`, [market])
  if (!os.length) return 0
  const people = [...new Set(os.map(o => o.user_id as number))]
  const cash = await lockCash(c, people, chores), pos = await lockPositions(c, market, people), mv = new Moves()
  for (const o of os) {
    if (o.act === 'buy') { const a = o.px * CENT * o.left, x = cash.get(o.user_id)!; mv.add(x.hold, -a); mv.add(x.wallet, a) }
    else { const p = pos.get(o.user_id)!; p[held[o.side as Side]] -= o.left; p[free[o.side as Side]] += o.left }
  }
  await savePositions(c, market, [...pos.values()])
  await post(c, kind, market, mv)
  return os.length
}
