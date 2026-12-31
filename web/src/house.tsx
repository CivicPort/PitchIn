import { DeviceUpdates } from './device.tsx'
import { HouseBank } from './house-bank.tsx'
import { HouseBetting } from './house-betting.tsx'
import { HouseChores } from './house-chores.tsx'
import { HousePeople } from './house-people.tsx'
import { useData } from './lib.ts'
import { OpenLoans } from './loan.tsx'
import { Err } from './parts.tsx'
import { LedgerCheck, PlaySwitch } from './settings.tsx'
import { License } from './paused.tsx'
import { Waiting } from './waiting.tsx'

/** The admin page. What needs an answer comes first, then one tab at a time. */
export function House({
  me,
  tab,
  refreshMe,
  one = false,
}: {
  me: any
  tab: string
  refreshMe: () => void
  one?: boolean // just this part, for parents who have it in their own menu
}) {
  const { data, error, reload } = useData('/admin')
  const chores = useData('/admin/chores')
  if (!data || !chores.data) {
    const problem = error || chores.error
    return problem ? <Err>{problem}</Err> : <p>Loading…</p>
  }
  const refresh = async () => {
    await Promise.all([reload(), chores.reload()])
    refreshMe()
  }
  const on = me.settings.chores
  const tabs = [
    ['people', 'People'],
    ...(on || chores.data.jar ? [['chores', 'Chores']] : []),
    ...(on ? [['bank', 'Bank']] : []),
    ['betting', on ? 'Betting' : 'Cash'],
    ['settings', 'Settings'],
  ]
  const open = tabs.some(([key]) => key === tab) ? tab : 'people'
  if (one)
    return (
      <>
        <h1>{tab === 'chores' ? 'Chores and rewards' : tab === 'bank' ? 'Bank' : 'Family'}</h1>
        {tab === 'chores' ? (
          <HouseChores show={on} data={chores.data} reload={refresh} />
        ) : tab === 'bank' ? (
          <>
            <OpenLoans loans={chores.data.loans.filter((l: any) => l.status === 'open')} reload={refresh} />
            <HouseBank me={me} done={refresh} />
          </>
        ) : (
          <>
            <HousePeople me={me} data={data} reload={refresh} />
            <section>
              <h2>Options</h2>
              <div className="cols even">
                {me.license && <License license={me.license} ends={me.trialEnds} />}
                <PlaySwitch me={me} done={() => void refresh()} />
                <LedgerCheck audit={data.audit} reload={reload} />
                <DeviceUpdates />
              </div>
            </section>
          </>
        )}
      </>
    )
  return (
    <>
      <h1>House</h1>
      <Waiting me={me} data={data} chores={chores.data} reload={refresh} />
      <nav className="tabs" aria-label="House">
        {tabs.map(([key, label]) => (
          <a key={key} href={`#/admin/${key}`} aria-current={key === open ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {open === 'people' && <HousePeople me={me} data={data} reload={refresh} />}
      {open === 'chores' && <HouseChores show={on} data={chores.data} reload={refresh} />}
      {open === 'bank' && (
        <>
          <HouseBank me={me} done={refresh} />
          <OpenLoans loans={chores.data.loans.filter((l: any) => l.status === 'open')} reload={refresh} />
        </>
      )}
      {open === 'betting' && <HouseBetting me={me} data={data} reload={refresh} refreshMe={refreshMe} />}
      {open === 'settings' && (
        <div className="cols even">
          <PlaySwitch me={me} done={() => void refresh()} />
          <LedgerCheck audit={data.audit} reload={reload} />
          <DeviceUpdates />
        </div>
      )}
    </>
  )
}
