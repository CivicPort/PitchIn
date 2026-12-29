import { useState } from 'react'
import { amt, api, useAction, useData, when } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'

export const mins = (n: number) => `${n.toLocaleString('en-US')} minute${n === 1 ? '' : 's'}`
const status: Record<string, string> = { waiting: 'Waiting for an admin', confirmed: 'Earned', declined: 'Not accepted', given: 'Given', returned: 'Turned down, minutes returned' }
const History = ({ title, items }: { title: string; items: any[] }) => items.length ? <section><h2>{title}</h2><div className="card">{items.map(x => <div className="line" key={x.id}><span>{x.name}<small>{when(x.created_at)}</small></span><span className="end">{mins(x.minutes)}<small>{status[x.status]}</small></span></div>)}</div></section> : null

export function Chores({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/chores'), a = useAction(), r = useAction(), [pick, setPick] = useState('')
  if (!d) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const waiting = d.done.filter((x: any) => x.status === 'waiting').reduce((n: number, x: any) => n + x.minutes, 0), have = me.minutes / 100_000
  return <><h1>You have {amt(me.minutes, true)} to use</h1><p className="mute">Earn minutes by doing chores. Then bet them, or spend them on a reward.</p>
    <div className="cols even"><form className="card panel" onSubmit={e => { e.preventDefault(); void a.run(async () => { if (!pick) throw new Error('Choose a chore.'); await api('/chores/done', { choreId: +pick }); setPick(''); await reload() }) }}><h2>Earn minutes</h2>
      {d.chores.length ? <><Field label="Which chore did you do?"><select className="big" value={pick} onChange={e => setPick(e.target.value)}><option value="">Choose</option>{d.chores.map((c: any) => <option key={c.id} value={c.id}>{c.minutes} min: {c.name}</option>)}</select></Field><Err>{a.error}</Err><button className="b" disabled={a.busy}>I did this</button></> : <p>The chore list is empty. Ask an admin to add some.</p>}
      <p className="mute">{waiting ? `${mins(waiting)} waiting for an admin to confirm.` : 'You get the minutes when an admin confirms the chore.'}</p></form>
      <div className="card panel"><h2>Rewards</h2>{d.rewards.length ? <div>{d.rewards.map((x: any) => <div className="line flat" key={x.id}><span>{x.name}<small>{mins(x.minutes)}</small></span><button className="b alt" disabled={r.busy || have < x.minutes} aria-label={`Get ${x.name} for ${mins(x.minutes)}`} onClick={() => { if (confirm(`Spend ${mins(x.minutes)} on “${x.name}”?`)) void r.run(async () => { await api('/rewards/claim', { rewardId: x.id }); await reload(); refreshMe() }) }}>Get</button></div>)}</div> : <p>There are no rewards yet. Ask an admin to add some.</p>}<Err>{r.error}</Err></div></div>
    <History title="Your rewards" items={d.claims} /><History title="Chores you did" items={d.done} /></>
}

export function PlaySwitch({ me, done }: { me: any; done: () => void }) {
  const a = useAction(), on = me.settings.chores
  return <div className="card panel"><Switch label="Chores instead of money" on={on} disabled={a.busy} hint={on ? 'On. People bet minutes they earned doing chores.' : 'Off. People bet cash.'} onChange={chores => void a.run(async () => { await api('/admin/play', { chores }, 'PUT'); done() })} />
    <Err>{a.error}</Err><p className="mute">The switch applies to new markets. Markets already open finish the way they started.</p></div>
}

function Editor({ list, title, field, items, max, start, reload }: { list: string; title: string; field: string; items: any[]; max: number; start: string; reload: () => Promise<void> }) {
  const a = useAction(), [name, setName] = useState(''), [minutes, setMinutes] = useState(start)
  return <div className="card panel"><h2>{title}</h2><div>{items.map(c => <div className="line flat" key={c.id}><span>{c.name}<small>{mins(c.minutes)}</small></span><button className="link" disabled={a.busy} aria-label={`Remove ${c.name}`} onClick={() => a.run(async () => { await api(`/admin/${list}/${c.id}`, undefined, 'DELETE'); await reload() })}>Remove</button></div>)}</div>
    <form noValidate onSubmit={e => { e.preventDefault(); void a.run(async () => { const m = Number(minutes); if (name.trim().length < 2) throw new Error('Enter a name.'); if (!Number.isInteger(m) || m < 1 || m > max) throw new Error(`Minutes must be a whole number from 1 to ${max}.`); await api(`/admin/${list}`, { name: name.trim(), minutes: m }); setName(''); await reload() }) }}><div className="two"><Field label={field}><input maxLength={60} value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Minutes"><input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} /></Field></div><Err>{a.error}</Err><button className="b alt" disabled={a.busy}>Add</button></form></div>
}

export function AdminChores({ show, refreshMe }: { show: boolean; refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/admin/chores'), a = useAction()
  if (!d) return error ? <Err>{error}</Err> : null
  const queue = (title: string, list: string, items: any[], yes: string, no: string) => items.length > 0 && <section><h2>{title}</h2><div className="card">{items.map(x => <div className="line" key={x.id}><span>{x.person}: {x.name}<small>{mins(x.minutes)}, {when(x.created_at)}</small></span><span className="btns">{([[yes, true], [no, false]] as const).map(([t, ok]) => <button key={t} className={ok ? 'b' : 'b alt'} disabled={a.busy} onClick={() => a.run(async () => { await api(`/admin/${list}/decide/${x.id}`, { ok }); await reload(); refreshMe() })}>{t}</button>)}</span></div>)}</div></section>
  return <><Err>{a.error}</Err>{queue('Chores to confirm', 'chores', d.done, 'Confirm', 'Not done')}{queue('Rewards to give', 'rewards', d.claims, 'Given', 'Turn down')}
    {show && <div className="cols even"><Editor list="chores" title="Chore list" field="New chore" items={d.chores} max={240} start="15" reload={reload} /><Editor list="rewards" title="Reward list" field="New reward" items={d.rewards} max={600} start="30" reload={reload} /></div>}</>
}
