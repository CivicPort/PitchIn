import { useEffect, useRef, useState } from 'react'
import { Avatar } from './avatar.tsx'
import { api, useAction } from './lib.ts'
import { Err, Field } from './parts.tsx'
import { SignIn } from './signin.tsx'

type Face = { id: number; name: string; avatar: string | null; way: 'new' | 'password' | 'pin' | 'tap' }

/** Before anyone is signed in: everyone's faces on a family tablet, and the usual page on any other device. */
export function Door({ done }: { done: () => void }) {
  const [here, setHere] = useState<{ tablet: string | null; people?: Face[] }>()
  const [error, setError] = useState('')
  const load = () =>
    api('/tablet')
      .then(d => (setHere(d), setError('')))
      .catch(e => setError(e.message))
  useEffect(() => {
    void load()
  }, [])
  const shared = !!here?.people
  useEffect(() => {
    if (!shared) return
    const timer = setInterval(() => void load(), 60_000) // someone new, or this tablet was removed
    return () => clearInterval(timer)
  }, [shared])
  if (!here)
    return error ? (
      <main className="signin">
        <Err>{error}</Err>
        <button className="b" onClick={() => void load()}>
          Try again
        </button>
      </main>
    ) : null
  if (here.tablet === null) return <SignIn done={done} />
  return <Faces people={here.people!} done={done} reload={load} />
}

function Faces({ people, done, reload }: { people: Face[]; done: () => void; reload: () => Promise<void> }) {
  const [id, setId] = useState<number>()
  const action = useAction()
  const enter = (user: number, typed: { pin?: string; password?: string } = {}) =>
    action.run(async () => {
      try {
        await api('/tablet/enter', { user, ...typed })
      } catch (e) {
        void reload()
        throw e
      }
      location.hash = '/' // never the page the last person was on
      done()
    })
  const person = people.find(p => p.id === id)
  if (person)
    return (
      <GetIn
        key={person.id}
        person={person}
        busy={action.busy}
        error={action.error}
        enter={typed => enter(person.id, typed)}
        back={() => {
          setId(undefined)
          action.setError('')
        }}
      />
    )
  return (
    <main className="faces">
      <span className="logo">Pitch In</span>
      <h1>Who is here?</h1>
      <Err>{action.error}</Err>
      <ul>
        {people.map(p => (
          <li key={p.id}>
            <button disabled={action.busy} onClick={() => (p.way === 'tap' ? void enter(p.id) : setId(p.id))}>
              <Avatar person={p} size={132} />
              <strong>{p.name}</strong>
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}

const AWAY = 60_000 // then the faces come back, so nothing half typed stays on the screen
function GetIn({
  person,
  busy,
  error,
  enter,
  back,
}: {
  person: Face
  busy: boolean
  error: string
  enter: (typed: { pin?: string; password?: string }) => Promise<void>
  back: () => void
}) {
  const [pin, setPin] = useState('')
  const [typing, setTyping] = useState(person.way !== 'pin')
  const [password, setPassword] = useState('')
  useEffect(() => {
    if (busy) return
    const timer = setTimeout(back, AWAY)
    return () => clearTimeout(timer)
  }, [pin, password, typing, busy])
  return (
    <main className="faces">
      <Avatar person={person} size={132} />
      <h1>Hi {person.name}!</h1>
      {typing ? (
        <form
          className="card panel"
          onSubmit={e => {
            e.preventDefault()
            void enter({ password }).then(() => setPassword(''))
          }}
        >
          <Field label="Your password">
            {/* The browser is asked not to save it, because everyone uses this tablet. */}
            <input
              type="password"
              required
              autoFocus
              maxLength={200}
              autoComplete="off"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </Field>
          <Err>{error}</Err>
          <button className="b" disabled={busy}>
            Open my pages
          </button>
        </form>
      ) : (
        <>
          <p>Enter your PIN</p>
          <Pad
            busy={busy}
            pin={pin}
            setPin={setPin}
            error={error}
            full={now => void enter({ pin: now }).then(() => setPin(''))}
          />
        </>
      )}
      <div className="ways">
        <button className="link" onClick={back}>
          Not {person.name}? Go back
        </button>
        {!typing && (
          <button className="link" onClick={() => setTyping(true)}>
            Use my password instead
          </button>
        )}
      </div>
    </main>
  )
}

/** Four dots and the numbers. A keyboard works too. */
function Pad({
  pin,
  setPin,
  full,
  busy,
  error,
}: {
  pin: string
  setPin: (pin: string) => void
  full: (pin: string) => void // called with all 4
  busy: boolean
  error: string
}) {
  const press = (key: string) => {
    if (busy) return
    if (key === 'Backspace') return setPin(pin.slice(0, -1))
    if (!/^\d$/.test(key) || pin.length > 3) return
    setPin(pin + key)
    if (pin.length === 3) full(pin + key)
  }
  const pressed = useRef(press)
  pressed.current = press
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) pressed.current(e.key)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return (
    <>
      <div className="dots" role="status">
        <span className="sr">{pin.length} of 4 entered</span>
        {[0, 1, 2, 3].map(i => (
          <i key={i} className={i < pin.length ? 'on' : ''} />
        ))}
      </div>
      <Err>{error}</Err>
      <div className="pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'Backspace'].map(key =>
          key ? (
            <button
              type="button"
              key={key}
              disabled={busy}
              aria-label={key === 'Backspace' ? 'Delete' : undefined}
              onClick={() => press(key)}
            >
              {key === 'Backspace' ? '⌫' : key}
            </button>
          ) : (
            <span key="gap" />
          ),
        )}
      </div>
    </>
  )
}

/** The first time a kid is on a family tablet, after their password: they pick a PIN, twice to be sure. */
export function ChoosePin({ me, done, later }: { me: any; done: () => void; later: () => void }) {
  const [first, setFirst] = useState('')
  const [pin, setPin] = useState('')
  const action = useAction()
  const full = (now: string) => {
    setPin('')
    action.setError('')
    if (!first) return setFirst(now)
    setFirst('')
    if (now !== first) return action.setError('Those were not the same. Start again.')
    void action.run(async () => {
      await api('/tablet/pin', { pin: now })
      done()
    })
  }
  return (
    <main className="faces">
      <Avatar person={me} size={132} />
      <h1>{first ? 'Type it once more' : 'Pick a PIN'}</h1>
      <p>
        {first
          ? 'So you are sure you know it.'
          : '4 numbers only you know. Next time you use it here instead of your password.'}
      </p>
      <Pad pin={pin} setPin={setPin} full={full} busy={action.busy} error={action.error} />
      <div className="ways">
        {first && (
          <button className="link" onClick={() => (setFirst(''), setPin(''))}>
            Pick a different one
          </button>
        )}
        <button className="link" onClick={later}>
          Not now
        </button>
      </div>
    </main>
  )
}

const IDLE = 120_000
const WARN = 20_000
/** On a family tablet, goes back to the faces when nobody has touched it for 2 minutes. */
export function Idle({ leave }: { leave: () => void }) {
  const [soon, setSoon] = useState(false)
  const out = useRef(leave)
  out.current = leave
  useEffect(() => {
    let last = Date.now()
    let told = 0
    let gone = false
    const go = () => {
      if (gone) return
      gone = true
      out.current()
    }
    const touch = (e: Event) => {
      // A tablet that slept runs no timers, so the first touch may come long after.
      if (Date.now() - last > IDLE) {
        e.preventDefault()
        e.stopPropagation()
        return go()
      }
      last = Date.now()
      setSoon(false)
      if (last - told < 30_000) return
      told = last
      // Not through api(), which sends nothing while a parent looks at a kid's pages.
      void fetch('/api/tablet/stay', { method: 'POST', headers: { 'x-pitchin': '1' } }).catch(() => {})
    }
    const check = () => {
      const quiet = Date.now() - last
      if (quiet > IDLE) go()
      else setSoon(quiet > IDLE - WARN)
    }
    const timer = setInterval(check, 1000)
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove']
    for (const name of events) addEventListener(name, touch, { capture: true, passive: false })
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      for (const name of events) removeEventListener(name, touch, { capture: true })
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return soon ? (
    <div className="still" role="status">
      <b>Still there?</b> Tap anywhere to stay.
    </div>
  ) : null
}
