import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { amt, tint, when } from './lib.ts'

export const isDone = (question: any) => question.state === 'PAID' || question.state === 'VOID'
export const answers = (question: any): string[] =>
  question.markets.length === 1 ? ['Yes', 'No'] : question.markets.map((m: any) => m.name)
/** Someone trades shares here, so there is a price. Bets of minutes need none. */
export const hasPrice = (question: any) =>
  !question.chores || question.markets.some((m: any) => m.chance != null)
/** What parents put behind a bet someone made on themselves. It rides on Yes, until it is given back. */
export const backed = (question: any): number =>
  question.backers.reduce((sum: number, b: any) => sum + (b.status === 'unused' ? 0 : b.amount), 0)
/** All the minutes on one answer. */
export const betOn = (question: any, outcome: number): number =>
  (question.bets.find((b: any) => b.outcome === outcome)?.amount ?? 0) +
  (outcome === 0 ? backed(question) : 0)
export const betTotal = (question: any): number =>
  question.bets.reduce((sum: number, bet: any) => sum + bet.amount, backed(question))
export const resultName = (question: any, r = question.result) =>
  question.markets.length === 1 ? ['Yes', 'No'][r] : question.markets[r]?.name
export function headline(question: any) {
  if (question.not_approved) return 'Not approved'
  if (question.state === 'VOID') return 'Called off'
  if (question.state === 'ASKED') return 'Not open yet'
  if (question.state === 'PAID') return `${resultName(question)} won`
  if (!hasPrice(question)) {
    const total = betTotal(question)
    return total ? `${amt(total, true)} bet` : 'No bets yet'
  }
  const c = question.markets.map((m: any) => m.chance)
  if (c.every((x: any) => x == null)) return 'No price yet'
  if (c.length === 1) return `${c[0]}% Yes`
  const i = c.indexOf(Math.max(...c.map((x: any) => x ?? 0)))
  return `${question.markets[i].name} ${c[i]}%`
}
export function Jar({ question }: { question: any }) {
  const plain = !hasPrice(question)
  const c: number[] = plain
    ? answers(question).map((_, i) => betOn(question, i))
    : question.markets.length === 1
      ? question.markets[0].chance == null
        ? []
        : [question.markets[0].chance, 100 - question.markets[0].chance]
      : question.markets.map((m: any) => m.chance ?? 0)
  const t = c.reduce((a, b) => a + b, 0)
  const a: number[] = []
  let run = 0
  if (t && !isDone(question) && (plain || question.markets.some((m: any) => m.escrow > 0)))
    c.forEach((v, i) => {
      run += v
      while (a.length < Math.round((run / t) * 36)) a.push(i)
    })
  return (
    <svg className="jar" viewBox="0 0 120 124" aria-hidden="true">
      <path
        d="M28 12h64v10c12 5 17 13 17 25v52c0 11-7 17-18 17H29c-11 0-18-6-18-17V47c0-12 5-20 17-25z"
        fill="#fff"
        fillOpacity=".72"
      />
      {a.map((_, i) => {
        const row = (i / 6) | 0
        return (
          <circle
            key={i}
            cx={25 + (i % 6) * 13.5 + (row % 2 ? 4 : 0)}
            cy={100 - row * 12}
            r="7.6"
            fill={tint[a[(i * 7) % 36]]}
            stroke="#fff"
            strokeWidth="1.6"
          />
        )
      })}
      <path
        d="M28 20c-12 6-17 14-17 27v52c0 11 7 17 18 17h62c11 0 18-6 18-17V47c0-13-5-21-17-27"
        fill="none"
        stroke="#0e3140"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <rect x="22" y="6" width="76" height="14" rx="7" fill="#0e3140" />
    </svg>
  )
}
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: [T, string][]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, t]) => (
        <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
          {t}
        </button>
      ))}
    </div>
  )
}
/** An on/off switch, like the ones in a settings screen. */
export function Switch({
  label,
  hint,
  on,
  disabled,
  onChange,
}: {
  label: string
  hint: string
  on: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  return (
    <div className="switch">
      <span>
        <b id={id}>{label}</b>
        <small id={id + 'h'}>{hint}</small>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        aria-describedby={id + 'h'}
        disabled={disabled}
        onClick={() => onChange(!on)}
      >
        <i />
      </button>
    </div>
  )
}
export const Err = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p className="err" role="alert">
      {children}
    </p>
  ) : null
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label>
    {label}
    {hint && <span className="hint">{hint}</span>}
    {children}
  </label>
)

export function Confetti() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 44 }, (_, i) => (
        <i
          key={i}
          className="bit"
          style={{
            left: `${(i * 29) % 100}%`,
            background: tint[i % 7],
            animationDelay: `${(i * 53) % 700}ms`,
          }}
        />
      ))}
    </div>
  )
}

/** Something over time, as steps, or `sloped` from point to point. Markets show a chance from 0% to 100%. */
export function Chart({
  points,
  from,
  to,
  color,
  title,
  low = 0,
  high = 100,
  show = v => v + '%',
  tick = show,
  sloped = false,
  heading = 'Chance',
}: {
  points: { y: number; at: string }[]
  from: string
  to: string | null
  color: string
  title: string
  low?: number
  high?: number
  show?: (value: number) => string
  tick?: (value: number) => string // the same, but short enough for the side
  sloped?: boolean
  heading?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setW] = useState(560)
  const [hover, setHover] = useState<number | null>(null)
  const titleId = useId()
  useEffect(() => {
    const o = new ResizeObserver(e => setW(Math.max(240, e[0].contentRect.width)))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const HEIGHT = 170
  const LEFT = 6
  const RIGHT = 44
  const TOP = 10
  const BOTTOM = 24
  const start = +new Date(from)
  const end = Math.max(to ? +new Date(to) : Date.now(), start + 1000)
  const x = (t: number) =>
    LEFT + ((Math.min(Math.max(t, start), end) - start) / (end - start)) * (width - LEFT - RIGHT)
  const y = (v: number) => TOP + ((high - v) / (high - low)) * (HEIGHT - TOP - BOTTOM)
  const plotted = points.map(p => ({ v: p.y, t: +new Date(p.at) }))
  const d =
    plotted
      .map((p, i) => (!i ? `M${x(p.t)},${y(p.v)}` : sloped ? `L${x(p.t)},${y(p.v)}` : `H${x(p.t)}V${y(p.v)}`))
      .join('') + `H${x(end)}`
  const last = plotted.at(-1)
  const hovered = hover === null ? undefined : plotted[hover]
  const move = (cx: number) => {
    const r = box.current!.getBoundingClientRect()
    const t = start + ((cx - r.left - LEFT) / (width - LEFT - RIGHT)) * (end - start)
    let i = plotted.findLastIndex(p => p.t <= t)
    setHover(Math.max(i, 0))
  }
  const short = (t: number) =>
    new Date(t).toLocaleString(
      'en-US',
      end - start > 2 * 864e5 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' },
    )
  return (
    <div className="chart" ref={box}>
      {!plotted.length ? (
        <p className="mute">The price history starts with the first trade.</p>
      ) : (
        <>
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-labelledby={titleId}
            tabIndex={0}
            onPointerMove={e => move(e.clientX)}
            onPointerLeave={() => setHover(null)}
            onBlur={() => setHover(null)}
            onKeyDown={e => {
              if (e.key === 'ArrowLeft') setHover(h => Math.max((h ?? plotted.length) - 1, 0))
              if (e.key === 'ArrowRight') setHover(h => Math.min((h ?? -1) + 1, plotted.length - 1))
            }}
          >
            <title id={titleId}>{`${title}, now ${show(last!.v)}`}</title>
            {[low, (low + high) / 2, high].map(v => (
              <g key={v}>
                <line x1={LEFT} x2={width - RIGHT} y1={y(v)} y2={y(v)} stroke="#cfe3e2" />
                <text x={width - RIGHT + 8} y={y(v) + 4}>
                  {tick(v)}
                </text>
              </g>
            ))}
            <text x={LEFT} y={HEIGHT - 6}>
              {short(start)}
            </text>
            <text x={width - RIGHT} y={HEIGHT - 6} textAnchor="end">
              {to ? short(end) : 'Now'}
            </text>
            <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
            <circle
              cx={hovered ? x(hovered.t) : x(end)}
              cy={y((hovered ?? last!).v)}
              r="5"
              fill={color}
              stroke="#fff"
              strokeWidth="2"
            />
            {hovered && (
              <line x1={x(hovered.t)} x2={x(hovered.t)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="#47646e" />
            )}
          </svg>
          {hovered && (
            <div className="tip" style={{ left: Math.min(Math.max(x(hovered.t), 70), width - 90) }}>
              <b>{show(hovered.v)}</b> {when(new Date(hovered.t).toISOString())}
            </div>
          )}
          <details>
            <summary>Show as a table</summary>
            <div className="scroll short">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>{heading}</th>
                  </tr>
                </thead>
                <tbody>
                  {plotted
                    .slice()
                    .reverse()
                    .map((p, i) => (
                      <tr key={i}>
                        <td>{when(new Date(p.t).toISOString())}</td>
                        <td>{show(p.v)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

/** A card that shows only its title, and a few words about what is inside, until it is opened. */
export const Fold = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <details className="card panel fold">
    <summary>
      <span>{title}</span>
      {hint && <small>{hint}</small>}
    </summary>
    <div>{children}</div>
  </details>
)
