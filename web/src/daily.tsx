import { useState } from 'react'
import { zone } from './chores.tsx'
import { api, useAction } from './lib.ts'
import { Err, Switch } from './parts.tsx'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** `who` is a person's number, mix or all. `when` is every, a day of the week, or never. */
type Choice = { who: string; when: string }

/** Chores that hand themselves out, every day or once a week: to the same person, someone at random, or everyone. */
export function Daily({
  plan,
  chores,
  people,
  reload,
}: {
  plan: any
  chores: any[]
  people: any[]
  reload: () => Promise<void>
}) {
  const action = useAction()
  const [open, setOpen] = useState<boolean>(plan.on)
  const [picked, setPicked] = useState<Record<number, Partial<Choice>>>({}) // only what was changed, by chore
  const [flip, setFlip] = useState<number[]>([])
  const [msg, setMsg] = useState('')
  const isIn = (p: any) => plan.people.includes(p.id) !== flip.includes(p.id)
  const team = people.filter(isIn)
  const choice = (chore: any): Choice => {
    const { who = 'mix', user, day } = plan.chores.find((c: any) => c.id === chore.id) ?? {}
    const saved =
      who === 'one' && people.some(p => p.id === user) ? String(user) : who === 'all' ? 'all' : 'mix'
    return { who: saved, when: who === 'no' ? 'never' : String(day ?? 'every'), ...picked[chore.id] }
  }
  const shared = chores.filter(c => choice(c).when !== 'never' && choice(c).who !== 'all')
  const change = (to: Record<number, Partial<Choice>>) => {
    setMsg('')
    const next = { ...picked }
    for (const [id, part] of Object.entries(to)) next[+id] = { ...next[+id], ...part }
    setPicked(next)
  }
  /** The most work first, each to whoever has the least so far. One a week counts as a seventh. */
  const steady = () => {
    const work = (c: any) => (choice(c).when === 'every' ? c.minutes : c.minutes / 7)
    const loads = team.map(p => ({ id: p.id, work: 0 }))
    const to: Record<number, Partial<Choice>> = {}
    for (const chore of [...shared].sort((a, b) => work(b) - work(a))) {
      const least = loads.reduce((a, b) => (b.work < a.work ? b : a))
      least.work += work(chore)
      to[chore.id] = { who: String(least.id) }
    }
    change(to)
  }
  const save = (on: boolean) =>
    action.run(async () => {
      setMsg('')
      const { given } = await api(
        '/admin/daily',
        {
          on,
          tz: decodeURIComponent(zone),
          people: team.map(p => p.id),
          chores: chores.map(chore => {
            const { who, when } = choice(chore)
            if (when === 'never') return { id: chore.id, who: 'no' }
            const day = when === 'every' ? {} : { day: +when }
            return /^\d+$/.test(who)
              ? { id: chore.id, who: 'one', user: +who, ...day }
              : { id: chore.id, who, ...day }
          }),
        },
        'PUT',
      )
      await reload()
      setPicked({})
      setFlip([])
      if (on)
        setMsg(
          given
            ? `Saved. Gave out ${given} chore${given === 1 ? '' : 's'} for today.`
            : 'Saved. Nothing new to give out today.',
        )
    })
  return (
    <form
      className="card panel"
      onSubmit={e => {
        e.preventDefault()
        void save(true)
      }}
    >
      <Switch
        label="Hand out chores automatically"
        hint={
          plan.on
            ? 'On. New chores go out just after midnight.'
            : open
              ? 'Choose who does what, then save to start.'
              : 'Off. Turn this on and nobody has to assign them.'
        }
        on={open}
        disabled={action.busy}
        onChange={on => {
          setOpen(on)
          setMsg('')
          if (!on && plan.on) void save(false)
        }}
      />
      {open && (
        <>
          <div className="daily-ways">
            <button
              type="button"
              className="b alt"
              disabled={!team.length || !shared.length}
              onClick={steady}
            >
              Same person every time
            </button>
            <button
              type="button"
              className="b alt"
              disabled={!shared.length}
              onClick={() => change(Object.fromEntries(shared.map(c => [c.id, { who: 'mix' }])))}
            >
              Random every time
            </button>
          </div>
          <p className="mute">
            Same is good for habits. Random is good for sharing the ones nobody wants. Both keep the minutes
            about even, and you can change any chore below.
          </p>
          <div>
            {chores.map(chore => (
              <div className="line flat auto-chore" key={chore.id}>
                <span>
                  {chore.name}
                  <small>{chore.minutes} min</small>
                </span>
                <select
                  className="perday"
                  value={choice(chore).when}
                  aria-label={`When ${chore.name} goes out`}
                  onChange={e => change({ [chore.id]: { when: e.target.value } })}
                >
                  <option value="every">Every day</option>
                  {DAYS.map((day, i) => (
                    <option key={day} value={i}>
                      {day}s
                    </option>
                  ))}
                  <option value="never">Never</option>
                </select>
                <select
                  className="perday"
                  value={choice(chore).who}
                  disabled={choice(chore).when === 'never'}
                  aria-label={`Who does ${chore.name}`}
                  onChange={e => change({ [chore.id]: { who: e.target.value } })}
                >
                  <option value="mix">Random</option>
                  <option value="all">Everyone</option>
                  {people.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <div className="chunk">
            <h4>Who is in for Random and Everyone</h4>
            <div className="ticks" role="group" aria-label="Who is in">
              {people.map(p => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={isIn(p)}
                    onChange={() => {
                      setMsg('')
                      setFlip(flip.includes(p.id) ? flip.filter(x => x !== p.id) : [...flip, p.id])
                    }}
                  />
                  {p.name}
                </label>
              ))}
            </div>
          </div>
          <p className="mute">
            A chore that is not done stays on their list, and they do not get a second one. You still confirm
            each chore.
          </p>
        </>
      )}
      <Err>{action.error}</Err>
      {msg && <p role="status">{msg}</p>}
      {open && (
        <button className="b" disabled={action.busy || !chores.length}>
          Save
        </button>
      )}
    </form>
  )
}
