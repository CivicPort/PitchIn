import { useState } from 'react'
import { api, useAction, useData } from './lib.ts'
import { Err, Switch } from './parts.tsx'

export function FamilyCode() {
  const { data, error, reload } = useData('/admin/family-code')
  const action = useAction()
  if (!data) return error ? <Err>{error}</Err> : null
  const set = (on: boolean) =>
    void action.run(async () => {
      await api('/admin/family-code', { on }, 'PUT')
      await reload()
    })
  return (
    <div className="card panel">
      <Switch
        label="Family code"
        on={!!data.code}
        disabled={action.busy}
        hint={
          data.code
            ? 'On. Anyone with the code can sign up as a member.'
            : 'Off. People need their own invite.'
        }
        onChange={set}
      />
      {data.code && (
        <>
          <p className="code">{data.code}</p>
          <p className="mute">
            They open {data.family ? 'this link' : 'this page'}, choose “New here? Sign up” and enter the code
            with a name and password.
          </p>
          <ShareLink family={data.family} code={data.code} />
          <div>
            <button
              className="b alt"
              disabled={action.busy}
              onClick={() => {
                if (
                  confirm(
                    'Make a new code? The old one stops working. People who already joined are not affected.',
                  )
                )
                  set(true)
              }}
            >
              New code
            </button>
          </div>
        </>
      )}
      <Err>{action.error}</Err>
    </div>
  )
}

/** For a phone or computer someone will log in on, whether or not they are new. */
export function FamilyLink() {
  const { data } = useData('/admin/family-code')
  if (!data?.family) return null // there is only one family here
  return (
    <div className="card panel apart">
      <h2>Your family's link</h2>
      <p>Open it on each person's phone or computer, and nobody has to type the family name.</p>
      <ShareLink family={data.family} />
      <p className="mute">It lets nobody in by itself. They still need their own password.</p>
    </div>
  )
}

/** Opens the sign-in page with the family already filled in. With a code, both are copied, ready to send. */
export function ShareLink({ family, code }: { family?: string; code?: string }) {
  const [copied, setCopied] = useState('')
  const action = useAction()
  if (!family) return null // there is only one family here
  const link = `${location.origin}/?family=${family}`
  const text = code ? `Join our family on Pitch In: ${link}\nChoose "New here? Sign up". Code: ${code}` : link
  return (
    <div className="share">
      <b>{link}</b>
      {/* Browsers only allow copying on a secure page, which a home address may not be. */}
      {navigator.clipboard && (
        <button
          type="button"
          className="b alt"
          onClick={() =>
            void action.run(async () => {
              await navigator.clipboard.writeText(text)
              setCopied(text)
            })
          }
        >
          {copied === text ? 'Copied' : code ? 'Copy link and code' : 'Copy link'}
        </button>
      )}
      <Err>{action.error}</Err>
    </div>
  )
}
