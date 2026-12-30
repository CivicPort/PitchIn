// The super admin's page, at /platform. It is built apart from the family app and shares only its look.
import { Fragment, useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Menu } from './menu.tsx'
import { api, useAction, useRoute, when } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'
import { Users } from './platform-users.tsx'
import './style.css'

const STATUS: Record<string, string> = {
  trial: 'Trial',
  ended: 'Trial ended',
  active: 'Active',
  overdue: 'Overdue',
  paused: 'Paused',
  canceled: 'Canceled',
}
const date = (d: string) =>
  new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })

const PAGES = [
  ['/', 'Families'],
  ['/users', 'Users'],
  ['/settings', 'Settings'],
  ['/log', 'Activity'],
]
/** What to show: a trial that is past its date is over, though its status still says trial. */
const stateOf = (f: any): string =>
  f.status === 'trial' && f.trial_ends_at && Date.parse(f.trial_ends_at) <= Date.now() ? 'ended' : f.status
const DAY = 86_400_000
/** As a date box wants it, in the super admin's own time zone. */
const forInput = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-')
/** The last moment of that day, so the family can use all of it. */
const endOfDay = (typed: string) => new Date(`${typed}T23:59:59`).toISOString()

function Page() {
  const route = useRoute()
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
  const page = PAGES.some(([path]) => path === route) ? route : '/'
  const families = data.families.filter((f: any) => !f.deleted_at)
  const deleted = data.families.filter((f: any) => f.deleted_at)
  return (
    <>
      <header>
        <div className="bar">
          <span className="logo">Pitch In</span>
          <Menu
            logOut={() =>
              void api('/platform/logout', {})
                .catch(() => {})
                .then(reload)
            }
          >
            {PAGES.map(([path, title]) => (
              <a key={path} href={`#${path}`} aria-current={path === page ? 'page' : undefined}>
                {title}
              </a>
            ))}
          </Menu>
          <span className="bal">Super admin</span>
        </div>
      </header>
      <main>
        <Err>{error}</Err>
        {page === '/users' ? (
          <Users mail={!!data.mail} />
        ) : page === '/settings' ? (
          <>
            <h1>Settings</h1>
            <div className="cols even">
              <SignUps on={data.signups} reload={reload} />
              <Mail mail={data.mail} />
              <Market market={data.market} reload={reload} />
              <Contact now={data.contact} reload={reload} />
            </div>
          </>
        ) : page === '/log' ? (
          <Log lines={data.log} />
        ) : (
          <>
            <Families families={families} reload={reload} />
            {deleted.length > 0 && <Deleted families={deleted} reload={reload} />}
          </>
        )}
      </main>
      <footer>Signed in as {data.admin}.</footer>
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
  const [adding, setAdding] = useState(false)
  const many = families.length > 5 // fewer than that are easy to see at once
  const shown = families.filter(
    f =>
      !many ||
      ((!only || stateOf(f) === only) &&
        `${f.name} ${f.email ?? ''}`.toLowerCase().includes(find.trim().toLowerCase())),
  )
  const counts = Object.keys(STATUS)
    .map(s => [s, families.filter(f => stateOf(f) === s).length] as const)
    .filter(([, n]) => n)
  return (
    <>
      <div className="titled">
        <h1>Families</h1>
        {!adding && (
          <button className="b" onClick={() => setAdding(true)}>
            Add a family
          </button>
        )}
      </div>
      {adding && <AddFamily reload={reload} close={() => setAdding(false)} />}
      {!families.length && !adding && <p className="mute">There are no families yet.</p>}
      {families.length > 1 && (
        <p className="mute">
          {families.length} in total: {counts.map(([s, n]) => `${n} ${STATUS[s].toLowerCase()}`).join(', ')}.
        </p>
      )}
      {families.length > 0 && (
        <>
          {many && (
            <div className="filters">
              <input
                type="search"
                placeholder="Search by name or email"
                aria-label="Search families"
                value={find}
                onChange={e => setFind(e.target.value)}
              />
              <select aria-label="License" value={only} onChange={e => setOnly(e.target.value)}>
                <option value="">Any license</option>
                {Object.entries(STATUS).map(([s, t]) => (
                  <option key={s} value={s}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="card">
            {shown.length > 0 ? (
              <table className="families">
                <thead>
                  <tr>
                    <th>Family</th>
                    <th className="wide">Email</th>
                    <th>License</th>
                    <th>Trial ends</th>
                    <th className="wide">Signed up</th>
                    <th>
                      <span className="sr">Edit</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(f => (
                    <FamilyRow key={f.id} family={f} reload={reload} />
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="padded">No family matches.</p>
            )}
          </div>
        </>
      )}
    </>
  )
}

/** One line of the table. Edit opens the forms in a line of their own below it. */
function FamilyRow({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const state = stateOf(f)
  const left = f.trial_ends_at ? Math.floor((Date.parse(f.trial_ends_at) - Date.now()) / DAY) : 0
  return (
    <Fragment>
      <tr className={open ? 'opened' : undefined}>
        <td>
          <b>{f.name}</b>
        </td>
        <td className="wide">{f.email ?? <span className="mute">None</span>}</td>
        <td>
          <span className={`state ${state}`}>{STATUS[state]}</span>
        </td>
        <td className="nw">
          {f.status !== 'trial' ? (
            <span className="mute">–</span>
          ) : f.trial_ends_at ? (
            <>
              {date(f.trial_ends_at)}
              {state === 'trial' && (
                <small>
                  {left < 1 ? 'Less than a day' : left === 1 ? '1 day left' : `${left} days left`}
                </small>
              )}
            </>
          ) : (
            <span className="mute">No end</span>
          )}
        </td>
        <td className="wide nw">{date(f.created_at)}</td>
        <td>
          <button
            className="link"
            aria-expanded={open}
            aria-label={`${open ? 'Close' : 'Edit'} ${f.name}`}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Close' : 'Edit'}
          </button>
        </td>
      </tr>
      {open && (
        <tr className="editing">
          <td colSpan={6}>
            <div className="famedit">
              <div className="pair">
                <StatusForm key={f.status + f.note + f.trial_ends_at} family={f} reload={reload} />
                <EmailForm key={f.email} family={f} reload={reload} />
              </div>
              {!f.started && <SetupCode family={f} />}
              {!f.first && <Delete family={f} reload={reload} />}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  )
}

/** Password links for this family's parents go to this address, so it has to be right. */
function EmailForm({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  const [email, setEmail] = useState<string>(f.email ?? '')
  const action = useAction()
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          await api(`/platform/families/${f.id}/email`, { email }, 'PUT')
          await reload()
        })
      }}
    >
      <Field
        label="Parent's email"
        hint="They log in and get password links with it, so be sure it is really theirs"
      >
        <input type="email" value={email} maxLength={200} onChange={e => setEmail(e.target.value)} />
      </Field>
      <Err>{action.error}</Err>
      {email.trim() !== (f.email ?? '') && (
        <button className="b" disabled={action.busy}>
          Save email
        </button>
      )}
    </form>
  )
}

function StatusForm({ family: f, reload }: { family: any; reload: () => Promise<void> }) {
  const [status, setStatus] = useState<string>(f.status)
  const [note, setNote] = useState<string>(f.note)
  const endsNow = f.trial_ends_at ? forInput(new Date(f.trial_ends_at)) : ''
  const [ends, setEnds] = useState(endsNow)
  const action = useAction()
  const stops = status === 'paused' || status === 'canceled'
  const moved = status === 'trial' && ends !== endsNow
  const dirty = status !== f.status || note !== f.note || moved
  const inDays = (days: number) => setEnds(forInput(new Date(Date.now() + days * DAY)))
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          const trialEnds = moved ? { trialEnds: ends ? endOfDay(ends) : null } : {}
          await api(`/platform/families/${f.id}`, { status, note, ...trialEnds }, 'PUT')
          await reload()
        })
      }}
    >
      <Field label="License">
        <select value={status} onChange={e => setStatus(e.target.value)}>
          {Object.entries(STATUS)
            .filter(([s]) => s !== 'ended') // that follows from the date
            .map(([s, t]) => (
              <option key={s} value={s}>
                {t}
              </option>
            ))}
        </select>
      </Field>
      {status === 'trial' && (
        <>
          <Field
            label="Last day of the trial"
            hint="After this day the family is paused, with all data kept. Leave it empty for no end."
          >
            <input
              type="date"
              value={ends}
              min={forInput(new Date())}
              onChange={e => setEnds(e.target.value)}
            />
          </Field>
          <div className="quick">
            {[14, 30, 90].map(days => (
              <button key={days} type="button" className="link" onClick={() => inDays(days)}>
                {days} days from today
              </button>
            ))}
            {ends && (
              <button type="button" className="link" onClick={() => setEnds('')}>
                No end
              </button>
            )}
          </div>
        </>
      )}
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

function AddFamily({ reload, close }: { reload: () => Promise<void>; close: () => void }) {
  const action = useAction()
  const [made, setMade] = useState<any>()
  if (made)
    return (
      <Panel title={`${made.name} is ready`}>
        <Code {...made} />
        <button className="b alt" onClick={close}>
          Done
        </button>
      </Panel>
    )
  return (
    <Panel title="Add a family">
      <form
        onSubmit={e => {
          e.preventDefault()
          const typed = Object.fromEntries(new FormData(e.currentTarget))
          void action.run(async () => {
            setMade(await api('/platform/families', typed))
            await reload()
          })
        }}
      >
        <div className="pair">
          <Field label="Family name" hint="Like smith-home. People type it when they join">
            <input name="name" required autoFocus maxLength={40} autoCapitalize="none" spellCheck={false} />
          </Field>
          <Field
            label="Parent's email"
            hint="Optional. Password links go here until a parent adds their own."
          >
            <input name="email" type="email" maxLength={200} />
          </Field>
        </div>
        <Err>{action.error}</Err>
        <div className="btns">
          <button className="b" disabled={action.busy}>
            Add
          </button>
          <button type="button" className="b alt" onClick={close}>
            Never mind
          </button>
        </div>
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

function Mail({ mail }: { mail: { from: string; link: string } | null }) {
  const action = useAction()
  const [sent, setSent] = useState('')
  return (
    <Panel title="Email">
      {mail ? (
        <form
          onSubmit={e => {
            e.preventDefault()
            const to = String(new FormData(e.currentTarget).get('to'))
            void action.run(async () => {
              setSent('')
              await api('/platform/test-email', { to })
              setSent(to)
            })
          }}
        >
          <p>
            Parents can reset their password by email. Messages come from {mail.from}, and their links open{' '}
            {mail.link}.
          </p>
          <Field label="Send a test to">
            <input name="to" type="email" required maxLength={200} />
          </Field>
          <Err>{action.error}</Err>
          {sent && <p role="status">Sent to {sent}. Check that it arrived, also in spam.</p>}
          <button className="b alt" disabled={action.busy}>
            Send a test
          </button>
        </form>
      ) : (
        <p>
          Not set up, so parents cannot reset their password by email yet. On the server, copy{' '}
          <code>mail.env.example</code> to <code>mail.env</code>, fill it in, and run <code>make up</code>.
        </p>
      )}
    </Panel>
  )
}

/** New families try Pitch In for 60 days, and this is where they write to keep it. */
function Contact({ now, reload }: { now: string | null; reload: () => Promise<void> }) {
  const action = useAction()
  const [saved, setSaved] = useState(false)
  return (
    <Panel title="Contact address">
      <form
        onSubmit={e => {
          e.preventDefault()
          const email = String(new FormData(e.currentTarget).get('email'))
          setSaved(false)
          void action.run(async () => {
            await api('/platform/contact', { email }, 'PUT')
            await reload()
            setSaved(true)
          })
        }}
      >
        <p>
          New families get a 60-day trial. Parents see this address in its last week and after it ends. Kids
          never do.
        </p>
        <Field label="Email">
          <input name="email" type="email" maxLength={200} defaultValue={now ?? ''} />
        </Field>
        <Err>{action.error}</Err>
        {saved && <p role="status">Saved.</p>}
        <button className="b alt" disabled={action.busy}>
          Save
        </button>
      </form>
    </Panel>
  )
}

/** One key for every family that follows the real market. It is never shown again after it is saved. */
function Market({ market, reload }: { market: any; reload: () => Promise<void> }) {
  const action = useAction()
  const [key, setKey] = useState('')
  const save = (next: string) =>
    void action.run(async () => {
      await api('/platform/market-key', { key: next }, 'PUT')
      setKey('')
      await reload()
    })
  return (
    <Panel title="Real market">
      <form
        noValidate
        onSubmit={e => {
          e.preventDefault()
          save(key.trim())
        }}
      >
        <p>
          Families can let their funds follow the S&amp;P 500. They all share one{' '}
          <a href="https://www.alphavantage.co/support/#api-key" target="_blank" rel="noreferrer">
            Alpha Vantage
          </a>{' '}
          key, which looks up prices at most every 4 hours. Its free keys are for personal use, so ask Alpha
          Vantage for permission before you offer this to other families.
        </p>
        <p role="status">
          {!market.ready
            ? 'No key yet, so families only have made-up prices.'
            : market.trouble ||
              (market.lookedAt
                ? `Working. Last looked ${when(market.lookedAt)}.`
                : 'The key is saved. It is tried when a family follows the real market.')}
        </p>
        <Field label={market.ready ? 'New key' : 'Key'}>
          <input value={key} autoComplete="off" spellCheck={false} onChange={e => setKey(e.target.value)} />
        </Field>
        <Err>{action.error}</Err>
        <div className="btns">
          <button className="b alt" disabled={action.busy || !/^[A-Za-z0-9]{8,64}$/.test(key.trim())}>
            Save key
          </button>
          {market.ready && (
            <button
              type="button"
              className="b alt"
              disabled={action.busy}
              onClick={() =>
                confirm(
                  'Remove the key? Families that follow the real market keep the prices they have now.',
                ) && save('')
              }
            >
              Remove
            </button>
          )}
        </div>
      </form>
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
  return (
    <>
      <h1>Activity</h1>
      <p className="mute">The last 100 changes made here.</p>
      <div className="card">
        {lines.map(x => (
          <div className="line" key={x.id}>
            <span>
              {x.what}
              <small>{[x.family, `by ${x.who}`, when(x.created_at)].filter(Boolean).join(', ')}</small>
            </span>
          </div>
        ))}
        {!lines.length && <p className="padded">Nothing yet.</p>}
      </div>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
