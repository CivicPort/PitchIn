import { useState } from 'react'
import { compound, type Split } from './growth.ts'
import { amt, USD } from './lib.ts'

const PARTS = [
  ['onGrowth', 'Growth on growth'],
  ['onOwn', 'Growth on your minutes'],
  ['own', 'Your minutes'],
] as const
const after = (month: number) => `${month} month${month === 1 ? '' : 's'}`

/** Shows growth building on earlier growth, a bar for each month. Pick a bar to see its numbers. */
export function Compound({ own, percent, months }: { own: number; percent: number; months: number }) {
  const [picked, setPicked] = useState(months)
  const month = Math.min(picked, months)
  const splits = Array.from({ length: months }, (_, i) => compound(own, percent, i + 1))
  const now = splits[month - 1]
  const most = splits[months - 1].total
  return (
    <div className="compound">
      <h3>
        After {after(month)}: {amt(now.total, true)}
      </h3>
      <dl>
        {[...PARTS].reverse().map(([part, label]) => (
          <Row key={part} part={part} label={label} split={now} />
        ))}
      </dl>
      {months > 1 && (
        <div className="bars" role="group" aria-label="Pick a month">
          {splits.map((split, i) => (
            <button
              type="button"
              key={i}
              aria-pressed={i + 1 === month}
              aria-label={`After ${after(i + 1)}: ${amt(split.total, true)}`}
              onClick={() => setPicked(i + 1)}
              onMouseEnter={() => setPicked(i + 1)}
              onFocus={() => setPicked(i + 1)}
            >
              <span className="stack">
                {PARTS.map(
                  ([part]) =>
                    split[part] > 0 && (
                      <i key={part} className={part} style={{ height: `${(split[part] / most) * 100}%` }} />
                    ),
                )}
              </span>
              {i + 1}
            </button>
          ))}
        </div>
      )}
      <p className="mute">
        {months > 1
          ? 'Months from now. Each month grows everything already there, including earlier growth. That is called compound growth.'
          : 'Growth on growth starts in the second month.'}
      </p>
    </div>
  )
}

function Row({ part, label, split }: { part: keyof Split; label: string; split: Split }) {
  return (
    <>
      <dt>
        <i className={`key ${part}`} />
        {label}
      </dt>
      <dd>{amt(split[part], true)}</dd>
    </>
  )
}

/** What growth on gains means in the fund, where nobody knows the next price. */
export function GainsNote({ worth, cost }: { worth: number; cost: number }) {
  if (!cost || Math.abs(worth - cost) < USD) return null // under a minute, the numbers would all look like 0
  const gain = worth - cost
  return (
    <p className="mute">
      {gain > 0
        ? `Your gains can grow too: the ${amt(gain, true)} you gained now goes up and down with the rest.`
        : `It has to go up ${((cost / worth - 1) * 100).toFixed(1)}% to get back to what you put in.`}
    </p>
  )
}
