import { day } from './lib.ts'

/** All that anyone in a paused family sees. Only parents are told why. */
export function Paused({ me, logOut }: { me: any; logOut: () => void }) {
  const parent = me.role === 'admin'
  const ended = me.paused.status === 'ended'
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>{!parent ? 'Pitch In is paused' : ended ? 'Your trial has ended' : 'Your family is paused'}</h1>
      <div className="card panel">
        {parent ? (
          <>
            {me.paused.note && <p>{me.paused.note}</p>}
            <p>
              {me.paused.status === 'canceled'
                ? 'Your subscription was canceled.'
                : 'Nobody in your family can use Pitch In right now.'}{' '}
              Everything is kept as you left it, and nothing changes while it is paused.
            </p>
          </>
        ) : (
          <p>Ask a parent. Your minutes and badges are safe.</p>
        )}
      </div>
      <button className="link" onClick={logOut}>
        Log out
      </button>
    </main>
  )
}

/** Tells parents, not kids, in the last week of a trial. */
export function TrialNotice({ ends }: { ends: string | null }) {
  if (!ends || Date.parse(ends) - Date.now() > 7 * 86_400_000) return null
  return (
    <p className="late">
      <b>Your trial ends on {day(ends)}.</b> After that Pitch In is paused for your family. Everything is
      kept.
    </p>
  )
}
