import { useState } from 'react'
import { HandOut } from './assign.tsx'
import { AdminJar } from './jar.tsx'
import { HouseBadges } from './house-badges.tsx'
import { api, mins, useAction, when } from './lib.ts'
import { Err, Field, Fold } from './parts.tsx'

/** House, Chores tab: who does what, the family jar, and both lists. */
export function HouseChores({
  show,
  data,
  reload,
}: {
  show: boolean
  data: any
  reload: () => Promise<void>
}) {
  return (
    <>
      {show && (
        <HandOut chores={data.chores} free={data.free} todo={data.todo} daily={data.daily} reload={reload} />
      )}
      {(show || data.jar) && <AdminJar jar={data.jar} reload={reload} />}
      {show && (
        <>
          <Editor
            list="chores"
            title="Chore list"
            field="New chore"
            items={data.chores}
            max={240}
            start="15"
            reload={reload}
          />
          <Editor
            list="rewards"
            title="Reward list"
            field="New reward"
            items={data.rewards}
            max={600}
            start="30"
            reload={reload}
          />
        </>
      )}
      {show && <HouseBadges badges={data.badges} given={data.badgesGiven} reload={reload} />}
      {show && data.redeemed.length > 0 && (
        <Fold title="Redeemed lately" hint={String(data.redeemed.length)}>
          {data.redeemed.map((x: any) => (
            <div className="line flat" key={x.id}>
              <span>
                {x.person}: {x.name}
                <small>{when(x.created_at)}</small>
              </span>
              <span className="end">
                {mins(x.minutes)}
                {x.automatic && <small>Automatic</small>}
              </span>
            </div>
          ))}
        </Fold>
      )}
    </>
  )
}

function Editor({
  list,
  title,
  field,
  items,
  max,
  start,
  reload,
}: {
  list: string
  title: string
  field: string
  items: any[]
  max: number
  start: string
  reload: () => Promise<void>
}) {
  const action = useAction()
  const [name, setName] = useState('')
  const [minutes, setMinutes] = useState(start)
  return (
    <Fold title={title} hint={String(items.length)}>
      {list === 'rewards' && items.length > 0 && (
        <p className="mute">Automatic rewards are redeemed right away. For the others, you tap Redeemed.</p>
      )}
      <div>
        {items.map(c => (
          <div className="line flat" key={c.id}>
            <span>
              {c.name}
              <small>
                {mins(c.list_price ?? c.minutes)}
                {c.list_price < c.minutes && `, now ${c.minutes} with rising prices`}
              </small>
            </span>
            {list === 'chores' && (
              <select
                className="perday"
                value={c.per_day}
                disabled={action.busy}
                aria-label={`How often ${c.name} counts for each person`}
                onChange={e => {
                  const times = Number(e.target.value)
                  void action.run(async () => {
                    await api(`/admin/chores/${c.id}/per-day`, { times }, 'PUT')
                    await reload()
                  })
                }}
              >
                {Array.from({ length: 10 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i ? `${i + 1} a day` : 'Once a day'}
                  </option>
                ))}
              </select>
            )}
            {list === 'rewards' && (
              <label className="auto">
                <input
                  type="checkbox"
                  checked={c.automatic}
                  disabled={action.busy}
                  aria-label={`Redeem ${c.name} automatically`}
                  onChange={e => {
                    const on = e.target.checked
                    void action.run(async () => {
                      await api(`/admin/rewards/${c.id}/automatic`, { on }, 'PUT')
                      await reload()
                    })
                  }}
                />
                Automatic
              </label>
            )}
            <button
              className="link"
              disabled={action.busy}
              aria-label={`Remove ${c.name}`}
              onClick={() =>
                action.run(async () => {
                  await api(`/admin/${list}/${c.id}`, undefined, 'DELETE')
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
            const m = Number(minutes)
            if (name.trim().length < 2) throw new Error('Enter a name.')
            if (!Number.isInteger(m) || m < 1 || m > max)
              throw new Error(`Minutes must be a whole number from 1 to ${max}.`)
            await api(`/admin/${list}`, { name: name.trim(), minutes: m })
            setName('')
            await reload()
          })
        }}
      >
        <div className="two">
          <Field label={field}>
            <input maxLength={60} value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Minutes">
            <input inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
          </Field>
        </div>
        <Err>{action.error}</Err>
        <button className="b alt" disabled={action.busy}>
          Add
        </button>
      </form>
    </Fold>
  )
}
