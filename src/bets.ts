// Bets of minutes that need nobody on the other side. The app pays right answers and keeps wrong ones, so what someone
// lost can be shown to them in one place.
import { USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { accountId, lockCash, Moves, post, type Cash } from './ledger.ts'
import { isOverdue, LATE } from './loans.ts'
import { checkStake } from './matching.ts'
import { PLAYS } from './users.ts'

/** Every answer counts as equally likely, so a bet pays one share for each: double for Yes or No. */
const paysFor = (amount: number, markets: number) => amount * Math.max(2, markets)

export const placeBet = (user: number, question: number, outcome: number, minutes: number, key: string) =>
  tx(async db => {
    // Settling takes this lock too, so a bet is either in before the result or not at all.
    const q = await one(
      db,
      `select q.*, q.closes_at > clock_timestamp() in_time, s.betting, s.self_only from questions q, play_settings s
        where q.id=$1 for no key update of q`,
      [question],
    )
    if (!q) throw new Oops('Bet not found.', 404)
    if (await one(db, 'select 1 from bets where user_id=$1 and key=$2', [user, key])) return
    if (!q.chores) throw new Oops('This one is played with cash, so trade shares instead.', 409)
    if (q.state === 'ASKED') throw new Oops('An admin has to approve this first.', 409)
    if (q.state !== 'OPEN' || !q.in_time) throw new Oops('Betting on this has closed.', 409)
    if (!q.betting) throw new Oops('Betting is turned off.', 409)
    if (q.self_only && user !== q.about_id) throw new Oops('You can only bet on yourself now.', 403)
    if (q.private && user !== q.about_id) throw new Oops('Only the person it is about can bet on this.', 403)
    if (user === q.resolver_id || user === q.reviewer_id)
      throw new Oops('The resolver and reviewer cannot bet on this.', 403)
    const markets = await all(db, 'select id from markets where question_id=$1 order by idx', [question])
    if (outcome >= Math.max(2, markets.length)) throw new Oops('Choose one of the outcomes.')
    if (user === q.about_id && outcome !== 0) throw new Oops('You can only bet Yes on yourself.', 403)
    const mine = (await lockCash(db, [user], true)).get(user)!
    if (
      await one(db, 'select 1 from bets where user_id=$1 and question_id=$2 and outcome<>$3', [
        user,
        question,
        outcome,
      ])
    )
      throw new Oops('You already bet on a different answer here.', 409)
    const { paused } = await one(db, 'select paused_until > now() as paused from users where id=$1', [user])
    if (paused) throw new Oops('You have paused your own betting.', 403)
    if (await isOverdue(db, user)) throw new Oops(LATE, 409)
    const amount = minutes * USD
    if (mine.walletBalance < amount)
      throw new Oops(`You have ${Math.floor(mine.walletBalance / USD)} minutes to bet.`, 409)
    const moves = new Moves()
    moves.add(mine.wallet, -amount)
    moves.add(await accountId(db, 'issuance'), amount)
    await post(db, 'bet_in', markets[0].id, moves)
    await db.query(
      'insert into bets (user_id, question_id, outcome, amount, pays, key) values ($1,$2,$3,$4,$5,$6)',
      [user, question, outcome, amount, paysFor(amount, markets.length), key],
    )
    if (q.max_stake) await checkStake(db, user, q)
  })

/** Everyone whose wallet can change when this ends: people who bet, and parents who backed them. */
export const bettors = async (db: Db, question: number) =>
  (
    await all(
      db,
      `select user_id from bets where question_id=$1 and status='open'
        union select parent_id from backings where question_id=$1 and status='open'`,
      [question],
    )
  ).map(r => r.user_id as number)
/** Pays right answers, or gives every bet back when `result` is null. The caller holds the question and these wallets. */
export async function settleBets(
  db: Db,
  question: number,
  market: number,
  result: number | null,
  cash: Map<number, Cash>,
) {
  const ended = await all(
    db,
    `update bets set ended_at=clock_timestamp(), status=case when $2::int is null then 'returned' when outcome=$2 then 'won' else 'lost' end
      where question_id=$1 and status='open'
      returning user_id, amount, case status when 'won' then pays when 'returned' then amount else 0 end::bigint got`,
    [question, result],
  )
  const moves = new Moves()
  const bank = await accountId(db, 'issuance')
  for (const bet of ended) {
    moves.add(cash.get(bet.user_id)!.wallet, bet.got)
    moves.add(bank, -bet.got)
  }
  await post(db, 'bet_out', market, moves)
  const extra = await payBackers(db, question, market, result, ended, cash)
  return ended.map(bet => ({ ...bet, got: bet.got + (extra && extra.bet === bet ? extra.minutes : 0) })) as {
    user_id: number
    amount: number
    got: number
  }[]
}

/**
 * A parent adds to what someone gets for doing what they bet they would. `minutes` is the new total, which can go up and
 * never down. A parent who plays puts in their own. One who does not has none, so theirs are new, like a birthday gift.
 */
export const backBet = (parent: number, question: number, minutes: number) =>
  tx(async db => {
    const q = await one(
      db,
      'select *, closes_at > clock_timestamp() in_time from questions where id=$1 for no key update',
      [question],
    )
    if (!q) throw new Oops('Bet not found.', 404)
    if (!q.about_id) throw new Oops('You can only add minutes to a bet someone makes on themselves.', 409)
    if (parent === q.about_id) throw new Oops('Another parent has to back this one.', 403)
    if (q.state !== 'OPEN' || !q.in_time) throw new Oops('Betting on this has closed.', 409)
    const mine = (await lockCash(db, [parent], true)).get(parent)!
    const before = await one(
      db,
      'select amount, paid_in from backings where question_id=$1 and parent_id=$2',
      [question, parent],
    )
    const amount = minutes * USD
    if (before && amount < before.amount)
      throw new Oops('You already promised more than that, and a promise cannot go down.', 409)
    const paidIn = before?.paid_in ?? 0
    const { plays } = await one(db, `select ${PLAYS} plays from users u where id=$1`, [parent])
    const due = plays ? amount - paidIn : 0
    if (mine.walletBalance < due)
      throw new Oops(`You have ${Math.floor(mine.walletBalance / USD)} minutes to add.`, 409)
    await db.query(
      `insert into backings (question_id, parent_id, amount, paid_in) values ($1,$2,$3,$4)
        on conflict (question_id, parent_id) do update set amount=excluded.amount, paid_in=excluded.paid_in`,
      [question, parent, amount, paidIn + due],
    )
    const added = minutes - (before?.amount ?? 0) / USD
    if (added)
      await db.query('insert into events (question_id, user_id, text) values ($1,$2,$3)', [
        question,
        parent,
        `put ${added} ${added === 1 ? 'minute' : 'minutes'} behind this`,
      ])
    await moveBacking(db, 'back_in', q.title, parent, mine, -due)
  })

/** What parents added to someone's open bets that they have not been told about yet. */
export const cheersFor = (db: Db, user: number) =>
  all(
    db,
    `select b.question_id question, b.parent_id parent, u.name, q.title, b.amount, b.amount-b.told added,
        exists (select 1 from bets x where x.question_id=q.id and x.user_id=$1) bet
      from backings b join questions q on q.id=b.question_id join users u on u.id=b.parent_id
      where q.about_id=$1 and b.status='open' and b.told<b.amount order by b.created_at`,
    [user],
  )
/** `amount` is the total they were shown, so minutes added while they were reading are still news. */
export const sawCheer = (db: Db, user: number, question: number, parent: number, amount: number) =>
  db.query(
    `update backings b set told=greatest(told, least($4::bigint, amount)) from questions q
      where q.id=b.question_id and q.about_id=$1 and b.question_id=$2 and b.parent_id=$3`,
    [user, question, parent, amount],
  )

/** Not tied to the bet's market, because a parent who backs a bet is not betting and cannot win or lose it. */
async function moveBacking(
  db: Db,
  kind: 'back_in' | 'back_out',
  title: string,
  parent: number,
  cash: Cash,
  amount: number,
) {
  const moves = new Moves()
  moves.add(cash.wallet, amount)
  moves.add(await accountId(db, 'issuance'), -amount)
  await post(db, kind, null, moves, { note: title.slice(0, 60), by: parent })
}
/** Pays what parents promised when the person bet on themselves and did it. If not, parents get back what they put in. */
async function payBackers(
  db: Db,
  question: number,
  market: number,
  result: number | null,
  ended: any[],
  cash: Map<number, Cash>,
) {
  const { about_id, title } = await one(db, 'select about_id, title from questions where id=$1', [question])
  const bet = result === 0 ? ended.find(b => b.user_id === about_id) : undefined
  const promised = await all(
    db,
    `update backings set status=$2 where question_id=$1 and status='open' returning parent_id, amount, paid_in`,
    [question, bet ? 'paid' : 'unused'],
  )
  if (!bet) {
    for (const { parent_id, paid_in } of promised)
      await moveBacking(db, 'back_out', title, parent_id, cash.get(parent_id)!, paid_in)
    return
  }
  const minutes = promised.reduce((sum, b) => sum + b.amount, 0) as number
  const moves = new Moves()
  moves.add(cash.get(about_id)!.wallet, minutes)
  moves.add(await accountId(db, 'issuance'), -minutes)
  await post(db, 'match', market, moves)
  return { bet, minutes }
}

/** The lost bucket: each finished bet someone came out behind on, newest first, and how much they won in the others. */
export async function lostBucket(db: Db, user: number) {
  const nets = await all(
    db,
    `select q.id, q.title, sum(e.amount)::bigint net from accounts a
      join entries e on e.account_id=a.id join transfers t on t.id=e.transfer_id
      join markets m on m.id=t.market_id join questions q on q.id=m.question_id
      where a.user_id=$1 and a.chores and q.state in ('PAID','VOID') group by q.id order by max(t.id) desc`,
    [user],
  )
  const lost = nets.filter(bet => bet.net < 0).map(({ id, title, net }) => ({ id, title, amount: -net }))
  return {
    total: lost.reduce((sum, bet) => sum + bet.amount, 0) as number,
    won: nets.reduce((sum, bet) => sum + Math.max(0, bet.net), 0) as number,
    lost,
  }
}
