import { useState } from 'react'
import { zone } from './chores.tsx'
import { api, useAction } from './lib.ts'
import { Err, Switch } from './parts.tsx'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/**
 * `who` is a person's number, mix, all, or some: the ones in `users`.
 * `when` is every, the number of a day, never, or some: the ones in `days`.
 */
type Choice = { who: string; when: string; users: number[]; days: number[] }
const toggle = (list: number[], x: number) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x])

/** Chores that hand themselves out, every day or on some days: to the same people, someone at random, or everyone. */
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
    const saved = plan.chores.find((c: any) => c.id === chore.id) ?? {}
    const users: number[] = (saved.users ?? []).filter((id: number) => people.some(p => p.id === id))
    const days: number[] = saved.days ?? []
    return {
      who: users.length > 1 ? 'some' : users.length ? String(users[0]) : saved.who === 'all' ? 'all' : 'mix',
      when: saved.who === 'no' ? 'never' : days.length > 1 ? 'some' : days.length ? String(days[0]) : 'every',
      users,
      days,
      ...picked[chore.id],
    }
  }
  const shared = chores.filter(c => choice(c).when !== 'never' && !['all', 'some'].includes(choice(c).who))
  const change = (to: Record<number, Partial<Choice>>) => {
    setMsg('')
    const next = { ...picked }
    for (const [id, part] of Object.entries(to)) next[+id] = { ...next[+id], ...part }
    setPicked(next)
  }
  /** The most work first, each to whoever has the least so far. A chore on two days a week counts as two sevenths. */
  const steady = () => {
    const work = (c: any) => {
      const { when, days } = choice(c)
      return (c.minutes * (when === 'every' ? 7 : when === 'some' ? days.length : 1)) / 7
    }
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
            const { who, when, ...some } = choice(chore)
            if (when === 'never') return { id: chore.id, who: 'no' }
            const days = when === 'every' ? undefined : when === 'some' ? some.days : [+when]
            const users = who === 'some' ? some.users : [+who]
            if (days && !days.length) throw new Error(`Choose the days for ${chore.name}.`)
            if (!users.length) throw new Error(`Choose who does ${chore.name}.`)
            return who === 'mix' || who === 'all'
              ? { id: chore.id, who, days: days?.length === 7 ? undefined : days }
              : { id: chore.id, who: 'some', users, days: days?.length === 7 ? undefined : days }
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
                  onChange={e => {
                    const { when, days } = choice(chore)
                    // Several starts from the day that was chosen.
                    change({ [chore.id]: { when: e.target.value, days: /^\d$/.test(when) ? [+when] : days } })
                  }}
                >
                  <option value="every">Every day</option>
                  {DAYS.map((day, i) => (
                    <option key={day} value={i}>
                      {day}s
                    </option>
                  ))}
                  <option value="some">Several days</option>
                  <option value="never">Never</option>
                </select>
                <select
                  className="perday"
                  value={choice(chore).who}
                  disabled={choice(chore).when === 'never'}
                  aria-label={`Who does ${chore.name}`}
                  onChange={e => {
                    const { who, users } = choice(chore)
                    change({ [chore.id]: { who: e.target.value, users: /^\d+$/.test(who) ? [+who] : users } })
                  }}
                >
                  <option value="mix">Random</option>
                  <option value="all">Everyone</option>
                  {people.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {people.length > 1 && <option value="some">Several people</option>}
                </select>
                {choice(chore).when === 'some' && (
                  <div className="toggles week" role="group" aria-label={`Days for ${chore.name}`}>
                    {DAYS.map((day, i) => (
                      <button
                        key={day}
                        type="button"
                        aria-label={day}
                        aria-pressed={choice(chore).days.includes(i)}
                        onClick={() => change({ [chore.id]: { days: toggle(choice(chore).days, i) } })}
                      >
                        {day.slice(0, 3)}
                      </button>
                    ))}
                  </div>
                )}
                {choice(chore).who === 'some' && choice(chore).when !== 'never' && (
                  <div className="toggles" role="group" aria-label={`People for ${chore.name}`}>
                    {people.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={choice(chore).users.includes(p.id)}
                        onClick={() => change({ [chore.id]: { users: toggle(choice(chore).users, p.id) } })}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                )}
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
            With several people, each of them does it and earns the minutes. A chore that is not done stays on
            their list, and they do not get a second one. You still confirm each chore.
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
