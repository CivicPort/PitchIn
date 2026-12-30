import { useEffect, useState, type FormEvent } from 'react'
import { api, savedFamily, useAction } from './lib.ts'
import { Err, Field } from './parts.tsx'
import { Forgot } from './reset.tsx'

const rememberFamily = (name: string) => {
  try {
    localStorage.setItem('family', name.trim())
  } catch {
    /* private window */
  }
}

export function SignIn({ done }: { done: () => void }) {
  const [join, setJoin] = useState(false)
  const [setup, setSetup] = useState<boolean>() // true when nobody has an account yet
  const [many, setMany] = useState(false) // true when this copy holds many families
  const [signups, setSignups] = useState(false) // true when parents may start a new family themselves
  const [starting, setStarting] = useState(false)
  const [mail, setMail] = useState(false) // true when this copy can send email
  const [forgot, setForgot] = useState(false)
  const action = useAction()
  const look = () =>
    api('/name')
      .then(d => {
        setMany(d.many)
        setMail(!!d.mail)
        setSignups(!!d.signups)
        setSetup(d.setup)
      })
      .catch(() => setSetup(false))
  useEffect(() => {
    void look()
  }, [])
  const creating = join || setup || starting
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    void action.run(async () => {
      try {
        await api(starting ? '/families' : creating ? '/register' : '/login', form)
      } catch (error) {
        await look() // someone else may have set it up first
        throw error
      }
      if (many) rememberFamily(form.family)
      done()
    })
  }
  if (setup === undefined) return null
  if (forgot) return <Forgot mail={mail} back={() => setForgot(false)} />
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>
        {setup
          ? "Let's get started"
          : starting
            ? 'Start your family'
            : join
              ? 'Join the fun'
              : 'Welcome back'}
      </h1>
      {setup && <p>You are the first one here, so you will be the admin. You can add everyone else next.</p>}
      <form key={`${creating} ${starting}`} className="card panel" onSubmit={submit}>
        {many && (
          <Field
            label="Family name"
            hint={
              starting
                ? 'Everyone types it to log in, like smith-home.'
                : 'Like smith-home. A parent can tell you.'
            }
          >
            <input
              name="family"
              required
              maxLength={40}
              defaultValue={starting ? '' : savedFamily()}
              autoComplete="organization"
              autoCapitalize="none"
              spellCheck={false}
            />
          </Field>
        )}
        {starting && (
          <Field label="Your email" hint="For the parent running the family. Kids never need one.">
            <input name="email" type="email" required maxLength={200} autoComplete="email" />
          </Field>
        )}
        {join && !setup && (
          <Field label={many ? 'Family code, invite code or setup code' : 'Family code or invite code'}>
            <input name="code" required autoComplete="off" />
          </Field>
        )}
        <Field label={starting ? 'Your name' : 'Name'}>
          <input name="name" required maxLength={30} autoComplete="username" />
        </Field>
        <Field label="Password" hint={creating ? '10 or more characters' : undefined}>
          <input
            name="password"
            type="password"
            required
            minLength={creating ? 10 : 1}
            autoComplete={creating ? 'new-password' : 'current-password'}
          />
        </Field>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          {creating ? 'Create account' : 'Log in'}
        </button>
      </form>
      {!creating && (
        <button className="link" onClick={() => setForgot(true)}>
          Forgot your password?
        </button>
      )}
      {!setup && (
        <button
          className="link"
          onClick={() => {
            setJoin(!join && !starting)
            setStarting(false)
            action.setError('')
          }}
        >
          {join || starting ? 'I already have an account' : 'New here? Sign up'}
        </button>
      )}
      {signups && !starting && (
        <button
          className="link"
          onClick={() => {
            setJoin(false)
            setStarting(true)
            action.setError('')
          }}
        >
          Parent? Start a new family
        </button>
      )}
      <p className="mute">Pitch In never holds or moves real money.</p>
    </main>
  )
}
