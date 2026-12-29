import { useState } from 'react'
import { amt, api, USD, useAction, useData, when } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'

export const mins = (n: number) => `${n.toLocaleString('en-US')} minute${n === 1 ? '' : 's'}`
/** Part of a minute lost counts as a whole minute of chores, as on the server. */
export const choresFor = (lost: number) => Math.ceil(lost / USD)
const status: Record<string, string> = { waiting: 'Waiting for an admin', confirmed: 'Confirmed', declined: 'Not accepted' }

export function Chores({ refreshMe }: { refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/chores'), a = useAction(), [pick, setPick] = useState('')
  if (!d) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const waiting = d.done.filter((x: any) => x.status === 'waiting').reduce((n: number, x: any) => n + x.minutes, 0)
  return <><h1>{d.owed ? `You owe ${mins(d.owed)} of chores` : 'You owe no chores'}</h1>
    {d.owed > 0 && <form className="card panel form" onSubmit={e => { e.preventDefault(); void a.run(async () => { if (!pick) throw new Error('Choose a chore.'); await api('/chores/done', { choreId: +pick }); setPick(''); await reload(); refreshMe() }) }}><h2>Finished a chore?</h2>
      {d.chores.length ? <><Field label="Chore"><select value={pick} onChange={e => setPick(e.target.value)}><option value="">Choose</option>{d.chores.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({mins(c.minutes)})</option>)}</select></Field><Err>{a.error}</Err><div><button className="b" disabled={a.busy}>I did this</button></div></> : <p>The chore list is empty. Ask an admin to add some.</p>}
      <p className="mute">{waiting ? `${mins(waiting)} waiting for an admin to confirm.` : 'After an admin confirms a chore, you get those minutes back to bet with.'}</p></form>}
    {d.done.length > 0 && <section><h2>Chores you did</h2><div className="card">{d.done.map((x: any) => <div className="line" key={x.id}><span>{x.name}<small>{when(x.created_at)}</small></span><span>{mins(x.status === 'confirmed' ? x.counted : x.minutes)}<small>{status[x.status]}</small></span></div>)}</div></section>}
    <section><h2>Where they came from</h2>{d.debts.length ? <div className="card scroll"><table><thead><tr><th>Market</th><th>You lost</th><th>Chores</th></tr></thead><tbody>{d.debts.map((x: any) => <tr key={x.question_id}><td><a href={`#/q/${x.question_id}`}>{x.title}</a><br /><small className="mute">{when(x.created_at)}</small></td><td className="nw">{amt(x.lost, true)}</td><td>{mins(x.minutes)}</td></tr>)}</tbody></table></div> : <p>Lose a market that is played for chores and it will show up here.</p>}</section></>
}

export function PlaySwitch({ me, done }: { me: any; done: () => void }) {
  const a = useAction(), s = me.settings, [start, setStart] = useState(String(s.startMinutes)), [msg, setMsg] = useState('')
  const save = (chores: boolean, startMinutes: number, text: string) => a.run(async () => { setMsg(''); await api('/admin/play', { chores, startMinutes }, 'PUT'); setMsg(text); done() })
  return <div className="card panel"><Switch label="Chores instead of money" on={s.chores} disabled={a.busy} hint={s.chores ? 'On. People bet minutes, and losers do chores.' : 'Off. People bet cash.'} onChange={on => void save(on, s.startMinutes, on ? 'Chores are on and money is off.' : 'Money is on and chores are off.')} />
    <form noValidate onSubmit={e => { e.preventDefault(); const n = Number(start); if (!Number.isInteger(n) || n < 10 || n > 600) return a.setError('Enter a whole number of minutes from 10 to 600.'); void save(s.chores, n, 'Saved.') }}><Field label="Minutes each person starts with" hint="For people who have not had theirs yet"><span className="with"><input inputMode="numeric" value={start} onChange={e => setStart(e.target.value)} /><button className="b alt" disabled={a.busy}>Save</button></span></Field></form>
    <Err>{a.error}</Err>{msg && <p role="status">{msg}</p>}<p className="mute">The switch applies to new markets. Markets already open finish the way they started.</p></div>
}

export function AdminChores({ show, refreshMe }: { show: boolean; refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/admin/chores'), a = useAction(), n = useAction(), [name, setName] = useState(''), [minutes, setMinutes] = useState('15')
  if (!d) return error ? <Err>{error}</Err> : null
  const done = async () => { await reload(); refreshMe() }, decide = (id: number, ok: boolean) => a.run(async () => { await api(`/admin/chores/done/${id}`, { ok }); await done() })
  return <><Err>{a.error}</Err>
    {d.waiting.length > 0 && <section><h2>Chores to confirm</h2><div className="card">{d.waiting.map((x: any) => <div className="line" key={x.id}><span>{x.person}: {x.name}<small>{mins(x.minutes)}, {when(x.created_at)}</small></span><span className="btns"><button className="b" disabled={a.busy} onClick={() => decide(x.id, true)}>Confirm</button><button className="b alt" disabled={a.busy} onClick={() => decide(x.id, false)}>Not done</button></span></div>)}</div></section>}
    {show && <section><h2>Chore list</h2><div className="card panel form"><div>{d.chores.map((c: any) => <div className="line flat" key={c.id}><span>{c.name}<small>{mins(c.minutes)}</small></span><button className="link" disabled={a.busy} aria-label={`Remove ${c.name}`} onClick={() => a.run(async () => { await api(`/admin/chores/${c.id}`, undefined, 'DELETE'); await reload() })}>Remove</button></div>)}</div>
        <form noValidate onSubmit={e => { e.preventDefault(); void n.run(async () => { const m = Number(minutes); if (name.trim().length < 2) throw new Error('Enter the chore.'); if (!Number.isInteger(m) || m < 1 || m > 240) throw new Error('Minutes must be a whole number from 1 to 240.'); await api('/admin/chores', { name: name.trim(), minutes: m }); setName(''); await reload() }) }}><div className="two"><Field label="New chore"><input maxLength={60} value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Minutes"><input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} /></Field></div><Err>{n.error}</Err><button className="b alt" disabled={n.busy}>Add chore</button></form></div></section>}
    {d.owing.length > 0 && <section><h2>Who owes chores</h2><div className="card">{d.owing.map((x: any) => <div className="line" key={x.id}><span>{x.name}</span><span>{mins(x.owed)}</span></div>)}</div></section>}</>
}
