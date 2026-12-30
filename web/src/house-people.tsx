import { Fragment, useState } from 'react'
import { AddPerson } from './add-person.tsx'
import { FamilyCode } from './family.tsx'
import { amt, api, dollars, useAction, usd } from './lib.ts'
import { Err, Field } from './parts.tsx'
import { KidPassword } from './reset.tsx'

/** House, People tab: who is here, and the three ways to add someone. */
export function HousePeople({ me, data, reload }: { me: any; data: any; reload: () => Promise<void> }) {
  const off = me.settings.chores // money is off while chores are on
  const action = useAction()
  const [resetting, setResetting] = useState<number>()
  return (
    <>
      <section>
        <h2>Everyone</h2>
        <Err>{action.error}</Err>
        <div className="card">
          {data.people.map((p: any) => (
            <Fragment key={p.id}>
              <div className="line">
                <span>
                  {p.name}
                  <small>
                    {p.role === 'admin' ? 'Admin' : 'Member'}, {off ? amt(p.minutes, true) : usd(p.wallet)}{' '}
                    available
                  </small>
                  {p.role !== 'admin' && (
                    <button
                      className="link"
                      aria-label={`New password for ${p.name}`}
                      aria-expanded={resetting === p.id}
                      onClick={() => setResetting(resetting === p.id ? undefined : p.id)}
                    >
                      New password
                    </button>
                  )}
                </span>
                {p.id !== me.id && (
                  <button
                    className="b alt"
                    disabled={action.busy}
                    onClick={() => {
                      const role = p.role === 'admin' ? 'member' : 'admin'
                      if (
                        confirm(
                          role === 'admin'
                            ? `Make ${p.name} an admin? They can invite people, create cash and confirm chores.`
                            : `Remove ${p.name} as an admin?`,
                        )
                      )
                        void action.run(async () => {
                          await api(`/admin/people/${p.id}/role`, { role })
                          await reload()
                        })
                    }}
                  >
                    {p.role === 'admin' ? 'Remove admin' : 'Make admin'}
                  </button>
                )}
              </div>
              {resetting === p.id && <KidPassword person={p} close={() => setResetting(undefined)} />}
            </Fragment>
          ))}
        </div>
      </section>
      <section>
        <h2>Add someone</h2>
        <AddPerson done={reload} />
        <div className="cols even">
          <FamilyCode />
          <Invite off={off} />
        </div>
      </section>
    </>
  )
}

function Invite({ off }: { off: boolean }) {
  const action = useAction()
  const [credit, setCredit] = useState('100')
  const [code, setCode] = useState('')
  return (
    <form
      className="card panel"
      onSubmit={e => {
        e.preventDefault()
        void action.run(async () => {
          setCode((await api('/admin/invites', { credit: off ? 0 : dollars(credit) })).code)
        })
      }}
    >
      <h2>Invite one person</h2>
      {off ? (
        <p>They start with 0 minutes and earn more by doing chores.</p>
      ) : (
        <Field label="Starting cash ($)">
          <input inputMode="decimal" value={credit} onChange={e => setCredit(e.target.value)} />
        </Field>
      )}
      <button className="b" disabled={action.busy}>
        Create invite
      </button>
      <Err>{action.error}</Err>
      {code && (
        <p role="status">
          Invite code: <code>{code}</code>
          <br />
          <small className="mute">Shown once. Works for one person, for 7 days.</small>
        </p>
      )}
    </form>
  )
}
