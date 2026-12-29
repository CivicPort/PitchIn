// Rising prices (inflation). Every month rewards cost a little more, so minutes that sit still buy less.
import { one, Oops, tx, type Db } from './db.ts'

const HIGHEST = 10 // prices stop at ten times where they started

/** What a reward costs now, in SQL. It needs play_settings as `s` and the reward as `r`. */
export const PRICE_NOW = `greatest(1, round(r.minutes * s.price_level))::int`

export const currentPrices = (db: Db) =>
  one(
    db,
    `select inflation as on, inflation_rate rate, prices_rise_at as next,
      round((price_level - 1) * 100)::int risen from play_settings`,
  ) as Promise<{ on: boolean; rate: number; next: Date | null; risen: number }>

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
  })
export const setInflationRate = (db: Db, percent: number) =>
  db.query('update play_settings set inflation_rate=$1', [percent])

/** Raises prices once for every month that has passed. True when something changed. */
export const raisePrices = () =>
  tx(async db => {
    const raise = () =>
      db.query(
        `update play_settings set price_level=least(${HIGHEST}, price_level * (1 + inflation_rate / 100.0)),
          prices_rise_at=prices_rise_at + interval '1 month'
        where inflation and prices_rise_at <= clock_timestamp()`,
      )
    let raised = false
    while ((await raise()).rowCount) raised = true
    return raised
  })
