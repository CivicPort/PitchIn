import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { tint, when } from './lib.ts'

export const isDone = (q: any) => q.state === 'PAID' || q.state === 'VOID'
export const resultName = (q: any, r = q.result) => q.markets.length === 1 ? ['Yes', 'No'][r] : q.markets[r]?.name
export function headline(q: any) {
  if (q.state === 'VOID') return 'Void'
  if (q.state === 'PAID') return `${resultName(q)} won`
  const c = q.markets.map((m: any) => m.chance)
  if (c.every((x: any) => x == null)) return 'No price yet'
  if (c.length === 1) return `${c[0]}% Yes`
  const i = c.indexOf(Math.max(...c.map((x: any) => x ?? 0)))
  return `${q.markets[i].name} ${c[i]}%`
}
export function Jar({ q }: { q: any }) {
  const c: number[] = q.markets.length === 1 ? (q.markets[0].chance == null ? [] : [q.markets[0].chance, 100 - q.markets[0].chance]) : q.markets.map((m: any) => m.chance ?? 0)
  const t = c.reduce((a, b) => a + b, 0), a: number[] = []
  let run = 0
  if (t && !isDone(q) && q.markets.some((m: any) => m.escrow > 0)) c.forEach((v, i) => { run += v; while (a.length < Math.round(run / t * 36)) a.push(i) })
  return <svg className="jar" viewBox="0 0 120 124" aria-hidden="true">
    <path d="M28 12h64v10c12 5 17 13 17 25v52c0 11-7 17-18 17H29c-11 0-18-6-18-17V47c0-12 5-20 17-25z" fill="#fff" fillOpacity=".72" />
    {a.map((_, i) => { const row = i / 6 | 0; return <circle key={i} cx={25 + i % 6 * 13.5 + (row % 2 ? 4 : 0)} cy={100 - row * 12} r="7.6" fill={tint[a[i * 7 % 36]]} stroke="#fff" strokeWidth="1.6" /> })}
    <path d="M28 20c-12 6-17 14-17 27v52c0 11 7 17 18 17h62c11 0 18-6 18-17V47c0-13-5-21-17-27" fill="none" stroke="#0e3140" strokeWidth="4" strokeLinecap="round" />
    <rect x="22" y="6" width="76" height="14" rx="7" fill="#0e3140" /></svg>
}
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, t]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>
}
/** An on/off switch, like the ones in a settings screen. */
export function Switch({ label, hint, on, disabled, onChange }: { label: string; hint: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  return <div className="switch"><span><b id={id}>{label}</b><small id={id + 'h'}>{hint}</small></span><button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={id + 'h'} disabled={disabled} onClick={() => onChange(!on)}><i /></button></div>
}
export const Err = ({ children }: { children?: ReactNode }) => children ? <p className="err" role="alert">{children}</p> : null
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label>{label}{hint && <span className="hint">{hint}</span>}{children}</label>

export function Confetti() {
  return <div aria-hidden="true">{Array.from({ length: 44 }, (_, i) => <i key={i} className="bit" style={{ left: `${i * 29 % 100}%`, background: tint[i % 7], animationDelay: `${i * 53 % 700}ms` }} />)}</div>
}

/** One outcome's chance over time, as steps between trades. */
export function Chart({ points, from, to, color, name }: { points: { y: number; at: string }[]; from: string; to: string | null; color: string; name: string }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(560), [hover, setHover] = useState<number | null>(null), title = useId()
  useEffect(() => { const o = new ResizeObserver(e => setW(Math.max(240, e[0].contentRect.width))); o.observe(box.current!); return () => o.disconnect() }, [])
  const H = 170, L = 6, R = 44, T = 10, B = 24, t0 = +new Date(from), t1 = Math.max(to ? +new Date(to) : Date.now(), t0 + 1000)
  const x = (t: number) => L + (Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0) * (w - L - R), y = (v: number) => T + (100 - v) / 100 * (H - T - B)
  const ps = points.map(p => ({ v: p.y, t: +new Date(p.at) }))
  const d = ps.map((p, i) => i ? `H${x(p.t)}V${y(p.v)}` : `M${x(p.t)},${y(p.v)}`).join('') + `H${x(t1)}`
  const last = ps.at(-1), at = hover === null ? undefined : ps[hover]
  const move = (cx: number) => { const r = box.current!.getBoundingClientRect(), t = t0 + (cx - r.left - L) / (w - L - R) * (t1 - t0); let i = ps.findLastIndex(p => p.t <= t); setHover(Math.max(i, 0)) }
  const short = (t: number) => new Date(t).toLocaleString('en-US', t1 - t0 > 2 * 864e5 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' })
  return <div className="chart" ref={box}>
    {!ps.length ? <p className="mute">The price history starts with the first trade.</p> : <>
      <svg width={w} height={H} role="img" aria-labelledby={title} tabIndex={0} onPointerMove={e => move(e.clientX)} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
        onKeyDown={e => { if (e.key === 'ArrowLeft') setHover(h => Math.max((h ?? ps.length) - 1, 0)); if (e.key === 'ArrowRight') setHover(h => Math.min((h ?? -1) + 1, ps.length - 1)) }}>
        <title id={title}>{`Chance of ${name} over time, now ${last!.v}%`}</title>
        {[0, 50, 100].map(v => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} stroke="#cfe3e2" /><text x={w - R + 8} y={y(v) + 4}>{v}%</text></g>)}
        <text x={L} y={H - 6}>{short(t0)}</text><text x={w - R} y={H - 6} textAnchor="end">{to ? short(t1) : 'Now'}</text>
        <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        <circle cx={at ? x(at.t) : x(t1)} cy={y((at ?? last!).v)} r="5" fill={color} stroke="#fff" strokeWidth="2" />
        {at && <line x1={x(at.t)} x2={x(at.t)} y1={T} y2={H - B} stroke="#47646e" />}
      </svg>
      {at && <div className="tip" style={{ left: Math.min(Math.max(x(at.t), 70), w - 90) }}><b>{at.v}%</b> {when(new Date(at.t).toISOString())}</div>}
      <details><summary>Show as a table</summary><div className="scroll short"><table><thead><tr><th>Time</th><th>Chance</th></tr></thead><tbody>{ps.slice().reverse().map((p, i) => <tr key={i}><td>{when(new Date(p.t).toISOString())}</td><td>{p.v}%</td></tr>)}</tbody></table></div></details>
    </>}
  </div>
}
