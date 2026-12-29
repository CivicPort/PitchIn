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
            They open this page, choose “New here? Sign up” and enter the code with a name and password.
          </p>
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
