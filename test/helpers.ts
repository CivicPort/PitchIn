import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { USD } from '../src/config.ts'
import { all, one, pool, tx } from '../src/db.ts'
import { audit } from '../src/ledger.ts'
import { place, type Act, type Side } from '../src/matching.ts'
import { createQuestion } from '../src/questions.ts'
import { addUser, grant } from '../src/users.ts'

let n = 0
export const person = (dollars = 1000, minutes = 0) =>
  tx(async c => {
    const id = await addUser(c, `p${process.pid}-${++n}`, 'x')
    if (dollars) await grant(c, id, dollars * USD)
    if (minutes) await grant(c, id, minutes * USD, true)
    return id
  })
export async function market(outcomes: string[] = [], category = 'Sports') {
  const [creator, resolver, reviewer] = [await person(0), await person(0), await person(0)]
  const q = await createQuestion(creator, {
    title: 'Will the test pass?',
    category,
    closesAt: new Date(Date.now() + 3600e3),
    outcomes,
    resolverId: resolver,
    reviewerId: reviewer,
  })
  await pool.query(`update questions set state='OPEN' where id=$1 and state='ASKED'`, [q]) // as if a parent said yes
  const ms = (await all(pool, 'select id from markets where question_id=$1 order by idx', [q])).map(
    m => m.id as number,
  )
  return { q, m: ms[0], ms, creator, resolver, reviewer }
}
export const order = (
  userId: number,
  marketId: number,
  act: Act,
  side: Side,
  px: number,
  qty: number,
  wait = true,
  key: string = randomUUID(),
) => place({ userId, marketId, act, side, px, qty, wait, key })
export const wallet = async (u: number) =>
  (await one(pool, `select balance from accounts where user_id=$1 and kind='wallet' and not chores`, [u]))
    .balance as number
export const hold = async (u: number) =>
  (await one(pool, `select balance from accounts where user_id=$1 and kind='hold' and not chores`, [u]))
    .balance as number
export const minutes = async (u: number) =>
  ((await one(pool, `select balance from accounts where user_id=$1 and kind='wallet' and chores`, [u]))
    .balance / USD) as number
export const escrow = async (m: number) =>
  (await one(pool, 'select balance from accounts where market_id=$1', [m])).balance as number
export const state = async (q: number) =>
  (await one(pool, 'select state from questions where id=$1', [q])).state as string
export const clean = async () => assert.deepEqual(await audit(pool), [])
