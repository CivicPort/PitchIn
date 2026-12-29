import { useEffect, useRef, useState, type FormEvent } from 'react'
import { amt, api, CENT, num, price, states, tint, usd, USD, usdFee, useAction, useData, uuid, when, word, type Side } from './lib.ts'
import { Chart, Confetti, Err, Field, headline, isDone, Jar, resultName, Seg } from './parts.tsx'

const outcomes = (q: any): string[] => q.markets.length === 1 ? ['Yes', 'No'] : q.markets.map((m: any) => m.name)

export function MarketPage({ id, me, refreshMe }: { id: number; me: any; refreshMe: () => void }) {
  const { data: q, error, reload } = useData(`/questions/${id}`, id), [picked, pick] = useState(0), [party, setParty] = useState(false)
  useEffect(() => {
    if (!q?.mine || !(q.mine.received > q.mine.paid_in)) return
    const k = `celebrated-${me.id}-${q.id}`; if (localStorage.getItem(k)) return
    localStorage.setItem(k, '1'); setParty(true); const t = setTimeout(() => setParty(false), 3500); return () => clearTimeout(t)
  }, [q?.mine?.received])
  if (!q) return <>{error ? <Err>{error}</Err> : <p>Loading…</p>}</>
  const done = isDone(q), m = q.markets[Math.min(picked, q.markets.length - 1)], open = q.state === 'OPEN', head = headline(q), multi = q.markets.length > 1
  const refresh = async () => { await reload(); refreshMe() }
  const rows = multi ? q.markets.map((x: any, i: number) => [x.name, x.chance, i]) : [['Yes', m.chance, 0], ['No', m.chance == null ? null : 100 - m.chance, 1]]
  const mineOrders = q.markets.flatMap((x: any) => x.orders.map((o: any) => ({ ...o, chores: q.chores, name: multi ? x.name : '' })))
  return <>
    {party && <Confetti />}
    <a className="back" href="#/">All markets</a><h1>{q.title}</h1>
    <p className="mute">{q.category}. {q.chores ? '' : q.fee_rate ? `Fee rate 0.0${q.fee_rate}, paid by the taker.` : 'No trading fee.'} Resolver: {q.resolver}. Reviewer: {q.reviewer}.</p>
    {q.chores && <p><span className="stake">Played for chores. You bet minutes you earned, and each winning share pays 1 minute.</span></p>}
    <Err>{error}</Err>
    <div className="cols"><div>
      <div className="card"><div className={`pot ${done ? 'empty' : ''}`}><Jar q={q} /><div><span>{done ? 'Result' : 'Current chance'}</span><b className={head.length > 9 ? 'long' : ''}>{head}</b>
        <span>{done ? `${amt(q.paid_total, q.chores)} paid out` : `${amt(q.markets.reduce((n: number, x: any) => n + x.escrow, 0), q.chores)} held in escrow`}<br />{states[q.state]}{open && ` until ${when(q.closes_at)}`}</span></div></div>
        {!done && rows.map(([n, c, i]: any) => <div className="out" key={i}><div><span><i className="dot" style={{ background: tint[i] }} />{n}</span><span>{c == null ? 'no price' : `${c}%`}</span></div>
          <div className="track"><i style={{ width: `${c ?? 0}%`, background: tint[i] }} /></div>{multi && <button className="pick" aria-pressed={i === m.idx} onClick={() => pick(i)}>{i === m.idx ? 'Selected' : open ? `Trade ${n}` : `Show ${n}`}</button>}</div>)}</div>
      <section><h2>Price history{multi && `: ${m.name}`}</h2><div className="card padded"><Chart key={m.id} points={m.points} from={q.created_at} to={q.closed_at} color={tint[m.idx]} name={multi ? m.name : 'Yes'} /></div></section>
      {open && <Book m={m} multi={multi} chores={q.chores} />}
      <Orders orders={mineOrders} after={refresh} />
      <section><h2>What happened</h2><ol className="card">{q.events.map((e: any) => <li key={e.id}>{e.name ? `${e.name} ` : ''}{e.text} <small className="mute">{when(e.created_at)}</small></li>)}</ol></section>
    </div>
      <div className="side"><Panel q={q} m={m} me={me} refresh={refresh} />{me.role === 'admin' && open && !m.starter && <Starter m={m} chores={q.chores} multi={multi} max={me.settings.maxBudget} refresh={refresh} />}</div></div></>
}

function Book({ m, multi, chores }: { m: any; multi: boolean; chores: boolean }) {
  const [side, setSide] = useState<Side>('Y'), p = (y: number) => side === 'Y' ? y : 100 - y
  const sells = m.book.filter((b: any) => b.bid === (side === 'N')).map((b: any) => [p(b.y), b.qty]).sort((a: any, b: any) => a[0] - b[0]).slice(0, 5).reverse()
  const buys = m.book.filter((b: any) => b.bid === (side === 'Y')).map((b: any) => [p(b.y), b.qty]).sort((a: any, b: any) => b[0] - a[0]).slice(0, 5)
  return <section><h2>Order book{multi && `: ${m.name}`}</h2>{sells.length + buys.length ? <div className="card scroll"><div className="bookhead"><Seg label="Shares shown in the order book" value={side} options={[['Y', 'Yes shares'], ['N', 'No shares']]} onChange={setSide} /></div>
    <table className="bk"><thead><tr><th>Offers</th><th>Price</th><th>Shares</th></tr></thead><tbody>
      {sells.map(([y, n]: any) => <tr key={'s' + y}><td>For sale</td><td>{price(y, chores)}</td><td>{num(n)}</td></tr>)}
      {buys.map(([y, n]: any) => <tr className="buy" key={'b' + y}><td>Wanted</td><td>{price(y, chores)}</td><td>{num(n)}</td></tr>)}</tbody></table>
    {m.starter && <p className="mute padded">Some offers here come from the automatic starter trader.</p>}</div>
    : <div className="card padded"><p>No offers yet. Name your price to start this market.</p></div>}</section>
}

export function Orders({ orders, after }: { orders: any[]; after: () => Promise<void> }) {
  const a = useAction()
  if (!orders.length) return null
  return <section><h2>Your waiting orders</h2><Err>{a.error}</Err><div className="card">{orders.map(o => <div className="line" key={o.id}><span>{o.act === 'buy' ? 'Buy' : 'Sell'} {num(o.left)} {word[o.side as Side]} at {price(o.px, o.chores)}{(o.title || o.name) && <small>{o.title ? <a href={`#/q/${o.question_id}`}>{o.title}</a> : o.name}{o.title && o.outcomes > 1 ? `, ${o.name}` : ''}</small>}</span>
    <button className="b alt" disabled={a.busy} aria-label={`Cancel order for ${o.left} ${word[o.side as Side]} at ${price(o.px, o.chores)}`} onClick={() => a.run(async () => { await api(`/orders/${o.id}`, undefined, 'DELETE'); await after() })}>Cancel</button></div>)}</div></section>
}

function Trade({ q, m, me, refresh }: any) {
  const [act, setAct] = useState<'buy' | 'sell'>('buy'), [side, setSide] = useState<Side>('Y'), [type, setType] = useState<'now' | 'wait'>('now')
  const [qty, setQty] = useState('50'), [px, setPx] = useState('50'), [quote, setQuote] = useState<any>(), [check, setCheck] = useState(false), [msg, setMsg] = useState('')
  const a = useAction(), key = useRef(uuid()), n = /^\d{1,6}$/.test(qty.trim()) ? +qty : 0, p = /^\d{1,2}$/.test(px.trim()) ? +px : 0, now = type === 'now', buy = act === 'buy', w = word[side]
  const limit = now ? (buy ? 99 : 1) : p, pos = m.position
  const best = (s: Side) => { const y = (s === 'Y') === buy ? m.ask : m.bid; return y == null ? null : s === 'Y' ? y : 100 - y }
  useEffect(() => { key.current = uuid(); setCheck(false); a.setError('') }, [act, side, type, qty, px, m.id])
  useEffect(() => { setMsg('') }, [m.id])
  useEffect(() => {
    if (!n || !limit) { setQuote(undefined); return }
    let live = true
    const t = setTimeout(() => api(`/markets/${m.id}/quote`, { act, side, px: limit, qty: n }).then(r => { if (live) setQuote({ ...r, for: `${m.id}${act}${side}${limit}/${n}` }) }).catch(e => { if (live) a.setError(e.message) }), 120)
    return () => { live = false; clearTimeout(t) }
  }, [m.id, m.book, act, side, limit, n])
  const v = quote?.for === `${m.id}${act}${side}${limit}/${n}` ? quote : undefined, rest = v && !now ? v.left : 0
  const spend = v ? v.cost + rest * p * CENT : 0
  const choose = (t: 'now' | 'wait') => { setType(t); if (t === 'wait') setPx(String(best(side) ?? 50)) }
  const send = () => a.run(async () => {
    const r = await api(`/markets/${m.id}/orders`, { act, side, px: now ? v.worst : p, qty: n, wait: !now, key: key.current })
    key.current = uuid(); setCheck(false)
    setMsg((r.filled ? `${buy ? 'Bought' : 'Sold'} ${num(r.filled)} ${w} for ${amt(r.cost, q.chores)}${r.fee ? `, ${buy ? 'plus' : 'minus'} a fee of ${usdFee(r.fee)}` : ''}. ` : '') + (r.waiting ? `${num(r.waiting)} ${w} waiting at ${price(p, q.chores)}.` : now && r.filled < n ? `${num(n - r.filled)} were not available.` : ''))
    await refresh()
  })
  const submit = (e: FormEvent) => {
    e.preventDefault(); setMsg('')
    if (!n) return a.setError('Enter a whole number of shares.')
    if (!limit) return a.setError(`Enter a price from 1 to 99${q.chores ? '%' : ' cents'}.`)
    if (!v) return
    if (now && !v.filled) return a.setError('Nobody is offering this right now. Choose “Name my price” to post your own offer.')
    if (buy && !q.chores && spend >= me.settings.confirmFrom) return setCheck(true)
    void send()
  }
  if (check) return <div className="card panel"><h2>Check this large trade</h2><p>You are buying {num(v ? v.filled + rest : n)} {w} shares for up to <b>{usd(spend + (v?.fee ?? 0))}</b>, including fees. You could lose this full amount.</p><Err>{a.error}</Err>
    <div className="btns"><button className="b" disabled={a.busy || !v} onClick={send}>Confirm trade</button><button className="b alt" onClick={() => setCheck(false)}>Go back</button></div></div>
  return <form className="card panel" onSubmit={submit} noValidate><h2>{q.markets.length > 1 ? m.name : 'Trade'}</h2>
    <Seg label="Buy or sell" value={act} options={[['buy', 'Buy'], ['sell', 'Sell']]} onChange={setAct} />
    <Seg label="Yes or No" value={side} options={(['Y', 'N'] as const).map(s => [s, `${word[s]} ${best(s) == null ? 'no offers' : price(best(s)!, q.chores)}`])} onChange={setSide} />
    <Seg label="How to trade" value={type} options={[['now', 'Trade now'], ['wait', 'Name my price']]} onChange={choose} />
    <div className={now ? '' : 'two'}><Field label="Shares"><input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value)} /></Field>{!now && <Field label={q.chores ? 'Price (%)' : 'Price (¢)'}><input inputMode="numeric" value={px} onChange={e => setPx(e.target.value)} /></Field>}</div>
    {v && <dl>{v.filled > 0 && <><dt>{buy ? 'Cost' : 'You receive'}</dt><dd>{amt(v.cost, q.chores)}</dd><dt>Average price</dt><dd>{price((v.cost / v.filled / CENT).toFixed(1), q.chores)}</dd>{!q.chores && <><dt>Fee</dt><dd>{q.fee_rate ? usdFee(v.fee) : 'none'}</dd></>}
      {buy && <><dt>Pays if {w} wins</dt><dd>{amt(v.filled * USD, q.chores)}</dd>{!q.chores && <><dt>Most you can lose</dt><dd>{usd(v.cost + v.fee)}</dd></>}</>}</>}
      {buy && q.chores && spend > 0 && <><dt>Chore time you could lose</dt><dd>{amt(spend, true)}</dd></>}
      {rest > 0 && <><dt>Waiting in the book</dt><dd>{num(rest)} at {price(p, q.chores)}{!q.chores && ', no fee'}</dd></>}{now && v.filled > 0 && v.left > 0 && <><dt>Not available</dt><dd>{num(v.left)} shares</dd></>}</dl>}
    <Err>{a.error}</Err>
    <button className="b" disabled={a.busy || (!!n && !!limit && !v)}>{buy ? 'Buy' : 'Sell'} {v?.filled && !rest ? `${num(v.filled)} ${w} for ${amt(v.cost, q.chores)}` : n && p && !now ? `${num(n)} ${w} at ${price(p, q.chores)}` : w}</button>
    {msg && <p role="status">{msg}</p>}
    {q.chores && me.minutes < USD && <p>You have {amt(me.minutes, true)} to bet. <a href="#/chores">Do a chore to earn more</a></p>}
    {pos && pos.yes + pos.no + pos.yes_held + pos.no_held > 0 && <p className="mute">You hold {[pos.yes + pos.yes_held && `${num(pos.yes + pos.yes_held)} Yes`, pos.no + pos.no_held && `${num(pos.no + pos.no_held)} No`].filter(Boolean).join(' and ')}{pos.yes_held + pos.no_held > 0 && `, with ${num(pos.yes_held + pos.no_held)} set aside for sale`}.</p>}
  </form>
}

function Panel({ q, m, me, refresh }: any) {
  const a = useAction(), [reason, setReason] = useState(''), post = (path: string, body: unknown = {}) => a.run(async () => { await api(`/questions/${q.id}/${path}`, body); await refresh() })
  const resolver = me.id === q.resolver_id, reviewer = me.id === q.reviewer_id, escrow = q.markets.reduce((n: number, x: any) => n + x.escrow, 0), B = (t: string, f: () => void, c = '') => <button key={t} type="button" className={`b ${c}`} disabled={a.busy} onClick={f}>{t}</button>
  const holds = q.markets.some((x: any) => x.position && x.position.yes + x.position.no > 0)
  const wrap = (title: string, ...kids: any[]) => <div className="card panel"><h2>{title}</h2>{kids}<Err>{a.error}</Err></div>
  if (q.state === 'OPEN') {
    if (resolver || reviewer) return wrap(`You are the ${resolver ? 'resolver' : 'reviewer'}`, <p key="p">You cannot trade in this market.</p>, resolver && <div key="b" className="btns">{B('Close trading now', () => { if (confirm('Close trading now? This cannot be undone.')) void post('close') })}</div>)
    return <Trade q={q} m={m} me={me} refresh={refresh} />
  }
  if (q.state === 'CLOSED') return resolver ? wrap('What happened?', <p key="p">People holding shares can challenge your answer.</p>, <div key="b" className="btns">{outcomes(q).map((o, i) => B(o, () => { if (confirm(`Post “${o}” as the result?`)) void post('result', { result: i }) }, 'alt'))}</div>) : wrap('Trading is closed', <p key="p">{q.resolver} will post the result.</p>)
  if (q.state === 'POSTED') return wrap(`${q.resolver} says: ${resultName(q)}`, <p key="p">{!q.chores && escrow >= me.settings.approveFrom ? `If nobody challenges this by ${when(q.challenge_until)}, ${q.reviewer} must approve the payout because ${usd(me.settings.approveFrom)} or more is in escrow.` : `Winning shares are paid if nobody challenges this by ${when(q.challenge_until)}.`}</p>,
    holds && <Field key="f" label="Think this is wrong? Say why"><textarea rows={2} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></Field>, holds && <div key="b" className="btns">{B('Challenge this result', () => void post('challenge', { reason }), 'bad')}</div>)
  if (q.state === 'APPROVAL') return reviewer ? wrap('Approve this payout?', <p key="p">{q.resolver} posted <b>{resultName(q)}</b>. Nobody challenged it.</p>, <div key="b" className="btns">{B(`Approve and pay ${usd(escrow)}`, () => void post('approve', { ok: true }))}{B('Hold for review', () => void post('approve', { ok: false }), 'bad')}</div>) : wrap(`Waiting for ${q.reviewer}`, <p key="p">A large payout needs a second person to approve it.</p>)
  if (q.state === 'REVIEW') return reviewer ? wrap('Decide the result', <p key="p">Your decision is final. Void splits every pair of shares evenly.</p>, <div key="b" className="btns">{outcomes(q).map((o, i) => B(o, () => { if (confirm(`Decide “${o}”? This pays out and cannot be undone.`)) void post('rule', { result: i }) }, 'alt'))}{B('Void this market', () => { if (confirm('Void this market? Every pair of shares is split evenly. This cannot be undone.')) void post('rule', { result: null }) }, 'bad')}</div>) : wrap(`${q.reviewer} is reviewing this`, <p key="p">Escrow is held until there is a decision.</p>)
  const s = q.mine, lost = q.lost > 0 && <div key="d" className="lose">You lost<b>{amt(q.lost, true)}</b>of chores you already did. <a href="#/chores">Earn more</a></div>
  return wrap(q.state === 'VOID' ? 'This market was void' : `${resultName(q)} won`, s ? <div key="s">{s.received > s.paid_in ? <p className="win">You won!<b>{amt(s.received, q.chores)}</b>{q.chores ? 'to bet with' : 'is in your wallet'}</p> : <p>You received <b>{amt(s.received, q.chores)}</b>.</p>}<p className="mute">You paid {amt(s.paid_in, q.chores)} for the shares you held{!q.chores && ', before fees'}.</p></div> : <p key="n">You held no shares at the end.</p>, lost)
}

function Starter({ m, chores, multi, max, refresh }: any) {
  const a = useAction(), [price, setPrice] = useState(String(m.chance ?? 50)), [budget, setBudget] = useState('200')
  return <details className="card panel"><summary>Add a starter trader{multi && ` for ${m.name}`}</summary><form onSubmit={e => { e.preventDefault(); void a.run(async () => { await api(`/admin/markets/${m.id}/starter`, { price: Number(price), budget: Math.round(Number(budget) * USD) }); await refresh() }) }}>
    <p>It offers to buy and sell automatically so people always have someone to trade with. It can lose its whole budget.{chores && ' Its minutes come from the house, so nobody did chores for them.'}</p>
    <div className="two"><Field label="Starting chance (%)"><input type="number" min="5" max="95" value={price} onChange={e => setPrice(e.target.value)} /></Field><Field label={chores ? 'Budget (minutes)' : 'Budget ($)'}><input type="number" min="20" max={max / USD} value={budget} onChange={e => setBudget(e.target.value)} /></Field></div>
    <Err>{a.error}</Err><button className="b" disabled={a.busy}>Add starter trader</button></form></details>
}
