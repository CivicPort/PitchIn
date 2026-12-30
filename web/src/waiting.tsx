import { api, mins, useAction, usd, when } from './lib.ts'
import { Err } from './parts.tsx'
import { LoanToDecide } from './loan.tsx'
import { RaiseToDecide } from './raise.tsx'

/** Everything in House that needs an admin's OK. It stays above the tabs so nothing is missed. */
export function Waiting({
  me,
  data,
  chores,
  reload,
}: {
  me: any
  data: any
  chores: any
  reload: () => Promise<void>
}) {
  const action = useAction()
  const off = me.settings.chores
  const loans = chores.loans.filter((loan: any) => loan.status === 'waiting')
  return (
    <>
      <Err>{action.error}</Err>
      <Queue
        title="Chores to confirm"
        list="chores"
        items={chores.done}
        yes="Confirm"
        no="Not done"
        reload={reload}
      />
      {chores.raises.length > 0 && (
        <section>
          <h2>Asking for a raise</h2>
          <div className="card">
            {chores.raises.map((raise: any) => (
              <RaiseToDecide key={raise.id} raise={raise} reload={reload} />
            ))}
          </div>
        </section>
      )}
      {loans.length > 0 && (
        <section>
          <h2>Asking for a loan</h2>
          <div className="card">
            {loans.map((loan: any) => (
              <LoanToDecide key={loan.id} loan={loan} me={me.id} reload={reload} />
            ))}
          </div>
        </section>
      )}
      <Queue
        title="Rewards to give"
        list="rewards"
        items={chores.claims}
        yes="Redeemed"
        no="Turn down"
        reload={reload}
      />
      {data.selfBets.length > 0 && (
        <section>
          <h2>Bets to approve</h2>
          <div className="card">
            {data.selfBets.map((bet: any) => (
              <div className="line" key={bet.id}>
                <span>
                  {bet.creator}: <a href={`#/q/${bet.id}`}>{bet.title}</a>{' '}
                  {bet.private && <span className="tag">Private</span>}
                  <small>
                    Could lose up to {mins(bet.max_stake)}. {bet.resolver} decides the result. Open until{' '}
                    {when(bet.closes_at)}
                  </small>
                </span>
                {bet.about_id === me.id ? (
                  <small className="mute">Another admin must approve</small>
                ) : (
                  <span className="btns">
                    {[true, false].map(ok => (
                      <button
                        key={String(ok)}
                        className={ok ? 'b' : 'b alt'}
                        disabled={action.busy}
                        aria-label={`${ok ? 'Approve' : 'Say no'}: ${bet.title}`}
                        onClick={() =>
                          action.run(async () => {
                            await api(`/admin/self-bets/${bet.id}`, { ok })
                            await reload()
                          })
                        }
                      >
                        {ok ? 'Approve' : 'Say no'}
                      </button>
                    ))}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      {!off && data.credits.length > 0 && (
        <section>
          <h2>Waiting for a second admin</h2>
          <div className="card">
            {data.credits.map((x: any) => (
              <div className="line" key={x.id}>
                <span>
                  {usd(x.amount)} for {x.name}
                  <small>Asked by {x.asked_by}</small>
                </span>
                {x.requested_by === me.id ? (
                  <small className="mute">Another admin must approve</small>
                ) : (
                  <button
                    className="b"
                    disabled={action.busy}
                    onClick={() =>
                      action.run(async () => {
                        await api(`/admin/credits/${x.id}/approve`, {})
                        await reload()
                      })
                    }
                  >
                    Approve
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function Queue({
  title,
  list,
  items,
  yes,
  no,
  reload,
}: {
  title: string
  list: string
  items: any[]
  yes: string
  no: string
  reload: () => Promise<void>
}) {
  const action = useAction()
  if (!items.length) return null
  return (
    <section>
      <h2>{title}</h2>
      <Err>{action.error}</Err>
      <div className="card">
        {items.map(x => (
          <div className="line" key={x.id}>
            <span>
              {x.person}: {x.name}
              <small>
                {mins(x.minutes)}, {when(x.created_at)}
              </small>
            </span>
            <span className="btns">
              {(
                [
                  [yes, true],
                  [no, false],
                ] as const
              ).map(([t, ok]) => (
                <button
                  key={t}
                  className={ok ? 'b' : 'b alt'}
                  disabled={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      await api(`/admin/${list}/decide/${x.id}`, { ok })
                      await reload()
                    })
                  }
                >
                  {t}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
