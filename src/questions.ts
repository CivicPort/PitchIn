import { categories, config, USD } from './config.ts'
import { bettors, settleBets } from './bets.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { escrowOf, lockCash, Moves, post } from './ledger.ts'
import { amount, releaseOrders } from './matching.ts'

export type NewQuestion = {
  title: string
  category: string
  closesAt: Date
  outcomes: string[]
  resolverId: number
  reviewerId: number
  aboutId?: number | null
  maxStake?: number
  private?: boolean
}
const log = (db: Db, questionId: number, user: number | null, text: string) =>
  db.query('insert into events (question_id, user_id, text) values ($1,$2,$3)', [questionId, user, text])

/** Whether person $1 may see question q. Everyone may, unless it is private. */
export const MAY_SEE = `(not q.private or $1 in (q.about_id, q.creator_id, q.resolver_id, q.reviewer_id)
  or exists (select 1 from users where id=$1 and role='admin'))`
/** Answers as if the question does not exist when it is private and not for this person. */
export async function mustSee(db: Db, user: number, question: number) {
  if (!(await one(db, `select 1 from questions q where q.id=$2 and ${MAY_SEE}`, [user, question])))
    throw new Oops('Bet not found.', 404)
}

const isParent = async (db: Db, user: number) =>
  !!(await one(db, `select 1 from users where id=$1 and role='admin'`, [user]))

export const createQuestion = (creator: number, draft: NewQuestion) =>
  tx(async db => {
    const rate = Object.hasOwn(categories, draft.category) ? categories[draft.category] : undefined
    if (rate === undefined) throw new Oops('Choose a category from the list.')
    const outcomes = draft.outcomes.map(o => o.trim()).filter(Boolean)
    if (
      outcomes.length === 1 ||
      outcomes.length > 8 ||
      new Set(outcomes.map(o => o.toLowerCase())).size < outcomes.length
    )
      throw new Oops('Enter 2 to 8 different outcomes, or none for Yes or No.')
    if (outcomes.some(o => o.length > 60)) throw new Oops('Keep each outcome to 60 characters or fewer.')
    if (!(draft.closesAt.getTime() > Date.now())) throw new Oops('Choose a closing time in the future.')
    const staff = await all(db, 'select id, role from users where id=any($1) and not is_bot', [
      [draft.resolverId, draft.reviewerId],
    ])
    if (staff.length !== new Set([draft.resolverId, draft.reviewerId]).size)
      throw new Oops('Choose a resolver and a reviewer from the list.')
    // A parent may do both, for homes with only one. Kids check each other.
    if (staff.length === 1 && staff[0].role !== 'admin')
      throw new Oops('Choose two different people as resolver and reviewer. Only an admin can be both.')
    // The lock keeps betting from being turned off halfway through opening a market.
    const { chores, betting, self_only, bet_cap } = await one(
      db,
      'select chores, betting, self_only, bet_cap from play_settings for share',
    )
    if (!betting) throw new Oops('Betting is turned off.', 409)
    const about = draft.aboutId ?? null
    const hidden = draft.private ?? false
    if (hidden && about === null) throw new Oops('Only a bet about someone can be private.')
    const max = chores ? (draft.maxStake ?? bet_cap) : null
    // A parent can set a higher limit on one bet, for a big goal such as the honor roll. Not on their own.
    const trusted = about !== creator && (await isParent(db, creator))
    if (max !== null && max > bet_cap && !trusted)
      throw new Oops(`The highest limit allowed is ${bet_cap} minutes.`)
    if (self_only && about === null) throw new Oops('People can only bet on themselves now.', 409)
    if (about !== null) {
      if (!chores) throw new Oops('Bets about a person use minutes, so turn on chores first.')
      if (outcomes.length) throw new Oops('A bet about a person has to be a Yes or No question.')
      if (about === draft.resolverId || about === draft.reviewerId)
        throw new Oops('The person it is about cannot decide the result.')
      if (
        !(await one(
          db,
          `select 1 from users
            where id=$1 and not is_bot and ($1=$2 or exists (select 1 from users where id=$2 and role='admin'))`,
          [about, creator],
        ))
      )
        throw new Oops('Only that person or an admin can open this.', 403)
    }
    // Right answers are paid with new minutes, so an admin looks at every bet of minutes first. Opening it is a yes.
    const ask = chores && !(await isParent(db, creator))
    const question = await one(
      db,
      `insert into questions (title,category,fee_rate,closes_at,creator_id,resolver_id,reviewer_id,chores,about_id,max_stake,state,private)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [
        draft.title.trim(),
        draft.category,
        chores ? 0 : rate,
        draft.closesAt,
        creator,
        draft.resolverId,
        draft.reviewerId,
        chores,
        about,
        max,
        ask ? 'ASKED' : 'OPEN',
        hidden,
      ],
    )
    for (const [i, name] of (outcomes.length ? outcomes : ['Yes']).entries()) {
      const market = await one(
        db,
        'insert into markets (question_id, idx, name) values ($1,$2,$3) returning id',
        [question.id, i, name],
      )
      await db.query(`insert into accounts (kind, market_id) values ('escrow',$1)`, [market.id])
    }
    await log(db, question.id, creator, ask ? 'asked for approval' : 'opened the bet')
    return question.id as number
  })

/** Question first, then its markets in order. Placing an order only ever locks one market, so this cannot deadlock. */
async function lockQuestion(db: Db, id: number) {
  const question = await one(db, 'select * from questions where id=$1 for no key update', [id])
  if (!question) throw new Oops('Bet not found.', 404)
  const markets = await all(db, 'select * from markets where question_id=$1 order by id for no key update', [
    id,
  ])
  return { question, markets }
}
const outcomeName = (markets: any[], result: number) =>
  markets.length === 1 ? ['Yes', 'No'][result] : markets[result]?.name
const need = (ok: boolean, message: string, status = 403) => {
  if (!ok) throw new Oops(message, status)
}
const checkResult = (markets: any[], result: number) =>
  need(
    Number.isInteger(result) && outcomeName(markets, result) !== undefined && result >= 0,
    'Choose one of the outcomes.',
    400,
  )

/** Ends a bet that never opened. Nobody could bet on it, so there is nothing to pay back. */
async function neverOpen(db: Db, question: any, by: number | null, why: string) {
  await db.query(`update questions set state='VOID', not_approved=true, closed_at=now() where id=$1`, [
    question.id,
  ])
  await log(db, question.id, by, why)
}

async function doClose(db: Db, question: any, markets: any[], by: number | null) {
  for (const market of markets) await releaseOrders(db, market.id, question.chores, '', 'close')
  await db.query(`update questions set state='CLOSED', closed_at=now() where id=$1`, [question.id])
  await log(db, question.id, by, by ? 'closed betting early' : 'Closing time reached. Betting closed.')
}

async function settle(db: Db, question: any, markets: any[], result: number | null) {
  let paid = 0
  const people = (
    await all(db, 'select distinct user_id from positions where market_id=any($1)', [
      markets.map(market => market.id),
    ])
  ).map(r => r.user_id as number)
  const cash = await lockCash(
    db,
    [...new Set([...people, ...(await bettors(db, question.id))])],
    question.chores,
  )
  const sums = new Map<number, { in: number; out: number }>()
  for (const bet of await settleBets(db, question.id, markets[0].id, result, cash)) {
    const total = sums.get(bet.user_id) ?? { in: 0, out: 0 }
    sums.set(bet.user_id, { in: total.in + bet.amount, out: total.out + bet.got })
    paid += bet.got
  }
  for (const market of markets) {
    const win =
      result === null
        ? null
        : markets.length === 1
          ? result === 0
            ? 'yes'
            : 'no'
          : market.idx === result
            ? 'yes'
            : 'no'
    const moves = new Moves()
    const escrow = await escrowOf(db, market.id)
    for (const position of await all(db, 'select * from positions where market_id=$1', [market.id])) {
      const pays = win === null ? ((position.yes + position.no) * USD) / 2 : position[win] * USD
      moves.add(cash.get(position.user_id)!.wallet, pays)
      moves.add(escrow.id, -pays)
      paid += pays
      const total = sums.get(position.user_id) ?? { in: 0, out: 0 }
      total.in += position.yes_cost + position.no_cost
      total.out += pays
      sums.set(position.user_id, total)
    }
    if (escrow.balance + moves.get(escrow.id) !== 0)
      throw new Error(`escrow for market ${market.id} would not end at zero`)
    await db.query('update positions set yes=0, no=0, yes_cost=0, no_cost=0 where market_id=$1', [market.id])
    await post(db, 'payout', market.id, moves)
  }
  const totals = [...sums].filter(([, v]) => v.in || v.out)
  await db.query(
    `insert into settlements (question_id,user_id,paid_in,received) select $1, x.*
      from unnest($2::bigint[],$3::bigint[],$4::bigint[]) x`,
    [question.id, totals.map(x => x[0]), totals.map(x => x[1].in), totals.map(x => x[1].out)],
  )
  await db.query('update questions set state=$2, result=$3, paid_total=$4 where id=$1', [
    question.id,
    result === null ? 'VOID' : 'PAID',
    result,
    paid,
  ])
  await log(db, question.id, null, `${amount(paid, question.chores)} was paid out`)
}
const escrowTotal = async (db: Db, questionId: number) =>
  (
    await one(
      db,
      `select coalesce(sum(a.balance),0)::bigint t from accounts a join markets m on m.id=a.market_id
        where m.question_id=$1`,
      [questionId],
    )
  ).t as number

const act = (id: number, fn: (db: Db, question: any, markets: any[]) => Promise<unknown>) =>
  tx(async db => {
    const { question, markets } = await lockQuestion(db, id)
    await fn(db, question, markets)
  })

export const closeEarly = (id: number, user: number) =>
  act(id, async (db, question, markets) => {
    need(user === question.resolver_id, 'Only the resolver can close trading.')
    need(question.state === 'OPEN', 'Trading is already closed.', 409)
    await doClose(db, question, markets, user)
  })
export const postResult = (id: number, user: number, result: number) =>
  act(id, async (db, question, markets) => {
    need(user === question.resolver_id, 'Only the resolver can post the result.')
    need(question.state === 'CLOSED', 'This bet is not waiting for a result.', 409)
    checkResult(markets, result)
    await db.query(
      `update questions set state='POSTED', result=$2, challenge_until=now()+make_interval(secs=>$3) where id=$1`,
      [id, result, config.challengeSeconds],
    )
    await log(db, id, user, `posted the result: ${outcomeName(markets, result)}`)
  })
export const challenge = (id: number, user: number, reason: string) =>
  act(id, async (db, question, markets) => {
    need(question.state === 'POSTED', 'This result can no longer be challenged.', 409)
    need(reason.trim().length >= 5, 'Say briefly why the result is wrong.', 400)
    const held = await one(
      db,
      `select (select coalesce(sum(yes+no),0) from positions where market_id=any($1) and user_id=$2)
        + (select count(*) from bets where question_id=$3 and user_id=$2) n`,
      [markets.map(market => market.id), user, id],
    )
    need(held.n > 0, 'Only people with a bet here can challenge.')
    await db.query(`update questions set state='REVIEW' where id=$1`, [id])
    await log(db, id, user, `challenged the result: ${reason.trim().slice(0, 300)}`)
  })
/** A parent lets people put more on one bet. It never goes down, so nobody is left over the limit. */
export const raiseLimit = (id: number, user: number, minutes: number) =>
  act(id, async (db, question) => {
    need((await isParent(db, user)) && user !== question.about_id, 'Another admin has to decide this.')
    need(question.chores && question.max_stake, 'This bet has no limit in minutes.', 409)
    need(['ASKED', 'OPEN'].includes(question.state), 'Betting on this has closed.', 409)
    need(minutes > question.max_stake, `The limit is already ${question.max_stake} minutes.`, 409)
    await db.query('update questions set max_stake=$2 where id=$1', [id, minutes])
    await log(db, id, user, `raised the limit from ${question.max_stake} to ${minutes} minutes`)
  })
/** An admin says yes or no to a bet that someone else wants to open. */
export const decideSelfBet = (id: number, user: number, ok: boolean) =>
  act(id, async (db, question) => {
    need(question.state === 'ASKED', 'This was already decided.', 409)
    const admin = await one(db, `select 1 from users where id=$1 and role='admin'`, [user])
    need(admin && user !== question.about_id, 'Another admin has to decide this.')
    if (!ok) return neverOpen(db, question, user, 'did not approve this')
    const { betting, in_time } = await one(
      db,
      'select betting, $1::timestamptz > clock_timestamp() as in_time from play_settings for share',
      [question.closes_at],
    )
    need(betting, 'Betting is turned off.', 409)
    need(in_time, 'The closing time has passed.', 409)
    await db.query(`update questions set state='OPEN' where id=$1`, [id])
    await log(db, id, user, 'approved this')
  })

export const approve = (id: number, user: number, ok: boolean) =>
  act(id, async (db, question, markets) => {
    need(user === question.reviewer_id, 'Only the reviewer can do this.')
    need(question.state === 'APPROVAL', 'This bet is not waiting for approval.', 409)
    await log(db, id, user, ok ? 'approved the payout' : 'held the payout for review')
    if (ok) await settle(db, question, markets, question.result)
    else await db.query(`update questions set state='REVIEW' where id=$1`, [id])
  })
/** The reviewer's final decision. A null result voids the market: every share pays 50 cents. */
export const rule = (id: number, user: number, result: number | null) =>
  act(id, async (db, question, markets) => {
    need(user === question.reviewer_id, 'Only the reviewer can do this.')
    need(question.state === 'REVIEW', 'This bet is not under review.', 409)
    if (result !== null) checkResult(markets, result)
    await log(db, id, user, result === null ? 'called the bet off' : `ruled: ${outcomeName(markets, result)}`)
    await settle(db, question, markets, result)
  })

/** The other people's waiting orders in a market about someone. Starter traders stay. */
const OTHERS = `o.user_id <> q.about_id and not exists (select 1 from users u where u.id=o.user_id and u.is_bot)`

/**
 * When betting is off, or only on yourself, hand back waiting orders that are no longer allowed and close markets nobody
 * has bet on. Bets already made play out as normal. The worker runs this too, so nothing is left behind if the first try
 * is interrupted.
 */
export async function stopBetting(pool: Db): Promise<number[]> {
  const due = await all(
    pool,
    `select q.id from questions q, play_settings s where (q.state='ASKED' and not s.betting) or q.state='OPEN' and case
      when s.betting and not s.self_only then false
      when s.betting and q.about_id is not null then exists (
        select 1 from orders o join markets m on m.id=o.market_id
        where m.question_id=q.id and o.status='open' and ${OTHERS})
      else exists (select 1 from orders o join markets m on m.id=o.market_id
          where m.question_id=q.id and o.status='open')
        or not exists (select 1 from positions p join markets m on m.id=p.market_id
          where m.question_id=q.id and p.yes+p.no+p.yes_held+p.no_held>0)
        and not exists (select 1 from bets where question_id=q.id) end order by q.id`,
  )
  for (const { id } of due) await tx(db => stopOne(db, id))
  return due.map(d => d.id)
}
async function stopOne(db: Db, id: number) {
  const { question, markets } = await lockQuestion(db, id)
  const settings = await one(db, 'select betting, self_only from play_settings for share')
  if (question.state === 'ASKED' && !settings.betting)
    return neverOpen(db, question, null, 'Betting was turned off before anyone approved this')
  if (question.state !== 'OPEN' || (settings.betting && !settings.self_only)) return
  if (settings.betting && question.about_id) {
    const others = `and id in (select o.id from orders o join questions q on q.id=${Number(id)} where ${OTHERS})`
    for (const market of markets) await releaseOrders(db, market.id, question.chores, others, 'close')
    await log(db, id, null, 'Only bets on yourself are allowed now, so other waiting orders were returned')
    return
  }
  for (const market of markets) await releaseOrders(db, market.id, question.chores, '', 'close')
  await log(db, id, null, 'Betting on this ended, so waiting orders were returned')
  const held = await one(
    db,
    `select (select coalesce(sum(yes+no),0) from positions where market_id=any($1))
      + (select count(*) from bets where question_id=$2) n`,
    [markets.map(m => m.id), id],
  )
  if (!held.n) {
    await db.query('update questions set closed_at=now() where id=$1', [id])
    await settle(db, question, markets, null)
  }
}

/** Move along anything whose time has come. Safe to run from several workers at once. */
export async function tick(pool: Db): Promise<number[]> {
  const due = await all(
    pool,
    `select id from questions where (state in ('OPEN','ASKED') and closes_at <= now())
    or (state='POSTED' and challenge_until <= now())
    or (state='CLOSED' and closed_at <= now()-make_interval(secs=>$1)) order by id limit 50`,
    [config.resultDeadlineSeconds],
  )
  for (const { id } of due)
    await tx(async db => {
      const { question, markets } = await lockQuestion(db, id)
      const time = await one(
        db,
        `select $1::timestamptz <= now() close, $2::timestamptz <= now() quiet,
          $3::timestamptz <= now()-make_interval(secs=>$4) late`,
        [question.closes_at, question.challenge_until, question.closed_at, config.resultDeadlineSeconds],
      )
      if (question.state === 'ASKED' && time.close)
        await neverOpen(db, question, null, 'Nobody approved this in time')
      else if (question.state === 'OPEN' && time.close) await doClose(db, question, markets, null)
      else if (question.state === 'POSTED' && time.quiet) {
        await log(db, id, null, 'Nobody challenged the result in time')
        if (!question.chores && (await escrowTotal(db, id)) >= config.approveFrom)
          await db.query(`update questions set state='APPROVAL' where id=$1`, [id])
        else await settle(db, question, markets, question.result)
      } else if (question.state === 'CLOSED' && time.late) {
        await db.query(`update questions set state='REVIEW' where id=$1`, [id])
        await log(db, id, null, 'No result was posted in time, so the reviewer will decide')
      }
    })
  return due.map(d => d.id)
}
