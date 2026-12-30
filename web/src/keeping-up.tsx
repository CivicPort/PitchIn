import { amt, USD } from './lib.ts'

/** Rounded first, so a change too small to show is not called a rise. */
const tenth = (percent: number) => Math.round(percent * 10) / 10
/** What prices did in a month, like "went up 4.1%". */
export function moved(percent: number) {
  const by = tenth(percent)
  return by === 0 ? 'stayed the same' : `went ${by > 0 ? 'up' : 'down'} ${Math.abs(by)}%`
}

/** The last months one by one, and what it means when prices rise by less than before. */
function LastMonths({ recent }: { recent: { at: string; percent: number }[] }) {
  if (!recent.length) return <p>The first change has not come yet.</p>
  const [now, before] = recent.map(change => tenth(change.percent)).reverse()
  return (
    <>
      <p>What prices did:</p>
      <ul className="moves">
        {recent.map(({ at, percent }) => (
          <li key={at}>
            <span>{new Date(at).toLocaleDateString('en-US', { month: 'long' })}</span>
            <b>{moved(percent)}</b>
          </li>
        ))}
      </ul>
      {now < 0 ? (
        <p>Prices fell a little. That is rare, and they usually go up again.</p>
      ) : (
        now > 0 &&
        now < before && (
          <p>
            Prices went up by less than the month before. Inflation slowed down, but things still cost more.
          </p>
        )
      )}
    </>
  )
}

const MONTHS = 6 // as long as the longest bond, so every row is finished by then
const after = (percent: number) => 100 * (1 + percent / 100) ** MONTHS

/** Shows what 100 minutes turn into in each place, next to what the same reward will cost by then. */
export function KeepingUp({ data }: { data: any }) {
  const { prices, savings, bonds, fund } = data
  if (!prices.on) return null
  const cost = after(prices.rate)
  const rows: { name: string; ends: number; percent: number }[] = [
    { name: 'Not in the Bank', ends: 100, percent: 0 },
    { name: 'Savings', ends: after(savings.rate), percent: savings.rate },
    ...(bonds.on ? [{ name: '6-month bond', ends: after(bonds.rates[6]), percent: bonds.rates[6] }] : []),
  ]
  const widest = Math.max(cost, ...rows.map(row => row.ends))
  const show = (minutes: number) => amt(Math.round(minutes) * USD, true)
  return (
    <section className="card panel keeping" aria-labelledby="keeping-up">
      <h2 id="keeping-up">Will your minutes keep up?</h2>
      <p>
        {prices.vary
          ? `Prices change every month. Most months they go up, by about ${prices.rate}%.`
          : `Rewards cost ${prices.rate}% more every month.`}{' '}
        This is called <b>inflation</b>. A reward that costs <b>100 min</b> now will cost about{' '}
        <b>{show(cost)}</b> in {MONTHS} months{prices.vary && ', but nobody knows exactly'}.
      </p>
      {prices.vary && <LastMonths recent={prices.recent} />}
      <p>If you start with 100 min, in {MONTHS} months you have:</p>
      <ul>
        {rows.map(({ name, ends, percent }) => {
          const ahead = percent - prices.rate
          return (
            <li key={name}>
              <span>
                <strong>{name}</strong> {show(ends)}
              </span>
              <span className={`change ${ahead > 0 ? 'up' : ahead < 0 ? 'down' : ''}`}>
                {ahead > 0 ? 'Buys more' : ahead < 0 ? 'Buys less' : 'Buys the same'}
              </span>
              <i className="track" aria-hidden="true">
                <i className={ahead < 0 ? 'behind' : ''} style={{ width: `${(ends / widest) * 100}%` }} />
                <i className="price" style={{ left: `${(cost / widest) * 100}%` }} />
              </i>
            </li>
          )
        })}
        {fund.on && (
          <li>
            <span>
              <strong>Funds</strong> nobody knows
            </span>
            <span className="change">Could be more or less</span>
          </li>
        )}
      </ul>
      <p className="mute">
        <i className="mark" aria-hidden="true" /> The line is what the reward will cost.
      </p>
      <p>
        Minutes that sit still look safe, but they slowly buy less. Keep some ready for things you want soon.
        For later, growing them helps, but funds can also lose.
      </p>
    </section>
  )
}
