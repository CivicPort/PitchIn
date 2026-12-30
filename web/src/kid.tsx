import { useState } from 'react'
import { Avatar } from './avatar.tsx'
import { zone } from './chores.tsx'
import { Minutes } from './house-people.tsx'
import { moved, Parts, roundTop, short, Weeks } from './kid-charts.tsx'
import { Lines } from './ledger.tsx'
import { amt, day, USD, useData } from './lib.ts'
import { Chart, Err } from './parts.tsx'
import { KidPassword } from './reset.tsx'

/** What a parent sees of one kid. It only ever compares them with their own past. */
export function Kid({ id, me, look }: { id: number; me: any; look: (kid: any) => void }) {
  const { data: kid, error, reload } = useData(`/admin/kids/${id}?tz=${zone}`)
  const [open, setOpen] = useState<'minutes' | 'password'>()
  if (!kid) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const toggle = (what: 'minutes' | 'password') => setOpen(open === what ? undefined : what)
  const points = kid.history.map((p: any) => ({ y: p.total / USD, at: p.at }))
  const busy = kid.weeks.some((w: any) => w.earned || w.spent)
  return (
    <>
      <p>
        <a className="back" href="#/">
          Back to Home
        </a>
      </p>
      <div className="top">
        <h1 className="hi">
          <Avatar person={kid} size={48} />
          {kid.name}
        </h1>
        <button className="b" onClick={() => look(kid)}>
          See what {kid.name} sees
        </button>
      </div>
      <Err>{error}</Err>
      {kid.loan && <Owes loan={kid.loan} />}
      <div className="boxes">
        <section className="card panel">
          <h2>All minutes</h2>
          <p className="figure">{amt(kid.total, true)}</p>
          <Parts parts={kid.parts} bank={me.settings.bank} />
          <p className="mute">{streak(kid.streak)}</p>
          <span className="btns">
            <button className="b alt" aria-expanded={open === 'minutes'} onClick={() => toggle('minutes')}>
              Change minutes
            </button>
            <button className="b alt" aria-expanded={open === 'password'} onClick={() => toggle('password')}>
              New password
            </button>
          </span>
          {open === 'minutes' && <Minutes person={kid} close={() => setOpen(undefined)} done={reload} />}
          {open === 'password' && <KidPassword person={kid} close={() => setOpen(undefined)} />}
        </section>
        <section className="card panel">
          <h2>How it changed</h2>
          <p className="mute">{moved(kid.history)}</p>
          {points.length > 1 ? (
            <Chart
              points={points}
              from={points[0].at}
              to={null}
              color="#0a8f86"
              title={`All the minutes ${kid.name} has`}
              heading="Minutes"
              high={roundTop(Math.max(...points.map((p: any) => p.y)))}
              show={v => `${short(v)} min`}
              tick={short}
              sloped
            />
          ) : (
            <p>The chart starts tomorrow.</p>
          )}
        </section>
      </div>
      <section className="card panel past">
        <h2>Earned and spent each week</h2>
        {busy ? <Weeks weeks={kid.weeks} /> : <p>Nothing earned or spent in the last 8 weeks.</p>}
        <p className="mute">
          Earned is from chores and badges. Spent is rewards, loan payments and the family jar. Minutes that
          move to the Bank or a bet are not spent.
        </p>
      </section>
      <Lines path={`/admin/kids/${id}/ledger`} />
    </>
  )
}

export const streak = (s: any) =>
  s.now ? `${s.now} day${s.now === 1 ? '' : 's'} of chores in a row` : 'No chore streak right now'
export function Owes({ loan }: { loan: any }) {
  return (
    <p className={loan.overdue ? 'late' : 'mute'}>
      Owes {amt(loan.owed, true)} for {loan.reward}, {loan.overdue ? 'overdue since' : 'due'}{' '}
      {day(loan.due_at)}
    </p>
  )
}
