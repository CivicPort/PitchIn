// Three funds with different risks. Each has one new price a day, which can go up or down. The app makes the changes up,
// or follows the real market.
import { randomInt } from 'node:crypto'
import { enterBank } from './chores.ts'
import { config, USD } from './config.ts'
import { all, one, Oops, pool, tx, type Db } from './db.ts'
import { freePledges, pledged } from './loans.ts'
import { lookUpMarket, type MarketDay } from './real-market.ts'
import { marketReady, NOT_SET_UP, sharedDays } from './shared-market.ts'
import { issue } from './users.ts'

/**
 * Made-up daily changes are in hundredths of a percent: `average` up, spread out by `spread`, never past `most`.
 * More risk pays more on average and loses more often. `losing` is how many months in 100 end lower than they began.
 * With real prices, a fund moves `times` as much as the market.
 */
export const FUNDS = {
  steady: { name: 'Steady', average: 18, spread: 70, most: 200, losing: 8.1, times: 0.5 },
  market: { name: 'Market', average: 25, spread: 150, most: 500, losing: 19.3, times: 1 },
  wild: { name: 'Wild', average: 35, spread: 400, most: 1200, losing: 35.7, times: 3 },
}
export type FundId = keyof typeof FUNDS
export const fundIds = Object.keys(FUNDS) as FundId[]
const MOST_WAITING = 20
export const SHARE = 1_000_000 // shares are counted in millionths
const PRICE_HOUR = 21 // the new price comes at this hour, UTC

/** A random day. Small changes are common and big ones are rare (a bell curve). */
export function dailyChange(fund: FundId, random = () => (randomInt(2 ** 40) + 1) / 2 ** 40) {
  const bell = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
  const { average, spread, most } = FUNDS[fund]
  return Math.max(-most, Math.min(most, Math.round(average + spread * bell)))
}
/** The first price time after `time`. */
export function nextPriceTime(time: Date) {
  const next = new Date(time)
  next.setUTCHours(PRICE_HOUR, 0, 0, 0)
  if (next <= time) next.setUTCDate(next.getUTCDate() + 1)
  return next
}

export async function myFund(db: Db, user: number) {
  const settings = await one(
    db,
    'select fund, fund_next_at, fund_real, fund_looked_at, fund_trouble, fund_key is not null as own_key from play_settings',
  )
  if (!settings.fund) return { on: false }
  const funds = await all(
    db,
    `select f.id, f.price, coalesce(h.cost, 0)::bigint as cost,
        coalesce(floor(h.shares::numeric * f.price / ${SHARE}), 0)::bigint worth
      from funds f left join fund_holdings h on h.fund=f.id and h.user_id=$1`,
    [user],
  )
  const waiting = await all(
    db,
    `select id, fund, kind, amount from fund_orders where user_id=$1 and status='waiting' order by id`,
    [user],
  )
  const prices = await all(
    db,
    `select p.* from funds f cross join lateral
      (select fund, at, price, change from fund_prices where fund=f.id order by at desc limit 90) p order by p.at`,
  )
  return {
    on: true,
    next: settings.fund_real ? null : settings.fund_next_at,
    real: settings.fund_real,
    lookedAt: settings.fund_looked_at,
    trouble: settings.fund_trouble,
    shared: config.manyFamilies && !settings.own_key, // the key is the super admin's, not the family's
    ready: await marketReady(),
    funds: fundIds.map(id => {
      const { name, most, losing, times } = FUNDS[id]
      return {
        ...funds.find(fund => fund.id === id)!,
        ...{ name, most, losing, times },
        waiting: waiting.filter(order => order.fund === id),
        prices: prices.filter(price => price.fund === id),
      }
    }),
  }
}

/** What each fund did in the last 7 days, to hold against what a loan costs. `week` is null until there are 7 days. */
export const lastWeek = (db: Db, user: number) =>
  all(
    db,
    `select f.id, (round((f.price::numeric / old.price - 1) * 100, 1))::float8 as week, coalesce(h.shares, 0) > 0 as mine
      from play_settings s cross join funds f
      left join fund_holdings h on h.fund=f.id and h.user_id=$1
      left join lateral (select price from fund_prices p where p.fund=f.id and p.at <= now()-interval '7 days'
        order by p.at desc limit 1) old on true
      where s.fund`,
    [user],
  ).then(found =>
    fundIds.flatMap(id =>
      found.filter(f => f.id === id).map(f => ({ name: FUNDS[id].name, week: f.week, mine: f.mine })),
    ),
  )

/** Orders wait for the next price, so nobody can trade on one they already know. */
async function addOrder(db: Db, user: number, fund: FundId, kind: 'buy' | 'sell', amount: number | null) {
  const { waiting } = await one(
    db,
    `select count(*)::int waiting from fund_orders where user_id=$1 and status='waiting'`,
    [user],
  )
  if (waiting >= MOST_WAITING) throw new Oops('You have too many orders waiting. Cancel one first.', 409)
  await db.query('insert into fund_orders (user_id, fund, kind, amount) values ($1,$2,$3,$4)', [
    user,
    fund,
    kind,
    amount,
  ])
}
export const buyFund = (user: number, fund: FundId, minutes: number) =>
  tx(async db => {
    await enterBank(db, user, 'fund')
    await issue(db, 'fund_in', user, -minutes * USD, true)
    await addOrder(db, user, fund, 'buy', minutes * USD)
  })
/** Sells that many minutes' worth, or everything when minutes is null. */
export const sellFund = (user: number, fund: FundId, minutes: number | null) =>
  tx(async db => {
    await enterBank(db, user, 'fund')
    const held = await one(db, 'select shares from fund_holdings where user_id=$1 and fund=$2 and shares>0', [
      user,
      fund,
    ])
    if (!held) throw new Oops('You have nothing in this fund to take out yet.', 409)
    if (held.shares <= (await pledged(db, user, fund)))
      throw new Oops('These shares are promised for your loan. Pay it back first.', 409)
    await addOrder(db, user, fund, 'sell', minutes === null ? null : minutes * USD)
  })
export const cancelFundOrder = (user: number, id: number) =>
  tx(async db => {
    await enterBank(db, user, 'fund')
    const order = await one(
      db,
      `update fund_orders set status='cancelled' where id=$1 and user_id=$2 and status='waiting' returning kind, amount`,
      [id, user],
    )
    if (!order) throw new Oops('This order already went through.', 409)
    if (order.kind === 'buy') await issue(db, 'fund_back', user, order.amount, true)
  })

async function fillBuy(db: Db, order: any, price: number, at: Date) {
  const { shares } = await one(
    db,
    `update fund_orders set status='done', price=$2, done_at=$3, shares=floor(amount::numeric * ${SHARE} / $2::bigint)
      where id=$1 returning shares`,
    [order.id, price, at],
  )
  await db.query(
    `insert into fund_holdings (user_id, fund, shares, cost) values ($1,$2,$3,$4)
      on conflict (user_id, fund) do update set shares=fund_holdings.shares+$3, cost=fund_holdings.cost+$4`,
    [order.user_id, order.fund, shares, order.amount],
  )
}
/**
 * Sells enough shares for the minutes asked for, or all of them if they are worth less than that by now. Shares promised
 * for a loan are left alone.
 */
async function fillSell(db: Db, order: any, price: number, at: Date) {
  await db.query('select 1 from fund_holdings where user_id=$1 and fund=$2 for update', [
    order.user_id,
    order.fund,
  ])
  const locked = await pledged(db, order.user_id, order.fund)
  const sale = await one(
    db,
    `with held as (
        select shares as total, free as shares, cost, floor(free::numeric * $2::bigint / ${SHARE})::bigint worth
          from fund_holdings, lateral (select greatest(shares - $5::bigint, 0) free) f where user_id=$1 and fund=$4
      ), sale as (
        select *, $3::bigint is null or $3 >= worth as everything,
          least(shares, ceil($3::numeric * ${SHARE} / $2::bigint))::bigint part from held
      )
      select case when everything then shares else part end shares, case when everything then worth else $3 end paid,
        case when everything and shares=total then cost
          else floor(cost::numeric * case when everything then shares else part end / greatest(total, 1)) end::bigint cost
        from sale`,
    [order.user_id, price, order.amount, order.fund, locked],
  )
  await db.query('update fund_holdings set shares=shares-$3, cost=cost-$4 where user_id=$1 and fund=$2', [
    order.user_id,
    order.fund,
    sale.shares,
    sale.cost,
  ])
  await db.query(
    `update fund_orders set status='done', price=$2, done_at=$3, shares=$4, paid=$5 where id=$1`,
    [order.id, price, at, sale.shares, sale.paid],
  )
  if (sale.paid > 0) await issue(db, 'fund_out', order.user_id, sale.paid, true)
}

/** Sells up to that many shares at today's price to raise `most`, for a late loan. Returns what it raised. */
export async function sellNow(db: Db, user: number, fund: FundId, shares: number, most: number) {
  const r = await one(
    db,
    `select f.price, floor(least(h.shares, $3::bigint)::numeric * f.price / ${SHARE})::bigint worth, clock_timestamp() now
      from fund_holdings h join funds f on f.id=h.fund where h.user_id=$1 and h.fund=$2 for update of h`,
    [user, fund, shares],
  )
  const amount = Math.min(most, r?.worth ?? 0)
  if (amount < 1) return 0
  const order = await one(
    db,
    `insert into fund_orders (user_id, fund, kind, amount) values ($1,$2,'sell',$3) returning id, user_id, fund, amount`,
    [user, fund, amount],
  )
  await fillSell(db, order, r.price, r.now)
  return amount
}

/**
 * Makes each price that is due and fills the orders that were waiting for it. The change is drawn here, once its time
 * has come, so there is no next price anywhere to find. True when it made one.
 */
export async function moveFund(change = dailyChange) {
  const due = `select fund_next_at from play_settings
    where fund and not fund_real and fund_next_at <= clock_timestamp()`
  if (!(await one(pool, due))) return false
  let moved = false
  // One day for each transaction, in case the app was off for a while.
  while (await tx(db => moveOneDay(db, due, change))) moved = true
  return moved
}
async function moveOneDay(db: Db, due: string, change: (fund: FundId) => number) {
  const settings = await one(db, due + ' for update')
  if (!settings) return false
  const at: Date = settings.fund_next_at
  await db.query('update play_settings set fund_next_at=$1', [nextPriceTime(at)])
  for (const fund of fundIds) await setPrice(db, fund, at, change(fund))
  return true
}
/** Records a fund's price for a day and fills the orders made before it. The settings row must be locked. */
async function setPrice(db: Db, fund: FundId, at: Date, change: number) {
  const { price: last } = await one(db, 'select price from funds where id=$1', [fund])
  const price = Math.max(1000, Math.round((last * (10_000 + change)) / 10_000))
  await db.query('insert into fund_prices (fund, at, price, change) values ($1,$2,$3,$4)', [
    fund,
    at,
    price,
    change,
  ])
  await db.query('update funds set price=$2 where id=$1', [fund, price])
  const waiting = await all(
    db,
    `select id, user_id, fund, kind, amount from fund_orders
      where fund=$1 and status='waiting' and created_at < $2 order by id for update`,
    [fund, at],
  )
  for (const order of waiting) await (order.kind === 'buy' ? fillBuy : fillSell)(db, order, price, at)
}

/**
 * Follows the real market while an admin has chosen that. It looks every 4 hours, and one worker at a time does it.
 * With many families, one lookup is shared, so each family can ask for it more often without going online.
 * With no new day (a weekend, a holiday or no internet) the price stays where it was. True when a page should refresh.
 */
export async function followMarket(lookUp: (key: string) => Promise<MarketDay[]> = lookUpMarket) {
  const turn = await one(
    pool,
    `update play_settings set fund_look_at=clock_timestamp()
        + case when fund_key is null then interval '10 minutes' else interval '4 hours' end
      where fund and fund_real and fund_look_at <= clock_timestamp() returning fund_key key`,
  )
  if (!turn) return false
  let days: MarketDay[] = []
  let trouble: string | null = null
  try {
    days = turn.key === null ? await sharedDays(lookUp) : await lookUp(turn.key)
  } catch (e) {
    trouble = e instanceof Oops ? e.message : 'The market data could not be read.'
  }
  await tx(async db => {
    const settings = await one(
      db,
      `select fund and fund_real and fund_key is not distinct from $1 as same, fund_after, clock_timestamp() now
        from play_settings for update`,
      [turn.key],
    )
    if (!settings.same) return // an admin changed it while we were looking
    let after: Date = settings.fund_after
    for (const day of days)
      if (day.closed > after && day.closed < settings.now) {
        for (const fund of fundIds)
          await setPrice(db, fund, day.closed, Math.round(day.change * FUNDS[fund].times))
        after = day.closed
      }
    await db.query(
      `update play_settings set fund_after=$1, fund_trouble=$2,
        fund_looked_at=case when $2::text is null then clock_timestamp() else fund_looked_at end`,
      [after, trouble],
    )
  })
  return true
}

/** Only days from now on count, so choosing it never moves the price by itself. Going back offline forgets the key. */
export const setFundSource = (real: boolean, key?: string) =>
  tx(async db => {
    const now = await one(
      db,
      'select fund_real, fund_key, clock_timestamp() now from play_settings for update',
    )
    if (!real) {
      if (now.fund_real)
        await db.query(
          `update play_settings set fund_real=false, fund_key=null, fund_trouble=null, fund_looked_at=null, fund_next_at=$1`,
          [nextPriceTime(now.now)],
        )
      return
    }
    if (config.manyFamilies) {
      if (key && !now.fund_key) throw new Oops('Families do not need a key of their own here.')
      if (!now.fund_key && !(await marketReady())) throw new Oops(NOT_SET_UP, 409)
    } else if (!key && !now.fund_key) throw new Oops('Enter your Alpha Vantage key.')
    await db.query(
      `update play_settings set fund_key=coalesce($1, fund_key), fund_look_at=$2, fund_trouble=null, fund_looked_at=null,
        fund_after=case when fund_real then fund_after else $2 end, fund_real=true`,
      [key ?? null, now.now],
    )
  })

/** Waiting orders are cancelled and everyone gets what their shares are worth now. The settings row must be locked. */
export async function closeFund(db: Db) {
  await freePledges(db, fundIds)
  const waiting = await all(
    db,
    `update fund_orders set status='cancelled' where status='waiting' returning user_id, kind, amount`,
  )
  for (const order of waiting)
    if (order.kind === 'buy') await issue(db, 'fund_back', order.user_id, order.amount, true)
  const { now } = await one(db, 'select clock_timestamp() now')
  const holders = await all(
    db,
    `select h.user_id, h.fund, f.price from fund_holdings h join funds f on f.id=h.fund
      where h.shares>0 order by h.user_id, h.fund for update of h`,
  )
  for (const { user_id, fund, price } of holders) {
    const order = await one(
      db,
      `insert into fund_orders (user_id, fund, kind) values ($1,$2,'sell') returning id, user_id, fund, amount`,
      [user_id, fund],
    )
    await fillSell(db, order, price, now)
  }
  await db.query('update play_settings set fund=false')
}
/** Prices stay where they were while the funds are off. */
export const turnFund = (on: boolean) =>
  tx(async db => {
    const { bank, fund, now } = await one(
      db,
      'select bank, fund, clock_timestamp() now from play_settings for update',
    )
    if (!on) return closeFund(db)
    if (!bank) throw new Oops('Turn on the Bank first.', 409)
    if (!fund)
      await db.query('update play_settings set fund=true, fund_next_at=$1, fund_after=$2, fund_look_at=$2', [
        nextPriceTime(now),
        now,
      ])
  })
