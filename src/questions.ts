import { playSettings, recordDebts, returnLosses } from './chores.ts'
import { categories, config, USD } from './config.ts'
import { all, one, Oops, tx, type Db } from './db.ts'
import { escrowOf, lockCash, Moves, post } from './ledger.ts'
import { amount, releaseOrders } from './matching.ts'

export type NewQuestion = { title: string; category: string; closesAt: Date; outcomes: string[]; resolverId: number; reviewerId: number }
const log = (c: Db, q: number, user: number | null, text: string) =>
  c.query('insert into events (question_id, user_id, text) values ($1,$2,$3)', [q, user, text])

export const createQuestion = (creator: number, n: NewQuestion) => tx(async c => {
  const rate = Object.hasOwn(categories, n.category) ? categories[n.category] : undefined
  if (rate === undefined) throw new Oops('Choose a category from the list.')
  const outs = n.outcomes.map(o => o.trim()).filter(Boolean)
  if (outs.length === 1 || outs.length > 8 || new Set(outs.map(o => o.toLowerCase())).size < outs.length)
    throw new Oops('Enter 2 to 8 different outcomes, or none for Yes or No.')
  if (outs.some(o => o.length > 60)) throw new Oops('Keep each outcome to 60 characters or fewer.')
  if (!(n.closesAt.getTime() > Date.now())) throw new Oops('Choose a closing time in the future.')
  if (n.resolverId === n.reviewerId) throw new Oops('Choose two different people as resolver and reviewer.')
  const staff = await one(c, 'select count(*) n from users where id=any($1) and not is_bot', [[n.resolverId, n.reviewerId]])
  if (staff.n !== 2) throw new Oops('Choose a resolver and a reviewer from the list.')
  const play = await playSettings(c), chores = play.chores
  const q = await one(c, `insert into questions (title,category,fee_rate,closes_at,creator_id,resolver_id,reviewer_id,chores)
    values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [n.title.trim(), n.category, chores ? 0 : rate, n.closesAt, creator, n.resolverId, n.reviewerId, chores])
  for (const [i, name] of (outs.length ? outs : ['Yes']).entries()) {
    const m = await one(c, 'insert into markets (question_id, idx, name) values ($1,$2,$3) returning id', [q.id, i, name])
    await c.query(`insert into accounts (kind, market_id) values ('escrow',$1)`, [m.id])
  }
  await log(c, q.id, creator, 'opened the market')
  return q.id as number
})

/** Question first, then its markets in order. Placing an order only ever locks one market, so this cannot deadlock. */
async function lockQuestion(c: Db, id: number) {
  const q = await one(c, 'select * from questions where id=$1 for no key update', [id])
  if (!q) throw new Oops('Market not found.', 404)
  const ms = await all(c, 'select * from markets where question_id=$1 order by id for no key update', [id])
  return { q, ms }
}
const outcomeName = (ms: any[], r: number) => ms.length === 1 ? ['Yes', 'No'][r] : ms[r]?.name
const need = (ok: boolean, message: string, status = 403) => { if (!ok) throw new Oops(message, status) }
const checkResult = (ms: any[], r: number) => need(Number.isInteger(r) && outcomeName(ms, r) !== undefined && r >= 0, 'Choose one of the outcomes.', 400)

async function doClose(c: Db, q: any, ms: any[], by: number | null) {
  for (const m of ms) await releaseOrders(c, m.id, q.chores, '', 'close')
  await c.query(`update questions set state='CLOSED', closed_at=now() where id=$1`, [q.id])
  await log(c, q.id, by, by ? 'closed trading early' : 'Closing time reached. Trading closed.')
}

async function settle(c: Db, q: any, ms: any[], result: number | null) {
  let paid = 0
  const people = (await all(c, 'select distinct user_id from positions where market_id=any($1)', [ms.map(m => m.id)])).map(r => r.user_id as number)
  const cash = await lockCash(c, people, q.chores), sums = new Map<number, { in: number; out: number }>()
  for (const m of ms) {
    const win = result === null ? null : ms.length === 1 ? (result === 0 ? 'yes' : 'no') : (m.idx === result ? 'yes' : 'no')
    const mv = new Moves(), escrow = await escrowOf(c, m.id)
    for (const p of await all(c, 'select * from positions where market_id=$1', [m.id])) {
      const pays = win === null ? (p.yes + p.no) * USD / 2 : p[win] * USD
      mv.add(cash.get(p.user_id)!.wallet, pays); mv.add(escrow.id, -pays); paid += pays
      const s = sums.get(p.user_id) ?? { in: 0, out: 0 }
      s.in += p.yes_cost + p.no_cost; s.out += pays; sums.set(p.user_id, s)
    }
    if (escrow.balance + mv.get(escrow.id) !== 0) throw new Error(`escrow for market ${m.id} would not end at zero`)
    await c.query('update positions set yes=0, no=0, yes_cost=0, no_cost=0 where market_id=$1', [m.id])
    await post(c, 'payout', m.id, mv)
  }
  const s = [...sums].filter(([, v]) => v.in || v.out)
  await c.query('insert into settlements (question_id,user_id,paid_in,received) select $1, x.* from unnest($2::bigint[],$3::bigint[],$4::bigint[]) x',
    [q.id, s.map(x => x[0]), s.map(x => x[1].in), s.map(x => x[1].out)])
  if (q.chores) await (result === null ? returnLosses : recordDebts)(c, q.id, ms.map(m => m.id))
  await c.query('update questions set state=$2, result=$3, paid_total=$4 where id=$1', [q.id, result === null ? 'VOID' : 'PAID', result, paid])
  await log(c, q.id, null, `${amount(paid, q.chores)} was paid out of escrow`)
}
const escrowTotal = async (c: Db, q: number) =>
  (await one(c, 'select coalesce(sum(a.balance),0)::bigint t from accounts a join markets m on m.id=a.market_id where m.question_id=$1', [q])).t as number

const act = (id: number, fn: (c: Db, q: any, ms: any[]) => Promise<unknown>) =>
  tx(async c => { const { q, ms } = await lockQuestion(c, id); await fn(c, q, ms) })

export const closeEarly = (id: number, user: number) => act(id, async (c, q, ms) => {
  need(user === q.resolver_id, 'Only the resolver can close trading.'); need(q.state === 'OPEN', 'Trading is already closed.', 409)
  await doClose(c, q, ms, user)
})
export const postResult = (id: number, user: number, r: number) => act(id, async (c, q, ms) => {
  need(user === q.resolver_id, 'Only the resolver can post the result.'); need(q.state === 'CLOSED', 'This market is not waiting for a result.', 409)
  checkResult(ms, r)
  await c.query(`update questions set state='POSTED', result=$2, challenge_until=now()+make_interval(secs=>$3) where id=$1`, [id, r, config.challengeSeconds])
  await log(c, id, user, `posted the result: ${outcomeName(ms, r)}`)
})
export const challenge = (id: number, user: number, reason: string) => act(id, async (c, q, ms) => {
  need(q.state === 'POSTED', 'This result can no longer be challenged.', 409)
  need(reason.trim().length >= 5, 'Say briefly why the result is wrong.', 400)
  const h = await one(c, 'select coalesce(sum(yes+no),0) n from positions where market_id=any($1) and user_id=$2', [ms.map(m => m.id), user])
  need(h.n > 0, 'Only people holding shares can challenge.')
  await c.query(`update questions set state='REVIEW' where id=$1`, [id])
  await log(c, id, user, `challenged the result: ${reason.trim().slice(0, 300)}`)
})
export const approve = (id: number, user: number, ok: boolean) => act(id, async (c, q, ms) => {
  need(user === q.reviewer_id, 'Only the reviewer can do this.'); need(q.state === 'APPROVAL', 'This market is not waiting for approval.', 409)
  await log(c, id, user, ok ? 'approved the payout' : 'held the payout for review')
  if (ok) await settle(c, q, ms, q.result); else await c.query(`update questions set state='REVIEW' where id=$1`, [id])
})
/** The reviewer's final decision. A null result voids the market: every share pays 50 cents. */
export const rule = (id: number, user: number, r: number | null) => act(id, async (c, q, ms) => {
  need(user === q.reviewer_id, 'Only the reviewer can do this.'); need(q.state === 'REVIEW', 'This market is not under review.', 409)
  if (r !== null) checkResult(ms, r)
  await log(c, id, user, r === null ? 'ruled the market void' : `ruled: ${outcomeName(ms, r)}`)
  await settle(c, q, ms, r)
})

/** Move along anything whose time has come. Safe to run from several workers at once. */
export async function tick(c0: Db): Promise<number[]> {
  const due = await all(c0, `select id from questions where (state='OPEN' and closes_at <= now())
    or (state='POSTED' and challenge_until <= now())
    or (state='CLOSED' and closed_at <= now()-make_interval(secs=>$1)) order by id limit 50`, [config.resultDeadlineSeconds])
  for (const { id } of due) await tx(async c => {
    const { q, ms } = await lockQuestion(c, id)
    const t = await one(c, `select $1::timestamptz <= now() close, $2::timestamptz <= now() quiet, $3::timestamptz <= now()-make_interval(secs=>$4) late`,
      [q.closes_at, q.challenge_until, q.closed_at, config.resultDeadlineSeconds])
    if (q.state === 'OPEN' && t.close) await doClose(c, q, ms, null)
    else if (q.state === 'POSTED' && t.quiet) {
      await log(c, id, null, 'Nobody challenged the result in time')
      if (!q.chores && await escrowTotal(c, id) >= config.approveFrom) await c.query(`update questions set state='APPROVAL' where id=$1`, [id])
      else await settle(c, q, ms, q.result)
    } else if (q.state === 'CLOSED' && t.late) {
      await c.query(`update questions set state='REVIEW' where id=$1`, [id])
      await log(c, id, null, 'No result was posted in time, so the reviewer will decide')
    }
  })
  return due.map(d => d.id)
}
