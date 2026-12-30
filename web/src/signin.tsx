import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, forgetLinkedFamily, linkedFamily, savedFamily, useAction } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'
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
  const [saved, setSaved] = useState(() => linkedFamily() || savedFamily())
  const [who, setWho] = useState<'' | 'kid' | 'parent'>('') // asked when joining, as only parents give an email
  const [ask, setAsk] = useState(false) // for the family name, which is mostly worked out from the person's name
  const [free, setFree] = useState<string[]>([]) // names nobody has, when the one they typed is taken
  const familyField = useRef<HTMLInputElement>(null)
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
  const parent = starting || (many && join && who === 'parent')
  const choosing = many && join && !who
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    setFree([])
    void action.run(async () => {
      let made: { family?: string }
      try {
        made = await api(starting ? '/families' : creating ? '/register' : '/login', form)
      } catch (error: any) {
        if (starting) setFree(error.data?.free ?? [])
        if (!form.name.includes('@')) setAsk(true) // an email address is in one family only
        await look() // someone else may have set it up first
        throw error
      }
      if (many) rememberFamily(made.family ?? form.family)
      forgetLinkedFamily()
      done()
    })
  }
  if (setup === undefined) return null
  if (forgot) return <Forgot mail={mail} family={saved} back={() => setForgot(false)} />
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
        {many && join && (
          <Field label="Who are you?">
            <Seg
              label="Who are you?"
              value={who}
              options={[
                ['kid', 'A kid'],
                ['parent', 'A parent'],
              ]}
              onChange={setWho}
            />
          </Field>
        )}
        {!choosing && (
          <>
            {many && (creating || ask) && (
              <Field
                label="Family name"
                hint={
                  starting
                    ? 'Like smith-home. People type it when they join.'
                    : join
                      ? 'Like smith-home. A parent can tell you.'
                      : 'Like smith-home. You can leave it empty, unless another family has someone with your name.'
                }
              >
                <input
                  ref={familyField}
                  name="family"
                  required={creating}
                  maxLength={40}
                  defaultValue={starting ? '' : saved}
                  autoComplete="organization"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
            )}
            {starting && free.length > 0 && (
              <div className="ideas" role="group" aria-label="Family names that are free">
                <small>These are free:</small>
                {free.map(name => (
                  <button
                    type="button"
                    key={name}
                    className="pick"
                    onClick={() => {
                      familyField.current!.value = name
                      setFree([])
                      action.setError('')
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {join && !setup && (
              <Field label={parent ? 'Family code, invite code or setup code' : 'Family code or invite code'}>
                <input name="code" required autoComplete="off" />
              </Field>
            )}
            {creating ? (
              <Field
                label={many ? 'Your name' : 'Name'}
                hint={
                  parent
                    ? 'What your family sees, like Mom or Alex'
                    : many
                      ? 'You log in with this. Your first name is enough.'
                      : undefined
                }
              >
                <input name="name" required maxLength={30} autoComplete={parent ? 'nickname' : 'username'} />
              </Field>
            ) : (
              <Field
                label={many ? 'Email or name' : 'Name'}
                hint={many ? 'Parents can use their email. Kids use their name.' : undefined}
              >
                <input
                  name="name"
                  required
                  maxLength={many ? 200 : 30}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
            )}
            {parent && (
              <Field label="Your email" hint="You log in with this">
                <input name="email" type="email" required maxLength={200} autoComplete="username" />
              </Field>
            )}
            <Field label="Password" hint={creating ? '10 or more characters' : undefined}>
              <input
                name="password"
                type="password"
                required
                minLength={creating ? 10 : 1}
                autoComplete={creating ? 'new-password' : 'current-password'}
              />
            </Field>
            {many && !creating && !ask && saved && (
              <p className="mute">
                <input type="hidden" name="family" value={saved} />
                Family: <b>{saved}</b>{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => (setSaved(''), setAsk(true), forgetLinkedFamily())}
                >
                  Not yours?
                </button>
              </p>
            )}
            <Err>{action.error}</Err>
            <button className="b" disabled={action.busy}>
              {creating ? 'Create account' : 'Log in'}
            </button>
          </>
        )}
      </form>
      <div className="ways">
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
              setWho('')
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
      </div>
      <p className="mute">Pitch In never holds or moves real money.</p>
    </main>
  )
}
