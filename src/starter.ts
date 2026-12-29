import { randomUUID } from 'node:crypto'
import { config, USD } from './config.ts'
import { all, lockNumber, one, Oops, pool, tx } from './db.ts'
import { amount, cancelOrder, place } from './matching.ts'
import { addUser, grant } from './users.ts'

export const MAX_BUDGET = Math.min(1000 * USD, config.maxAtStake)

/** Give a market an automatic trader with a fixed budget that it may lose in full. */
export const addStarter = (admin: number | null, marketId: number, anchor: number, budget: number) =>
  tx(async db => {
    const settings = await one(db, 'select betting, self_only from play_settings for share')
    if (!settings.betting) throw new Oops('Betting is turned off.', 409)
    const market = await one(
      db,
      `select m.question_id, q.state, q.chores, q.about_id from markets m join questions q on q.id=m.question_id
        where m.id=$1 for no key update of m`,
      [marketId],
    )
    if (!market) throw new Oops('Bet not found.', 404)
    if (settings.self_only && !market.about_id) throw new Oops('People can only bet on themselves now.', 409)
    if (market.state !== 'OPEN') throw new Oops('Trading is closed.', 409)
    if (budget < 20 * USD || budget > MAX_BUDGET)
      throw new Oops(
        `Choose a budget from ${amount(20 * USD, market.chores)} to ${amount(MAX_BUDGET, market.chores)}.`,
      )
    if (await one(db, 'select 1 from starters where market_id=$1', [marketId]))
      throw new Oops('This bet already has a starter trader.', 409)
    const traderId = await addUser(db, `Starter trader ${marketId}`, 'none', 'member', true)
    await grant(db, traderId, budget, market.chores)
    if (!market.chores)
      await db.query('insert into credits (user_id,amount,requested_by,approved_by) values ($1,$2,$3,$3)', [
        traderId,
        budget,
        admin,
      ])
    await db.query('insert into starters values ($1,$2,$3,$4)', [
      marketId,
      traderId,
      anchor,
      Math.max(5, Math.floor(budget / USD / 10)),
    ])
    await db.query('insert into events (question_id,user_id,text) values ($1,$2,$3)', [
      market.question_id,
      admin,
      `${admin ? 'added a' : 'A'} starter trader ${admin ? '' : 'joined '}with a budget of ${amount(budget, market.chores)}`,
    ])
    return market.question_id as number
  })

/** The usual starter trader for a Yes or No question, added by the app itself. */
export const addStarterFor = async (question: number) =>
  addStarter(
    null,
    (await one(pool, 'select id from markets where question_id=$1', [question])).id,
    50,
    200 * USD,
  )

/** Keep one offer on each side. Its price moves against whatever it has been buying. */
export async function runStarters(): Promise<number[]> {
  const changed: number[] = []
  const db = await pool.connect()
  try {
    if (!(await one(db, 'select pg_try_advisory_lock($1) ok', [lockNumber(7217)])).ok) return [] // another worker has it
    try {
      const due = await all(
        db,
        `select s.*, m.question_id, coalesce(p.yes,0) yes, coalesce(p.no,0) no, coalesce(p.yes_held,0) yh,
          coalesce(p.no_held,0) nh,
          coalesce(o.bids,0) bids, coalesce(o.asks,0) asks, o.ids, w.balance + h.balance cash
          from starters s join markets m on m.id=s.market_id
            join questions q on q.id=m.question_id and q.state='OPEN' and q.closes_at>now()
            and (select betting and (not self_only or q.about_id is not null) from play_settings)
          join accounts w on w.user_id=s.user_id and w.kind='wallet' and w.chores=q.chores
            join accounts h on h.user_id=s.user_id and h.kind='hold' and h.chores=q.chores
          left join positions p on p.market_id=s.market_id and p.user_id=s.user_id
          left join lateral (select count(*) filter (where bid and filled=0) bids,
            count(*) filter (where not bid and filled=0) asks, array_agg(id) ids
          from orders where market_id=s.market_id and user_id=s.user_id and status='open') o on true`,
      )
      for (const starter of due) {
        if (starter.bids && starter.asks) continue
        const net = starter.yes + starter.yh - starter.no - starter.nh
        const mid = Math.min(95, Math.max(5, starter.anchor - Math.round((2 * net) / starter.size)))
        const tries = [
          // sell shares it already holds before spending more cash
          { y: mid - 2, sell: 'N', buy: 'Y', have: starter.no + starter.nh },
          { y: mid + 2, sell: 'Y', buy: 'N', have: starter.yes + starter.yh },
        ] as const
        // If it can no longer afford a side, leave the other side alone instead of replacing it every second.
        const can = tries.map(
          offer =>
            offer.have >= starter.size ||
            starter.cash >= (offer.buy === 'Y' ? offer.y : 100 - offer.y) * 1000 * starter.size,
        )
        if ((starter.bids || !can[0]) && (starter.asks || !can[1])) continue
        for (const id of starter.ids ?? []) await cancelOrder(starter.user_id, id).catch(ignore)
        for (const [index, offer] of tries.entries())
          if (can[index]) {
            const sell = offer.have >= starter.size
            const side = sell ? offer.sell : offer.buy
            await place({
              userId: starter.user_id,
              marketId: starter.market_id,
              act: sell ? 'sell' : 'buy',
              side,
              px: side === 'Y' ? offer.y : 100 - offer.y,
              qty: starter.size,
              wait: true,
              key: randomUUID(),
            }).catch(ignore)
          }
        changed.push(starter.question_id)
      }
    } finally {
      await db.query('select pg_advisory_unlock($1)', [lockNumber(7217)])
    }
  } finally {
    db.release()
  }
  return changed
}
const ignore = (e: unknown) => {
  if (!(e instanceof Oops)) throw e
}
