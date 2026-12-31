import { Fragment, useState } from 'react'
import { AddPerson } from './add-person.tsx'
import { Avatar } from './avatar.tsx'
import { FamilyCode, FamilyLink, ShareLink } from './family.tsx'
import { amt, api, dollars, useAction, useData, usd } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'
import { KidPassword } from './reset.tsx'
import { KidPin, Tablets } from './tablets.tsx'

/** House, People tab: who is here, and the three ways to add someone. */
export function HousePeople({ me, data, reload }: { me: any; data: any; reload: () => Promise<void> }) {
  const off = me.settings.chores // money is off while chores are on
  const action = useAction()
  const [resetting, setResetting] = useState<number>()
  const [adjusting, setAdjusting] = useState<number>()
  const [pinning, setPinning] = useState<number>()
  return (
    <>
      <section>
        <h2>Everyone</h2>
        <Err>{action.error}</Err>
        <div className="card">
          {data.people.map((p: any) => (
            <Fragment key={p.id}>
              <div className="line">
                <Avatar person={p} size={40} />
                <span>
                  {p.name}
                  <small>
                    {p.role === 'admin' ? 'Admin' : 'Member'}
                    {(p.plays || !off) && `, ${off ? amt(p.minutes, true) : usd(p.wallet)} available`}
                  </small>
                  <span className="actions">
                    {off && p.plays && (
                      <button
                        className="link"
                        aria-label={`Change the minutes of ${p.name}`}
                        aria-expanded={adjusting === p.id}
                        onClick={() => {
                          setResetting(undefined)
                          setPinning(undefined)
                          setAdjusting(adjusting === p.id ? undefined : p.id)
                        }}
                      >
                        Change minutes
                      </button>
                    )}
                    {p.role !== 'admin' && (
                      <button
                        className="link"
                        aria-label={`New password for ${p.name}`}
                        aria-expanded={resetting === p.id}
                        onClick={() => {
                          setAdjusting(undefined)
                          setPinning(undefined)
                          setResetting(resetting === p.id ? undefined : p.id)
                        }}
                      >
                        New password
                      </button>
                    )}
                    {p.role !== 'admin' && (
                      <button
                        className="link"
                        aria-label={`Tablet PIN for ${p.name}`}
                        aria-expanded={pinning === p.id}
                        onClick={() => {
                          setAdjusting(undefined)
                          setResetting(undefined)
                          setPinning(pinning === p.id ? undefined : p.id)
                        }}
                      >
                        Tablet PIN
                      </button>
                    )}
                    {p.id !== me.id && p.avatar?.startsWith('photo-') && (
                      <button
                        className="link"
                        disabled={action.busy}
                        onClick={() =>
                          confirm(`Remove the picture of ${p.name}?`) &&
                          void action.run(async () => {
                            await api(`/admin/people/${p.id}/photo`, undefined, 'DELETE')
                            await reload()
                          })
                        }
                      >
                        Remove picture
                      </button>
                    )}
                  </span>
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
              {adjusting === p.id && (
                <Minutes person={p} close={() => setAdjusting(undefined)} done={reload} />
              )}
              {pinning === p.id && <KidPin person={p} close={() => setPinning(undefined)} done={reload} />}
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
        <FamilyLink />
        <Tablets />
      </section>
    </>
  )
}

/** For a birthday, or a mistake to put right. The person sees the change and the reason in their ledger. */
export function Minutes({
  person,
  close,
  done,
}: {
  person: any
  close: () => void
  done: () => Promise<void>
}) {
  const action = useAction()
  const [way, setWay] = useState<'add' | 'take'>('add')
  return (
    <form
      className="ask"
      onSubmit={e => {
        e.preventDefault()
        const { minutes, reason } = Object.fromEntries(new FormData(e.currentTarget))
        void action.run(async () => {
          await api(`/admin/people/${person.id}/minutes`, {
            minutes: way === 'add' ? Number(minutes) : -Number(minutes),
            reason,
          })
          await done()
          close()
        })
      }}
    >
      <Seg
        label={`Change the minutes of ${person.name}`}
        value={way}
        options={[
          ['add', 'Add'],
          ['take', 'Take away'],
        ]}
        onChange={setWay}
      />
      <Field label="Minutes">
        <input name="minutes" type="number" inputMode="numeric" required min={1} max={1000} step={1} />
      </Field>
      <Field label="Reason" hint={`${person.name} sees this in the ledger`}>
        <input
          name="reason"
          required
          minLength={2}
          maxLength={60}
          placeholder={way === 'add' ? 'Birthday' : 'Counted twice'}
          autoComplete="off"
        />
      </Field>
      <Err>{action.error}</Err>
      <div className="btns">
        <button className="b" disabled={action.busy}>
          {way === 'add' ? 'Add minutes' : 'Take away'}
        </button>
        <button type="button" className="b alt" onClick={close}>
          Never mind
        </button>
      </div>
    </form>
  )
}

function Invite({ off }: { off: boolean }) {
  const action = useAction()
  const [credit, setCredit] = useState('100')
  const [code, setCode] = useState('')
  const { data } = useData('/admin/family-code') // only for the family's name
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
      {code && <ShareLink family={data?.family} code={code} />}
    </form>
  )
}
