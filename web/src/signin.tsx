import { useEffect, useState, type FormEvent } from 'react'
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
  const [made, setMade] = useState('') // the ID a new family got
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
  const go = (where: 'login' | 'join' | 'start') => {
    setJoin(where === 'join')
    setStarting(where === 'start')
    setWho('')
    action.setError('')
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    void action.run(async () => {
      let answer: { family?: string }
      try {
        answer = await api(starting ? '/families' : creating ? '/register' : '/login', form)
      } catch (error) {
        if (!form.name.includes('@')) setAsk(true) // an email address is in one family only
        await look() // someone else may have set it up first
        throw error
      }
      if (many) rememberFamily(answer.family ?? form.family)
      forgetLinkedFamily()
      if (starting && answer.family) setMade(answer.family)
      else done()
    })
  }
  if (setup === undefined) return null
  if (forgot) return <Forgot mail={mail} family={saved} back={() => setForgot(false)} />
  if (made)
    return (
      <main className="signin">
        <span className="logo">Pitch In</span>
        <h1>Your family is ready</h1>
        <div className="card panel">
          <p>This is your family ID. People type it when they join.</p>
          <p className="code">{made}</p>
          <p className="mute">You can always find it under Family, in your family's link.</p>
          <button className="b" onClick={done}>
            Let's go
          </button>
        </div>
      </main>
    )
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
                label={starting ? 'Your last name' : 'Family ID'}
                hint={
                  starting
                    ? 'We make your family ID from it.'
                    : join
                      ? 'Like smith or smith-home. A parent can tell you.'
                      : 'Like smith or smith-home. You can leave it empty, unless another family has someone with your name.'
                }
              >
                <input
                  name="family"
                  required={creating}
                  maxLength={40}
                  defaultValue={starting ? '' : saved}
                  autoComplete={starting ? 'family-name' : 'organization'}
                  autoCapitalize={starting ? 'words' : 'none'}
                  spellCheck={false}
                />
              </Field>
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
            {!creating && (
              <button type="button" className="link forgot" onClick={() => setForgot(true)}>
                Forgot your password?
              </button>
            )}
          </>
        )}
      </form>
      {!creating ? (
        <section className="newhere">
          <h2>New here?</h2>
          <button className="b alt" onClick={() => go('join')}>
            Join your family
          </button>
          {signups && (
            <button className="b alt" onClick={() => go('start')}>
              Start a new family
            </button>
          )}
        </section>
      ) : (
        !setup && (
          <div className="ways">
            <button className="link" onClick={() => go('login')}>
              I already have an account
            </button>
            {signups && !starting && (
              <button className="link" onClick={() => go('start')}>
                Start a new family
              </button>
            )}
          </div>
        )
      )}
      <p className="mute">Pitch In never holds or moves real money.</p>
    </main>
  )
}
