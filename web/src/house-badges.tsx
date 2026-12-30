import { useState } from 'react'
import { Medal } from './badges.tsx'
import { api, mins, tint, useAction, useData, when } from './lib.ts'
import { Err, Field, Fold } from './parts.tsx'

/** House, Chores tab: badges the parents make, and who gets them. */
export function HouseBadges({
  badges,
  given,
  reload,
}: {
  badges: any[]
  given: any[]
  reload: () => Promise<void>
}) {
  const { data: everyone } = useData<any[]>('/people')
  const people = everyone?.filter(p => p.plays)
  const action = useAction()
  const giving = useAction()
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [minutes, setMinutes] = useState('0')
  const [badge, setBadge] = useState('')
  const [who, setWho] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  return (
    <Fold
      title="Your own badges"
      hint={badges.length ? String(badges.length) : 'Make one, with bonus minutes'}
    >
      <div className="halves">
        <div>
          <div>
            {badges.map(b => (
              <div className="line flat" key={b.id}>
                <span className="ownbadge">
                  <Medal text="★" color={tint[b.id % tint.length]} got />
                  <span>
                    {b.name}
                    <small>
                      {[b.about, b.minutes ? `+${mins(b.minutes)}` : 'No bonus'].filter(Boolean).join(', ')}
                    </small>
                  </span>
                </span>
                <button
                  className="link"
                  disabled={action.busy}
                  aria-label={`Remove ${b.name}`}
                  onClick={() =>
                    void action.run(async () => {
                      await api(`/admin/badges/${b.id}`, undefined, 'DELETE')
                      await reload()
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <form
            noValidate
            onSubmit={e => {
              e.preventDefault()
              void action.run(async () => {
                const m = Number(minutes || 0)
                if (name.trim().length < 2) throw new Error('Enter a name for the badge.')
                if (!Number.isInteger(m) || m < 0 || m > 600)
                  throw new Error('Bonus minutes must be a whole number from 0 to 600.')
                await api('/admin/badges', { name: name.trim(), about: about.trim(), minutes: m })
                setName('')
                setAbout('')
                setMinutes('0')
                await reload()
              })
            }}
          >
            <div className="two">
              <Field label="New badge">
                <input
                  maxLength={30}
                  value={name}
                  placeholder="Kind Heart"
                  onChange={e => setName(e.target.value)}
                />
              </Field>
              <Field label="Bonus minutes">
                <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
              </Field>
            </div>
            <Field label="What it is for">
              <input
                maxLength={80}
                value={about}
                placeholder="Helped a sister without being asked"
                onChange={e => setAbout(e.target.value)}
              />
            </Field>
            <Err>{action.error}</Err>
            <button className="b alt" disabled={action.busy}>
              Add badge
            </button>
          </form>
        </div>
        <div>
          <form
            onSubmit={e => {
              e.preventDefault()
              setMsg('')
              void giving.run(async () => {
                if (!badge || !who) throw new Error('Choose a badge and a person.')
                await api(`/admin/badges/${badge}/give`, { userId: +who, message: note.trim() })
                setMsg(
                  `${people?.find(p => String(p.id) === who)?.name} got ${badges.find(b => String(b.id) === badge)?.name}.`,
                )
                setWho('')
                setNote('')
                await reload()
              })
            }}
          >
            <h3>Give a badge</h3>
            {badges.length ? (
              <>
                <Field label="Badge">
                  <select value={badge} onChange={e => setBadge(e.target.value)}>
                    <option value="">Choose</option>
                    {badges.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.minutes > 0 && ` (+${b.minutes} min)`}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Who gets it">
                  <select value={who} onChange={e => setWho(e.target.value)}>
                    <option value="">Choose</option>
                    {people?.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Your message" hint="They see it with the badge. You can leave it empty.">
                  <textarea
                    rows={2}
                    maxLength={200}
                    value={note}
                    placeholder="I saw how patient you were today. I'm proud of you!"
                    onChange={e => setNote(e.target.value)}
                  />
                </Field>
                <Err>{giving.error}</Err>
                <button className="b" disabled={giving.busy}>
                  Give badge
                </button>
                <p role="status">{msg}</p>
              </>
            ) : (
              <p>Make a badge first. Bonus minutes go to the child when you give it.</p>
            )}
          </form>
          {given.length > 0 && (
            <details>
              <summary>Given lately ({given.length})</summary>
              <div>
                {given.map(g => (
                  <div className="line flat" key={g.id}>
                    <span>
                      {g.person}: {g.name}
                      {g.message && <small>“{g.message}”</small>}
                      <small>{when(g.created_at)}</small>
                    </span>
                    {g.minutes > 0 && <span className="end">+{mins(g.minutes)}</span>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    </Fold>
  )
}
