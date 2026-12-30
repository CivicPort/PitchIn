// What each market in a bet is worth at the moment.
import { one, type Db } from './db.ts'

/** Every market with its best offers, and the chance to show for it. */
export const MARKETS = `select m.id, m.question_id, m.idx, m.name, m.last_y as last, m.volume, a.balance as escrow,
  b.bid, b.ask,
  case when b.ask - b.bid <= 10 then round((b.ask + b.bid)/2.0)::int else m.last_y end as chance
  from markets m join accounts a on a.market_id=m.id
  left join lateral (select (select max(y) from orders where market_id=m.id and status='open' and bid) as bid,
  (select min(y) from orders where market_id=m.id and status='open' and not bid) as ask) b on true`
/** What someone's bets, and shares at today's chances, are worth in cash markets and in chores markets. */
export const betWorth = (db: Db, user: number) =>
  one(
    db,
    `select coalesce(sum(v) filter (where not chores),0)::bigint*1000 v,
      coalesce(sum(v) filter (where chores),0)::bigint*1000
        + (select coalesce(sum(amount),0) from bets where user_id=$1 and status='open')::bigint
        + (select coalesce(sum(paid_in),0) from backings where parent_id=$1 and status='open')::bigint mv from (
        select q.chores, (p.yes+p.yes_held)*coalesce(x.chance,50)+(p.no+p.no_held)*(100-coalesce(x.chance,50)) v
          from positions p join (${MARKETS}) x on x.id=p.market_id join questions q on q.id=x.question_id
          where p.user_id=$1 and p.yes+p.yes_held+p.no+p.no_held>0) y`,
    [user],
  ) as Promise<{ v: number; mv: number }>
