import { useEffect } from 'react'
import { Avatar } from './avatar.tsx'
import { Todo } from './assign.tsx'
import { MyBadges } from './badges.tsx'
import { Party } from './jar.tsx'
import { LostBucket } from './bet.tsx'
import { BankSummary, inBank } from './bank-summary.tsx'
import { zone } from './chores.tsx'
import { amt, day, mins, stateName, USD, useData } from './lib.ts'
import { Err, headline, isDone } from './parts.tsx'

/** The first page while the family plays for minutes: what someone has, how it is doing, and what to do next. */
export function Home({ me }: { me: any }) {
  const chores = useData('/chores?tz=' + zone)
  const bank = useData('/bank')
  const bets = useData('/questions?filter=mine')
  const all = useData('/questions?filter=all')
  const { reload } = bank
  useEffect(() => void reload(), [me, reload])
  const error = chores.error || bank.error || bets.error || all.error
  if (!chores.data || !bank.data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const saved = bank.data.savings.on ? inBank(bank.data).total : 0
  const inBets = me.minutes_shares + me.minutes_hold
  const needs = (all.data?.questions ?? []).filter((question: any) => question.needs)
  const mine = new Set((bets.data?.questions ?? []).map((q: any) => q.id))
  // A bet a parent backed shows up even before they bet on it.
  const open = (all.data?.questions ?? []).filter(
    (q: any) => !isDone(q) && !q.needs && (mine.has(q.id) || (q.about_id === me.id && q.backers.length)),
  )
  return (
    <>
      <Party user={me.id} streak={chores.data.streak} jar={chores.data.jar} given={chores.data.badges} />
      <h1 className="hi">
        <Avatar person={me} size={48} />
        Hi {me.name}!
      </h1>
      <Err>{error}</Err>
      <section className={`card hero ${me.color ?? ''}`} aria-labelledby="all-minutes">
        <h2 id="all-minutes">
          All your minutes <b>{amt(me.minutes + saved + inBets, true)}</b>
        </h2>
        <dl>
          <div>
            <dt>To use now</dt>
            <dd>{amt(me.minutes, true)}</dd>
          </div>
          {bank.data.savings.on && (
            <div>
              <dt>In the Bank</dt>
              <dd>{amt(saved, true)}</dd>
            </div>
          )}
          {(me.settings.betting || inBets > 0) && (
            <div>
              <dt>In bets</dt>
              <dd>{amt(inBets, true)}</dd>
            </div>
          )}
        </dl>
      </section>
      {chores.data.loan?.status === 'open' && (
        <section className="card panel next">
          <h2>
            You owe {amt(chores.data.loan.owed, true)} for {chores.data.loan.reward}
            <small className="mute">
              {chores.data.loan.overdue ? 'Overdue since' : 'Due'} {day(chores.data.loan.due_at)}
            </small>
          </h2>
          <a className="b alt" href="#/chores">
            Pay it back
          </a>
        </section>
      )}
      <Bets me={me.id} title="Needs your answer" items={needs} />
      {chores.data.todo.length > 0 ? (
        <Todo items={chores.data.todo} done={chores.reload} />
      ) : (
        <section className="card panel next">
          <h2>Want more minutes?</h2>
          <a className="b" href="#/chores">
            Do a chore
          </a>
        </section>
      )}
      {bank.data.savings.on && <BankSummary data={bank.data} />}
      <NextReward rewards={chores.data.rewards} prices={chores.data.prices} have={me.minutes} />
      <MyBadges s={chores.data.streak} given={chores.data.badges} />
      <Bets me={me.id} title="Your bets" items={open} />
      <LostBucket me={me} />
    </>
  )
}

/** The cheapest reward they cannot get yet, or the best one they can when nothing is out of reach. */
function NextReward({ rewards, prices, have }: { rewards: any[]; prices: any; have: number }) {
  if (!rewards.length) return null
  const byCost = [...rewards].sort((a, b) => a.minutes - b.minutes)
  const reward = byCost.find(r => r.minutes * USD > have) ?? byCost.at(-1)
  const cost = reward.minutes * USD
  const ready = have >= cost
  return (
    <section className="card panel reward">
      <h2>{ready ? 'You can get a reward' : 'Next reward'}</h2>
      <div className="top">
        <span>
          <strong>{reward.name}</strong> costs {mins(reward.minutes)}
        </span>
        <a href="#/chores">{ready ? 'Get it' : 'See rewards'}</a>
      </div>
      <progress max={cost} value={Math.min(have, cost)} aria-label={`Minutes saved for ${reward.name}`} />
      <p>
        {ready ? 'You have enough.' : `${amt(cost - have, true)} to go.`}
        {prices.on &&
          (prices.vary
            ? ` The price changes on ${day(prices.next)}, and usually goes up.`
            : ` The price goes up ${prices.rate}% on ${day(prices.next)}.`)}
      </p>
    </section>
  )
}

function Bets({ me, title, items }: { me: number; title: string; items: any[] }) {
  if (!items.length) return null
  return (
    <section>
      <h2>{title}</h2>
      <div className="card">
        {items.map(question => (
          <a className="line bet" key={question.id} href={`#/q/${question.id}`}>
            <span>
              {question.title}
              <small>{stateName(question)}</small>
              {question.about_id === me &&
                !isDone(question) &&
                question.backers.map((b: any) => (
                  <small key={b.id}>
                    💪 {b.name} believes in you: +{amt(b.amount, true)}
                  </small>
                ))}
            </span>
            <b>{headline(question)}</b>
          </a>
        ))}
      </div>
    </section>
  )
}
