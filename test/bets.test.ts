import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { backBet, cheersFor, lostBucket, placeBet, sawCheer } from '../src/bets.ts'
import { results, setBetCap, setBetting, turnChores } from '../src/chores.ts'
import { USD } from '../src/config.ts'
import { all, one, pool } from '../src/db.ts'
import { oneKid } from '../src/kids.ts'
import { betWorth } from '../src/market-prices.ts'
import {
  challenge,
  closeEarly,
  createQuestion,
  decideSelfBet,
  mustSee,
  postResult,
  raiseLimit,
  rule,
  stopBetting,
  tick,
} from '../src/questions.ts'
import { clean, market, minutes, order, person, state } from './helpers.ts'
after(() => pool.end())
await turnChores(pool, true)
await setBetCap(pool, 30)
const bet = (user: number, q: number, outcome: number, min: number, key: string = randomUUID()) =>
  placeBet(user, q, outcome, min, key)
const finish = async (x: any, result: number) => {
  await closeEarly(x.q, x.resolver)
  await postResult(x.q, x.resolver, result)
  await pool.query('update questions set challenge_until=now() where id=$1', [x.q])
  await tick(pool)
}
const parent = async () => {
  const id = await person(0)
  await pool.query(`update users set role='admin' where id=$1`, [id])
  return id
}

test('a bet needs nobody on the other side, and what is lost goes in the bucket', async () => {
  const [ann, ben] = [await person(0, 50), await person(0, 50)]
  const x = await market()
  await bet(ann, x.q, 0, 10)
  assert.equal(await minutes(ann), 40)
  assert.equal((await betWorth(pool, ann)).mv, 10 * USD)
  await clean()
  await bet(ben, x.q, 1, 4)
  await bet(ben, x.q, 1, 2)
  await finish(x, 0)
  assert.equal(await state(x.q), 'PAID')
  assert.deepEqual([await minutes(ann), await minutes(ben)], [60, 44])
  const bucket = await lostBucket(pool, ben)
  assert.deepEqual(
    [bucket.total, bucket.won, bucket.lost],
    [6 * USD, 0, [{ id: x.q, title: 'Will the test pass?', amount: 6 * USD }]],
  )
  // Winning later does not empty it.
  const y = await market()
  await bet(ben, y.q, 1, 20)
  await finish(y, 1)
  const later = await lostBucket(pool, ben)
  assert.deepEqual([later.total, later.won], [6 * USD, 20 * USD])
  assert.equal((await lostBucket(pool, ann)).total, 0)
  assert.deepEqual([(await results(pool, ben)).bet, (await results(pool, ben)).net], [26 * USD, 14 * USD])
  await clean()
})

test('every rule about who can bet, and how much, still holds', async () => {
  const kid = await person(0, 100)
  const x = await market()
  const no = (who: number, outcome: number, min: number, why: RegExp) =>
    assert.rejects(bet(who, x.q, outcome, min), why)
  await no(kid, 0, 31, /./)
  await no(x.resolver, 0, 1, /cannot bet/)
  await no(await person(0, 3), 0, 4, /3 minutes to bet/)
  await no(kid, 2, 1, /Choose one/)
  await bet(kid, x.q, 0, 20)
  await no(kid, 1, 1, /different answer/)
  await no(kid, 0, 11, /./)
  await bet(kid, x.q, 0, 10)
  assert.equal(await minutes(kid), 70)
  const key = randomUUID()
  const y = await market()
  await Promise.all([bet(kid, y.q, 0, 5, key), bet(kid, y.q, 0, 5, key)])
  assert.equal(await minutes(kid), 65)
  await pool.query(`update users set paused_until=now()+interval '1 day' where id=$1`, [kid])
  await assert.rejects(bet(kid, y.q, 0, 1), /paused/)
  await closeEarly(y.q, y.resolver)
  await assert.rejects(bet(await person(0, 9), y.q, 0, 1), /closed/)
  await clean()
})

test('several answers pay more, and calling it off gives every minute back', async () => {
  const [ann, ben] = [await person(0, 50), await person(0, 50)]
  const x = await market(['Red', 'Blue', 'Green'])
  await bet(ann, x.q, 2, 5)
  await bet(ben, x.q, 0, 5)
  await finish(x, 2)
  assert.deepEqual([await minutes(ann), await minutes(ben)], [60, 45])
  const y = await market()
  await bet(ann, y.q, 0, 10)
  await closeEarly(y.q, y.resolver)
  await postResult(y.q, y.resolver, 1)
  await assert.rejects(challenge(y.q, ben, 'that is wrong'), /with a bet here/)
  await challenge(y.q, ann, 'that is wrong')
  await rule(y.q, y.reviewer, null)
  assert.equal(await minutes(ann), 60)
  assert.equal((await lostBucket(pool, ann)).total, 0)
  await clean()
})

test('bets with and without another side can share a question', async () => {
  const [ann, ben, cat] = [await person(0, 50), await person(0, 50), await person(0, 50)]
  const x = await market()
  await order(ann, x.m, 'buy', 'Y', 50, 10)
  await order(ben, x.m, 'buy', 'N', 50, 10)
  await bet(ann, x.q, 0, 5)
  await bet(cat, x.q, 1, 5)
  await clean()
  await finish(x, 0)
  assert.deepEqual([await minutes(ann), await minutes(ben), await minutes(cat)], [60, 45, 45])
  assert.deepEqual(
    await one(pool, 'select paid_in, received from settlements where question_id=$1 and user_id=$2', [
      x.q,
      ann,
    ]),
    { paid_in: 10 * USD, received: 20 * USD },
  )
  await clean()
})

test('a parent looks at a bet before minutes can go in, and sees what was lost', async () => {
  const [kid, mom] = [await person(0, 50), await parent()]
  const { resolver, reviewer } = await market()
  const ask = {
    title: 'Will it snow on Sunday?',
    category: 'Weather',
    closesAt: new Date(Date.now() + 3600e3),
    outcomes: [],
    resolverId: resolver,
    reviewerId: reviewer,
  }
  const q = await createQuestion(kid, ask)
  assert.equal(await state(q), 'ASKED')
  await assert.rejects(bet(kid, q, 0, 5), /approve this first/)
  await decideSelfBet(q, mom, true)
  await bet(kid, q, 0, 5)
  await finish({ q, resolver }, 1)
  const seen: any = await oneKid(pool, kid, 'UTC')
  assert.equal(seen.bucket.total, 5 * USD)
  await clean()
})

test('ending betting leaves these bets to play out', async () => {
  const kid = await person(0, 50)
  const [x, empty] = [await market(), await market()]
  await bet(kid, x.q, 0, 5)
  await setBetting(pool, 'self')
  await stopBetting(pool)
  assert.equal(await state(empty.q), 'VOID')
  assert.notEqual(await state(x.q), 'VOID')
  await assert.rejects(bet(kid, x.q, 0, 5), /yourself|closed/)
  const open = await all(pool, `select 1 from bets where question_id=$1 and status='open'`, [x.q])
  assert.equal(open.length, 1)
  await finish(x, 0).catch(async () => {
    await postResult(x.q, x.resolver, 0)
    await pool.query('update questions set challenge_until=now() where id=$1', [x.q])
    await tick(pool)
  })
  assert.equal(await minutes(kid), 55)
  await clean()
})

test('a private bet is only for that person, parents and whoever decides it', async () => {
  await setBetting(pool, 'all')
  const [kid, sibling, mom] = [await person(0, 50), await person(0, 50), await parent()]
  const { resolver, reviewer } = await market()
  const ask = {
    title: 'Will I practice every day?',
    category: 'Self',
    closesAt: new Date(Date.now() + 3600e3),
    outcomes: [],
    resolverId: resolver,
    reviewerId: reviewer,
    private: true,
  }
  await assert.rejects(createQuestion(mom, ask), /about someone/)
  const q = await createQuestion(kid, { ...ask, aboutId: kid })
  for (const who of [kid, mom, resolver, reviewer]) await mustSee(pool, who, q)
  await assert.rejects(mustSee(pool, sibling, q), /not found/)
  await decideSelfBet(q, mom, true)
  await assert.rejects(bet(sibling, q, 1, 5), /Only the person/)
  const m = (await one(pool, 'select id from markets where question_id=$1', [q])).id
  await assert.rejects(order(sibling, m, 'buy', 'N', 50, 1), /Only the person/)
  await bet(kid, q, 0, 5)
  await finish({ q, resolver }, 0)
  assert.equal(await minutes(kid), 55)
  await clean()
})

test('a parent adds minutes only when someone bets on themselves and does it', async () => {
  const [mom, dad] = [await parent(), await parent()]
  const about = async (kid: number) => {
    const { resolver, reviewer } = await market()
    const q = await createQuestion(mom, {
      title: 'Will the room be clean?',
      category: 'Self',
      closesAt: new Date(Date.now() + 3600e3),
      outcomes: [],
      resolverId: resolver,
      reviewerId: reviewer,
      aboutId: kid,
    })
    return { q, resolver, reviewer }
  }
  const kid = await person(0, 50)
  const did = await about(kid)
  await backBet(mom, did.q, 5)
  await backBet(mom, did.q, 8)
  await backBet(mom, did.q, 8)
  await assert.rejects(backBet(mom, did.q, 3), /cannot go down/)
  await backBet(dad, did.q, 2)
  await bet(kid, did.q, 0, 10)
  await clean()
  await finish(did, 0)
  assert.deepEqual([await minutes(kid), await minutes(mom)], [70, 0])
  assert.equal(
    (await one(pool, 'select received from settlements where question_id=$1 and user_id=$2', [did.q, kid]))
      .received,
    30 * USD,
  )
  const missed = await about(kid)
  await backBet(mom, missed.q, 5)
  await bet(kid, missed.q, 0, 10)
  await finish(missed, 1)
  assert.deepEqual([await minutes(kid), (await lostBucket(pool, kid)).total], [60, 10 * USD])
  const noBet = await about(kid)
  await backBet(mom, noBet.q, 5)
  await finish(noBet, 0)
  const off = await about(kid)
  await bet(kid, off.q, 0, 10)
  await backBet(mom, off.q, 5)
  await closeEarly(off.q, off.resolver)
  await assert.rejects(backBet(mom, off.q, 9), /closed/)
  await postResult(off.q, off.resolver, 1)
  await challenge(off.q, kid, 'I did clean it')
  await rule(off.q, off.reviewer, null)
  assert.equal(await minutes(kid), 60)
  await assert.rejects(backBet(mom, (await market()).q, 5), /on themselves/)
  await assert.rejects(backBet(mom, (await about(mom)).q, 5), /Another parent/)
  await clean()
})

test('a parent can raise the limit on one bet for a big goal', async () => {
  const [kid, mom] = [await person(0, 100), await parent()]
  const { resolver, reviewer } = await market()
  const honor = {
    title: 'Will I make the honor roll?',
    category: 'Self',
    closesAt: new Date(Date.now() + 3600e3),
    outcomes: [],
    resolverId: resolver,
    reviewerId: reviewer,
    aboutId: kid,
  }
  await assert.rejects(createQuestion(kid, { ...honor, maxStake: 60 }), /highest limit/)
  await assert.rejects(createQuestion(mom, { ...honor, aboutId: mom, maxStake: 60 }), /highest limit/)
  await createQuestion(mom, { ...honor, maxStake: 60 })
  const q = await createQuestion(kid, { ...honor, maxStake: 30 })
  await assert.rejects(raiseLimit(q, kid, 80), /Another admin/)
  await decideSelfBet(q, mom, true)
  await assert.rejects(bet(kid, q, 0, 50), /most anyone can bet/)
  await assert.rejects(raiseLimit(q, mom, 20), /already 30/)
  await raiseLimit(q, mom, 80)
  await assert.rejects(raiseLimit(q, mom, 40), /already 80/)
  await bet(kid, q, 0, 50)
  await finish({ q, resolver }, 0)
  assert.equal(await minutes(kid), 150)
  await assert.rejects(raiseLimit(q, mom, 90), /closed/)
  await clean()
})

test('a parent who plays backs a bet with their own minutes', async () => {
  const [kid, mom] = [await person(0, 50), await person(0, 40)]
  await pool.query(`update users set role='admin', i_play=true where id=$1`, [mom])
  const open = async () => {
    const { resolver, reviewer } = await market()
    const q = await createQuestion(mom, {
      title: 'Will the homework be done? '.repeat(4).trim(),
      category: 'Self',
      closesAt: new Date(Date.now() + 3600e3),
      outcomes: [],
      resolverId: resolver,
      reviewerId: reviewer,
      aboutId: kid,
    })
    return { q, resolver, reviewer }
  }
  const did = await open()
  await assert.rejects(backBet(mom, did.q, 41), /You have 40 minutes/)
  await Promise.all([backBet(mom, did.q, 10), backBet(mom, did.q, 10)])
  const events = await all(pool, 'select text from events where question_id=$1 and user_id=$2 order by id', [
    did.q,
    mom,
  ])
  assert.deepEqual(
    events.map(e => e.text),
    ['opened the bet', 'put 10 minutes behind this'],
  )
  assert.equal(await minutes(mom), 30)
  // The kid hears about it once, and again only for what was added since.
  const news = async () => (await cheersFor(pool, kid)).map(c => [c.question, c.added / USD, c.bet])
  assert.deepEqual(await news(), [[did.q, 10, false]])
  assert.deepEqual(await cheersFor(pool, mom), [])
  await sawCheer(pool, mom, did.q, mom, 10 * USD) // not theirs to put away
  assert.equal((await news()).length, 1)
  await sawCheer(pool, kid, did.q, mom, 10 * USD)
  assert.deepEqual(await news(), [])
  await backBet(mom, did.q, 15)
  assert.deepEqual(await news(), [[did.q, 5, false]])
  assert.deepEqual([await minutes(mom), (await betWorth(pool, mom)).mv], [25, 15 * USD])
  await clean()
  await bet(kid, did.q, 0, 10)
  await finish(did, 0)
  assert.deepEqual([await minutes(kid), await minutes(mom)], [75, 25])
  assert.equal((await lostBucket(pool, mom)).total, 0)
  // Missed, and never bet on: the parent's minutes come back.
  const missed = await open()
  await backBet(mom, missed.q, 20)
  await bet(kid, missed.q, 0, 5)
  await finish(missed, 1)
  assert.deepEqual([await minutes(kid), await minutes(mom)], [70, 25])
  const noBet = await open()
  await backBet(mom, noBet.q, 20)
  await finish(noBet, 0)
  assert.equal(await minutes(mom), 25)
  // A promise from before parents used their own minutes is taken when they press the button.
  const old = await open()
  await pool.query('insert into backings (question_id, parent_id, amount) values ($1,$2,$3)', [
    old.q,
    mom,
    20 * USD,
  ])
  await backBet(mom, old.q, 20)
  assert.equal(await minutes(mom), 5)
  await clean()
})
