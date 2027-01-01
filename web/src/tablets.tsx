import { useState } from 'react'
import { api, day, useAction, useData } from './lib.ts'
import { Err, Field, Seg } from './parts.tsx'

/** Family: the tablets everyone shares, and turning this device into one. */
export function Tablets() {
  const { data, error, reload } = useData<any[]>('/admin/tablets')
  const action = useAction()
  if (!data) return error ? <Err>{error}</Err> : null
  const here = data.some(t => t.here)
  return (
    <div className="card panel apart">
      <h2>Family tablets</h2>
      <p>
        A tablet in the kitchen, for everyone. It shows each person's face. They tap their own and use Pitch
        In as themselves, and it goes back to the faces after 2 minutes without a touch. You can have as many
        as you like, and each person's PIN works on all of them.
      </p>
      {data.length > 0 && (
        <div>
          {data.map(t => (
            <div className="line flat" key={t.id}>
              <span className="long">
                {t.name}
                {t.here && ' (this one)'}
                <small>{t.used_at ? `Last used ${day(t.used_at)}` : 'Not used yet'}</small>
              </span>
              <button
                className="b bad"
                aria-label={`Remove ${t.name}`}
                disabled={action.busy}
                onClick={() =>
                  confirm(
                    `Remove ${t.name}? Whoever is using it is logged out, and it stops showing your family.`,
                  ) &&
                  void action.run(async () => {
                    await api(`/admin/tablets/${t.id}`, undefined, 'DELETE')
                    await reload()
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {here ? (
        <p className="mute">
          To add another one, log in as a parent on that tablet and open this page there.
        </p>
      ) : (
        <details>
          <summary>Use this device as a family tablet</summary>
          <form
            onSubmit={e => {
              e.preventDefault()
              const { name } = Object.fromEntries(new FormData(e.currentTarget))
              void action.run(async () => {
                await api('/admin/tablets', { name })
                location.hash = ''
                dispatchEvent(new Event('signed-out')) // now it shows the faces
              })
            }}
          >
            <p>
              Do this on the tablet itself. You are logged out here, and need your password to get back in.
              Kids type their password the first time, and then pick a PIN. You can also choose one next to
              their name.
            </p>
            <Field label="Name of the tablet">
              <input
                name="name"
                required
                maxLength={30}
                defaultValue={data.length ? '' : 'Kitchen tablet'}
                placeholder="Playroom tablet"
                autoComplete="off"
              />
            </Field>
            <button className="b" disabled={action.busy}>
              Start using it
            </button>
          </form>
        </details>
      )}
      <Err>{action.error}</Err>
    </div>
  )
}

type Way = 'pin' | 'tap' | 'password'
/** Next to a kid's name: how they open their pages on a family tablet. */
export function KidPin({
  person,
  close,
  done,
}: {
  person: any
  close: () => void
  done: () => Promise<void>
}) {
  const action = useAction()
  const [way, setWay] = useState<Way>(person.tablet_way === 'new' ? 'pin' : person.tablet_way)
  return (
    <form
      className="ask"
      onSubmit={e => {
        e.preventDefault()
        const { pin } = Object.fromEntries(new FormData(e.currentTarget))
        void action.run(async () => {
          await api(`/admin/people/${person.id}/tablet`, way === 'pin' ? { way, pin } : { way }, 'PUT')
          await done()
          close()
        })
      }}
    >
      <Seg<Way>
        label={`How ${person.name} gets in on a family tablet`}
        value={way}
        options={[
          ['pin', 'PIN'],
          ['tap', 'Just tap'],
          ['password', 'Password'],
        ]}
        onChange={setWay}
      />
      {way === 'pin' ? (
        <Field
          label={person.tablet_way === 'pin' ? `New PIN for ${person.name}` : `PIN for ${person.name}`}
          hint="4 numbers a brother or sister would not guess. It only works on a family tablet."
        >
          <input
            name="pin"
            required
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            title="4 numbers"
            autoComplete="off"
          />
        </Field>
      ) : (
        <p>
          {way === 'tap'
            ? `Anyone holding the tablet can open ${person.name}'s pages and spend their minutes. Best only for a child too young for a PIN.`
            : `${person.name} types the same password as on other devices.`}
        </p>
      )}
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
