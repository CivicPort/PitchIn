// The real market when one copy holds many families: one key and one lookup, shared by every family that follows it.
import { config } from './config.ts'
import { all, one, Oops, platform } from './db.ts'
import { lookUpMarket, type MarketDay } from './real-market.ts'

export const NOT_SET_UP = 'The real market is not set up on this copy of Pitch In yet.'
export const marketReady = async () =>
  config.manyFamilies && !!(await one(platform, 'select market_key is not null as ready from settings')).ready

/** The super admin sees how it is going, but not the key. */
export async function marketStatus() {
  const s = await one(
    platform,
    'select market_key is not null as ready, market_looked_at, market_trouble from settings',
  )
  return { ready: s.ready, lookedAt: s.market_looked_at, trouble: s.market_trouble }
}

/** Looks at most every 4 hours, however many families ask, and only when one does. In between, it gives what it has. */
export async function sharedDays(lookUp: (key: string) => Promise<MarketDay[]> = lookUpMarket) {
  const turn = await one(
    platform,
    `update settings set market_look_at=clock_timestamp() + interval '4 hours'
      where market_key is not null and market_look_at <= clock_timestamp() returning market_key as key`,
  )
  if (turn) {
    let days: MarketDay[] = []
    let trouble: string | null = null
    try {
      days = await lookUp(turn.key)
    } catch (e) {
      trouble = e instanceof Oops ? e.message : 'The market data could not be read.'
    }
    // Nothing is kept if the key was changed while we were looking.
    await platform.query(
      `with same as (
          update settings set market_trouble=$2,
            market_looked_at=case when $2::text is null then clock_timestamp() else market_looked_at end
            where market_key=$1 returning 1
        ), old as (delete from market_days where closed < now() - interval '1 year')
        insert into market_days (closed, change)
          select d.closed, d.change from unnest($3::timestamptz[], $4::int[]) d(closed, change), same
          on conflict do nothing`,
      [turn.key, trouble, days.map(d => d.closed), days.map(d => d.change)],
    )
  }
  const { ready, trouble } = await marketStatus()
  if (!ready) throw new Oops(NOT_SET_UP, 502)
  if (trouble) throw new Oops('The market data could not be loaded. It is tried again every few hours.', 502)
  return (await all(platform, 'select closed, change from market_days order by closed')) as MarketDay[]
}
