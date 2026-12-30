import { useEffect, useRef, useState } from 'react'
import { amt, api, mins, USD, useAction, useData, uuid } from './lib.ts'
import { answers, Err, Field } from './parts.tsx'

/** Pick an answer and how many minutes. Nobody has to take the other side. */
export function Bet({ question, me, refresh }: { question: any; me: any; refresh: () => Promise<void> }) {
  const names = answers(question)
  const about = question.about_id === me.id
  const mine = question.bet
  const [picked, setPicked] = useState<number | null>(mine?.outcome ?? (about ? 0 : null))
  const [typed, setTyped] = useState('5')
  const [msg, setMsg] = useState('')
  const action = useAction()
  const key = useRef(uuid())
  useEffect(() => {
    key.current = uuid()
    action.setError('')
  }, [picked, typed])
  const minutes = /^\d{1,3}$/.test(typed.trim()) ? +typed : 0
  const pays = minutes * Math.max(2, question.markets.length)
  const extra = about ? backedBy(question) : 0
  const left = question.max_stake * USD - (mine?.amount ?? 0)
  // Someone bets on one answer. They can add to it, and cannot switch.
  const choices = names
    .map((name, i) => [name, i] as const)
    .filter(([, i]) => (mine ? i === mine.outcome : !about || i === 0))
  return (
    <form
      className="card panel"
      noValidate
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          setMsg('')
          if (picked === null) throw new Error('Pick an answer first.')
          if (!minutes) throw new Error('Type a whole number of minutes.')
          await api(`/questions/${question.id}/bet`, { outcome: picked, minutes, key: key.current })
          key.current = uuid()
          setMsg(`You bet ${mins(minutes)} on ${names[picked]}.`)
          await refresh()
        })
      }}
    >
      <h2>{mine ? 'Your bet' : 'Make a bet'}</h2>
      {mine && (
        <p>
          <b>
            {amt(mine.amount, true)} on {names[mine.outcome]}.
          </b>{' '}
          {about ? 'If you do it' : 'If you are right'}, you get {amt(mine.pays + extra, true)}. If not, they
          go in your lost bucket.
        </p>
      )}
      {mine && left < USD ? (
        <p className="mute">That is the most anyone can bet here.</p>
      ) : (
        <>
          {choices.length > 1 && (
            <div className="answers" role="group" aria-label="Your answer">
              {choices.map(([name, i]) => (
                <button
                  key={i}
                  type="button"
                  className="pick"
                  aria-pressed={picked === i}
                  onClick={() => setPicked(i)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <Field
            label={mine ? 'Add more minutes' : 'How many minutes?'}
            hint={question.max_stake && `Up to ${mins(left / USD)}. You have ${amt(me.minutes, true)}`}
          >
            <input inputMode="numeric" value={typed} onChange={e => setTyped(e.target.value)} />
          </Field>
          {minutes > 0 && picked !== null && (
            <dl className="sums">
              <div>
                <dt>If it is {names[picked]}</dt>
                <dd>you get {mins(pays)}</dd>
              </div>
              <div>
                <dt>If it is not</dt>
                <dd>you lose {mins(minutes)}</dd>
              </div>
            </dl>
          )}
          <Err>{action.error}</Err>
          <button className="b" disabled={action.busy}>
            {picked !== null && minutes > 0 ? `Bet ${mins(minutes)} on ${names[picked]}` : 'Bet'}
          </button>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
      {me.minutes < USD && (
        <p>
          You have {amt(me.minutes, true)} to bet. <a href="#/chores">Do a chore to earn more</a>
        </p>
      )}
    </form>
  )
}

/** A parent lets people risk more on one bet, for a big goal. */
export function RaiseLimit({
  question,
  me,
  refresh,
}: {
  question: any
  me: any
  refresh: () => Promise<void>
}) {
  const action = useAction()
  const [typed, setTyped] = useState('')
  if (
    me.role !== 'admin' ||
    question.about_id === me.id ||
    !question.max_stake ||
    !['ASKED', 'OPEN'].includes(question.state)
  )
    return null
  return (
    <details className="card panel">
      <summary>Raise the bet limit</summary>
      <form
        noValidate
        onSubmit={e => {
          e.preventDefault()
          void action.run(async () => {
            if (!/^\d{1,3}$/.test(typed.trim()) || +typed < 1 || +typed > 600)
              throw new Error('Type a whole number of minutes, up to 600.')
            await api(`/admin/bets/${question.id}/limit`, { minutes: +typed })
            setTyped('')
            await refresh()
          })
        }}
      >
        <p>
          For a big goal, like the honor roll. {question.about ?? 'Everyone'} can bet up to{' '}
          {mins(question.max_stake)} now. This changes only this bet, and it cannot go back down.
        </p>
        <Field label="New limit in minutes" hint="More to win, and more to lose">
          <input inputMode="numeric" value={typed} onChange={e => setTyped(e.target.value)} />
        </Field>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          Raise the limit
        </button>
      </form>
    </details>
  )
}

const backedBy = (question: any): number =>
  question.backers.reduce((sum: number, b: any) => sum + b.amount, 0)

/** What parents add when someone does what they bet they would. A parent can join in here. */
export function Backing({ question, me, refresh }: { question: any; me: any; refresh: () => Promise<void> }) {
  const action = useAction()
  const mine = question.backers.find((b: any) => b.id === me.id)
  const kidBet = question.bets.find((b: any) => b.outcome === 0)?.amount ?? 0
  const [typed, setTyped] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const about = question.about_id === me.id
  const can = me.role === 'admin' && !about && question.state === 'OPEN'
  if (!question.about_id || (!can && !question.backers.length)) return null
  const who = about ? 'you' : question.about
  // Promised before parents used their own minutes, so nothing has left this parent yet.
  const owed = mine && me.plays ? mine.amount - mine.paid_in : 0
  const have = me.plays ? me.minutes : Infinity
  const start = mine ? '' : String(Math.max(1, Math.round(Math.min(kidBet || 5 * USD, have) / USD)))
  const value = (typed ?? start).trim()
  const more = /^\d{1,3}$/.test(value) ? +value : 0
  const send = (minutes: number, done: string) =>
    action.run(async () => {
      setMsg('')
      await api(`/admin/bets/${question.id}/back`, { minutes })
      setTyped(null)
      setMsg(done)
      await refresh()
    })
  const outcome = (b: any) =>
    b.status === 'paid'
      ? `${b.name} added ${amt(b.amount, true)}.`
      : b.status === 'unused'
        ? 'No minutes were added this time.'
        : `${about ? 'You get' : `${who} gets`} ${amt(b.amount, true)} more ${about ? 'if you bet and do it' : 'for betting and doing it'}.`
  return (
    <form
      className="card panel backing"
      noValidate
      onSubmit={e => {
        e.preventDefault()
        setMsg('')
        if (!more) return action.setError('Type how many minutes to add.')
        void send((mine?.amount ?? 0) / USD + more, `You added ${mins(more)}.`)
      }}
    >
      <h2>
        <span aria-hidden="true">💪</span>{' '}
        {about
          ? 'Someone believes in you'
          : question.backers.length
            ? `Backing ${who}`
            : `Tell ${who} “I believe in you”`}
      </h2>
      {question.backers.map((b: any) => (
        <p key={b.id}>
          <b>
            {b.id === me.id ? 'You believe' : `${b.name} believes`} in {who}.
          </b>{' '}
          {outcome(b)}
        </p>
      ))}
      {can && owed > 0 && (
        <>
          <p>Your {amt(owed, true)} have not been taken yet.</p>
          <button
            type="button"
            className="b"
            disabled={action.busy}
            onClick={() => void send(mine.amount / USD, `${amt(owed, true)} came out of your minutes.`)}
          >
            Put in my {amt(owed, true)}
          </button>
        </>
      )}
      {can && !(owed > 0) && have < USD && (
        <p className="mute">
          You have no {mine ? 'more ' : ''}minutes to add.
          {mine && ` If ${question.about} misses, you get yours back.`}
        </p>
      )}
      {can && !(owed > 0) && have >= USD && (
        <>
          <Field
            label={mine ? 'Add more minutes' : 'Minutes to add'}
            hint={[
              !mine && kidBet > 0 && `${question.about} bet ${amt(kidBet, true)}.`,
              me.plays && `You have ${amt(me.minutes, true)}.`,
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <input inputMode="numeric" value={typed ?? start} onChange={e => setTyped(e.target.value)} />
          </Field>
          <p className="mute">
            {me.plays
              ? `They come out of your minutes now. If ${question.about} misses, you get them back.`
              : 'You do not play for minutes, so these are new ones.'}
          </p>
          <button className="b" disabled={action.busy}>
            {!more
              ? mine
                ? 'Add more'
                : 'I believe in you'
              : mine
                ? `Add ${mins(more)} more`
                : `I believe in you: add ${mins(more)}`}
          </button>
        </>
      )}
      <Err>{action.error}</Err>
      {msg && <p role="status">{msg}</p>}
    </form>
  )
}

/** Everything someone lost by betting, in one place. It never goes down. */
export function LostBucket({ me }: { me: any }) {
  const { data, reload } = useData('/bets/lost')
  useEffect(() => void reload(), [me, reload])
  if (!data || (!data.total && !me.settings.betting)) return null
  return (
    <section className="card panel past">
      <div className="top">
        <h2>
          <span aria-hidden="true">🪣</span> Lost bucket
        </h2>
        <b className="figure">{amt(data.total, true)}</b>
      </div>
      <Lost bucket={data} />
    </section>
  )
}
export function Lost({ bucket }: { bucket: any }) {
  if (!bucket.total) return <p>Empty. When a bet is lost, its minutes go in here and do not come back.</p>
  return (
    <>
      <p>
        These minutes are gone.
        {bucket.won > 0 && ` Other bets won ${amt(bucket.won, true)}.`}
      </p>
      <details>
        <summary>See each one</summary>
        <dl className="sums">
          {bucket.lost.map((bet: any) => (
            <div key={bet.id}>
              <dt>
                <a href={`#/q/${bet.id}`}>{bet.title}</a>
              </dt>
              <dd>{amt(bet.amount, true)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  )
}
