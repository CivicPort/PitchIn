import { useState } from 'react'
import { api, mins, parseUsd, USD, usd, useAction, when } from './lib.ts'
import { Err, Field } from './parts.tsx'

export function Limits({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const action = useAction()
  const [v, setV] = useState(me.daily_limit == null ? '' : String(me.daily_limit / USD))
  const [msg, setMsg] = useState('')
  const paused = me.paused_until && +new Date(me.paused_until) > Date.now()
  const save = (amount: number | null) =>
    action.run(async () => {
      setMsg('')
      const created = await api('/me/limit', { amount }, 'PUT')
      setMsg(created.appliesNow ? 'Your new limit applies now.' : 'Your new limit applies in 24 hours.')
      refreshMe()
    })
  return (
    <>
      <h1>Bet limits</h1>
      <p>
        {me.settings.chores
          ? 'These are only for bets. They never stop you from doing chores, getting rewards or using the Bank.'
          : 'These are only for bets.'}
      </p>
      {me.settings.chores && (
        <div className="card panel form">
          <h2>Most on one bet</h2>
          <p>You can put up to {mins(me.settings.betCap)} on a new bet. Some bets allow less.</p>
          {me.role === 'admin' && (
            <p>
              <a href="#/admin/betting">Change it in House</a>
            </p>
          )}
        </div>
      )}
      {!me.settings.chores && (
        <form
          className="card panel form"
          onSubmit={e => {
            e.preventDefault()
            const n = parseUsd(v)
            if (n === null) action.setError('Enter an amount in dollars.')
            else void save(n)
          }}
        >
          <h2>Daily bet limit</h2>
          <p>
            You can bet up to {usd(Math.min(me.daily_limit ?? me.settings.maxDaily, me.settings.maxDaily))} a
            day.
            {me.next_limit_at &&
              ` This changes to ${me.next_daily_limit == null ? usd(me.settings.maxDaily) : usd(me.next_daily_limit)} on ${when(me.next_limit_at)}.`}
          </p>
          <Field label="New daily bet limit ($)" hint="Lower limits apply now. Higher limits wait 24 hours.">
            <input inputMode="decimal" value={v} onChange={e => setV(e.target.value)} />
          </Field>
          <Err>{action.error}</Err>
          {msg && <p role="status">{msg}</p>}
          <div className="btns">
            <button className="b" disabled={action.busy}>
              Save limit
            </button>
            {me.daily_limit != null && (
              <button type="button" className="b alt" onClick={() => save(null)}>
                Remove my limit
              </button>
            )}
          </div>
        </form>
      )}
      <div className="card panel form">
        <h2>Take a break from betting</h2>
        <p>
          {paused
            ? `Betting is paused until ${when(me.paused_until)}. You can still sell.`
            : 'Stop yourself from placing bets for a while. You can still sell, and you cannot end the break early.'}
        </p>
        <div className="btns">
          {[1, 7, 30].map(n => (
            <button
              key={n}
              className="b alt"
              disabled={action.busy}
              onClick={() => {
                if (confirm(`Pause betting for ${n} day${n > 1 ? 's' : ''}? You cannot undo this.`))
                  void action.run(async () => {
                    await api('/me/pause', { days: n }, 'PUT')
                    refreshMe()
                  })
              }}
            >
              {n} day{n > 1 && 's'}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
