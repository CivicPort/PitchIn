import { day } from './lib.ts'

/** Who to write to, for parents only. */
const Write = ({ to }: { to: string }) => <a href={`mailto:${to}?subject=Pitch%20In`}>{to}</a>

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
            {me.paused.contact && (
              <p>
                {ended ? 'To keep using all of Pitch In, write to ' : 'Questions? Write to '}
                <Write to={me.paused.contact} />.
              </p>
            )}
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
export function TrialNotice({ ends, contact }: { ends: string | null; contact?: string | null }) {
  if (!ends || Date.parse(ends) - Date.now() > 7 * 86_400_000) return null
  return (
    <p className="late">
      <b>Your trial ends on {day(ends)}.</b> After that Pitch In is paused for your family. Everything is
      kept.
      {contact && (
        <>
          {' '}
          To keep using all of it, write to <Write to={contact} />.
        </>
      )}
    </p>
  )
}

const LICENSE: Record<string, string> = {
  trial: 'You are trying Pitch In.',
  active: 'Your family has the full version.',
  overdue: 'Your last payment is late. Nothing has stopped.',
}
/** The family's trial or subscription. Only parents have this page. */
export function License({ license, ends }: { license: any; ends: string | null }) {
  return (
    <div className="card panel">
      <h2>Your plan</h2>
      <p>
        {LICENSE[license.status]}
        {ends && ` The trial ends on ${day(ends)}.`}
      </p>
      {license.contact && (
        <p>
          {license.status === 'trial' ? 'To keep using all of it, write to ' : 'Questions? Write to '}
          <Write to={license.contact} />.
        </p>
      )}
    </div>
  )
}
