import { useState, type FormEvent } from 'react'
import { api, useAction, useData } from './lib.ts'
import { Err, Field, Switch } from './parts.tsx'

export function NewMarket({ me }: { me: any }) {
  const { data: people } = useData<any[]>('/people')
  const action = useAction()
  const [about, setAbout] = useState<number>(me.settings.selfOnly ? me.id : 0)
  const [hidden, setHidden] = useState(false)
  const usual = me.settings.betCap
  const trusted = me.role === 'admin' && about !== me.id
  const cap = trusted ? 600 : usual
  const selfOnly = me.settings.selfOnly
  const soon = new Date(Date.now() + 7 * 864e5)
  soon.setHours(18, 0, 0, 0)
  const local = new Date(+soon - soon.getTimezoneOffset() * 6e4).toISOString().slice(0, 16)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    void action.run(async () => {
      if (
        me.settings.chores &&
        !(Number.isInteger(Number(form.max)) && Number(form.max) >= 1 && Number(form.max) <= cap)
      )
        throw new Error(`The bet limit must be a whole number from 1 to ${cap}.`)
      if (!form.closes) throw new Error('Choose when betting closes.')
      const created = await api('/questions', {
        title: form.title.trim(),
        category: form.category,
        closesAt: new Date(form.closes).toISOString(),
        ...(me.settings.chores ? { maxStake: Number(form.max) } : {}),
        ...(about ? { aboutId: about, private: hidden } : {}),
        outcomes: (form.outcomes ?? '')
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean),
        resolverId: +form.resolver,
        reviewerId: +form.reviewer,
      })
      location.hash = `#/q/${created.id}`
    })
  }
  const judges = (people ?? []).filter(p => p.id !== about)
  // Parents first, and other people before yourself. The only parent does both jobs.
  const rank = (p: any) => (p.role === 'admin' ? 0 : 2) + (p.id === me.id ? 1 : 0)
  const ranked = [...judges].sort((a, b) => rank(a) - rank(b))
  const parents = judges.filter(p => p.role === 'admin').length
  const pick = (name: string, start: number) => (
    <select key={name + about} name={name} defaultValue={ranked[start]?.id}>
      {judges.map(p => (
        <option key={p.id} value={p.id}>
          {p.name}
          {p.id === me.id ? ' (you)' : ''}
        </option>
      ))}
    </select>
  )
  if (!me.settings.betting)
    return (
      <>
        <h1>Betting is off</h1>
        <p>
          <a href="#/chores">Go to chores</a>
        </p>
      </>
    )
  if (!people) return <p>Loading…</p>
  const who = people.find(p => p.id === about)
  return (
    <>
      <a className="back" href="#/bets">
        All bets
      </a>
      <h1>{selfOnly ? 'Bet on yourself' : 'New bet'}</h1>
      {selfOnly && <p>Pick something you can make happen. If you do it, you get double what you bet.</p>}
      {me.settings.chores && (
        <p>
          <span className="stake">Played for chores. People bet minutes they earned doing chores.</span>
        </p>
      )}
      <form className="card panel form" onSubmit={submit}>
        {me.settings.chores && (
          <Field
            label={selfOnly ? 'Who is this about?' : 'Is this about someone?'}
            hint="They can bet Yes on themselves, but never No"
          >
            <select value={about} onChange={e => setAbout(+e.target.value)}>
              {!selfOnly && <option value={0}>Nobody</option>}
              {people
                .filter(p => p.id === me.id || me.role === 'admin')
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.id === me.id ? ' (you)' : ''}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="What will happen?" hint={who && 'Word it so that Yes means they did it'}>
          <textarea
            name="title"
            rows={2}
            minLength={5}
            maxLength={160}
            required
            placeholder={
              who ? `Will ${who.name} clean their room by Friday?` : 'Will it snow here before January 15?'
            }
          />
        </Field>
        {who && (
          <Switch
            label="Keep this private"
            hint={`Only ${who.id === me.id ? 'you' : who.name}, ${me.role === 'admin' ? 'parents' : 'your parents'} and whoever decides the result can see it.`}
            on={hidden}
            onChange={setHidden}
          />
        )}
        {!who && (
          <Field label="Several outcomes?" hint="One per line, 2 to 8. Leave empty for a Yes or No question.">
            <textarea name="outcomes" rows={3} />
          </Field>
        )}
        {me.settings.chores && (
          <Field
            label="Bet limit in minutes"
            hint={
              trusted
                ? `The usual limit is ${usual}. You can go higher for a big goal, up to ${cap}`
                : `The most each person can bet here, up to ${cap}`
            }
          >
            <input
              key={String(!!who)}
              name="max"
              inputMode="numeric"
              defaultValue={who ? Math.min(10, usual) : usual}
            />
          </Field>
        )}
        <div className="two">
          <Field label="Category">
            <select key={String(!!who)} name="category" defaultValue={who ? 'Self' : undefined}>
              {Object.entries(me.settings.categories)
                .filter(([k]) => who || k !== 'Self')
                .map(([k, r]) => (
                  <option key={k} value={k}>
                    {k}
                    {!me.settings.chores && ` (fee rate ${r ? `0.0${r}` : '0'})`}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Betting closes">
            <input name="closes" type="datetime-local" defaultValue={local} required />
          </Field>
        </div>
        <div className="two">
          <Field label="Resolver" hint="Posts the result">
            {pick('resolver', 0)}
          </Field>
          <Field label="Reviewer" hint="Decides challenges">
            {pick('reviewer', parents === 1 ? 0 : 1)}
          </Field>
        </div>
        <p className="mute">
          An admin can do both. Whoever does either cannot bet on this. Questions and outcomes cannot be
          changed later.
        </p>
        {me.settings.chores && me.role !== 'admin' && (
          <p>An admin has to approve this before anyone can bet. Your minutes stay with you until then.</p>
        )}
        {judges.length < 2 && !parents && (
          <p>
            {who
              ? `This needs an admin or two other people besides ${who.name}, to post and check the result.`
              : 'Invite at least one more person first.'}
          </p>
        )}
        <Err>{action.error}</Err>
        <div>
          <button className="b" disabled={action.busy}>
            {me.settings.chores && me.role !== 'admin' ? 'Ask for approval' : 'Open bet'}
          </button>
        </div>
      </form>
    </>
  )
}
