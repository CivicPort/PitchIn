import { Fragment, useState } from 'react'
import { moved } from './keeping-up.tsx'
import { amt, api, day, useAction, useData, when, mins } from './lib.ts'
import { Todo } from './assign.tsx'
import { Streaks } from './badges.tsx'
import { FamilyJar, Party } from './jar.tsx'
import { leastDown } from './loan-math.ts'
import { Borrow, MyLoan } from './loan.tsx'
import { Err, Field, Fold } from './parts.tsx'
import { AskForRaise } from './raise.tsx'

export const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')

const status: Record<string, string> = {
  waiting: 'Waiting for an admin',
  confirmed: 'Earned',
  declined: 'Not accepted',
  given: 'Redeemed',
  returned: 'Turned down, minutes returned',
}
function History({ title, items }: { title: string; items: any[] }) {
  if (!items.length) return null
  return (
    <Fold title={title} hint={String(items.length)}>
      {items.map(x => (
        <div className="line flat" key={x.id}>
          <span>
            {x.name}
            <small>{when(x.created_at)}</small>
          </span>
          <span className="end">
            {mins(x.minutes)}
            <small>{status[x.status]}</small>
          </span>
        </div>
      ))}
    </Fold>
  )
}

export function Chores({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const { data, error, reload } = useData('/chores?tz=' + zone)
  const action = useAction()
  const claiming = useAction()
  const [pick, setPick] = useState('')
  const [wanted, setWanted] = useState<number>() // the reward they are thinking of borrowing for
  if (!data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const waiting = data.done
    .filter((x: any) => x.status === 'waiting')
    .reduce((n: number, x: any) => n + x.minutes, 0)
  const have = me.minutes / 100_000
  const { borrowing, loan } = data
  const busyLoan = loan?.status === 'waiting' || loan?.status === 'open'
  return (
    <>
      <Party user={me.id} streak={data.streak} jar={data.jar} given={data.badges} />
      <h1>Chores</h1>
      <p className="mute">
        Do chores to earn minutes, then spend them. You have {amt(me.minutes, true)} to use.
      </p>
      {data.todo.length > 0 && <Todo items={data.todo} done={reload} />}
      <MyLoan
        loan={loan}
        have={have}
        done={async () => {
          await reload()
          refreshMe()
        }}
      />
      <div className="boxes">
        <div className="card panel">
          <form
            onSubmit={e => {
              e.preventDefault()
              void action.run(async () => {
                if (!pick) throw new Error('Choose a chore.')
                await api('/chores/done', { choreId: +pick, tz: decodeURIComponent(zone) })
                setPick('')
                await reload()
              })
            }}
          >
            <h2>Earn minutes</h2>
            {data.chores.length ? (
              <>
                <Field label="Which chore did you do?">
                  <select className="big" value={pick} onChange={e => setPick(e.target.value)}>
                    <option value="">Choose</option>
                    {data.chores.map((c: any) => (
                      <option key={c.id} value={c.id} disabled={!c.left}>
                        {c.minutes} min: {c.name}
                        {!c.left && ' (done for today)'}
                      </option>
                    ))}
                  </select>
                </Field>
                <Err>{action.error}</Err>
                <button className="b" disabled={action.busy}>
                  I did this
                </button>
              </>
            ) : (
              <p>The chore list is empty. Ask an admin to add some.</p>
            )}
            <p className="mute">
              {waiting
                ? `${mins(waiting)} waiting for an admin to confirm.`
                : 'You get the minutes when an admin confirms the chore.'}
            </p>
          </form>
          {data.chores.length > 0 && (
            <AskForRaise chores={data.chores} raises={data.raises} prices={data.prices} done={reload} />
          )}
        </div>
        <div className="card panel">
          <h2>Spend minutes</h2>
          {borrowing.on && borrowing.waitUntil && (
            <p className="mute">
              Your last loan was late, so you can borrow again on {day(borrowing.waitUntil)}.
            </p>
          )}
          {data.rewards.length ? (
            <div>
              {data.rewards.map((x: any) => (
                <Fragment key={x.id}>
                  <div className="line flat">
                    <span>
                      {x.name}
                      <small>
                        {mins(x.minutes)}
                        {x.minutes > x.list_price && `, was ${x.list_price}`}
                        {x.automatic && ', yours right away'}
                      </small>
                    </span>
                    <span className="btns">
                      {borrowing.on &&
                        !busyLoan &&
                        !borrowing.waitUntil &&
                        (leastDown(x.minutes, borrowing) < x.minutes || borrowing.pledges.length > 0) && (
                          <button
                            className="link"
                            aria-expanded={wanted === x.id}
                            aria-label={`Borrow for ${x.name}`}
                            onClick={() => setWanted(wanted === x.id ? undefined : x.id)}
                          >
                            Borrow
                          </button>
                        )}
                      <button
                        className="b alt"
                        disabled={claiming.busy || have < x.minutes || loan?.overdue}
                        aria-label={`Get ${x.name} for ${mins(x.minutes)}`}
                        onClick={() => {
                          if (confirm(`Spend ${mins(x.minutes)} on “${x.name}”?`))
                            void claiming.run(async () => {
                              await api('/rewards/claim', { rewardId: x.id, minutes: x.minutes })
                              await reload()
                              refreshMe()
                            })
                        }}
                      >
                        Get
                      </button>
                    </span>
                  </div>
                  {wanted === x.id && !busyLoan && (
                    <Borrow
                      key={x.minutes}
                      reward={x}
                      terms={borrowing}
                      have={have}
                      done={reload}
                      close={() => setWanted(undefined)}
                    />
                  )}
                </Fragment>
              ))}
            </div>
          ) : (
            <p>There are no rewards yet. Ask an admin to add some.</p>
          )}
          <Err>{claiming.error}</Err>
          {data.prices.on && (
            <p className="mute">
              {data.prices.vary
                ? `Prices change every month and usually go up.${data.prices.recent.length ? ` Last time they ${moved(data.prices.recent.at(-1).percent)}.` : ''}`
                : `Prices go up ${data.prices.rate}% every month.`}{' '}
              Next time: {day(data.prices.next)}.
            </p>
          )}
        </div>
      </div>
      <FamilyJar
        me={me}
        jar={data.jar}
        past={data.past}
        done={async () => {
          await reload()
          refreshMe()
        }}
      />
      <Streaks s={data.streak} given={data.badges} />
      <History title="Chores you did" items={data.done} />
      <History title="Rewards you got" items={data.claims} />
    </>
  )
}
