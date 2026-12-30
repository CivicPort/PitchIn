import { useEffect, useRef, useState } from 'react'
import { api, tint, useAction, USD, mins, placeFor } from './lib.ts'
import { earned, type Streak } from './badge-list.ts'
import { Err, Field, Fold } from './parts.tsx'

const SPOTS = 50
const PER_ROW = 7
/** The jar holds 50 marbles whatever the goal is, so it is only truly full at the goal. */
function JarArt({ saved, goal }: { saved: number; goal: number }) {
  const n = saved ? Math.max(1, Math.floor((saved / goal) * SPOTS)) : 0
  return (
    <svg className="glass" viewBox="0 0 160 190" aria-hidden="true">
      <rect x="38" y="6" width="84" height="16" rx="6" fill="#0e3140" />
      <path
        d="M44 24h72v8c0 8 28 12 28 34v92c0 16-10 26-26 26H42c-16 0-26-10-26-26V66c0-22 28-26 28-34z"
        fill="#eef8f6"
        stroke="#0e3140"
        strokeWidth="4"
      />
      {Array.from({ length: n }, (_, i) => {
        const row = Math.floor(i / PER_ROW)
        const odd = row % 2
        return (
          <circle
            key={i}
            className="marble"
            cx={(odd ? 34 : 26) + (i % PER_ROW) * 16.5}
            cy={171 - row * 15}
            r="8"
            fill={tint[(i * 5 + row) % tint.length]}
          />
        )
      })}
    </svg>
  )
}
export function FamilyJar({
  me,
  jar,
  past,
  done,
}: {
  me: any
  jar: any
  past: any[]
  done: () => Promise<void>
}) {
  const action = useAction()
  const [n, setN] = useState('5')
  const have = Math.floor(me.minutes / USD)
  const left = jar ? jar.goal - jar.saved : 0
  return (
    <Fold
      title="Family jar"
      hint={
        !jar
          ? 'None right now'
          : jar.status === 'full'
            ? `${jar.name}: full!`
            : `${jar.name}: ${jar.saved} of ${mins(jar.goal)}`
      }
    >
      {jar ? (
        <div className="jarbox">
          <JarArt saved={jar.saved} goal={jar.goal} />
          <div className="jarside">
            <h3>{jar.name}</h3>
            <p>
              <b>{jar.saved.toLocaleString('en-US')}</b> of {mins(jar.goal)}
              {jar.status === 'full' ? '. The jar is full!' : ''}
            </p>
            {jar.gifts.length > 0 && (
              <p className="mute">{jar.gifts.map((g: any) => `${g.name} ${g.minutes}`).join(', ')}</p>
            )}
            {jar.status === 'full' ? (
              <p>Time to enjoy it together. An admin can mark it done in House.</p>
            ) : have < 1 ? (
              <p className="mute">Do a chore to earn minutes for the jar.</p>
            ) : (
              <form
                noValidate
                onSubmit={e => {
                  e.preventDefault()
                  void action.run(async () => {
                    const m = Number(n)
                    const most = Math.min(have, left)
                    if (!Number.isInteger(m) || m < 1 || m > most)
                      throw new Error(`Enter a whole number from 1 to ${most}.`)
                    await api(`/jars/${jar.id}/minutes`, { minutes: m })
                    await done()
                  })
                }}
              >
                <Field label="Minutes to put in" hint="You get these back only if an admin cancels the jar">
                  <span className="with">
                    <input inputMode="numeric" value={n} onChange={e => setN(e.target.value)} />
                    <button className="b" disabled={action.busy}>
                      Put in
                    </button>
                  </span>
                </Field>
                <Err>{action.error}</Err>
              </form>
            )}
          </div>
        </div>
      ) : (
        <p>
          {me.role === 'admin' ? (
            <>
              There is no jar right now. <a href="#/admin/chores">Start one</a>
            </>
          ) : (
            'There is no jar right now. Ask an admin to start one, like pizza night.'
          )}
        </p>
      )}
      {past.length > 0 && (
        <p className="mute">Filled before: {[...new Set(past.map(p => p.name))].slice(0, 5).join(', ')}</p>
      )}
    </Fold>
  )
}

/** Confetti when there is something new since this browser last looked: a badge, a confirmed chore, or a full jar. */
export function Party({
  user,
  streak,
  jar,
  given,
}: {
  user: number
  streak: Streak
  jar: any
  given: any[]
}) {
  const { confirmed } = streak
  // One from a parent carries its number, because the same badge can be given again.
  const badges = [
    ...earned(streak).map(b => b.name),
    ...given.map(b => `${b.name.replaceAll(',', ' ')}#${b.id}`).reverse(),
  ].join()
  const [why, setWhy] = useState('')
  const [note, setNote] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const full = jar?.status === 'full' ? jar.id : 0
  useEffect(() => {
    const isNew = (key: string, value: number) => {
      try {
        const k = placeFor(key, user)
        const was = localStorage.getItem(k)
        localStorage.setItem(k, String(value))
        return was !== null && value > Number(was)
      } catch {
        return false
      }
    }
    const chore = isNew('chores', confirmed)
    const jarFull = isNew('jar', full || Number(localStorageGet(placeFor('jar', user))))
    const badge = newBadge(user, badges)
    if (!chore && !jarFull && !badge) return
    setWhy(jarFull ? 'The family jar is full!' : badge ? `New badge: ${badge}!` : 'Your chore was confirmed!')
    // What a parent wrote stays up long enough to read. It is also kept with the badge.
    const message =
      (!jarFull && badge && given.find(b => b.name.replaceAll(',', ' ') === badge)?.message) || ''
    setNote(message)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setWhy(''), message ? 20_000 : 5000)
  }, [user, confirmed, full, badges])
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <div role="status">
      {why && (
        <>
          <p className="yay">
            {why}
            {note && <span>“{note}”</span>}
          </p>
          <div className="confetti" aria-hidden="true">
            {Array.from({ length: 60 }, (_, i) => (
              <i
                key={i}
                style={{
                  left: `${(i * 37) % 100}%`,
                  background: tint[i % tint.length],
                  animationDelay: `${((i * 13) % 60) / 100}s`,
                  animationDuration: `${2 + ((i * 7) % 15) / 10}s`,
                }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
/** The hardest badge earned since this browser last looked, or an empty string. */
const newBadge = (user: number, names: string) => {
  try {
    const key = placeFor('badges', user)
    const before = localStorage.getItem(key)
    localStorage.setItem(key, names)
    if (before === null) return ''
    return (
      names
        .split(',')
        .findLast(name => !before.split(',').includes(name))
        ?.replace(/#\d+$/, '') ?? ''
    )
  } catch {
    return ''
  }
}
const localStorageGet = (k: string) => {
  try {
    return localStorage.getItem(k) ?? 0
  } catch {
    return 0
  }
}

export function AdminJar({ jar, reload }: { jar: any; reload: () => Promise<void> }) {
  const action = useAction()
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('300')
  const act = (what: string) =>
    action.run(async () => {
      await api(`/admin/jars/${jar.id}/${what}`, {})
      await reload()
    })
  return (
    <Fold title="Family jar" hint={jar ? `${jar.name}: ${jar.saved} of ${mins(jar.goal)}` : 'Start one'}>
      {jar ? (
        <>
          <p>
            {jar.name}: {jar.saved} of {mins(jar.goal)}
          </p>
          <div className="btns">
            {jar.status === 'full' && (
              <button className="b" disabled={action.busy} onClick={() => void act('enjoy')}>
                We enjoyed it
              </button>
            )}
            <button
              className="b alt"
              disabled={action.busy}
              onClick={() => {
                if (confirm(`Cancel “${jar.name}”? Everyone gets their minutes back.`)) void act('cancel')
              }}
            >
              Cancel jar
            </button>
          </div>
        </>
      ) : (
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault()
            void action.run(async () => {
              const g = Number(goal)
              if (name.trim().length < 2) throw new Error('Enter what the jar is for.')
              if (!Number.isInteger(g) || g < 10 || g > 10_000)
                throw new Error('Minutes must be a whole number from 10 to 10,000.')
              await api('/admin/jars', { name: name.trim(), goal: g })
              setName('')
              await reload()
            })
          }}
        >
          <div className="two">
            <Field label="What is it for?">
              <input
                maxLength={60}
                placeholder="Pizza night"
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </Field>
            <Field label="Minutes to fill it">
              <input inputMode="numeric" value={goal} onChange={e => setGoal(e.target.value)} />
            </Field>
          </div>
          <button className="b alt" disabled={action.busy}>
            Start jar
          </button>
        </form>
      )}
      <Err>{action.error}</Err>
    </Fold>
  )
}
