import { useEffect, useState, type FormEvent } from 'react'
import { api, useAction } from './lib.ts'
import { Err, Field } from './parts.tsx'

/** From the sign-in page. Kids are told to ask a parent, because they never give an email address. */
export function Forgot({ mail, family, back }: { mail: boolean; family: string; back: () => void }) {
  const action = useAction()
  const [sent, setSent] = useState(false)
  const [who, setWho] = useState('')
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    void action.run(async () => {
      await api('/forgot', form)
      setSent(true)
    })
  }
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>Forgot your password?</h1>
      <div className="card panel">
        <p>
          <b>Kids:</b> ask a parent. They can give you a new password in House, under People.
        </p>
        {!mail ? (
          <p>
            <b>Parents:</b> ask whoever set Pitch In up. They can make you a link to choose a new password.
          </p>
        ) : sent ? (
          <p role="status">
            <b>Check your email.</b> If that is a parent with an email address, a link is on its way to it. It
            works once, for an hour.
          </p>
        ) : (
          <form onSubmit={submit}>
            <p>
              <b>Parents:</b> get a link by email.
            </p>
            <Field label="Your email" hint="Or your name, if you never added one">
              <input
                name="name"
                required
                maxLength={200}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={who}
                onChange={e => setWho(e.target.value)}
              />
            </Field>
            {who.trim() && !who.includes('@') && (
              <Field label="Family name" hint="If you leave it empty and no email comes, try again with it.">
                <input
                  name="family"
                  maxLength={40}
                  defaultValue={family}
                  autoComplete="organization"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
            )}
            <Err>{action.error}</Err>
            <button className="b" disabled={action.busy}>
              Email me a link
            </button>
          </form>
        )}
      </div>
      <button className="link" onClick={back}>
        Back to log in
      </button>
    </main>
  )
}

/** Where the link leads. The code is taken out of the address bar at once. */
export function NewPassword({ family, code, done }: { family: string; code: string; done: () => void }) {
  const action = useAction()
  useEffect(() => history.replaceState(null, '', location.pathname), [])
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>Choose a new password</h1>
      <form
        className="card panel"
        onSubmit={e => {
          e.preventDefault()
          const { password } = Object.fromEntries(new FormData(e.currentTarget))
          void action.run(async () => {
            await api('/reset', { family, code, password })
            done()
          })
        }}
      >
        <Field label="New password" hint="10 or more characters">
          <input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </Field>
        <p className="mute">You will be logged out on every other device.</p>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          Save and log in
        </button>
      </form>
      <button className="link" onClick={done}>
        Back to log in
      </button>
    </main>
  )
}

/** House, People: a parent gives a kid a new password. */
export function KidPassword({ person, close }: { person: any; close: () => void }) {
  const action = useAction()
  const [saved, setSaved] = useState(false)
  if (saved)
    return (
      <div className="ask">
        <p role="status">Saved. Tell {person.name} the new password. They have been logged out everywhere.</p>
        <button className="link" onClick={close}>
          Close
        </button>
      </div>
    )
  return (
    <form
      className="ask"
      onSubmit={e => {
        e.preventDefault()
        const { password } = Object.fromEntries(new FormData(e.currentTarget))
        void action.run(async () => {
          await api(`/admin/people/${person.id}/password`, { password })
          setSaved(true)
        })
      }}
    >
      <Field label={`New password for ${person.name}`} hint="10 or more characters. You see it as you type.">
        <input
          name="password"
          required
          minLength={10}
          maxLength={200}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy}>
          Save
        </button>
        <button type="button" className="b alt" onClick={close}>
          Never mind
        </button>
      </div>
    </form>
  )
}

/** Your settings, for parents, when one copy holds many families: what they log in with and where their links go. */
export function OwnEmail({
  parent,
  reload,
}: {
  parent: { email?: string; shared: string | null; mail: boolean }
  reload: () => Promise<void>
}) {
  const [saved, setSaved] = useState(false)
  const [changing, setChanging] = useState(false)
  const action = useAction()
  return (
    <form
      className="card panel"
      onSubmit={e => {
        e.preventDefault()
        const typed = Object.fromEntries(new FormData(e.currentTarget))
        void action.run(async () => {
          setSaved(false)
          await api('/account/email', typed, 'PUT')
          await reload()
          setSaved(true)
          setChanging(false)
        })
      }}
    >
      <h2>Your email</h2>
      <p className="mute">
        {parent.email
          ? 'You can log in with it, and the link to choose a new password goes here if you forget yours.'
          : `Add one to log in with it instead of your name, and to get back in if you forget your password.${
              parent.shared ? ` Until then, password links go to ${parent.shared}.` : ''
            }`}
        {!parent.mail && ' Emails are not being sent yet on this copy of Pitch In.'}
      </p>
      {changing || !parent.email ? (
        <>
          <Field label="Email address">
            <input
              name="email"
              type="email"
              required
              maxLength={200}
              defaultValue={parent.email ?? ''}
              autoComplete="email"
            />
          </Field>
          <Field label="Your password" hint="To be sure it is you">
            <input name="password" type="password" required autoComplete="current-password" />
          </Field>
          <Err>{action.error}</Err>
          <button className="b" disabled={action.busy}>
            Save email
          </button>
        </>
      ) : (
        <p className="top">
          <b className="long">{parent.email}</b>
          <button type="button" className="link" onClick={() => (setChanging(true), setSaved(false))}>
            Change
          </button>
        </p>
      )}
      {saved && <p role="status">Saved.</p>}
    </form>
  )
}
