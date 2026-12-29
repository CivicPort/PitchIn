import { amt, USD, useData } from './lib.ts'
import { Err } from './parts.tsx'

/** What betting cost or won each person, shown once betting on everything has ended. */
export function Results({ me }: { me: any }) {
  const { data, error } = useData('/results')
  if (!data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const net = data.net
  const family = data.family
  const min = (n: number) => amt(Math.abs(n), true)
  // The priciest reward the difference would buy at least once.
  const affordable = [...data.rewards]
    .sort((a: any, b: any) => b.minutes - a.minutes)
    .find((x: any) => x.minutes * USD <= Math.abs(net))
  const times = affordable ? Math.floor(Math.abs(net) / USD / affordable.minutes) : 0
  return (
    <>
      <h1>
        {!data.markets
          ? 'You finished without betting'
          : net < 0
            ? `Betting cost you ${min(net)}`
            : net > 0
              ? `You finished ${min(net)} ahead`
              : 'You finished even'}
      </h1>
      {me.settings.unsettled && (
        <p className="mute">Some bets are still being decided, so these numbers can change.</p>
      )}
      {!data.markets ? (
        <p>You kept every minute you earned.</p>
      ) : (
        <div className="cols even">
          <section className="card panel">
            <h2>You</h2>
            <dl>
              <dt>Earned doing chores</dt>
              <dd>{min(data.earned)}</dd>
              <dt>Bet in total</dt>
              <dd>{min(data.bet)}</dd>
              <dt>Bets you came out ahead on</dt>
              <dd>
                {data.won} of {data.markets}
              </dd>
            </dl>
            {net < 0 ? (
              <p>
                You have {amt(me.minutes, true)} now. If you had never bet, you would have{' '}
                <b>{amt(me.minutes - net, true)}</b>.
                {affordable && (
                  <>
                    {' '}
                    The difference would buy “{affordable.name}” {times === 1 ? 'once' : `${times} times`}.
                  </>
                )}
              </p>
            ) : net > 0 ? (
              <p>
                {family.starters < 0
                  ? 'Those minutes came from people who lost, or from the starter trader.'
                  : 'Those minutes came from people who lost them, and they did chores to earn them.'}{' '}
                Winning before does not make the next bet safer.
              </p>
            ) : (
              <p>All that betting, and you have the same minutes as if you had not bet.</p>
            )}
          </section>
          <section className="card panel">
            <h2>Everyone together</h2>
            <dl>
              <dt>Finished ahead by</dt>
              <dd>{min(family.won)}</dd>
              <dt>Finished behind by</dt>
              <dd>{min(family.lost)}</dd>
              {family.starters !== 0 && (
                <>
                  <dt>Starter traders {family.starters > 0 ? 'won' : 'lost'}</dt>
                  <dd>{min(family.starters)}</dd>
                </>
              )}
            </dl>
            <p>Betting made no new minutes. It only moved them from one person to another.</p>
          </section>
        </div>
      )}
      <section className="card panel lesson">
        <h2>What real betting adds</h2>
        <p>
          Here nobody took a cut. Betting companies keep part of the money, so their customers lose more than
          they win when you add everyone up. The longer someone plays, the more likely they are to be behind.
          But as you may have noticed when you bet on yourself you can always win.
        </p>
      </section>
      <section className="card panel control">
        <h2>Bet on what you can control</h2>
        <p>
          You cannot make it snow or make a team win. You can clean your room by Friday. That is why a bet on
          yourself is different: how it ends is up to you.
        </p>
        {data.own.bets > 0 && (
          <p>
            You kept your word in <b>{data.own.kept}</b> of {data.own.bets} bets on yourself
            {data.own.net !== 0 && `, and ${data.own.net > 0 ? 'gained' : 'lost'} ${min(data.own.net)}`}.
          </p>
        )}
        {me.settings.selfOnly && (
          <div>
            <a className="b" href="#/new">
              Bet on yourself
            </a>
          </div>
        )}
      </section>
      <p>
        <a href="#/chores">Back to chores</a>
      </p>
    </>
  )
}
