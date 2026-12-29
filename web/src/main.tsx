import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { AdminChores, Chores, PlaySwitch } from './chores.tsx'
import { amt, api, num, parseUsd, states, USD, usd, useAction, useData, useRoute, when, word } from './lib.ts'
import { MarketPage, Orders } from './market.tsx'
import { Err, Field, headline, isDone, Jar } from './parts.tsx'
import './style.css'

function SignIn({ done }: { done: () => void }) {
  const [join, setJoin] = useState(false), a = useAction()
  const go = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); void a.run(async () => { await api(join ? '/register' : '/login', f); done() }) }
  return <main className="signin"><span className="logo">BetLocal</span><h1>{join ? 'Join the fun' : 'Welcome back'}</h1>
    <form key={String(join)} className="card panel" onSubmit={go}>
      {join && <Field label="Invite code"><input name="code" required autoComplete="off" /></Field>}
      <Field label="Name"><input name="name" required maxLength={30} autoComplete="username" /></Field>
      <Field label="Password" hint={join ? '10 or more characters' : undefined}><input name="password" type="password" required minLength={join ? 10 : 1} autoComplete={join ? 'new-password' : 'current-password'} /></Field>
      <Err>{a.error}</Err><button className="b" disabled={a.busy}>{join ? 'Create account' : 'Log in'}</button></form>
    <button className="link" onClick={() => { setJoin(!join); a.setError('') }}>{join ? 'I already have an account' : 'I have an invite code'}</button><p className="mute">BetLocal is a simulation. Cash here has no real value.</p></main>
}

function Markets({ me }: { me: any }) {
  const [search, setSearch] = useState(''), [text, setText] = useState(''), [filter, setFilter] = useState('all'), [older, setOlder] = useState<any[]>([]), [next, setNext] = useState<number | null>()
  useEffect(() => { const t = setTimeout(() => setSearch(text), 250); return () => clearTimeout(t) }, [text])
  const qs = `/questions?filter=${filter}&search=${encodeURIComponent(search)}`, { data, error } = useData(qs), a = useAction()
  useEffect(() => { setOlder([]); setNext(undefined) }, [qs])
  const cursor = next === undefined ? data?.next : next, seen = new Set<number>()
  const list = [...(data?.questions ?? []), ...older].filter(q => !seen.has(q.id) && seen.add(q.id)), needs = list.filter(q => q.needs)
  const rows = (title: string, items: any[]) => items.length ? <section key={title}><h2>{title}</h2><div className="card">{items.map(q => <a className="row" key={q.id} href={`#/q/${q.id}`}><Jar q={q} /><strong>{q.title}{q.chores && <> <span className="tag">Chores</span></>}</strong><span className="amt">{headline(q)}</span><small>{amt(q.markets.reduce((n: number, m: any) => n + m.volume, 0), q.chores)} traded</small><small>{states[q.state]}{q.state === 'OPEN' && ` until ${when(q.closes_at)}`}</small></a>)}</div></section> : null
  return <><div className="top"><h1>Hi {me.name}, what's your call?</h1><a className="b" href="#/new">New market</a></div>
    <div className="find"><input type="search" aria-label="Search markets" placeholder="Search markets" value={text} onChange={e => setText(e.target.value)} /><select aria-label="Filter markets" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All markets</option><option value="open">Open for trading</option><option value="mine">Markets I am in</option><option value="done">Finished</option></select></div>
    <Err>{error}</Err>{!data ? !error && <p>Loading…</p> : !list.length ? <p>{search || filter !== 'all' ? 'No markets match. Change the search or filter.' : 'No markets yet. Open the first one.'}</p> : <>
      {rows('Needs your attention', needs)}{rows('Active', list.filter(q => !q.needs && !isDone(q)))}{rows('Finished', list.filter(isDone))}</>}
    {cursor && <p><button className="b alt" disabled={a.busy} onClick={() => a.run(async () => { const d = await api(`${qs}&before=${cursor}`); setOlder(o => [...o, ...d.questions]); setNext(d.next) })}>Show older markets</button></p>}<Err>{a.error}</Err></>
}

function NewMarket({ me }: { me: any }) {
  const { data: people } = useData<any[]>('/people'), a = useAction()
  const soon = new Date(Date.now() + 7 * 864e5); soon.setHours(18, 0, 0, 0)
  const local = new Date(+soon - soon.getTimezoneOffset() * 6e4).toISOString().slice(0, 16)
  const go = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; void a.run(async () => {
    if (!f.closes) throw new Error('Choose when trading closes.')
    const r = await api('/questions', { title: f.title.trim(), category: f.category, closesAt: new Date(f.closes).toISOString(), outcomes: f.outcomes.split('\n').map(s => s.trim()).filter(Boolean), resolverId: +f.resolver, reviewerId: +f.reviewer }); location.hash = `#/q/${r.id}` }) }
  const pick = (name: string, start: number) => <select name={name} defaultValue={people!.filter(p => p.id !== me.id)[start]?.id ?? me.id}>{people!.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === me.id ? ' (you)' : ''}</option>)}</select>
  if (!people) return <p>Loading…</p>
  return <><a className="back" href="#/">All markets</a><h1>New market</h1>{me.settings.chores && <p><span className="stake">Played for chores. People bet minutes they earned doing chores.</span></p>}<form className="card panel form" onSubmit={go}>
    <Field label="What will happen?"><textarea name="title" rows={2} minLength={5} maxLength={160} required placeholder="Will it snow here before January 15?" /></Field>
    <Field label="Several outcomes?" hint="One per line, 2 to 8. Leave empty for a Yes or No question."><textarea name="outcomes" rows={3} /></Field>
    <div className="two"><Field label="Category"><select name="category">{Object.entries(me.settings.categories).map(([k, r]) => <option key={k} value={k}>{k}{!me.settings.chores && ` (fee rate ${r ? `0.0${r}` : '0'})`}</option>)}</select></Field><Field label="Trading closes"><input name="closes" type="datetime-local" defaultValue={local} required /></Field></div>
    <div className="two"><Field label="Resolver" hint="Posts the result">{pick('resolver', 0)}</Field><Field label="Reviewer" hint="Decides challenges">{pick('reviewer', 1)}</Field></div>
    <p className="mute">Neither the resolver nor the reviewer can trade in this market. Questions and outcomes cannot be changed later.</p>{people.length < 2 && <p>Invite at least one more person first.</p>}
    <Err>{a.error}</Err><div><button className="b" disabled={a.busy}>Open market</button></div></form></>
}

const kinds: Record<string, string> = { credit: 'Cash added', order: 'Trading', cancel: 'Order cancelled', close: 'Waiting orders returned', payout: 'Payout', earned: 'Chore done', reward: 'Reward', refund: 'Reward turned down', removed: 'Free minutes removed' }
function Portfolio({ refreshMe }: { refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/portfolio')
  if (!d) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const rows = d.positions.flatMap((p: any) => [['Y', p.yes, p.yes_cost, p.chance ?? 50], ['N', p.no, p.no_cost, 100 - (p.chance ?? 50)]].filter(x => x[1]).map(([s, n, c, v]: any) => ({ p, s, n, c, v: n * v * 1000 })))
  return <><h1>Portfolio</h1>{rows.length ? <><div className="card scroll"><table><thead><tr><th>You hold</th><th>Paid</th><th>Worth now</th></tr></thead><tbody>{rows.map(({ p, s, n, c, v }: any) => <tr key={p.market_id + s}><td><a href={`#/q/${p.question_id}`}>{p.title}</a><br />{num(n)} {word[s as 'Y']}{p.outcomes > 1 && ` on ${p.name}`}</td><td className="nw">{amt(c, p.chores)}</td><td>{amt(v, p.chores)}</td></tr>)}</tbody></table></div><p className="mute">Worth now uses the current chance. What you get when selling can be lower.</p></> : <p>You hold no shares yet. Pick a market to make your first call.</p>}
    <Orders orders={d.orders} after={async () => { await reload(); refreshMe() }} />
    <section><h2>Wallet</h2><div className="card scroll"><table><thead><tr><th>What</th><th>When</th><th>Amount</th></tr></thead><tbody>{d.statement.map((t: any) => <tr key={t.id}><td>{t.chores && t.kind === 'credit' ? 'Minutes added' : kinds[t.kind]}{t.title && <small className="mute"><br />{t.title}</small>}</td><td>{when(t.created_at)}</td><td>{t.amount > 0 ? '+' : ''}{amt(t.amount, t.chores)}</td></tr>)}</tbody></table></div></section></>
}

function Limits({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const a = useAction(), [v, setV] = useState(me.daily_limit == null ? '' : String(me.daily_limit / USD)), [msg, setMsg] = useState(''), paused = me.paused_until && +new Date(me.paused_until) > Date.now()
  const save = (amount: number | null) => a.run(async () => { setMsg(''); const r = await api('/me/limit', { amount }, 'PUT'); setMsg(r.appliesNow ? 'Your new limit applies now.' : 'Your new limit applies in 24 hours.'); refreshMe() })
  return <><h1>Your limits</h1>{!me.settings.chores && <form className="card panel form" onSubmit={e => { e.preventDefault(); const n = parseUsd(v); if (n === null) a.setError('Enter an amount in dollars.'); else void save(n) }}><h2>Daily spending</h2>
    <p>You can spend up to {usd(Math.min(me.daily_limit ?? me.settings.maxDaily, me.settings.maxDaily))} a day.{me.next_limit_at && ` This changes to ${me.next_daily_limit == null ? usd(me.settings.maxDaily) : usd(me.next_daily_limit)} on ${when(me.next_limit_at)}.`}</p><Field label="New daily limit ($)" hint="Lower limits apply now. Higher limits wait 24 hours."><input inputMode="decimal" value={v} onChange={e => setV(e.target.value)} /></Field>
    <Err>{a.error}</Err>{msg && <p role="status">{msg}</p>}<div className="btns"><button className="b" disabled={a.busy}>Save limit</button>{me.daily_limit != null && <button type="button" className="b alt" onClick={() => save(null)}>Remove my limit</button>}</div></form>}
    <div className="card panel form"><h2>Take a break</h2><p>{paused ? `Buying is paused until ${when(me.paused_until)}. You can still sell.` : 'Stop yourself from buying for a while. You can still sell, and you cannot end the break early.'}</p><div className="btns">{[1, 7, 30].map(n => <button key={n} className="b alt" disabled={a.busy} onClick={() => { if (confirm(`Pause buying for ${n} day${n > 1 ? 's' : ''}? You cannot undo this.`)) void a.run(async () => { await api('/me/pause', { days: n }, 'PUT'); refreshMe() }) }}>{n} day{n > 1 && 's'}</button>)}</div></div></>
}

function Admin({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const { data: d, error, reload } = useData('/admin'), a = useAction(), c = useAction(), [credit, setCredit] = useState('100'), [code, setCode] = useState(''), [who, setWho] = useState(''), [amount, setAmount] = useState('100'), [msg, setMsg] = useState('')
  if (!d) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const off = me.settings.chores // money is off while chores are on
  const money = (s: string) => { const n = parseUsd(s); if (n === null) throw new Error('Enter an amount in dollars.'); return n }
  return <><h1>House</h1><PlaySwitch me={me} done={() => { void reload(); refreshMe() }} />
    {!off && <div className="tiles gap"><div className="card padded"><span>Fees earned</span><b>{usd(d.house.fees)}</b></div><div className="card padded"><span>Paid to makers</span><b>{usd(d.house.rebates)}</b></div><div className="card padded"><span>Traded</span><b>{usd(d.house.volume)}</b></div></div>}
    <p className="mute">{!off && `The house keeps ${100 - me.settings.rebatePercent}% of each taker fee. `}Ledger: {!d.audit ? 'not checked yet' : `${d.audit.problems.length ? `${d.audit.problems.length} problems found` : 'balanced'} at last check, ${when(d.audit.created_at)}`}. <button className="link" disabled={a.busy} onClick={() => a.run(async () => { await api('/admin/audit', {}); await reload() })}>Check now</button></p>
    {d.audit?.problems.length > 0 && <Err>{d.audit.problems.join('; ')}</Err>}<Err>{a.error}</Err>
    <div className="cols even"><form className="card panel" onSubmit={e => { e.preventDefault(); void a.run(async () => { setCode((await api('/admin/invites', { credit: off ? 0 : money(credit) })).code) }) }}><h2>Invite someone</h2>{off ? <p>They start with 0 minutes and earn more by doing chores.</p> : <Field label="Starting cash ($)"><input inputMode="decimal" value={credit} onChange={e => setCredit(e.target.value)} /></Field>}<button className="b" disabled={a.busy}>Create invite</button>{code && <p role="status">Invite code: <code>{code}</code><br /><small className="mute">Shown once. Works for one person, for 7 days.</small></p>}</form>
      {!off && <form className="card panel" onSubmit={e => { e.preventDefault(); void c.run(async () => { setMsg(''); if (!who) throw new Error('Choose a person.'); const r = await api('/admin/credits', { userId: +who, amount: money(amount) }); setMsg(r.waiting ? 'Waiting for a second admin to approve.' : 'Added.'); await reload(); refreshMe() }) }}><h2>Add cash</h2><Field label="Person"><select value={who} onChange={e => setWho(e.target.value)}><option value="">Choose</option>{d.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Amount ($)" hint={`${usd(me.settings.secondAdminFrom)} or more needs a second admin`}><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></Field><Err>{c.error}</Err><button className="b" disabled={c.busy}>Add cash</button>{msg && <p role="status">{msg}</p>}</form>}</div>
    <AdminChores show={off} refreshMe={refreshMe} />
    {!off && d.credits.length > 0 && <section><h2>Waiting for a second admin</h2><div className="card">{d.credits.map((x: any) => <div className="line" key={x.id}><span>{usd(x.amount)} for {x.name}<small>Asked by {x.asked_by}</small></span>{x.requested_by === me.id ? <small className="mute">Another admin must approve</small> : <button className="b" disabled={a.busy} onClick={() => a.run(async () => { await api(`/admin/credits/${x.id}/approve`, {}); await reload() })}>Approve</button>}</div>)}</div></section>}
    {!off && <section><h2>Earnings by market</h2><div className="card scroll"><table><thead><tr><th>Market</th><th>Traded</th><th>Fees</th></tr></thead><tbody>{d.byQuestion.map((q: any) => <tr key={q.id}><td><a href={`#/q/${q.id}`}>{q.title}</a><br /><small className="mute">{q.category}, rate {q.fee_rate ? `0.0${q.fee_rate}` : 0}</small></td><td className="nw">{usd(q.volume)}</td><td>{usd(q.fees)}</td></tr>)}</tbody></table></div></section>}
    <section><h2>People</h2><div className="card">{d.people.map((p: any) => <div className="line" key={p.id}><span>{p.name}<small>{p.role === 'admin' ? 'Admin' : 'Member'}, {off ? amt(p.minutes, true) : usd(p.wallet)} available</small></span>{p.id !== me.id && <button className="b alt" disabled={a.busy} onClick={() => { const role = p.role === 'admin' ? 'member' : 'admin'; if (confirm(role === 'admin' ? `Make ${p.name} an admin? They can invite people, create cash and confirm chores.` : `Remove ${p.name} as an admin?`)) void a.run(async () => { await api(`/admin/people/${p.id}/role`, { role }); await reload() }) }}>{p.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>}</div>)}</div></section></>
}

function App() {
  const [me, setMe] = useState<any>(), route = useRoute()
  const refreshMe = () => { api('/me').then(setMe).catch(e => { if (e.status === 401) setMe(null); else setMe((m: any) => m ?? { failed: e.message }) }) }
  useEffect(() => { refreshMe(); const out = () => setMe(null); addEventListener('signed-out', out); return () => removeEventListener('signed-out', out) }, [])
  useEffect(() => {
    if (!me?.id) return
    const s = new EventSource('/api/stream'); let t: ReturnType<typeof setTimeout> | undefined
    s.onmessage = e => { dispatchEvent(new CustomEvent('changed', { detail: e.data })); t ??= setTimeout(() => { t = undefined; refreshMe() }, 1000) }
    return () => { s.close(); clearTimeout(t) }
  }, [me?.id])
  if (me === undefined) return <main><p>Loading…</p></main>
  if (me?.failed) return <main><Err>{me.failed}</Err><button className="b" onClick={refreshMe}>Try again</button></main>
  if (!me) return <SignIn done={refreshMe} />
  const q = route.match(/^\/q\/(\d+)$/), tabs = [['/', 'Markets'], ['/portfolio', 'Portfolio'], ...(me.settings.chores || me.minutes > 0 ? [['/chores', 'Chores']] : []), ['/limits', 'Limits'], ...(me.role === 'admin' ? [['/admin', 'House']] : [])]
  return <><header><div className="bar"><a className="logo" href="#/">BetLocal</a><nav>{tabs.map(([h, t]) => <a key={h} href={`#${h}`} aria-current={route === h ? 'page' : undefined}>{t}</a>)}</nav>
    <div className="bal">{me.settings.chores ? <><span><b>{amt(me.minutes, true)}</b>To bet</span><span><b>{amt(me.minutes_shares, true)}</b>Shares</span>{me.minutes_hold > 0 && <span><b>{amt(me.minutes_hold, true)}</b>In orders</span>}</> : <><span><b>{usd(me.wallet)}</b>Available</span><span><b>{usd(me.shares)}</b>Shares</span>{me.hold > 0 && <span><b>{usd(me.hold)}</b>In orders</span>}</>}</div></div></header>
    <main>{q ? <MarketPage key={q[1]} id={+q[1]} me={me} refreshMe={refreshMe} /> : route === '/portfolio' ? <Portfolio refreshMe={refreshMe} /> : route === '/chores' ? <Chores me={me} refreshMe={refreshMe} /> : route === '/limits' ? <Limits me={me} refreshMe={refreshMe} /> : route === '/admin' && me.role === 'admin' ? <Admin me={me} refreshMe={refreshMe} /> : route === '/new' ? <NewMarket me={me} /> : <Markets me={me} />}</main>
    <footer>Simulation only. Signed in as {me.name}. <button className="link" onClick={() => api('/logout', {}).then(() => { location.hash = ''; setMe(null) }).catch(refreshMe)}>Log out</button></footer></>
}
// The same can happen to the styles alone.
if (import.meta.env.PROD && !document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')?.sheet) setTimeout(() => location.reload(), 1500)
createRoot(document.getElementById('root')!).render(<App />)
