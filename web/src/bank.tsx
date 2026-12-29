import { useState } from 'react'
import { Compound } from './compound.tsx'
import { Bonds } from './bonds.tsx'
import { KeepingUp } from './keeping-up.tsx'
import { Funds } from './fund.tsx'
import { amt, api, USD, useAction, useData } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'

/** Minutes typed by a person. */
export function wholeMinutes(typed: string) {
  const n = Number(typed)
  if (!Number.isInteger(n) || n < 1) throw new Error('Enter a whole number of minutes.')
  return n
}

type Part = 'savings' | 'bonds' | 'fund'

/** The Bank page, there while an admin has the Bank on. */
export function Bank({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const { data, error, reload } = useData('/bank')
  const [picked, setPicked] = useState<Part>('savings')
  if (!data?.savings.on) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const parts: [Part, string][] = [['savings', 'Savings']]
  if (data.bonds.on) parts.push(['bonds', 'Bonds'])
  if (data.fund.on) parts.push(['fund', 'Funds'])
  const part = parts.some(([name]) => name === picked) ? picked : 'savings'
  const done = async () => {
    await reload()
    refreshMe()
  }
  return (
    <>
      <h1>Bank</h1>
      <p className="mute">You have {amt(me.minutes, true)} you can put in.</p>
      <section className="card panel bank">
        {parts.length > 1 && (
          <Seg label="What to do with your minutes" value={part} options={parts} onChange={setPicked} />
        )}
        {part === 'savings' && <Savings me={me} savings={data.savings} done={done} />}
        {part === 'bonds' && <Bonds me={me} bonds={data.bonds} done={done} />}
        {part === 'fund' && <Funds me={me} all={data.fund} done={done} />}
      </section>
      <KeepingUp data={data} />
    </>
  )
}

function Savings({ me, savings, done }: { me: any; savings: any; done: () => Promise<void> }) {
  const action = useAction()
  const [minutes, setMinutes] = useState('10')
  const move = (path: string, everything = false) =>
    void action.run(async () => {
      await api(path, { minutes: everything ? null : wholeMinutes(minutes) })
      await done()
    })
  const typed = Number(minutes)
  const example = Number.isInteger(typed) && typed > 0 && typed <= 100_000 ? typed * USD : 100 * USD
  const day = new Date(savings.next).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
  return (
    <>
      <p>Savings grow by {savings.rate}% a month. You cannot lose them.</p>
      <p>
        You have <b>{amt(savings.saved, true)}</b> saved
        {savings.grown > 0 && `, and the Bank has added ${amt(savings.grown, true)}`}.
      </p>
      <Field label="Minutes to move">
        <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy || me.minutes < USD} onClick={() => move('/bank/in')}>
          Put in
        </button>
        <button
          className="b alt"
          disabled={action.busy || savings.saved < USD}
          onClick={() => move('/bank/out')}
        >
          Take out
        </button>
        {savings.saved > 0 && (
          <button className="b alt" disabled={action.busy} onClick={() => move('/bank/out', true)}>
            Take it all out
          </button>
        )}
      </div>
      <h3>{savings.saved > 0 ? 'If you leave your savings alone' : `If you saved ${amt(example, true)}`}</h3>
      <Compound own={savings.saved || example} percent={savings.rate} months={12} />
      <p className="mute">
        Growth is added on {day}, for the time your minutes were here. You can take them out whenever you
        like.
      </p>
    </>
  )
}
