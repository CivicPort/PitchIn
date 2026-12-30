import { useEffect, useRef, useState } from 'react'
import { amt, day, USD } from './lib.ts'

export type Point = { at: string; total: number }
/** A round number at or above the largest value, whose half is a whole number too. */
export function roundTop(most: number) {
  const size = 10 ** Math.floor(Math.log10(Math.max(most, 10)))
  return [1, 2, 3, 4, 6, 8, 10].map(n => n * size).find(n => n >= most)!
}
export const short = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })

/** Says how a kid's own total moved, never next to anyone else's. */
export function moved(history: Point[]) {
  const [first, last] = [history[0], history.at(-1)!]
  const by = last.total - first.total
  const days = Math.round((Date.parse(last.at) - Date.parse(first.at)) / 864e5)
  if (days < 1) return 'New here'
  const time = days === 1 ? 'since yesterday' : `in ${days} days`
  return by ? `${by > 0 ? 'Up' : 'Down'} ${amt(Math.abs(by), true)} ${time}` : `The same as ${days} days ago`
}

/** The shape of the last month, for a card. The kid's page has the full chart. */
export function Spark({ history }: { history: Point[] }) {
  if (history.length < 2) return null
  const top = Math.max(...history.map(p => p.total), USD) / USD
  const x = (i: number) => 4 + (i / (history.length - 1)) * 212
  const y = (p: Point) => 50 - (p.total / USD / top) * 44
  const line = history.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p)}`).join('')
  return (
    <svg className="spark" viewBox="0 0 222 54" aria-hidden="true">
      <path d={`${line}V50H4Z`} fill="#0a8f86" opacity="0.1" />
      <path d={line} fill="none" stroke="#0a8f86" strokeWidth="2" strokeLinejoin="round" />
      <circle
        cx={x(history.length - 1)}
        cy={y(history.at(-1)!)}
        r="4"
        fill="#0a8f86"
        stroke="#fff"
        strokeWidth="2"
      />
    </svg>
  )
}

const PARTS = [
  ['use', 'To use now', '#0a8f86'],
  ['savings', 'Savings', '#e58a00'],
  ['bonds', 'Bonds', '#3b6fd4'],
  ['funds', 'Funds', '#c43d7c'],
  ['bets', 'In bets', '#6d4fc2'],
] as const
/** Where someone's minutes are, as one bar with the amounts written under it. */
export function Parts({ parts, bank }: { parts: Record<string, number>; bank: boolean }) {
  const shown = PARTS.filter(([key]) => parts[key] > 0 || (bank && key === 'savings') || key === 'use')
  const total = shown.reduce((sum, [key]) => sum + parts[key], 0)
  return (
    <div className="parted">
      <div className="split" aria-hidden="true">
        {shown.map(
          ([key, , color]) =>
            parts[key] > 0 && <i key={key} style={{ flexGrow: parts[key] / total, background: color }} />,
        )}
      </div>
      <dl>
        {shown.map(([key, name, color]) => (
          <div key={key}>
            <dt>
              <i className="dot" style={{ background: color }} />
              {name}
            </dt>
            <dd>{amt(parts[key], true)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

type Week = { week: string; earned: number; spent: number }
const SERIES = [
  ['earned', 'Earned', '#0a8f86'],
  ['spent', 'Spent', '#e58a00'],
] as const
/** Minutes earned and spent, side by side for each week. */
export function Weeks({ weeks }: { weeks: Week[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(440)
  const [over, setOver] = useState<number | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(e => setWidth(Math.max(240, e[0].contentRect.width)))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const [HEIGHT, RIGHT, TOP, BOTTOM] = [180, 44, 10, 24]
  const top = roundTop(Math.max(...weeks.flatMap(w => [w.earned, w.spent])) / USD)
  const slot = (width - RIGHT) / weeks.length
  const bar = Math.min(18, (slot - 10) / 2)
  const floor = HEIGHT - BOTTOM
  const y = (units: number) => floor - (units / USD / top) * (floor - TOP)
  const name = (w: Week) =>
    new Date(`${w.week}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const every = slot < 48 ? 2 : 1
  const column = (x: number, units: number) => {
    const [t, r] = [y(units), Math.min(4, floor - y(units))]
    return `M${x},${floor}V${t + r}Q${x},${t} ${x + r},${t}H${x + bar - r}Q${x + bar},${t} ${x + bar},${t + r}V${floor}Z`
  }
  const seen = over === null ? undefined : weeks[over]
  return (
    <div className="chart" ref={box}>
      <p className="legend">
        {SERIES.map(([key, label, color]) => (
          <span key={key}>
            <i className="dot" style={{ background: color }} />
            {label}
          </span>
        ))}
      </p>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label="Minutes earned and spent each week"
        tabIndex={0}
        onPointerLeave={() => setOver(null)}
        onBlur={() => setOver(null)}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') setOver(i => Math.max((i ?? weeks.length) - 1, 0))
          if (e.key === 'ArrowRight') setOver(i => Math.min((i ?? -1) + 1, weeks.length - 1))
        }}
      >
        {[0, top / 2, top].map(v => (
          <g key={v}>
            <line x1={0} x2={width - RIGHT} y1={y(v * USD)} y2={y(v * USD)} stroke="#cfe3e2" />
            <text x={width - RIGHT + 8} y={y(v * USD) + 4}>
              {short(v)}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const middle = i * slot + slot / 2
          return (
            <g key={w.week} onPointerMove={() => setOver(i)}>
              <rect
                x={i * slot}
                y={0}
                width={slot}
                height={floor}
                fill={over === i ? '#0e314010' : 'transparent'}
              />
              {SERIES.map(
                ([key, , color], n) =>
                  w[key] > 0 && (
                    <path key={key} d={column(middle + (n ? 1 : -1 - bar), w[key])} fill={color} />
                  ),
              )}
              {(weeks.length - 1 - i) % every === 0 && (
                <text x={middle} y={HEIGHT - 6} textAnchor="middle">
                  {name(w)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {seen && (
        <div className="tip" style={{ left: Math.min(Math.max(over! * slot + slot / 2, 110), width - 110) }}>
          Week of {name(seen)}: <b>+{short(seen.earned / USD)}</b> earned, <b>{short(seen.spent / USD)}</b>{' '}
          spent
        </div>
      )}
      <details>
        <summary>Show as a table</summary>
        <div className="scroll short">
          <table>
            <thead>
              <tr>
                <th>Week of</th>
                <th>Earned</th>
                <th>Spent</th>
              </tr>
            </thead>
            <tbody>
              {[...weeks].reverse().map(w => (
                <tr key={w.week}>
                  <td>{day(`${w.week}T12:00`)}</td>
                  <td>{amt(w.earned, true)}</td>
                  <td>{amt(w.spent, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
