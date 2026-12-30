import { Fragment, useState } from 'react'
import { amt, api, day, mins, USD, useAction } from './lib.ts'
import { shareOut, standsFor } from '../../src/collateral.ts'
import { leastDown, owedAfter, roomToFall } from './loan-math.ts'
import { Err, Field } from './parts.tsx'

/** Someone can have more than one bond, so each has its own key. */
const keyOf = (p: any) => (p.bond ? `bond-${p.bond}` : p.id)
/** Under a reward someone cannot afford yet: what borrowing for it would cost, before they ask. Kept short, for kids. */
export function Borrow({
  reward,
  terms,
  have,
  done,
  close,
}: {
  reward: any
  terms: any
  have: number
  done: () => Promise<void>
  close: () => void
}) {
  const action = useAction()
  const [promised, setPromised] = useState<string[]>([]) // what they promise, or nothing for a down payment
  const pledges: any[] = terms.pledges.filter((p: any) => promised.includes(keyOf(p)))
  const covered = Math.floor(pledges.reduce((sum, p) => sum + standsFor(p), 0) / USD)
  const least = leastDown(reward.minutes, terms, pledges.length > 0)
  const most = Math.min(reward.minutes - least, pledges.length ? covered : Infinity)
  const needed = Math.max(1, reward.minutes - Math.floor(have)) // what they are short
  const enough = have >= reward.minutes
  const [changed, setTyped] = useState<string>()
  const typed = changed ?? String(enough || pledges.length ? most : Math.min(needed, most))
  const possible = most >= needed
  if (!possible && !terms.pledges.length)
    return (
      <div className="borrow">
        <p>
          To borrow for this, you need {mins(least)} of your own first. You have {amt(have * USD, true)}.
        </p>
        <button type="button" className="link" onClick={close}>
          Close
        </button>
      </div>
    )
  const asked = /^\d+$/.test(typed.trim()) ? +typed : NaN
  const fine = asked >= needed && asked <= most
  // A number that is too big or too small keeps the closest one on screen, and says why.
  const borrowed = asked < needed ? needed : fine ? asked : most
  const problem = fine
    ? ''
    : Number.isNaN(asked)
      ? 'Type a whole number.'
      : asked < needed
        ? `Borrow at least ${needed}${needed > 1 ? ', because that is what you are short' : ''}.`
        : `The most you can borrow is ${most}, because ${
            most === reward.minutes
              ? 'that is the whole price'
              : pledges.length && most === covered
                ? 'that is all your promise covers'
                : most === terms.most
                  ? 'a parent set that limit'
                  : `you have to put in ${least} of your own`
          }.`
  const { used } = shareOut<any>(possible ? borrowed * USD : 0, pledges)
  const fund = used.find(p => !p.bond && p.id !== 'savings')
  const owed = (weeks: number) => owedAfter(borrowed, terms.interest, weeks, terms.capped)
  const range = needed === most ? `${needed}` : `${needed} to ${most}`
  return (
    <form
      className="borrow"
      noValidate
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          if (!fine) throw new Error(problem)
          await api('/loans', {
            rewardId: reward.id,
            minutes: reward.minutes,
            down: reward.minutes - borrowed,
            ...(pledges.length && { pledges: used.map(p => ({ kind: p.id, bond: p.bond })) }),
          })
          await done()
          close()
        })
      }}
    >
      {terms.pledges.length > 0 && (
        <fieldset className="promises">
          <legend>What do you promise for it?</legend>
          <span className="hint">
            Tick one or more. If you are late, they pay the loan. Or tick none and put in some of your minutes
            now.
          </span>
          {terms.pledges.map((p: any) => (
            <label key={keyOf(p)}>
              <input
                type="checkbox"
                checked={promised.includes(keyOf(p))}
                onChange={e => {
                  setPromised(
                    e.target.checked ? [...promised, keyOf(p)] : promised.filter(k => k !== keyOf(p)),
                  )
                  setTyped(undefined)
                }}
              />
              <span>
                My {p.name}
                {p.bond && <small>Ends {day(p.ends_at)}</small>}
              </span>
              <b>{amt(p.worth, true)}</b>
            </label>
          ))}
        </fieldset>
      )}
      {!possible && (
        <p>
          {pledges.length
            ? `That covers a loan of ${mins(covered)}, and you need to borrow at least ${needed}. Tick more to add to it.`
            : `To borrow this way, you need ${mins(least)} of your own first. You have ${amt(have * USD, true)}.`}
        </p>
      )}
      {possible && (
        <Field
          label="How many minutes do you want to borrow?"
          hint={`You can borrow ${range}. Borrow less and you pay back less.`}
        >
          <input inputMode="numeric" value={typed} onChange={e => setTyped(e.target.value)} />
        </Field>
      )}
      {problem && possible && (
        <p className="late" role="status">
          {problem} {`Here is what ${borrowed} would cost.`}
        </p>
      )}
      {possible && (
        <>
          <p>
            {borrowed < reward.minutes ? (
              <>
                You use <b>{reward.minutes - borrowed}</b> of your own minutes now and borrow{' '}
                <b>{borrowed}</b>.
              </>
            ) : (
              <>
                You keep your minutes and borrow all <b>{borrowed}</b>.
              </>
            )}
          </p>
          {used.length > 0 && (
            <>
              <h3>Locked until you have paid</h3>
              <dl className="loancosts">
                {used.map(p => (
                  <div key={keyOf(p)}>
                    <dt>{p.bond ? 'Your whole bond' : `Your ${p.name}`}</dt>
                    <dd>{amt(p.locks, true)}</dd>
                  </div>
                ))}
              </dl>
              <p>
                This is called <b>collateral</b>. If you are late, it pays the loan.
                {used.some(p => p.bond) && ' A bond is used last, and then loses its growth.'}
                {fund &&
                  (roomToFall(fund.cover) > 0
                    ? ` If a fund falls more than ${roomToFall(fund.cover)}%, it no longer covers its part, and you still owe the rest.`
                    : ' If a fund falls at all, it no longer covers its part, and you still owe the rest.')}
              </p>
            </>
          )}
          <h3>What you pay back</h3>
          <dl className="loancosts">
            <div>
              <dt>In the first week</dt>
              <dd>{amt(borrowed * USD, true)}</dd>
            </div>
            {(terms.weeks < 3 ? [terms.weeks] : [2, terms.weeks]).map(weeks => (
              <div key={weeks}>
                <dt>
                  After {weeks} week{weeks > 1 && 's'}
                </dt>
                <dd>
                  {amt(owed(weeks) * USD, true)}
                  <small>{amt((owed(weeks) - borrowed) * USD, true)} extra</small>
                </dd>
              </div>
            ))}
          </dl>
          <p>
            The extra is called <b>interest</b>. The longer you wait, the more it grows.
            {terms.capped && ` It stops at ${amt((borrowed / 2) * USD, true)} extra.`}
          </p>
          <p>Half of every chore you do goes to pay it back.</p>
          {(enough || terms.funds.some((f: any) => f.mine)) && <WorthIt terms={terms} enough={enough} />}
          <p className="late">
            <b>Pay it all back in {terms.weeks === 1 ? '1 week' : `${terms.weeks} weeks`}.</b> If you are late
            {terms.late > 0 && `, you owe ${mins(terms.late)} more and`} all your chore minutes go to the
            loan. No rewards or bets until it is paid.
            {terms.wait > 0 &&
              ` After that, you cannot borrow again for ${terms.wait === 1 ? '1 week' : `${terms.wait} weeks`}.`}
          </p>
        </>
      )}
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy || !possible}>
          Ask a parent
        </button>
        <button type="button" className="b alt" onClick={close}>
          Never mind
        </button>
      </div>
    </form>
  )
}

/** For someone who could pay with minutes they have or invested: is it better to borrow and let those grow? */
function WorthIt({ terms, enough }: { terms: any; enough: boolean }) {
  const funds = terms.funds
  return (
    <details className="worth">
      <summary>Borrow, or use your own minutes?</summary>
      <p>
        {enough ? 'You have enough to get this now. ' : 'You could sell some of your funds instead. '}
        Borrowing only wins if your own minutes grow faster than the loan does.
      </p>
      <dl className="loancosts">
        <div>
          <dt>This loan, every week</dt>
          <dd>+{terms.interest}%</dd>
        </div>
        {funds
          .filter((f: any) => f.week !== null)
          .map((f: any) => (
            <div key={f.name}>
              <dt>{f.name} fund last week</dt>
              <dd>
                {f.week > 0 && '+'}
                {f.week}%
              </dd>
            </div>
          ))}
      </dl>
      {funds.some((f: any) => f.week !== null) ? (
        <p>
          The loan always grows. A fund can go up <b>or down</b>, and last week does not tell you what comes
          next.
        </p>
      ) : (
        funds.length > 0 && <p>The funds need a week of prices before you can compare them.</p>
      )}
    </details>
  )
}

const PROMISED: Record<string, string> = {
  savings: 'savings',
  steady: 'the Steady fund',
  market: 'the Market fund',
  wild: 'the Wild fund',
}
/** Like: 60 min in a bond, 12 min of savings and 9 min of the Wild fund. */
export const listed = (pledges: any[]) =>
  new Intl.ListFormat('en').format(
    pledges.map(p =>
      p.kind === 'bond' ? `a bond of ${amt(p.worth, true)}` : `${amt(p.worth, true)} of ${PROMISED[p.kind]}`,
    ),
  )
/** Someone's own loan: waiting, being paid back, or just ended. */
export function MyLoan({ loan, have, done }: { loan: any; have: number; done: () => Promise<void> }) {
  const action = useAction()
  const [typed, setTyped] = useState(String(Math.max(1, Math.min(5, Math.floor(have)))))
  if (!loan) return null
  const send = (run: () => Promise<unknown>) =>
    action.run(async () => {
      await run()
      await done()
    })
  if (loan.status === 'waiting')
    return (
      <section className="card panel loan">
        <h2>Waiting for a parent</h2>
        <p>
          You asked to borrow {mins(loan.borrowed)} for {loan.reward}.
          {loan.down > 0 && ` If they say yes, you put in ${mins(loan.down)}.`}
          {loan.pledges.length > 0 && ` You promise ${listed(loan.pledges)}.`}
        </p>
        <Err>{action.error}</Err>
        <button
          className="link"
          disabled={action.busy}
          onClick={() => void send(() => api('/loans', undefined, 'DELETE'))}
        >
          I changed my mind
        </button>
      </section>
    )
  if (loan.status !== 'open')
    return (
      <section className="card panel loan">
        <h2>
          {loan.status === 'paid'
            ? 'Loan paid back!'
            : loan.status === 'forgiven'
              ? 'You owe nothing more'
              : 'No loan this time'}
        </h2>
        <p>
          {loan.status === 'paid'
            ? `${loan.reward} cost you ${amt(loan.price * USD + loan.interest + loan.fee - loan.reduced, true)} in the end${loan.interest ? `. ${amt(loan.interest, true)} of that was interest` : ', with no interest'}${loan.fee ? `, and ${amt(loan.fee, true)} was the late fee` : ''}${loan.reduced ? `. A parent took ${amt(loan.reduced, true)} off` : ''}.`
            : loan.status === 'forgiven'
              ? `A parent let you off the rest of your loan for ${loan.reward}.`
              : `You asked to borrow for ${loan.reward}. Nothing was taken.`}
        </p>
        {loan.pledge_paid > 0 && (
          <p>It was late, so what you promised paid {amt(loan.pledge_paid, true)} of it.</p>
        )}
        {loan.reply && <blockquote>{loan.reply}</blockquote>}
      </section>
    )
  const all = loan.owed + loan.paid
  const locked = loan.pledges.reduce((sum: number, p: any) => sum + p.worth, 0)
  return (
    <section className="card panel loan">
      <h2>
        You owe <b>{amt(loan.owed, true)}</b>
      </h2>
      {loan.overdue ? (
        <p className="late">
          <b>This loan is overdue.</b> It was due on {day(loan.due_at)}. All your chore minutes go to it now,
          and you cannot get rewards or bet until it is paid.
        </p>
      ) : (
        <p>
          <b>Pay it back by {day(loan.due_at)}.</b>
          {loan.late_fee > 0 && ` After that, a late fee of ${mins(loan.late_fee)} is added.`}
        </p>
      )}
      <p>
        For {loan.reward}. You borrowed {mins(loan.borrowed)}
        {loan.interest > 0 && `, and ${amt(loan.interest, true)} of interest was added`}
        {loan.fee > 0 && `, plus a late fee of ${amt(loan.fee, true)}`}.
        {loan.reduced > 0 && ` A parent took ${amt(loan.reduced, true)} off.`}
      </p>
      {locked > 0 && (
        <p>
          Locked until you have paid: <b>{listed(loan.pledges)}</b>.
          {locked < loan.owed && ' That is less than you owe now, so it would not cover the whole loan.'}
        </p>
      )}
      {loan.pledge_paid > 0 && (
        <p>Because it was late, what you promised paid {amt(loan.pledge_paid, true)} of it.</p>
      )}
      <progress max={all} value={loan.paid} aria-label="Paid back so far" />
      <p className="mute">
        {!loan.overdue && 'Half of every chore pays it back. '}
        {loan.capped && loan.interest >= loan.borrowed * (USD / 2)
          ? 'No more interest will be added.'
          : `More interest is added on ${day(loan.next_interest_at)}, so paying sooner saves minutes.`}
      </p>
      {have >= 1 && (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            const n = Number(typed)
            void send(async () => {
              if (!Number.isInteger(n) || n < 1 || n > have)
                throw new Error(`Enter a whole number from 1 to ${Math.max(1, Math.floor(have))}.`)
              await api('/loans/pay', { minutes: n })
            })
          }}
        >
          <Field label="Pay some back now">
            <span className="with">
              <input inputMode="numeric" value={typed} onChange={e => setTyped(e.target.value)} />
              <button className="b alt" disabled={action.busy}>
                Pay
              </button>
            </span>
          </Field>
          {have * USD >= loan.owed && (
            <button
              type="button"
              className="b"
              disabled={action.busy}
              onClick={() => void send(() => api('/loans/pay', { minutes: null }))}
            >
              Pay it all off
            </button>
          )}
        </form>
      )}
      <Err>{action.error}</Err>
    </section>
  )
}

/** One request in House. A yes hands over the reward, so it says what that means. */
export function LoanToDecide({ loan, me, reload }: { loan: any; me: number; reload: () => Promise<void> }) {
  const action = useAction()
  const [reply, setReply] = useState('')
  const short = loan.have < loan.down * USD
  const answer = (ok: boolean) =>
    void action.run(async () => {
      await api(`/admin/loans/${loan.id}`, { ok, reply: reply.trim() })
      await reload()
    })
  return (
    <div className="ask">
      <p>
        <b>{loan.person}</b> wants to borrow <b>{mins(loan.borrowed)}</b> for {loan.reward}.
      </p>
      <p className="mute">
        It costs {mins(loan.price)}. {loan.down > 0 && `They put in ${loan.down}. `}
        {loan.pledges.length > 0 &&
          `They promise ${listed(loan.pledges)}. That stays locked and pays the loan if it is late. `}
        They pay back {loan.borrowed} from chores, with {loan.rate}% interest a week
        {loan.capped && ' up to a limit'}, within {loan.weeks} week
        {loan.weeks > 1 && 's'}
        {loan.late_fee > 0 && `, or a late fee of ${mins(loan.late_fee)} is added`}. If you approve, give them
        the reward now.
      </p>
      {short && <p>They no longer have the {mins(loan.down)} to put in.</p>}
      {loan.user_id === me ? (
        <p className="mute">If there is another admin, they have to decide this one.</p>
      ) : null}
      <Field label="Your answer (optional)">
        <input maxLength={200} value={reply} onChange={e => setReply(e.target.value)} />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy || short} onClick={() => answer(true)}>
          Approve loan
        </button>
        <button className="b alt" disabled={action.busy} onClick={() => answer(false)}>
          Not this time
        </button>
      </div>
    </div>
  )
}

/** House, Bank tab: who owes what, and letting someone off some or all of it. */
export function OpenLoans({ loans, reload }: { loans: any[]; reload: () => Promise<void> }) {
  const action = useAction()
  const [reducing, setReducing] = useState<number>()
  if (!loans.length) return null
  return (
    <section>
      <h2>Loans being paid back</h2>
      <Err>{action.error}</Err>
      <div className="card">
        {loans.map(loan => (
          <Fragment key={loan.id}>
            <div className="line">
              <span>
                {loan.person}: {loan.reward}
                <small>
                  Owes {amt(loan.owed, true)}, paid {amt(loan.paid, true)}.{' '}
                  {loan.overdue ? (
                    <b>
                      Overdue since {day(loan.due_at)}
                      {loan.fee > 0 && ', late fee added'}
                    </b>
                  ) : (
                    `Due ${day(loan.due_at)}`
                  )}
                </small>
                <button
                  className="link"
                  aria-label={`Reduce the loan of ${loan.person}`}
                  aria-expanded={reducing === loan.id}
                  onClick={() => setReducing(reducing === loan.id ? undefined : loan.id)}
                >
                  Take some off
                </button>
              </span>
              <button
                className="b alt"
                disabled={action.busy}
                aria-label={`Forgive the loan of ${loan.person}`}
                onClick={() => {
                  if (confirm(`Let ${loan.person} off the ${amt(loan.owed, true)} they still owe?`))
                    void action.run(async () => {
                      await api(`/admin/loans/${loan.id}/forgive`, {})
                      await reload()
                    })
                }}
              >
                Forgive
              </button>
            </div>
            {reducing === loan.id && (
              <form
                className="ask"
                noValidate
                onSubmit={e => {
                  e.preventDefault()
                  const minutes = Number(new FormData(e.currentTarget).get('minutes'))
                  void action.run(async () => {
                    if (!Number.isInteger(minutes) || minutes < 1 || minutes * USD >= loan.owed)
                      throw new Error(
                        `Enter a whole number below ${amt(loan.owed, true)}, or choose Forgive for all of it.`,
                      )
                    await api(`/admin/loans/${loan.id}/reduce`, { minutes })
                    setReducing(undefined)
                    await reload()
                  })
                }}
              >
                <Field label="Minutes to take off" hint={`${loan.person} owes ${amt(loan.owed, true)}`}>
                  <input name="minutes" inputMode="numeric" autoComplete="off" />
                </Field>
                <div className="btns">
                  <button className="b" disabled={action.busy}>
                    Take off
                  </button>
                  <button type="button" className="b alt" onClick={() => setReducing(undefined)}>
                    Never mind
                  </button>
                </div>
              </form>
            )}
          </Fragment>
        ))}
      </div>
    </section>
  )
}
