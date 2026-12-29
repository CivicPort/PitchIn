import { useState } from 'react'
import { GainsNote } from './compound.tsx'
import { wholeMinutes } from './bank.tsx'
import { Change, waitingToBuy } from './bank-summary.tsx'
import { amt, api, soon, USD, useAction } from './lib.ts'
import { Chart, Err, Field } from './parts.tsx'

/** A fund's prices for the chart, in minutes. */
function chartPoints(fund: any) {
  const points = fund.prices.map((p: any) => ({ y: p.price / USD, at: p.at }))
  const latest = fund.prices.at(-1)
  // One price alone is a dot, so show the price it moved from, a day earlier.
  if (points.length === 1)
    points.unshift({
      y: points[0].y / (1 + latest.change / 10_000),
      at: new Date(+new Date(latest.at) - 864e5).toISOString(),
    })
  return points as { y: number; at: string }[]
}
/** How far a fund has moved from where its chart starts, as a part of that price. */
const furthest = (points: { y: number }[]) =>
  points.length ? Math.max(...points.map(p => Math.abs(p.y / points[0].y - 1))) : 0

const MOVES: Record<string, { size: string; about: string; line: string }> = {
  steady: {
    size: 'Small',
    about: 'It grows slowly and does not lose much.',
    line: '2,20 22,17 42,19 62,14 82,15 98,11',
  },
  market: {
    size: 'Medium',
    about: 'It can grow more, and lose more.',
    line: '2,22 18,14 34,20 52,9 68,16 98,7',
  },
  wild: {
    size: 'Big',
    about: 'It can grow the most, and lose the most.',
    line: '2,20 16,5 32,27 50,3 68,25 84,8 98,4',
  },
}

/** Picks a fund. Each card says how bumpy it is, and what the person has in it. */
export function Funds({ me, all, done }: { me: any; all: any; done: () => Promise<void> }) {
  const [picked, setPicked] = useState(
    () => all.funds.find((fund: any) => fund.worth || fund.waiting.length)?.id ?? 'steady',
  )
  const fund = all.funds.find((f: any) => f.id === picked)
  // Every chart uses the same scale, so a calm fund looks calm next to a wild one.
  const reach = Math.max(0.03, ...all.funds.map((f: any) => furthest(chartPoints(f)))) * 1.1
  return (
    <>
      <p>
        Funds go up and down, so <b>you can lose minutes</b>. Pick one:
      </p>
      <div className="funds" role="group" aria-label="Which fund">
        {all.funds.map((f: any) => (
          <button key={f.id} aria-pressed={f.id === picked} onClick={() => setPicked(f.id)}>
            <svg viewBox="0 0 100 30" aria-hidden="true">
              <polyline points={MOVES[f.id].line} />
            </svg>
            <strong>{f.name}</strong>
            <span>{MOVES[f.id].size} bumps</span>
            <Mine fund={f} />
          </button>
        ))}
      </div>
      <Fund key={picked} me={me} fund={{ ...all, ...fund }} reach={reach} done={done} />
    </>
  )
}

function Mine({ fund }: { fund: any }) {
  const waiting = waitingToBuy(fund)
  if (!fund.worth && !waiting) return <span className="mine">You have none</span>
  return (
    <span className="mine">
      <b>{amt(fund.worth || waiting, true)}</b>
      {fund.worth > 0 ? (
        <Change by={fund.worth - fund.cost} />
      ) : (
        <span className="change">Not started yet</span>
      )}
    </span>
  )
}

function Fund({ me, fund, reach, done }: { me: any; fund: any; reach: number; done: () => Promise<void> }) {
  const action = useAction()
  const [minutes, setMinutes] = useState('10')
  const run = (path: string, body: () => object) =>
    void action.run(async () => {
      await api(path, body())
      await done()
    })
  const move = (path: string) => run(path, () => ({ fund: fund.id, minutes: wholeMinutes(minutes) }))
  const points = chartPoints(fund)
  const last = fund.prices.at(-1)?.change
  const start = points[0]?.y ?? fund.price / USD
  const next = fund.next ? soon(fund.next) : 'at the next price'
  return (
    <>
      <h3>{fund.name} fund</h3>
      <p>
        {MOVES[fund.id].about}
        {!fund.real && ` About 1 month in ${Math.round(100 / fund.losing)}, it ends lower than it started.`}
      </p>
      {fund.worth > 0 && (
        <p>
          You put in <b>{amt(fund.cost, true)}</b>. Now it is <b>{amt(fund.worth, true)}</b>.{' '}
          <Change by={fund.worth - fund.cost} />
        </p>
      )}
      <GainsNote worth={fund.worth} cost={fund.cost} />
      {fund.waiting.length > 0 && (
        <div>
          {fund.waiting.map((order: any) => {
            const what = `${order.kind === 'buy' ? 'Putting in' : 'Taking out'} ${order.amount === null ? 'everything' : amt(order.amount, true)}`
            return (
              <div className="line flat" key={order.id}>
                <span>
                  {what} {next}
                </span>
                <button
                  className="b alt"
                  disabled={action.busy}
                  aria-label={`Cancel: ${what}`}
                  onClick={() => run(`/fund/orders/${order.id}/cancel`, () => ({}))}
                >
                  Cancel
                </button>
              </div>
            )
          })}
        </div>
      )}
      {points.length > 1 && (
        <>
          <p>
            {last ? (
              <>
                Last time it went{' '}
                <b>
                  {last > 0 ? 'up' : 'down'} {(Math.abs(last) / 100).toLocaleString('en-US')}%
                </b>
                .
              </>
            ) : (
              'Last time it did not change.'
            )}
          </p>
          <Chart
            points={points}
            from={points[0].at}
            to={points.at(-1)!.at}
            color="#0a8f86"
            title={`${fund.name} fund: price of one share in minutes over time`}
            heading="Price"
            low={Math.max(0, start * (1 - reach))}
            high={start * (1 + reach)}
            show={v => v.toLocaleString('en-US', { maximumFractionDigits: 2 })}
          />
        </>
      )}
      <Field label="How many minutes?" hint={`You can use ${amt(me.minutes, true)}`}>
        <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy || me.minutes < USD} onClick={() => move('/fund/buy')}>
          Put in
        </button>
        {fund.worth > 0 && (
          <>
            <button className="b alt" disabled={action.busy} onClick={() => move('/fund/sell')}>
              Take out
            </button>
            <button
              className="b alt"
              disabled={action.busy}
              onClick={() => run('/fund/sell', () => ({ fund: fund.id, minutes: null }))}
            >
              Take it all out
            </button>
          </>
        )}
      </div>
      <p className="mute">
        {me.minutes < USD ? 'Do a chore to earn minutes to put in. ' : ''}
        {fund.real
          ? 'Your minutes move at the next price.'
          : `Your minutes move ${next}, when the new price comes.`}
      </p>
      <details>
        <summary>How does this work?</summary>
        <p>
          You buy small pieces of the fund, called shares. One share is {amt(fund.price, true)} now. The price
          changes once a day, and nobody knows the next one. If it goes up, your minutes grow. If it goes
          down, they shrink.
        </p>
        <p>
          {fund.real
            ? `The price moves ${fund.times === 1 ? 'the same as' : fund.times < 1 ? 'half as much as' : 'three times as much as'} SPY, a real fund that follows 500 big US companies. Nothing is really bought. The stock market closes at 4 pm in New York and rests on weekends and holidays. Data from Alpha Vantage.`
            : `This is a pretend market. In one day it can move up to ${fund.most / 100}% either way.`}
        </p>
      </details>
      {fund.trouble && <p className="mute">{fund.trouble} The price stays the same until it works again.</p>}
    </>
  )
}
