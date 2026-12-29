import { amt, USD } from './lib.ts'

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
        Rewards cost {prices.rate}% more every month. This is called <b>inflation</b>. A reward that costs{' '}
        <b>100 min</b> now will cost about <b>{show(cost)}</b> in {MONTHS} months.
      </p>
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
