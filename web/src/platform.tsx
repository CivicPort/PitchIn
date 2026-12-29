// The super admin's page, at /platform. It is built apart from the family app and shares only its look.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { api, when, useAction } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'
import './style.css'

const STATUS: Record<string, string> = {
  trial: 'Trial',
  active: 'Active',
  overdue: 'Overdue',
  paused: 'Paused',
  canceled: 'Canceled',
}
const date = (d: string) =>
  new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
const people = (n: number) => (n === 1 ? '1 person' : `${n} people`)

function Page() {
  const [data, setData] = useState<any>() // null when nobody is signed in
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try {
      setData(await api('/platform'))
      setError('')
    } catch (e: any) {
      if (e.status === 404) setData(null)
      else setError(e.message)
    }
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])
  if (data === undefined)
    return (
      <main>
        {error ? (
          <>
            <Err>{error}</Err>
            <button className="b" onClick={reload}>
              Try again
            </button>
          </>
        ) : (
          <p>Loading…</p>
        )}
      </main>
    )
  if (!data) return <SignIn done={reload} />
  const families = data.families.filter((f: any) => !f.deleted_at)
  const deleted = data.families.filter((f: any) => f.deleted_at)
  return (
    <>
      <header>
        <div className="bar">
          <span className="logo">Pitch In</span>
          <span className="bal">Super admin</span>
        </div>
      </header>
      <main>
        <Err>{error}</Err>
        <Families families={families} reload={reload} />
        <div className="cols even">
          <AddFamily reload={reload} />
          <SignUps on={data.signups} reload={reload} />
        </div>
        {deleted.length > 0 && <Deleted families={deleted} reload={reload} />}
        <Log lines={data.log} />
      </main>
      <footer>
        Signed in as {data.admin}.{' '}
        <button
          className="link"
          onClick={() =>
            void api('/platform/logout', {})
              .catch(() => {})
              .then(reload)
          }
        >
          Log out
        </button>
      </footer>
    </>
  )
}

function SignIn({ done }: { done: () => Promise<void> }) {
  const [withCode, setWithCode] = useState(false)
  const action = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    void action.run(async () => {
      await api(withCode ? '/platform/start' : '/platform/login', form)
      await done()
    })
  }
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>{withCode ? 'Choose a password' : 'Super admin'}</h1>
      <form key={String(withCode)} className="card panel" onSubmit={submit}>
        <Field label="Name">
          <input
            name="name"
            required
            maxLength={40}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        {withCode && (
          <Field label="Code" hint="From the command on the server. It works once, for an hour.">
            <input name="code" required autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
        )}
        <Field label="Password" hint={withCode ? '12 or more characters' : undefined}>
          <input
            name="password"
            type="password"
            required
            minLength={withCode ? 12 : 1}
            autoComplete={withCode ? 'new-password' : 'current-password'}
          />
        </Field>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          {withCode ? 'Save and sign in' : 'Log in'}
        </button>
      </form>
      <button
        className="link"
        onClick={() => {
          setWithCode(!withCode)
          action.setError('')
        }}
      >
        {withCode ? 'I have a password' : 'First time, or forgot it? Use a code'}
      </button>
    </main>
  )
}

function Families({ families, reload }: { families: any[]; reload: () => Promise<void> }) {
  const [find, setFind] = useState('')
  const [only, setOnly] = useState('')
  const shown = families.filter(
    f =>
      (!only || f.status === only) &&
      `${f.name} ${f.email ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()),
  )
  const counts = Object.keys(STATUS)
    .map(s => [s, families.filter(f => f.status === s).length] as const)
    .filter(([, n]) => n)
  return (
    <>
      <h1>Families</h1>
      <p className="mute">
        {families.length
          ? `${families.length} in total: ${counts.map(([s, n]) => `${n} ${STATUS[s].toLowerCase()}`).join(', ')}.`
          : 'There are no families yet. Add the first one below.'}
      </p>
      {families.length > 0 && (
        <>
          <div className="filters">
            <input
              type="search"
              placeholder="Search by name or email"
              aria-label="Search families"
              value={find}
              onChange={e => setFind(e.target.value)}
            />
            <select aria-label="Status" value={only} onChange={e => setOnly(e.target.value)}>
              <option value="">Any status</option>
              {Object.entries(STATUS).map(([s, t]) => (
                <option key={s} value={s}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="card">
            {shown.map(f => (
              <FamilyRow key={f.id} family={f} reload={reload} />
            ))}
            {!shown.length && <p className="padded">No family matches.</p>}
          </div>
        </>
      )}
    </>
  )
}

function FamilyRow({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  return (
    <details className="fam">
      <summary>
        <span>
          <b>{f.name}</b>
          <small>
            {people(f.people)}, signed up {date(f.created_at)}
          </small>
        </span>
        <span className={`state ${f.status}`}>{STATUS[f.status]}</span>
      </summary>
      <div className="famedit">
        <p className="mute">{f.email ? `Parent's email: ${f.email}` : 'No email address.'}</p>
        <StatusForm key={f.status + f.note} family={f} reload={reload} />
        {f.people === 0 && <SetupCode family={f} />}
        {!f.first && <Delete family={f} reload={reload} />}
      </div>
    </details>
  )
}

function StatusForm({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  const [status, setStatus] = useState<string>(f.status)
  const [note, setNote] = useState<string>(f.note)
  const action = useAction()
  const stops = status === 'paused' || status === 'canceled'
  const dirty = status !== f.status || note !== f.note
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          await api(`/platform/families/${f.id}`, { status, note }, 'PUT')
          await reload()
        })
      }}
    >
      <Field label="Status">
        <select value={status} onChange={e => setStatus(e.target.value)}>
          {Object.entries(STATUS).map(([s, t]) => (
            <option key={s} value={s}>
              {t}
            </option>
          ))}
        </select>
      </Field>
      {stops && (
        <>
          <p className="mute">
            Nobody in this family can use the app until you change this back. All their data is kept.
          </p>
          <Field label="Message to the parents" hint="Optional. Kids only see “Ask a parent”.">
            <input value={note} maxLength={200} onChange={e => setNote(e.target.value)} />
          </Field>
        </>
      )}
      <Err>{action.error}</Err>
      {dirty && (
        <button className="b" disabled={action.busy}>
          Save
        </button>
      )}
    </form>
  )
}

function Code({ name, code }: { name: string; code: string }) {
  return (
    <div className="made" role="status">
      <p>
        Send these to the parent. They open Pitch In, tap <b>New here? Sign up</b> and become the family’s
        admin. The code is shown only now.
      </p>
      <p>
        Family name: <b>{name}</b>
        <br />
        Setup code: <b className="setupcode">{code}</b>
      </p>
    </div>
  )
}
function SetupCode({ family }: { family: any }) {
  const action = useAction()
  const [made, setMade] = useState<any>()
  if (made) return <Code {...made} />
  return (
    <div>
      <p>Nobody has signed up in this family yet.</p>
      <Err>{action.error}</Err>
      <button
        className="b alt"
        disabled={action.busy}
        onClick={() =>
          void action.run(async () => setMade(await api(`/platform/families/${family.id}/code`, {})))
        }
      >
        Make a new setup code
      </button>
    </div>
  )
}

function Delete({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const action = useAction()
  if (!open)
    return (
      <button className="link" onClick={() => setOpen(true)}>
        Delete this family
      </button>
    )
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          await api(`/platform/families/${f.id}/delete`, { name: typed })
          await reload()
        })
      }}
    >
      <p>
        If you delete it, nobody in this family can sign in. You can bring it back for 30 days. After that,
        everything in it is erased for good.
      </p>
      <Field label={`Type ${f.name} to confirm`}>
        <input
          value={typed}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={e => setTyped(e.target.value)}
        />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b bad" disabled={action.busy || typed.trim() !== f.name}>
          Delete
        </button>
        <button type="button" className="b alt" onClick={() => setOpen(false)}>
          Keep it
        </button>
      </div>
    </form>
  )
}

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="card panel">
    <h2>{title}</h2>
    {children}
  </div>
)

function AddFamily({ reload }: { reload: () => Promise<void> }) {
  const action = useAction()
  const [made, setMade] = useState<any>()
  return (
    <Panel title="Add a family">
      {made && <Code {...made} />}
      <form
        onSubmit={e => {
          e.preventDefault()
          const form = e.currentTarget
          const typed = Object.fromEntries(new FormData(form))
          void action.run(async () => {
            setMade(await api('/platform/families', typed))
            form.reset()
            await reload()
          })
        }}
      >
        <Field label="Family name" hint="Everyone types it to log in, like smith-home.">
          <input name="name" required maxLength={40} autoCapitalize="none" spellCheck={false} />
        </Field>
        <Field label="Parent's email" hint="Optional">
          <input name="email" type="email" maxLength={200} />
        </Field>
        <Err>{action.error}</Err>
        <button className="b alt" disabled={action.busy}>
          Add
        </button>
      </form>
    </Panel>
  )
}

function SignUps({ on, reload }: { on: boolean; reload: () => Promise<void> }) {
  const action = useAction()
  return (
    <Panel title="Sign-ups">
      <Switch
        label="Parents can start a new family"
        hint={
          on
            ? 'Anyone who can open Pitch In can start one.'
            : 'Off. Only you can add families. Get legal advice on children’s privacy before opening this to strangers.'
        }
        on={on}
        disabled={action.busy}
        onChange={next =>
          void action.run(async () => {
            await api('/platform/signups', { on: next }, 'PUT')
            await reload()
          })
        }
      />
      <Err>{action.error}</Err>
    </Panel>
  )
}

function Deleted({ families, reload }: { families: any[]; reload: () => Promise<void> }) {
  const action = useAction()
  return (
    <section>
      <h2>Deleted</h2>
      <Err>{action.error}</Err>
      <div className="card">
        {families.map(f => (
          <div className="line" key={f.id}>
            <span>
              {f.name}
              <small>Erased for good on {date(f.erased_at)}</small>
            </span>
            <button
              className="b alt"
              disabled={action.busy}
              aria-label={`Bring back ${f.name}`}
              onClick={() =>
                void action.run(async () => {
                  await api(`/platform/families/${f.id}/restore`, {})
                  await reload()
                })
              }
            >
              Bring back
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function Log({ lines }: { lines: any[] }) {
  if (!lines.length) return null
  return (
    <details className="card panel past">
      <summary>Every change</summary>
      <div>
        {lines.map(x => (
          <div className="line flat" key={x.id}>
            <span>
              {x.what}
              <small>{[x.family, `by ${x.who}`, when(x.created_at)].filter(Boolean).join(', ')}</small>
            </span>
          </div>
        ))}
      </div>
    </details>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
