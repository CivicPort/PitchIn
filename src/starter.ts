import { randomUUID } from 'node:crypto'
import { config, USD } from './config.ts'
import { all, one, Oops, pool, tx } from './db.ts'
import { amount, cancelOrder, place } from './matching.ts'
import { addUser, grant } from './users.ts'

export const MAX_BUDGET = Math.min(1000 * USD, config.maxAtStake)

/** Give a market an automatic trader with a fixed budget that it may lose in full. */
export const addStarter = (admin: number, marketId: number, anchor: number, budget: number) => tx(async c => {
  const m = await one(c, 'select m.question_id, q.state, q.chores from markets m join questions q on q.id=m.question_id where m.id=$1 for no key update of m', [marketId])
  if (!m) throw new Oops('Market not found.', 404)
  if (m.state !== 'OPEN') throw new Oops('Trading is closed.', 409)
  if (budget < 20 * USD || budget > MAX_BUDGET) throw new Oops(`Choose a budget from ${amount(20 * USD, m.chores)} to ${amount(MAX_BUDGET, m.chores)}.`)
  if (await one(c, 'select 1 from starters where market_id=$1', [marketId])) throw new Oops('This market already has a starter trader.', 409)
  const u = await addUser(c, `Starter trader ${marketId}`, 'none', 'member', true)
  await grant(c, u, budget, m.chores)
  if (!m.chores) await c.query('insert into credits (user_id,amount,requested_by,approved_by) values ($1,$2,$3,$3)', [u, budget, admin])
  await c.query('insert into starters values ($1,$2,$3,$4)', [marketId, u, anchor, Math.max(5, Math.floor(budget / USD / 10))])
  await c.query('insert into events (question_id,user_id,text) values ($1,$2,$3)', [m.question_id, admin, `added a starter trader with a budget of ${amount(budget, m.chores)}`])
  return m.question_id as number
})

/** Keep one offer on each side. Its price moves against whatever it has been buying. */
export async function runStarters(): Promise<number[]> {
  const changed: number[] = [], c = await pool.connect()
  try {
    if (!(await one(c, 'select pg_try_advisory_lock(7217) ok')).ok) return [] // another worker has it
    try {
      const due = await all(c, `select s.*, m.question_id, coalesce(p.yes,0) yes, coalesce(p.no,0) no, coalesce(p.yes_held,0) yh, coalesce(p.no_held,0) nh,
          coalesce(o.bids,0) bids, coalesce(o.asks,0) asks, o.ids, w.balance + h.balance cash
        from starters s join markets m on m.id=s.market_id join questions q on q.id=m.question_id and q.state='OPEN' and q.closes_at>now()
        join accounts w on w.user_id=s.user_id and w.kind='wallet' and w.chores=q.chores join accounts h on h.user_id=s.user_id and h.kind='hold' and h.chores=q.chores
        left join positions p on p.market_id=s.market_id and p.user_id=s.user_id
        left join lateral (select count(*) filter (where bid and filled=0) bids, count(*) filter (where not bid and filled=0) asks, array_agg(id) ids
          from orders where market_id=s.market_id and user_id=s.user_id and status='open') o on true`)
      for (const s of due) {
        if (s.bids && s.asks) continue
        const net = s.yes + s.yh - s.no - s.nh
        const mid = Math.min(95, Math.max(5, s.anchor - Math.round(2 * net / s.size)))
        const tries = [ // sell shares it already holds before spending more cash
          { y: mid - 2, sell: 'N', buy: 'Y', have: s.no + s.nh }, { y: mid + 2, sell: 'Y', buy: 'N', have: s.yes + s.yh }] as const
        // If it can no longer afford a side, leave the other side alone instead of replacing it every second.
        const can = tries.map(t => t.have >= s.size || s.cash >= (t.buy === 'Y' ? t.y : 100 - t.y) * 1000 * s.size)
        if ((s.bids || !can[0]) && (s.asks || !can[1])) continue
        for (const id of s.ids ?? []) await cancelOrder(s.user_id, id).catch(ignore)
        for (const [i, t] of tries.entries()) if (can[i]) {
          const sell = t.have >= s.size, side = sell ? t.sell : t.buy
          await place({ userId: s.user_id, marketId: s.market_id, act: sell ? 'sell' : 'buy', side, px: side === 'Y' ? t.y : 100 - t.y, qty: s.size, wait: true, key: randomUUID() }).catch(ignore)
        }
        changed.push(s.question_id)
      }
    } finally { await c.query('select pg_advisory_unlock(7217)') }
  } finally { c.release() }
  return changed
}
const ignore = (e: unknown) => { if (!(e instanceof Oops)) throw e }
