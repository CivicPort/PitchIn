import { useState } from 'react'
import { Daily } from './daily.tsx'
import { api, useAction, useData, mins } from './lib.ts'
import { Err, Field } from './parts.tsx'

export function Todo({ items, done }: { items: any[]; done: () => Promise<void> }) {
  const action = useAction()
  return (
    <section className="card panel todo">
      <h2>Your chores to do</h2>
      <div>
        {items.map(x => (
          <div className="line flat" key={x.id}>
            <span>
              {x.name}
              <small>
                {mins(x.minutes)}
                {x.sent_back && '. An admin sent this back, so finish it and try again.'}
              </small>
            </span>
            <button
              className="b"
              disabled={action.busy}
              aria-label={`Complete ${x.name}`}
              onClick={() =>
                void action.run(async () => {
                  await api(`/chores/${x.id}/complete`, {})
                  await done()
                })
              }
            >
              Complete
            </button>
          </div>
        ))}
      </div>
      <Err>{action.error}</Err>
    </section>
  )
}

export function HandOut({
  chores,
  free,
  todo,
  daily,
  reload,
}: {
  daily: any
  chores: any[]
  free: number[]
  todo: any[]
  reload: () => Promise<void>
}) {
  const { data: everyone } = useData<any[]>('/people')
  const action = useAction()
  const split = useAction()
  const [who, setWho] = useState('')
  const [what, setWhat] = useState('')
  const [flip, setFlip] = useState<number[]>([])
  const [skip, setSkip] = useState<number[]>([])
  const [msg, setMsg] = useState('')
  if (!everyone) return null
  const people = everyone.filter(p => p.plays)
  // Members are ticked to begin with and admins are not. Only the changes are kept, so someone who joins later is ticked too.
  const inSplit = people.filter(p => (p.role !== 'admin') !== flip.includes(p.id))
  const ready = chores.filter(c => free.includes(c.id))
  const dealt = ready.filter(c => !skip.includes(c.id)) // everything is ticked to begin with, new chores too
  const names = [...new Set(todo.map(t => t.person))]
  return (
    <section>
      <h2>Hand out chores</h2>
      <div className="handout">
        <Daily plan={daily} chores={chores} people={people} reload={reload} />
        <form
          className="card panel"
          noValidate
          onSubmit={e => {
            e.preventDefault()
            void action.run(async () => {
              if (!who || !what) throw new Error('Choose a person and a chore.')
              await api('/admin/assigned', { userId: +who, choreId: +what })
              setWhat('')
              await reload()
            })
          }}
        >
          <h3>Give one chore</h3>
          <div className="two">
            <Field label="Person">
              <select value={who} onChange={e => setWho(e.target.value)}>
                <option value="">Choose</option>
                {people.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Chore">
              <select value={what} onChange={e => setWhat(e.target.value)}>
                <option value="">Choose</option>
                {chores.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.minutes} min: {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Err>{action.error}</Err>
          <button className="b" disabled={action.busy}>
            Give chore
          </button>
        </form>
        <form
          className="card panel"
          onSubmit={e => {
            e.preventDefault()
            void split.run(async () => {
              setMsg('')
              if (!dealt.length) throw new Error('Tick at least one chore.')
              if (!inSplit.length) throw new Error('Tick at least one person.')
              const { given } = await api('/admin/assigned/split', {
                userIds: inSplit.map(p => p.id),
                choreIds: dealt.map(c => c.id),
              })
              setMsg(`Gave out ${given} chore${given === 1 ? '' : 's'}.`)
              await reload()
            })
          }}
        >
          <h3>Hand out at random</h3>
          <p className="mute">
            You pick the chores and who is in. The app decides who does what, so each person gets about the
            same minutes.
          </p>
          <div className="cols even flush">
            <div className="chunk">
              <div>
                <h4>Chores</h4>
                {ready.length > 1 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setSkip(dealt.length ? ready.map(c => c.id) : [])}
                  >
                    {dealt.length ? 'Untick all' : 'Tick all'}
                  </button>
                )}
              </div>
              {ready.length ? (
                <div className="ticks" role="group" aria-label="Chores to hand out">
                  {ready.map(c => (
                    <label key={c.id}>
                      <input
                        type="checkbox"
                        checked={dealt.includes(c)}
                        onChange={() =>
                          setSkip(skip.includes(c.id) ? skip.filter(x => x !== c.id) : [...skip, c.id])
                        }
                      />
                      {c.minutes} min: {c.name}
                    </label>
                  ))}
                </div>
              ) : (
                <p className="mute">Every chore is already handed out. Add more under Chore list.</p>
              )}
            </div>
            <div className="chunk">
              <h4>Who is in</h4>
              <div className="ticks" role="group" aria-label="Who gets chores">
                {people.map(p => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={inSplit.includes(p)}
                      onChange={() =>
                        setFlip(flip.includes(p.id) ? flip.filter(x => x !== p.id) : [...flip, p.id])
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <Err>{split.error}</Err>
          {msg && <p role="status">{msg}</p>}
          <button className="b" disabled={split.busy || !ready.length}>
            Randomize
          </button>
        </form>
      </div>
      {names.length > 0 && (
        <div className="card given">
          {names.map(n => {
            const mine = todo.filter(t => t.person === n)
            return (
              <div className="out" key={n}>
                <div>
                  <span>{n}</span>
                  <span>{mins(mine.reduce((m, t) => m + t.minutes, 0))}</span>
                </div>
                {mine.map(t => (
                  <div className="line flat" key={t.id}>
                    <span>
                      {t.name}
                      <small>
                        {mins(t.minutes)}
                        {t.sent_back && ', sent back'}
                      </small>
                    </span>
                    <button
                      className="link"
                      disabled={action.busy}
                      aria-label={`Take back ${t.name} from ${n}`}
                      onClick={() =>
                        void action.run(async () => {
                          await api(`/admin/assigned/${t.id}`, undefined, 'DELETE')
                          await reload()
                        })
                      }
                    >
                      Take back
                    </button>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
