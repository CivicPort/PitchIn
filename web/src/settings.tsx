import { useState } from 'react'
import { api, useAction, when } from './lib.ts'
import { Err, Field, Seg, Switch } from './parts.tsx'

type Mode = 'all' | 'self' | 'off'
const modeNotes: Record<Mode, string> = {
  all: 'People can bet on anything. Good for learning how betting feels.',
  self: 'People can only bet Yes on themselves. Bets on things they cannot control have ended.',
  off: 'Nobody can bet. Chores, rewards and the family jar carry on.',
}

export function BettingSwitch({ me, done }: { me: any; done: () => void }) {
  const action = useAction()
  const saving = useAction()
  const mode: Mode = !me.settings.betting ? 'off' : me.settings.selfOnly ? 'self' : 'all'
  const on = mode !== 'off'
  const [cap, setCap] = useState(String(me.settings.betCap))
  const [msg, setMsg] = useState('')
  const change = (to: Mode) => {
    if (to === mode) return
    const question = to === 'self' ? 'Only allow bets on yourself?' : 'Turn betting off?'
    const effect =
      'Waiting orders are returned and ones nobody has bet on are closed. Bets already made still pay out.'
    if (to === 'all' || confirm(`${question} ${effect}`))
      void action.run(async () => {
        await api('/admin/betting', { mode: to }, 'PUT')
        done()
      })
  }
  return (
    <div className="card panel">
      <h2>What people can bet on</h2>
      <Seg
        label="What people can bet on"
        value={mode}
        options={[
          ['all', 'Everything'],
          ['self', 'Themselves'],
          ['off', 'Nothing'],
        ]}
        onChange={change}
      />
      <p className="mute">{modeNotes[mode]}</p>
      <Err>{action.error}</Err>
      {on ? (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            void saving.run(async () => {
              setMsg('')
              const n = Number(cap)
              if (!Number.isInteger(n) || n < 1 || n > 600)
                throw new Error('Enter a whole number from 1 to 600.')
              await api('/admin/bet-cap', { minutes: n }, 'PUT')
              setMsg('Saved. This applies to new bets.')
              done()
            })
          }}
        >
          <Field
            label="Bet limit in minutes"
            hint="The most each person can put on one bet. Chores, rewards and the Bank have no limit."
          >
            <span className="with">
              <input inputMode="numeric" value={cap} onChange={e => setCap(e.target.value)} />
              <button className="b alt" disabled={saving.busy}>
                Save
              </button>
            </span>
          </Field>
          <Err>{saving.error}</Err>
          {msg && <p role="status">{msg}</p>}
        </form>
      ) : null}
      {mode !== 'all' && (
        <p>
          <a href="#/results">See how betting turned out</a>
        </p>
      )}
    </div>
  )
}

export function PlaySwitch({ me, done }: { me: any; done: () => void }) {
  const action = useAction()
  const on = me.settings.chores
  return (
    <div className="card panel">
      <Switch
        label="Minutes instead of money"
        on={on}
        disabled={action.busy}
        hint={on ? 'On. People use minutes they earned doing chores.' : 'Off. People bet cash.'}
        onChange={chores =>
          void action.run(async () => {
            await api('/admin/play', { chores }, 'PUT')
            done()
          })
        }
      />
      <Err>{action.error}</Err>
      <p className="mute">The switch applies to new bets. Bets already open finish the way they started.</p>
    </div>
  )
}

export function LedgerCheck({ audit, reload }: { audit: any; reload: () => Promise<void> }) {
  const action = useAction()
  const result = audit?.problems.length ? `${audit.problems.length} problems found` : 'Balanced'
  return (
    <div className="card panel">
      <h2>Ledger check</h2>
      <p className="mute">
        {audit ? `${result} at last check, ${when(audit.created_at)}.` : 'Not checked yet.'} It runs by itself
        every hour.
      </p>
      {audit?.problems.length > 0 && <Err>{audit.problems.join('; ')}</Err>}
      <Err>{action.error}</Err>
      <div>
        <button
          className="b alt"
          disabled={action.busy}
          onClick={() =>
            action.run(async () => {
              await api('/admin/audit', {})
              await reload()
            })
          }
        >
          Check now
        </button>
      </div>
    </div>
  )
}
