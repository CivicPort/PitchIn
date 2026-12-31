import { useEffect, useRef } from 'react'
import { api, day, useAction, useData, when } from './lib.ts'
import { Err, Switch } from './parts.tsx'

const results: Record<string, string> = {
  updated: 'The last update went well.',
  offline: 'It could not reach the internet last time. It tries again tonight.',
  refused: 'The last download did not pass the safety check, so it was not installed.',
  undone: 'The newest version did not work here, so it went back to this one. Nothing was lost.',
  full: 'There is not enough free space to update.',
  failed: 'The last update could not be installed. Nothing was changed.',
}

/** Settings, only on a device such as a Raspberry Pi: which version it has, and how it gets new ones. */
export function DeviceUpdates() {
  const { data, reload } = useData('/admin/device')
  const action = useAction()
  const first = useRef(0)
  const working = Boolean(data?.asked || data?.result === 'working')
  const version = data?.version
  useEffect(() => {
    // A new version brings new pages, so load them.
    if (version && first.current && version !== first.current) location.reload()
    if (version) first.current = version
  }, [version])
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => void reload(), 4000)
    return () => clearInterval(timer)
  }, [working, reload])
  if (!data) return null
  const set = (what: object) =>
    action.run(async () => {
      await api('/admin/device', what, 'PUT')
      await reload()
    })
  return (
    <div className="card panel">
      <h2>Updates for this device</h2>
      <p>
        Version {data.version}
        {data.released && `, from ${day(`${data.released}T12:00`)}`}.
        {data.newest > data.version && !working && ` Version ${data.newest} is ready.`}
      </p>
      <p className="mute" role="status">
        {working
          ? 'Updating if there is something new. Pitch In may pause for a few minutes.'
          : `${results[data.result] ?? ''}${data.checked ? ` Last checked ${when(data.checked)}.` : ''}`}
      </p>
      <Switch
        label="Update by itself"
        hint={
          data.automatic
            ? 'On. It updates at night, after a backup.'
            : 'Off. Press Update now to get new versions.'
        }
        on={data.automatic}
        disabled={action.busy}
        onChange={automatic => void set({ automatic })}
      />
      <Switch
        label="Get early versions"
        hint={
          data.beta
            ? 'On. New versions come here first and may have mistakes.'
            : 'Off. You get versions that were tried out first.'
        }
        on={data.beta}
        disabled={action.busy}
        onChange={beta => void set({ beta })}
      />
      <Err>{action.error}</Err>
      <button className="b alt" disabled={action.busy || working} onClick={() => void set({ now: true })}>
        {working ? 'Updating…' : 'Update now'}
      </button>
    </div>
  )
}
