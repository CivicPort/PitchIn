// The only module that writes cash. Balances follow from entries through a database trigger.
import type { Db } from './db.ts'
import { all, one } from './db.ts'
import { USD } from './config.ts'

export type Cash = { wallet: number; hold: number; walletBalance: number; holdBalance: number }

/** Lock these people's cash wallets, or their minutes for a chores market, always in the same order so transactions cannot deadlock. */
export async function lockCash(db: Db, users: number[], chores: boolean) {
  const rows = await all(
    db,
    `select id, user_id, kind, balance from accounts
    where user_id = any($1) and chores = $2 order by id for no key update`,
    [users, chores],
  )
  const cash = new Map<number, Cash>()
  for (const row of rows) {
    const person = cash.get(row.user_id) ?? { wallet: 0, hold: 0, walletBalance: 0, holdBalance: 0 }
    if (row.kind === 'wallet') {
      person.wallet = row.id
      person.walletBalance = row.balance
    } else {
      person.hold = row.id
      person.holdBalance = row.balance
    }
    cash.set(row.user_id, person)
  }
  return cash
}
export const accountId = async (db: Db, kind: 'house' | 'issuance') =>
  (await one(db, 'select id from accounts where kind=$1', [kind])).id as number
export const escrowOf = (db: Db, market: number) =>
  one(db, 'select id, balance from accounts where market_id=$1', [market]) as Promise<{
    id: number
    balance: number
  }>

export class Moves {
  map = new Map<number, number>()
  add(account: number, amount: number) {
    this.map.set(account, (this.map.get(account) ?? 0) + amount)
  }
  get(account: number) {
    return this.map.get(account) ?? 0
  }
}
/** `why` is for a change a parent makes by hand. */
export async function post(
  db: Db,
  kind: string,
  market: number | null,
  moves: Moves,
  why?: { note: string; by: number },
) {
  const e = [...moves.map].filter(([, a]) => a !== 0)
  if (!e.length) return
  await db.query(
    `with t as (insert into transfers (kind, market_id, note, by_user) values ($1,$2,$5,$6) returning id)
    insert into entries (transfer_id, account_id, amount)
    select t.id, x.a, x.m from t, unnest($3::bigint[], $4::bigint[]) x(a, m)`,
    [kind, market, e.map(x => x[0]), e.map(x => x[1]), why?.note ?? null, why?.by ?? null],
  )
}

/** Recheck every ledger rule from the raw rows. An empty list means all is well. */
/** What each person has put in, less what they got back, for these kinds of transfer. */
const netByPerson = (kinds: string) => `select a.user_id, -sum(e.amount) n from transfers t
  join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id
  where t.kind in (${kinds}) and a.user_id is not null group by 1`

export async function audit(db: Db): Promise<string[]> {
  const checks: [string, string][] = [
    ['transfer not zero', `select transfer_id id from entries group by 1 having sum(amount) <> 0`],
    [
      'balance differs from entries',
      `select a.id from accounts a left join entries e on e.account_id=a.id
      where a.kind not in ('house','issuance') group by a.id having a.balance <> coalesce(sum(e.amount),0)`,
    ],
    [
      'yes and no shares differ',
      `select market_id id from positions group by 1
      having sum(yes+yes_held) <> sum(no+no_held)`,
    ],
    [
      'escrow does not match shares',
      `select a.market_id id from accounts a left join positions p on p.market_id=a.market_id
        where a.kind='escrow' group by a.market_id,
          a.balance having a.balance <> coalesce(sum(p.yes+p.yes_held),0)*${USD}`,
    ],
    [
      'cash set aside does not match orders',
      `select a.user_id id from accounts a left join (select o.*, q.chores from orders o
        join markets m on m.id=o.market_id join questions q on q.id=m.question_id) o on o.user_id=a.user_id
          and o.chores=a.chores and o.status='open' and o.act='buy'
        where a.kind='hold' group by a.id, a.user_id,
          a.balance having a.balance <> coalesce(sum(o.px::bigint*(o.qty-o.filled)*1000),0)`,
    ],
    [
      'shares set aside do not match orders',
      `select p.user_id id from positions p left join orders o
      on o.user_id=p.user_id and o.market_id=p.market_id and o.status='open' and o.act='sell'
      group by p.market_id, p.user_id, p.yes_held, p.no_held
      having p.yes_held <> coalesce(sum(o.qty-o.filled) filter (where o.side='Y'),0)
          or p.no_held <> coalesce(sum(o.qty-o.filled) filter (where o.side='N'),0)`,
    ],
    [
      'house fees differ',
      `select 0 id where (select coalesce(sum(house_fees),0) from markets) <>
      (select coalesce(sum(e.amount),0) from entries e join accounts a on a.id=e.account_id where a.kind='house')`,
    ],
    [
      'cash and minutes mixed',
      `select t.id from transfers t join markets m on m.id=t.market_id join questions q on q.id=m.question_id
        join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id
          where a.user_id is not null and a.chores <> q.chores`,
    ],
    [
      'finished question still holds escrow',
      `select q.id from questions q join markets m on m.question_id=q.id
      join accounts a on a.market_id=m.id where q.state in ('PAID','VOID') and a.balance<>0`,
    ],
    [
      'loans do not match the ledger',
      `select coalesce(o.user_id, l.user_id) id from
        (select user_id, sum(down * ${USD}::bigint + paid) n from loans where status in ('open','paid','forgiven') group by 1) o
        full join (${netByPerson("'loan_down','loan_pay'")}) l on l.user_id=o.user_id
        where coalesce(o.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'bank does not match the ledger',
      `select coalesce(b.user_id, l.user_id) id from
        (select user_id, sum(amount) filter (where kind<>'growth') n, sum(amount) total from bank_moves group by 1) b
        full join (${netByPerson("'bank_in','bank_out'")}) l on l.user_id=b.user_id
        where coalesce(b.n,0) <> coalesce(l.n,0) or b.total < 0`,
    ],
    [
      'bets do not match the ledger',
      `select coalesce(b.user_id, l.user_id) id from
        (select user_id, sum(amount - case status when 'won' then pays when 'returned' then amount else 0 end) n
          from bets group by 1) b
        full join (${netByPerson("'bet_in','bet_out'")}) l on l.user_id=b.user_id
        where coalesce(b.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'what parents added does not match the ledger',
      `select coalesce(b.user_id, l.user_id) id from
        (select q.about_id user_id, -sum(b.amount) n from backings b join questions q on q.id=b.question_id
          where b.status='paid' group by 1) b
        full join (${netByPerson("'match'")}) l on l.user_id=b.user_id
        where coalesce(b.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'what backers put in does not match the ledger',
      `select coalesce(b.user_id, l.user_id) id from
        (select parent_id user_id, sum(paid_in) n from backings where status in ('open','paid') group by 1) b
        full join (${netByPerson("'back_in','back_out'")}) l on l.user_id=b.user_id
        where coalesce(b.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'finished question still has open bets',
      `select q.id from questions q join bets b on b.question_id=q.id and b.status='open' where q.state in ('PAID','VOID')
        union select q.id from questions q join backings b on b.question_id=q.id and b.status='open' where q.state in ('PAID','VOID')`,
    ],
    [
      'bonds do not match the ledger',
      `select coalesce(b.user_id, l.user_id) id from
        (select user_id, sum(amount - coalesce(paid,0)) n from bonds group by 1) b
        full join (${netByPerson("'bond_in','bond_out'")}) l on l.user_id=b.user_id
        where coalesce(b.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'fund does not match the ledger',
      `select coalesce(f.user_id, l.user_id) id from
        (select user_id, sum(case when kind='sell' then -coalesce(paid,0) when status='cancelled' then 0 else amount end) n
          from fund_orders group by 1) f
        full join (${netByPerson("'fund_in','fund_out','fund_back'")}) l on l.user_id=f.user_id
        where coalesce(f.n,0) <> coalesce(l.n,0)`,
    ],
    [
      'fund shares do not match orders',
      `select coalesce(h.user_id, o.user_id) id from fund_holdings h
        full join (select user_id, fund, sum(case kind when 'buy' then shares else -shares end) n
          from fund_orders where status='done' group by 1, 2) o on o.user_id=h.user_id and o.fund=h.fund
        where coalesce(h.shares,0) <> coalesce(o.n,0)`,
    ],
  ]
  const out: string[] = []
  for (const [name, sql] of checks)
    for (const row of await all(db, sql + ' limit 5')) out.push(`${name}: ${row.id}`)
  return out
}

const PAGE = 20
/** Everything in and out of someone's wallet, newest first, a page at a time. `before` is the last line already seen. */
export async function ledgerPage(db: Db, user: number, before = Number.MAX_SAFE_INTEGER) {
  const lines = await all(
    db,
    `select t.id, t.kind, t.created_at, sum(e.amount)::bigint amount, q.title, a.chores, t.note, b.name as by from entries e
      join accounts a on a.id=e.account_id join transfers t on t.id=e.transfer_id
      left join markets m on m.id=t.market_id left join questions q on q.id=m.question_id
      left join users b on b.id=t.by_user
        where a.user_id=$1 and a.kind='wallet' and t.id<$2
        group by t.id, q.title, a.chores, b.name order by t.id desc limit ${PAGE + 1}`,
    [user, before],
  )
  return { lines: lines.slice(0, PAGE), more: lines.length > PAGE }
}
