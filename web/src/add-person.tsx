import { useState, type FormEvent } from 'react'
import { api, useAction } from './lib.ts'
import { Err, Field } from './parts.tsx'

/** Lets an admin make an account for someone, so a child does not need a code to join. */
export function AddPerson({ done }: { done: () => Promise<void> }) {
  const action = useAction()
  const [added, setAdded] = useState('')
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    void action.run(async () => {
      setAdded('')
      await api('/admin/people', fields)
      form.reset()
      setAdded(`${fields.name} can log in now.`)
      await done()
    })
  }
  return (
    <details className="card panel gap">
      <summary>Add a person</summary>
      <form onSubmit={submit}>
        <div className="two">
          <Field label="Their name">
            <input name="name" required maxLength={30} autoComplete="off" />
          </Field>
          <Field label="They are">
            <select name="role">
              <option value="member">A member</option>
              <option value="admin">An admin</option>
            </select>
          </Field>
        </div>
        <Field label="Password for them" hint="10 or more characters">
          <input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </Field>
        <p className="mute">
          You will both know this password. To let them pick their own, send an invite or use the family code.
        </p>
        <Err>{action.error}</Err>
        <button className="b" disabled={action.busy}>
          Add person
        </button>
        {added && <p role="status">{added}</p>}
      </form>
    </details>
  )
}
