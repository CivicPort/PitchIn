import { useState } from 'react'
import { Avatar } from './avatar.tsx'
import { Lost } from './bet.tsx'
import { Change, Owned } from './bank-summary.tsx'
import { zone } from './chores.tsx'
import { Minutes } from './house-people.tsx'
import { moved, Parts, roundTop, short, Weeks } from './kid-charts.tsx'
import { Lines } from './ledger.tsx'
import { listed } from './loan.tsx'
import { amt, day, mins, USD, useData } from './lib.ts'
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
      {kid.loan && <Loan loan={kid.loan} name={kid.name} />}
      <Gains gains={kid.gains} on={me.settings.bank} />
      {(me.settings.betting || kid.bucket.total > 0) && (
        <section className="card panel past">
          <div className="top">
            <h2>Lost by betting</h2>
            <b className="figure">{amt(kid.bucket.total, true)}</b>
          </div>
          {kid.bucket.total ? <Lost bucket={kid.bucket} /> : <p>Nothing so far.</p>}
        </section>
      )}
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
  if (loan.status === 'waiting') return null // it is already at the top of Home
  return (
    <p className={loan.overdue ? 'late' : 'mute'}>
      Owes {amt(loan.owed, true)} for {loan.reward}, {loan.overdue ? 'overdue since' : 'due'}{' '}
      {day(loan.due_at)}
    </p>
  )
}

/** What each investment has earned or lost. Everything counts, also what was already taken out. */
function Gains({ gains, on }: { gains: any; on: boolean }) {
  const { savings, bonds, funds, bets } = gains
  const saves = savings.saved > 0 || savings.gain > 0
  const any = saves || bonds.list.length > 0 || bonds.ended > 0 || funds.length > 0
  if (!on && !any && !bets.ended) return null
  return (
    <section className="card panel past">
      <div className="top">
        <h2>Gains and losses</h2>
        {any && <Change by={gains.gain} />}
      </div>
      {!any && <p>Nothing in savings, bonds or funds yet.</p>}
      <ul className="owned">
        {saves && (
          <Owned name="Savings" minutes={savings.saved} note={`Grows ${savings.rate}% a month`}>
            <Change by={savings.gain} />
          </Owned>
        )}
        {bonds.list.map((bond: any) => (
          <Owned key={bond.id} name="Bond" minutes={bond.amount} note={`Locked until ${day(bond.ends_at)}`}>
            <span className="change">Will be {amt(bond.pays, true)}</span>
          </Owned>
        ))}
        {bonds.ended > 0 && (
          <Owned name="Finished bonds" note={`${bonds.ended} so far`}>
            <Change by={bonds.gain} />
          </Owned>
        )}
        {funds.map((fund: any) => (
          <Owned
            key={fund.name}
            name={`${fund.name} fund`}
            minutes={fund.worth || fund.waiting}
            note={fundNote(fund)}
          >
            <Change by={fund.gain} />
          </Owned>
        ))}
        {bets.ended > 0 && (
          <Owned name="Finished bets" note={`${bets.ended} so far, not in the total above`}>
            <Change by={bets.gain} />
          </Owned>
        )}
      </ul>
      {any && <p className="mute">This counts everything so far, also what was already taken out.</p>}
    </section>
  )
}
/** Says what went in and came out, so it adds up with what is there now. */
const fundNote = ({ put, got, waiting }: any) =>
  [
    put && `Put in ${amt(put, true)}`,
    got && `took out ${amt(got, true)}`,
    waiting && `${amt(waiting, true)} going in at the next price`,
  ]
    .filter(Boolean)
    .join(', ')

/** Everything a parent needs to know about an open loan. */
function Loan({ loan, name }: { loan: any; name: string }) {
  if (loan.status === 'waiting')
    return (
      <section className="card panel past">
        <h2>Asking for a loan</h2>
        <p>
          {name} wants to borrow {mins(loan.borrowed)} for {loan.reward}. <a href="#/">Answer on Home</a>
        </p>
      </section>
    )
  const rows: [string, number][] = [
    ['Borrowed', loan.borrowed * USD],
    [`Interest so far, ${loan.rate}% a week`, loan.interest],
    ['Late fee', loan.fee],
    ['Taken off by a parent', -loan.reduced],
    ['Paid back', -loan.paid],
  ]
  return (
    <section className="card panel past">
      <div className="top">
        <h2>Loan for {loan.reward}</h2>
        <a className="b alt" href="#/admin/bank">
          Change loan
        </a>
      </div>
      <p className={loan.overdue ? 'late' : undefined}>
        <b>
          {loan.overdue ? 'Overdue since' : 'Due'} {day(loan.due_at)}
        </b>
        {loan.overdue
          ? '. All chore minutes go to it until it is paid.'
          : '. Half of every chore pays it back.'}
      </p>
      <dl className="sums">
        {rows
          .filter(([label, by]) => by || label === 'Borrowed' || label === 'Paid back')
          .map(([label, by]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {by < 0 && '−'}
                {amt(Math.abs(by), true)}
              </dd>
            </div>
          ))}
        <div>
          <dt>
            <b>Still owes</b>
          </dt>
          <dd>{amt(loan.owed, true)}</dd>
        </div>
      </dl>
      <progress max={loan.owed + loan.paid} value={loan.paid} aria-label="Paid back so far" />
      {loan.pledges.length > 0 && <p className="mute">Promised for it: {listed(loan.pledges)}.</p>}
    </section>
  )
}
