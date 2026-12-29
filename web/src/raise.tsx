import { useState } from 'react'
import { api, mins, useAction, when } from './lib.ts'
import { Err, Field } from './parts.tsx'

/** Ask for a chore to pay more. It needs a reason, like asking for a raise at a real job. */
export function AskForRaise({
  chores,
  raises,
  prices,
  done,
}: {
  chores: any[]
  raises: any[]
  prices: any
  done: () => Promise<void>
}) {
  const action = useAction()
  const [pick, setPick] = useState('')
  const [minutes, setMinutes] = useState('')
  const [reason, setReason] = useState('')
  const chore = chores.find(c => c.id === +pick)
  return (
    <>
      <details className="raise">
        <summary>Ask for a raise</summary>
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            void action.run(async () => {
              if (!chore) throw new Error('Choose a chore.')
              const asked = Number(minutes)
              if (!Number.isInteger(asked) || asked <= chore.minutes || asked > 240)
                throw new Error(`Enter a whole number from ${chore.minutes + 1} to 240.`)
              if (reason.trim().length < 10) throw new Error('Say a bit more about why.')
              await api('/raises', { choreId: chore.id, minutes: asked, reason: reason.trim() })
              setPick('')
              setMinutes('')
              setReason('')
              await done()
            })
          }}
        >
          <Field label="Which chore should pay more?">
            <select value={pick} onChange={e => setPick(e.target.value)}>
              <option value="">Choose</option>
              {chores.map(c => (
                <option key={c.id} value={c.id}>
                  {c.minutes} min: {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="How many minutes is fair?" hint={chore && `It pays ${chore.minutes} now`}>
            <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
          </Field>
          <Field
            label="Why do you deserve it?"
            hint="Does it take longer than it pays? Do you do it well without being reminded?"
          >
            <textarea rows={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
          </Field>
          {prices.on && prices.risen > 0 && (
            <p className="mute">
              Rewards cost {prices.risen}% more than they used to. That is a good reason too.
            </p>
          )}
          <Err>{action.error}</Err>
          <button className="b" disabled={action.busy}>
            Ask for a raise
          </button>
        </form>
      </details>
      {raises.length > 0 && (
        <div>
          {raises.map(r => (
            <div className="line flat" key={r.id}>
              <span>
                {r.chore}: {r.old_minutes} to {mins(r.minutes)}
                <small>{r.reply ? `They said: ${r.reply}` : `Asked ${when(r.created_at)}`}</small>
              </span>
              <span className={`change ${r.status === 'approved' ? 'up' : ''}`}>
                {
                  { waiting: 'Waiting', approved: 'You got it!', declined: 'Not this time' }[
                    r.status as string
                  ]
                }
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/** One request in House, with room to say why. */
export function RaiseToDecide({ raise, reload }: { raise: any; reload: () => Promise<void> }) {
  const action = useAction()
  const [reply, setReply] = useState('')
  const answer = (ok: boolean) =>
    void action.run(async () => {
      await api(`/admin/raises/${raise.id}`, { ok, reply: reply.trim() })
      await reload()
    })
  return (
    <div className="ask">
      <p>
        <b>{raise.person}</b> asks for <b>{mins(raise.minutes)}</b> for {raise.chore}. It pays {raise.now}{' '}
        now.
      </p>
      <blockquote>{raise.reason}</blockquote>
      <Field label="Your answer (optional)">
        <input maxLength={200} value={reply} onChange={e => setReply(e.target.value)} />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy} onClick={() => answer(true)}>
          Give the raise
        </button>
        <button className="b alt" disabled={action.busy} onClick={() => answer(false)}>
          Not this time
        </button>
      </div>
    </div>
  )
}
