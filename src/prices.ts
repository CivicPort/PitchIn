// Rising prices (inflation). Every month rewards cost a little more, so minutes that sit still buy less.
import { all, one, Oops, tx, type Db } from './db.ts'

const HIGHEST = 10 // prices stop at ten times where they started

/** What a reward costs now, in SQL. It needs play_settings as `s` and the reward as `r`. */
export const PRICE_NOW = `greatest(1, round(r.minutes * s.price_level))::int`

export async function currentPrices(db: Db) {
  const now = await one(
    db,
    `select inflation as on, inflation_rate rate, prices_vary vary, prices_rise_at as next,
      round((price_level - 1) * 100)::int risen from play_settings`,
  )
  const recent = await all(db, 'select at, percent from price_changes order by at desc limit 6')
  return { ...now, recent: recent.reverse() } as {
    on: boolean
    rate: number
    vary: boolean
    next: Date | null
    risen: number
    recent: { at: Date; percent: number }[]
  }
}

/** The first rise is a month after turning it on. Turning it off puts prices back where they started. */
export const turnInflation = (on: boolean) =>
  tx(async db => {
    const now = await one(db, 'select inflation, chores from play_settings for update')
    if (now.inflation === on) return
    if (on && !now.chores) throw new Oops('Rewards cost minutes, so turn on chores first.', 409)
    await db.query(
      `update play_settings set inflation=$1, price_level=1,
        prices_rise_at=case when $1 then clock_timestamp() + interval '1 month' end`,
      [on],
    )
    await db.query('delete from price_changes')
  })
export const setInflationRate = (db: Db, percent: number) =>
  db.query('update play_settings set inflation_rate=$1', [percent])

export const setPricesVary = (db: Db, on: boolean) =>
  db.query('update play_settings set prices_vary=$1', [on])

/**
 * One month's change when prices vary, in percent. One month in ten dips a little, and the others rise by anything
 * from a third of the usual rate to twice it. Over many months it averages out to the rate. `roll` is from 0 to 1.
 */
export const variedChange = (rate: number, roll: number) =>
  rate * (roll < 0.1 ? -0.1 - 0.4 * (roll / 0.1) : 0.3 + 1.69 * ((roll - 0.1) / 0.9))

/** Changes prices once for every month that has passed. True when something changed. */
export const raisePrices = (roll: () => number = Math.random) =>
  tx(async db => {
    let changed = false
    for (;;) {
      const due = await one(
        db,
        `select price_level level, inflation_rate rate, prices_vary vary, prices_rise_at at from play_settings
          where inflation and prices_rise_at <= clock_timestamp() for update`,
      )
      if (!due) return changed
      const change = due.vary ? variedChange(due.rate, roll()) : due.rate
      // A dip never takes prices below the ones the admin set.
      const level = Math.min(HIGHEST, Math.max(1, due.level * (1 + change / 100)))
      await db.query(
        `update play_settings set price_level=$1, prices_rise_at=prices_rise_at + interval '1 month'`,
        [level],
      )
      await db.query('insert into price_changes values ($1,$2)', [due.at, (level / due.level - 1) * 100])
      changed = true
    }
  })
