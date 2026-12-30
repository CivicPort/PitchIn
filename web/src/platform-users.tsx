import { useState } from 'react'
import { api, useAction, useData } from './lib.ts'
import { Err } from './parts.tsx'

const date = (d: string) =>
  new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The super admin's list of parents. Kids are not in it, and not counted. */
export function Users({ mail }: { mail: boolean }) {
  const { data, error, reload } = useData('/platform/users')
  const [find, setFind] = useState('')
  const action = useAction()
  const [sent, setSent] = useState('')
  if (!data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const shown = data.users.filter((u: any) =>
    `${u.name} ${u.family} ${u.email ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()),
  )
  return (
    <>
      <h1>Users</h1>
      <p className="mute">
        {count(data.users.length, 'parent', 'parents')}. Kids are never shown here. Anyone a family made an
        admin is listed as a parent.
      </p>
      <input
        type="search"
        className="find"
        placeholder="Search by name, family or email"
        aria-label="Search users"
        value={find}
        onChange={e => setFind(e.target.value)}
      />
      <Err>{action.error}</Err>
      {sent && <p role="status">A password link is on its way to {sent}.</p>}
      <div className="card">
        {shown.map((u: any) => (
          <div className="line" key={`${u.family_id} ${u.id}`}>
            <span>
              {u.name}
              <small>
                {u.email && (
                  <>
                    {u.email}
                    <br />
                  </>
                )}
                {u.family}, joined {date(u.created_at)}
                <br />
                {u.devices ? `Signed in on ${count(u.devices, 'device', 'devices')}` : 'Not signed in now'}
              </small>
              {mail && (
                <button
                  className="link"
                  disabled={action.busy}
                  aria-label={`Send a password link to ${u.name} of ${u.family}`}
                  onClick={() => {
                    if (
                      confirm(
                        `Email a link to ${u.email ?? u.family}, so ${u.name} can choose a new password?`,
                      )
                    )
                      void action.run(async () => {
                        setSent('')
                        await api(`/platform/families/${u.family_id}/users/${u.id}/reset`, {})
                        setSent(u.email ?? `the email address of ${u.family}`)
                      })
                  }}
                >
                  Reset password
                </button>
              )}
            </span>
            {u.devices > 0 && (
              <button
                className="b alt"
                disabled={action.busy}
                aria-label={`Sign out ${u.name} of ${u.family}`}
                onClick={() => {
                  if (confirm(`Sign ${u.name} out on every device? Their password still works.`))
                    void action.run(async () => {
                      await api(`/platform/families/${u.family_id}/users/${u.id}/sign-out`, {})
                      await reload()
                    })
                }}
              >
                Sign out
              </button>
            )}
          </div>
        ))}
        {!shown.length && <p className="padded">{find ? 'Nobody matches.' : 'There are no parents yet.'}</p>}
      </div>
    </>
  )
}
