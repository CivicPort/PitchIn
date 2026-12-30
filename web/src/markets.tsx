import { useEffect, useState } from 'react'
import { amt, api, stateName, useAction, useData, when } from './lib.ts'
import { LostBucket } from './bet.tsx'
import { betTotal, Err, hasPrice, headline, isDone, Jar } from './parts.tsx'

export function Markets({ me, title }: { me: any; title?: string }) {
  const [search, setSearch] = useState('')
  const [text, setText] = useState('')
  const [filter, setFilter] = useState('all')
  const [older, setOlder] = useState<any[]>([])
  const [next, setNext] = useState<number | null>()
  useEffect(() => {
    const t = setTimeout(() => setSearch(text), 250)
    return () => clearTimeout(t)
  }, [text])
  const path = `/questions?filter=${filter}&search=${encodeURIComponent(search)}`
  const { data, error } = useData(path)
  const action = useAction()
  useEffect(() => {
    setOlder([])
    setNext(undefined)
  }, [path])
  const cursor = next === undefined ? data?.next : next
  const seen = new Set<number>()
  const list = [...(data?.questions ?? []), ...older].filter(
    question => !seen.has(question.id) && seen.add(question.id),
  )
  const empty = data && !list.length && !text && !search && filter === 'all'
  const needs = list.filter(question => question.needs)
  const rows = (title: string, items: any[]) =>
    items.length ? (
      <section key={title}>
        <h2>{title}</h2>
        <div className="card">
          {items.map(question => (
            <a className="row" key={question.id} href={`#/q/${question.id}`}>
              <Jar question={question} />
              <strong>
                {question.title}
                {question.about_id ? (
                  <>
                    {' '}
                    <span className="tag">{question.private ? 'Private' : 'Personal'}</span>
                  </>
                ) : (
                  question.chores && (
                    <>
                      {' '}
                      <span className="tag">Chores</span>
                    </>
                  )
                )}
              </strong>
              <span className="amt">{headline(question)}</span>
              <small>
                {hasPrice(question) || isDone(question)
                  ? `${amt(
                      question.markets.reduce((n: number, m: any) => n + m.volume, betTotal(question)),
                      question.chores,
                    )} ${question.chores ? 'bet' : 'traded'}`
                  : question.category}
              </small>
              <small>
                {stateName(question)}
                {question.state === 'OPEN' && ` until ${when(question.closes_at)}`}
              </small>
            </a>
          ))}
        </div>
      </section>
    ) : null
  return (
    <>
      <div className="top">
        <h1>
          {title ?? `Hi ${me.name}, `}
          {title
            ? ''
            : !me.settings.betting
              ? 'betting is over'
              : me.settings.selfOnly
                ? 'what will you do?'
                : "what's your call?"}
        </h1>
        {me.settings.betting ? (
          <a className="b" href="#/new">
            {me.settings.selfOnly ? 'Bet on yourself' : 'New bet'}
          </a>
        ) : (
          <a className="b alt" href="#/results">
            See how it went
          </a>
        )}
      </div>
      {me.settings.chores && me.plays && <LostBucket me={me} />}
      {!empty && (
        <div className="find">
          <input
            type="search"
            aria-label="Search bets"
            placeholder="Search bets"
            value={text}
            onChange={e => setText(e.target.value)}
          />
          <select aria-label="Filter bets" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="all">All bets</option>
            <option value="open">Open to bet on</option>
            <option value="mine">Bets I am in</option>
            <option value="done">Finished</option>
          </select>
        </div>
      )}
      <Err>{error}</Err>
      {!data ? (
        !error && <p>Loading…</p>
      ) : !list.length ? (
        <p>
          {search || filter !== 'all'
            ? 'No bets match. Change the search or filter.'
            : 'No bets yet. Open the first one.'}
        </p>
      ) : (
        <>
          {rows('Needs your attention', needs)}
          {rows(
            'Active',
            list.filter(question => !question.needs && !isDone(question)),
          )}
          {rows('Finished', list.filter(isDone))}
        </>
      )}
      {cursor && (
        <p>
          <button
            className="b alt"
            disabled={action.busy}
            onClick={() =>
              action.run(async () => {
                const d = await api(`${path}&before=${cursor}`)
                setOlder(o => [...o, ...d.questions])
                setNext(d.next)
              })
            }
          >
            Show older bets
          </button>
        </p>
      )}
      <Err>{action.error}</Err>
    </>
  )
}
