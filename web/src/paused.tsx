/** All that anyone in a paused family sees. Only parents are told why. */
export function Paused({ me, logOut }: { me: any; logOut: () => void }) {
  const parent = me.role === 'admin'
  return (
    <main className="signin">
      <span className="logo">Pitch In</span>
      <h1>{parent ? 'Your family is paused' : 'Pitch In is paused'}</h1>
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
