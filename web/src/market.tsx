import { useEffect, useState } from 'react'
import { Backing, RaiseLimit } from './bet.tsx'
import { Panel } from './decide.tsx'
import { amt, stateName, useData, when, tint, placeFor } from './lib.ts'
import { Orders, Book } from './orders.tsx'
import {
  answers,
  backed,
  betOn,
  betTotal,
  Err,
  hasPrice,
  headline,
  isDone,
  Jar,
  Chart,
  Confetti,
} from './parts.tsx'
import { Starter } from './starter.tsx'

export function MarketPage({ id, me, refreshMe }: { id: number; me: any; refreshMe: () => void }) {
  const { data: question, error, reload } = useData(`/questions/${id}`, id)
  const [picked, pick] = useState(0)
  const [party, setParty] = useState(false)
  useEffect(() => {
    if (!question?.mine || !(question.mine.received > question.mine.paid_in)) return
    const seenKey = placeFor(`celebrated-${question.id}`, me.id)
    if (localStorage.getItem(seenKey)) return
    localStorage.setItem(seenKey, '1')
    setParty(true)
    const t = setTimeout(() => setParty(false), 3500)
    return () => clearTimeout(t)
  }, [question?.mine?.received])
  if (!question) return <>{error ? <Err>{error}</Err> : <p>Loading…</p>}</>
  const done = isDone(question)
  const market = question.markets[Math.min(picked, question.markets.length - 1)]
  const open = question.state === 'OPEN'
  const head = headline(question)
  const multi = question.markets.length > 1
  const refresh = async () => {
    await reload()
    refreshMe()
  }
  const priced = hasPrice(question)
  // What was bet on each answer, when there is no price to show.
  const total = betTotal(question)
  const share = (i: number) => betOn(question, i)
  const trades = !question.chores || question.markets.some((x: any) => x.book.length || x.points.length)
  const rows = !priced
    ? answers(question).map((name, i) => [name, total ? Math.round((share(i) / total) * 100) : 0, i])
    : multi
      ? question.markets.map((x: any, i: number) => [x.name, x.chance, i])
      : [
          ['Yes', market.chance, 0],
          ['No', market.chance == null ? null : 100 - market.chance, 1],
        ]
  const mineOrders = question.markets.flatMap((x: any) =>
    x.orders.map((o: any) => ({ ...o, chores: question.chores, name: multi ? x.name : '' })),
  )
  return (
    <>
      {party && <Confetti />}
      <a className="back" href="#/bets">
        All bets
      </a>
      <h1>{question.title}</h1>
      <p className="mute">
        {question.category}.{' '}
        {question.chores
          ? ''
          : question.fee_rate
            ? `Fee rate 0.0${question.fee_rate}, paid by the taker.`
            : 'No trading fee.'}{' '}
        {question.resolver_id === question.reviewer_id
          ? `Decided by ${question.resolver}.`
          : `Resolver: ${question.resolver}. Reviewer: ${question.reviewer}.`}
      </p>
      {question.chores && (
        <p>
          <span className="stake">
            Played for minutes you earned. A right answer pays {Math.max(2, question.markets.length)} times
            what you bet. A wrong one loses it.
          </span>
        </p>
      )}
      {question.max_stake && <p>The most each person can bet here is {question.max_stake} min.</p>}
      {question.about && (
        <p>
          {question.about_id === me.id
            ? 'This one is about you, so you can only bet Yes on yourself.'
            : `This one is about ${question.about}, who can only bet Yes.`}
        </p>
      )}
      {question.private && (
        <p>
          <span className="tag">Private</span> Only{' '}
          {question.about_id === me.id ? 'you, your parents' : `${question.about}, parents`} and whoever
          decides the result can see this.
        </p>
      )}
      <Err>{error}</Err>
      <div className="cols">
        <div>
          <div className="card">
            <div className={`pot ${done ? 'empty' : ''}`}>
              <Jar question={question} />
              <div>
                <span>{done ? 'Result' : priced ? 'Current chance' : 'In this bet'}</span>
                <b className={head.length > 9 ? 'long' : ''}>{head}</b>
                <span>
                  {done
                    ? `${amt(question.paid_total, question.chores)} paid out`
                    : priced
                      ? `${amt(
                          question.markets.reduce((n: number, x: any) => n + x.escrow, total),
                          question.chores,
                        )} waiting for the result`
                      : 'Paid when the result is in'}
                  {!done && backed(question) > 0 && (
                    <>
                      <br />
                      {amt(total - backed(question), true)} in bets, {amt(backed(question), true)} added by{' '}
                      {question.backers.map((b: any) => (b.id === me.id ? 'you' : b.name)).join(' and ')}
                    </>
                  )}
                  <br />
                  {stateName(question)}
                  {open && ` until ${when(question.closes_at)}`}
                </span>
              </div>
            </div>
            {!done &&
              rows.map(([n, chance, index]: any) => (
                <div className="out" key={index}>
                  <div>
                    <span>
                      <i className="dot" style={{ background: tint[index] }} />
                      {n}
                    </span>
                    <span>
                      {!priced ? amt(share(index), true) : chance == null ? 'no price' : `${chance}%`}
                    </span>
                  </div>
                  <div className="track">
                    <i style={{ width: `${chance ?? 0}%`, background: tint[index] }} />
                  </div>
                  {multi && trades && (
                    <button className="pick" aria-pressed={index === market.idx} onClick={() => pick(index)}>
                      {index === market.idx ? 'Selected' : open ? `Trade ${n}` : `Show ${n}`}
                    </button>
                  )}
                </div>
              ))}
          </div>
          {trades && (
            <section>
              <h2>Price history{multi && `: ${market.name}`}</h2>
              <div className="card padded">
                <Chart
                  key={market.id}
                  points={market.points}
                  from={question.created_at}
                  to={question.closed_at}
                  color={tint[market.idx]}
                  title={`Chance of ${multi ? market.name : 'Yes'} over time`}
                />
              </div>
            </section>
          )}
          {open && trades && <Book market={market} multi={multi} chores={question.chores} />}
          <Orders orders={mineOrders} after={refresh} />
          <section>
            <h2>What happened</h2>
            <ol className="card">
              {question.events.map((e: any) => (
                <li key={e.id}>
                  {e.name ? `${e.name} ` : ''}
                  {e.text} <small className="mute">{when(e.created_at)}</small>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <div className="side">
          <Panel question={question} market={market} me={me} refresh={refresh} />
          <Backing question={question} me={me} refresh={refresh} />
          <RaiseLimit question={question} me={me} refresh={refresh} />
          {me.role === 'admin' &&
            !question.chores &&
            open &&
            me.settings.betting &&
            (!me.settings.selfOnly || question.about_id) &&
            !market.starter && (
              <Starter
                market={market}
                chores={question.chores}
                multi={multi}
                max={me.settings.maxBudget}
                refresh={refresh}
              />
            )}
        </div>
      </div>
    </>
  )
}
