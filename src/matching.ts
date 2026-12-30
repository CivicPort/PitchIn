import { createHash } from 'node:crypto'
import { config, CENT, USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { accountId, escrowOf, lockCash, Moves, post } from './ledger.ts'
import { isOverdue, LATE } from './loans.ts'

export type Act = 'buy' | 'sell'
export type Side = 'Y' | 'N'
export type NewOrder = {
  userId: number
  marketId: number
  act: Act
  side: Side
  px: number
  qty: number
  wait: boolean
  key: string
}

export const feeOf = (qty: number, rate: number, y: number) => Math.round((qty * rate * y * (100 - y)) / 10)
export const usd = (u: number) =>
  '$' + (u / USD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** An amount in what the market is played for. */
export const amount = (u: number, chores: boolean) =>
  chores ? `${(u / USD).toLocaleString('en-US', { maximumFractionDigits: 2 })} min` : usd(u)
const isBid = (o: { act: Act; side: Side }) => (o.side === 'Y') === (o.act === 'buy')
const ownPrice = (side: Side, y: number) => (side === 'Y' ? y : 100 - y)

/** Waiting orders this one could trade with, best price first, then oldest. */
const opposing = (db: Db, order: { marketId: number; act: Act; side: Side; px: number }) => {
  const bid = isBid(order)
  const y = ownPrice(order.side, order.px)
  return all(
    db,
    `select id, user_id, act, side, px, y, qty-filled as "left" from orders
    where market_id=$1 and status='open' and bid=$2 and y ${bid ? '<=' : '>='} $3
    order by y ${bid ? 'asc' : 'desc'}, id`,
    [order.marketId, !bid, y],
  )
}

export async function quote(db: Db, order: Omit<NewOrder, 'key' | 'wait'>) {
  const market = await one(
    db,
    'select q.fee_rate from markets m join questions q on q.id=m.question_id where m.id=$1',
    [order.marketId],
  )
  if (!market) throw new Oops('Bet not found.', 404)
  let left = order.qty
  let cost = 0
  let fee = 0
  let worst = order.px
  for (const offer of await opposing(db, order)) {
    if (!left) break
    if (offer.user_id === order.userId) continue
    const shares = Math.min(left, offer.left)
    worst = ownPrice(order.side, offer.y)
    cost += worst * CENT * shares
    fee += feeOf(shares, market.fee_rate, offer.y)
    left -= shares
  }
  return { filled: order.qty - left, left, cost, fee, worst }
}

type Pos = {
  user_id: number
  yes: number
  no: number
  yes_held: number
  no_held: number
  yes_cost: number
  no_cost: number
}
const free = { Y: 'yes', N: 'no' } as const
const held = { Y: 'yes_held', N: 'no_held' } as const
const cost = { Y: 'yes_cost', N: 'no_cost' } as const

async function lockPositions(db: Db, market: number, users: number[]) {
  await db.query(
    `insert into positions (market_id, user_id) select $1, u from unnest($2::bigint[]) u on conflict do nothing`,
    [market, users],
  )
  return new Map<number, Pos>(
    (await all(db, 'select * from positions where market_id=$1 and user_id=any($2)', [market, users])).map(
      p => [p.user_id, p],
    ),
  )
}
const savePositions = (db: Db, market: number, positions: Pos[]) =>
  db.query(
    `update positions p set yes=x.a, no=x.b, yes_held=x.c, no_held=x.d, yes_cost=x.e, no_cost=x.f
  from unnest($2::bigint[],$3::int[],$4::int[],$5::int[],$6::int[],$7::bigint[],$8::bigint[]) x(u,a,b,c,d,e,f)
  where p.market_id=$1 and p.user_id=x.u`,
    [
      market,
      positions.map(p => p.user_id),
      positions.map(p => p.yes),
      positions.map(p => p.no),
      positions.map(p => p.yes_held),
      positions.map(p => p.no_held),
      positions.map(p => p.yes_cost),
      positions.map(p => p.no_cost),
    ],
  )

/** Lock the market first, then read its question in a new statement so a just-committed close is seen. */
async function lockMarket(db: Db, id: number) {
  const market = await one(db, 'select * from markets where id=$1 for no key update', [id])
  if (!market) throw new Oops('Bet not found.', 404)
  const question = await one(
    db,
    `select q.*, q.closes_at > clock_timestamp() as in_time, s.self_only,
        s.betting and (not s.self_only or q.about_id is not null) as betting
      from questions q, play_settings s where q.id=$1`,
    [market.question_id],
  )
  return { market, question }
}

export type Placed = {
  orderId: number
  questionId: number
  filled: number
  waiting: number
  cost: number
  fee: number
}

export const place = (order: NewOrder): Promise<Placed> =>
  tx(async db => {
    const hash = createHash('sha256')
      .update(JSON.stringify([order.marketId, order.act, order.side, order.px, order.qty, order.wait]))
      .digest('hex')
    const fresh = await db.query(
      'insert into requests (user_id, key, hash) values ($1,$2,$3) on conflict do nothing',
      [order.userId, order.key, hash],
    )
    if (!fresh.rowCount) {
      const found = await one(db, 'select hash, response from requests where user_id=$1 and key=$2', [
        order.userId,
        order.key,
      ])
      if (found.hash !== hash) throw new Oops('This request was already used for a different order.', 409)
      return found.response
    }

    const { market, question } = await lockMarket(db, order.marketId)
    if (question.state === 'ASKED') throw new Oops('An admin has to approve this first.', 409)
    if (question.state !== 'OPEN' || !question.in_time) throw new Oops('Trading is closed.', 409)
    if (!question.betting)
      throw new Oops(question.self_only ? 'You can only bet on yourself now.' : 'Betting is turned off.', 409)
    // Betting No on yourself would pay you for not doing it.
    if (question.private && order.userId !== question.about_id)
      throw new Oops('Only the person it is about can bet on this.', 403)
    if (order.userId === question.about_id && order.side === 'N')
      throw new Oops('You can only bet Yes on yourself.', 403)
    if (order.userId === question.resolver_id || order.userId === question.reviewer_id)
      throw new Oops('The resolver and reviewer cannot bet on this.', 403)

    // Decide the fills. Nothing else can touch this market's orders while we hold its lock.
    let left = order.qty
    const fills: { k: any; n: number; fee: number; rebate: number }[] = []
    const ownCancelled: any[] = []
    for (const offer of await opposing(db, order)) {
      if (!left) break
      if (offer.user_id === order.userId) {
        ownCancelled.push(offer)
        continue
      }
      const shares = Math.min(left, offer.left)
      const fee = feeOf(shares, question.fee_rate, offer.y)
      fills.push({ k: offer, n: shares, fee, rebate: Math.floor((fee * config.rebatePercent) / 100) })
      left -= shares
    }
    const filled = order.qty - left
    const waiting = order.wait ? left : 0
    if (!filled && !waiting)
      throw new Oops('Nobody is offering this right now. Name your price to post your own offer.', 409)

    const people = [...new Set([order.userId, ...fills.map(fill => fill.k.user_id)])]
    const cash = await lockCash(db, people, question.chores)
    const positions = await lockPositions(db, market.id, people)
    const escrow = await escrowOf(db, market.id)
    const house = await accountId(db, 'house')
    const user = await one(
      db,
      `select is_bot, daily_limit, next_daily_limit, next_limit_at <= now() as next_due, paused_until > now() as paused
        from users where id=$1`,
      [order.userId],
    )
    if (question.self_only && !user.is_bot && order.userId !== question.about_id)
      throw new Oops('You can only bet on yourself now.', 403)
    if (user.paused && order.act === 'buy')
      throw new Oops('You have paused your own buying. You can still sell.', 403)
    if (question.chores && order.act === 'buy' && (await isOverdue(db, order.userId)))
      throw new Oops(LATE, 409)

    const moves = new Moves()
    const mine = cash.get(order.userId)!
    const myPos = positions.get(order.userId)!
    for (const offer of ownCancelled) {
      if (offer.act === 'buy') {
        const value = offer.px * CENT * offer.left
        moves.add(mine.hold, -value)
        moves.add(mine.wallet, value)
      } else {
        myPos[held[offer.side as Side]] -= offer.left
        myPos[free[offer.side as Side]] += offer.left
      }
    }
    if (order.act === 'sell' && myPos[free[order.side]] < order.qty)
      throw new Oops(
        `You have ${myPos[free[order.side]]} ${order.side === 'Y' ? 'Yes' : 'No'} shares free to sell.`,
      )

    let made = { Y: 0, N: 0 }
    let total = 0
    let fees = 0
    let rebates = 0
    const trades: any[] = []
    for (const fill of fills) {
      const bought = [0, 0]
      for (const [index, trader] of [
        { user: fill.k.user_id, act: fill.k.act as Act, side: fill.k.side as Side },
        { user: order.userId, act: order.act, side: order.side },
      ].entries()) {
        const maker = index === 0
        const position = positions.get(trader.user)!
        const account = cash.get(trader.user)!
        const paid = ownPrice(trader.side, fill.k.y) * CENT * fill.n
        if (trader.act === 'buy') {
          moves.add(maker ? account.hold : account.wallet, -paid)
          moves.add(escrow.id, paid)
          position[free[trader.side]] += fill.n
          position[cost[trader.side]] += paid
          made[trader.side] += fill.n
          bought[index] = paid
        } else {
          const had = position[free[trader.side]] + position[held[trader.side]]
          position[cost[trader.side]] = Math.round((position[cost[trader.side]] * (had - fill.n)) / had)
          position[maker ? held[trader.side] : free[trader.side]] -= fill.n
          moves.add(account.wallet, paid)
          moves.add(escrow.id, -paid)
          made[trader.side] -= fill.n
        }
        if (!maker) total += paid
      }
      moves.add(mine.wallet, -fill.fee)
      moves.add(cash.get(fill.k.user_id)!.wallet, fill.rebate)
      moves.add(house, fill.fee - fill.rebate)
      fees += fill.fee
      rebates += fill.rebate
      trades.push([fill.k.id, fill.k.user_id, fill.k.y, fill.n, bought[0], bought[1], fill.fee, fill.rebate])
    }
    if (waiting) {
      if (order.act === 'buy') {
        const value = order.px * CENT * waiting
        moves.add(mine.wallet, -value)
        moves.add(mine.hold, value)
      } else {
        myPos[free[order.side]] -= waiting
        myPos[held[order.side]] += waiting
      }
    }
    if (mine.walletBalance + moves.get(mine.wallet) < 0)
      throw new Oops(
        `This needs ${amount(-moves.get(mine.wallet), question.chores)}. You have ${amount(mine.walletBalance, question.chores)} available.`,
      )
    // Each Yes and No pair must be backed by exactly one dollar, or one minute.
    if (made.Y !== made.N || moves.get(escrow.id) !== made.Y * USD)
      throw new Error('escrow would not match shares')

    const saved = await one(
      db,
      `insert into orders (market_id,user_id,act,side,px,qty,filled,status) values ($1,$2,$3,$4,$5,$6,$7,$8)
        returning id`,
      [
        market.id,
        order.userId,
        order.act,
        order.side,
        order.px,
        order.qty,
        filled,
        waiting ? 'open' : left ? 'cancelled' : 'filled',
      ],
    )
    if (ownCancelled.length)
      await db.query(`update orders set status='cancelled' where id=any($1)`, [
        ownCancelled.map(offer => offer.id),
      ])
    if (fills.length) {
      await db.query(
        `update orders o set filled=o.filled+x.n, status=case when o.filled+x.n=o.qty then 'filled' else 'open' end
      from unnest($1::bigint[],$2::int[]) x(id,n) where o.id=x.id`,
        [fills.map(fill => fill.k.id), fills.map(fill => fill.n)],
      )
      const col = (i: number) => trades.map(t => t[i])
      await db.query(
        `insert into trades (market_id,taker_order,taker_id,maker_order,maker_id,y,qty,maker_bought,taker_bought,fee,rebate)
          select $1,$2,$3,x.* from unnest($4::bigint[],$5::bigint[],$6::smallint[],$7::int[],$8::bigint[],$9::bigint[],$10::bigint[],$11::bigint[]) x`,
        [market.id, saved.id, order.userId, col(0), col(1), col(2), col(3), col(4), col(5), col(6), col(7)],
      )
      await db.query(
        'update markets set last_y=$2, volume=volume+$3, house_fees=house_fees+$4, rebates=rebates+$5 where id=$1',
        [market.id, fills.at(-1)!.k.y, total, fees - rebates, rebates],
      )
    }
    await savePositions(db, market.id, [...positions.values()])
    await post(db, 'order', market.id, moves)

    if (waiting) {
      const n = await one(
        db,
        `select count(*) n from orders where market_id=$1 and user_id=$2 and status='open'`,
        [market.id, order.userId],
      )
      if (n.n > config.maxOpenOrders)
        throw new Oops(`You can have up to ${config.maxOpenOrders} waiting orders on one bet.`)
    }
    if (order.act === 'buy' && !question.chores) await checkLimits(db, order.userId, question.id, user)
    if (order.act === 'buy' && question.max_stake) await checkStake(db, order.userId, question)

    const res: Placed = {
      orderId: saved.id,
      questionId: question.id,
      filled,
      waiting,
      cost: total,
      fee: fees,
    }
    await db.query('update requests set response=$3 where user_id=$1 and key=$2', [
      order.userId,
      order.key,
      JSON.stringify(res),
    ])
    return res
  })

/** What has left someone's wallet for this market, less what came back, is the most they can lose in it. That counts waiting
 *  orders and earlier losses, so selling and buying again cannot get around the limit. Starter traders have a budget instead. */
export async function checkStake(db: Db, userId: number, question: any) {
  const found = await one(
    db,
    `select u.is_bot, (select coalesce(-sum(e.amount),0) from transfers t join markets m on m.id=t.market_id
      join entries e on e.transfer_id=t.id
      join accounts a on a.id=e.account_id
        where m.question_id=$2 and a.user_id=$1 and a.kind='wallet')::bigint as spent from users u
        where u.id=$1`,
    [userId, question.id],
  )
  if (!found.is_bot && found.spent > question.max_stake * USD)
    throw new Oops(
      `The most anyone can bet on this is ${question.max_stake} minute${question.max_stake === 1 ? '' : 's'}.`,
    )
}

/** Cash only. Runs after the order is written; throwing undoes the whole order. The wallet lock keeps one person's orders in turn. */
const IN_CHORES =
  '(select q.chores from markets m join questions q on q.id=m.question_id where m.id=trades.market_id)'
async function checkLimits(db: Db, userId: number, questionId: number, user: any) {
  const own = user.next_due ? user.next_daily_limit : user.daily_limit
  const daily = Math.min(config.maxDaily, own ?? config.maxDaily)
  const found = await one(
    db,
    `select
      (select coalesce(sum(p.yes_cost+p.no_cost),0) from positions p join markets m on m.id=p.market_id
        where p.user_id=$1 and m.question_id=$2)::bigint
      + (select coalesce(sum(o.px::bigint*(o.qty-o.filled)*1000),0) from orders o
        join markets m on m.id=o.market_id
      where o.user_id=$1 and o.status='open' and o.act='buy' and m.question_id=$2)::bigint as stake,
      (select coalesce(sum(taker_bought),0) from trades
        where taker_id=$1 and not ${IN_CHORES} and created_at >= date_trunc('day', now()))::bigint
      + (select coalesce(sum(maker_bought),0) from trades
        where maker_id=$1 and not ${IN_CHORES} and created_at >= date_trunc('day', now()))::bigint
      + (select balance from accounts where user_id=$1 and kind='hold' and not chores) as spent,
      (select coalesce(sum(a.balance),0) from accounts a join markets m on m.id=a.market_id
        where m.question_id=$2)::bigint as escrow`,
    [userId, questionId],
  )
  if (found.stake > config.maxAtStake)
    throw new Oops(`The most you can have at stake here is ${usd(config.maxAtStake)}.`)
  if (found.spent > daily)
    throw new Oops(`This is over your ${usd(daily)} bet limit for today, counting waiting orders.`)
  if (found.escrow > config.maxEscrow) throw new Oops('This bet has reached its size limit.')
}

export const cancelOrder = (userId: number, orderId: number) =>
  tx(async db => {
    const o0 = await one(db, 'select market_id from orders where id=$1 and user_id=$2', [orderId, userId])
    if (!o0) throw new Oops('Order not found.', 404)
    const { market, question } = await lockMarket(db, o0.market_id)
    const done = await releaseOrders(db, market.id, question.chores, `and id=${Number(orderId)}`, 'cancel')
    if (!done) throw new Oops('This order already finished.', 409)
    return { questionId: market.question_id as number }
  })

/** Cancel waiting orders and give back what they set aside. The caller holds the market lock. */
export async function releaseOrders(
  db: Db,
  market: number,
  chores: boolean,
  where: string,
  kind: 'cancel' | 'close',
) {
  const orders = await all(
    db,
    `update orders set status='cancelled' where market_id=$1 and status='open' ${where}
      returning user_id, act, side, px, qty-filled as "left"`,
    [market],
  )
  if (!orders.length) return 0
  const people = [...new Set(orders.map(order => order.user_id as number))]
  const cash = await lockCash(db, people, chores)
  const positions = await lockPositions(db, market, people)
  const moves = new Moves()
  for (const order of orders) {
    if (order.act === 'buy') {
      const value = order.px * CENT * order.left
      const account = cash.get(order.user_id)!
      moves.add(account.hold, -value)
      moves.add(account.wallet, value)
    } else {
      const position = positions.get(order.user_id)!
      position[held[order.side as Side]] -= order.left
      position[free[order.side as Side]] += order.left
    }
  }
  await savePositions(db, market, [...positions.values()])
  await post(db, kind, market, moves)
  return orders.length
}
