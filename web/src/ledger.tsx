import { useState } from 'react'
import { amt, num, useData, when, word } from './lib.ts'
import { Orders } from './orders.tsx'
import { Err } from './parts.tsx'

const kinds: Record<string, string> = {
  credit: 'Cash added',
  adjust: 'Minutes changed',
  order: 'Trading',
  cancel: 'Order cancelled',
  close: 'Waiting orders returned',
  payout: 'Payout',
  bet_in: 'Bet',
  bet_out: 'Bet paid out',
  match: 'Added by a parent',
  back_in: 'Backed a bet',
  back_out: 'Backing returned',
  earned: 'Chore done',
  reward: 'Reward',
  refund: 'Reward turned down',
  removed: 'Free minutes removed',
  jar: 'Family jar',
  jar_back: 'Family jar cancelled',
  badge: 'Badge bonus',
  loan_down: 'Down payment on a loan',
  loan_pay: 'Loan paid back',
  bank_in: 'Put in the Bank',
  bank_out: 'Taken out of the Bank',
  bond_in: 'Bond bought',
  bond_out: 'Bond paid back',
  fund_in: 'Put in a fund',
  fund_out: 'Taken out of a fund',
  fund_back: 'Fund order cancelled',
}

export function Ledger({
  over,
  chores,
  refreshMe,
}: {
  over: boolean
  chores: boolean
  refreshMe: () => void
}) {
  const { data, error, reload } = useData('/portfolio')
  if (!data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  const rows = data.positions.flatMap((p: any) =>
    [
      ['Y', p.yes, p.yes_cost, p.chance ?? 50],
      ['N', p.no, p.no_cost, 100 - (p.chance ?? 50)],
    ]
      .filter(x => x[1])
      .map(([s, n, c, v]: any) => ({ p, s, n, c, v: n * v * 1000 })),
  )
  return (
    <>
      {over ? (
        <h1>Ledger</h1>
      ) : (
        <>
          <h1>Ledger</h1>
          {rows.length ? (
            <>
              <div className="card scroll">
                <table>
                  <thead>
                    <tr>
                      <th>You hold</th>
                      <th>Paid</th>
                      <th>Worth now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, s, n, c, v }: any) => (
                      <tr key={p.market_id + s}>
                        <td>
                          <a href={`#/q/${p.question_id}`}>{p.title}</a>
                          <br />
                          {num(n)} {word[s as 'Y']}
                          {p.outcomes > 1 && ` on ${p.name}`}
                        </td>
                        <td className="nw">{amt(c, p.chores)}</td>
                        <td>{amt(v, p.chores)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mute">
                Worth now uses the current chance. What you get when selling can be lower.
              </p>
            </>
          ) : (
            !chores && <p>You hold no shares yet. Pick a bet to make your first call.</p>
          )}
          <Orders
            orders={data.orders}
            after={async () => {
              await reload()
              refreshMe()
            }}
          />
        </>
      )}
      <Lines />
    </>
  )
}

/** Everything in and out, newest first, 20 at a time. */
export function Lines({ path = '/ledger' }: { path?: string }) {
  const [seen, setSeen] = useState<number[]>([]) // the last line of each page before this one
  const before = seen.at(-1)
  const { data, error } = useData(path + (before ? `?before=${before}` : ''))
  if (!data) return error ? <Err>{error}</Err> : <p>Loading…</p>
  if (!data.lines.length && !before) return <p>Nothing has gone in or out yet.</p>
  return (
    <section>
      <h2>In and out</h2>
      <div className="card scroll">
        <table>
          <thead>
            <tr>
              <th>What</th>
              <th>When</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((t: any) => (
              <tr key={`${t.id} ${t.chores}`}>
                <td>
                  {t.kind === 'adjust'
                    ? t.amount > 0
                      ? 'Minutes added'
                      : 'Minutes taken away'
                    : t.chores && t.kind === 'credit'
                      ? 'Minutes added'
                      : kinds[t.kind]}
                  {t.note && (
                    <small className="mute">
                      <br />
                      {t.note}
                      {t.kind === 'adjust' && `, by ${t.by}`}
                    </small>
                  )}
                  {t.title && (
                    <small className="mute">
                      <br />
                      {t.title}
                    </small>
                  )}
                </td>
                <td>{when(t.created_at)}</td>
                <td>
                  {t.amount > 0 ? '+' : ''}
                  {amt(t.amount, t.chores)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Err>{error}</Err>
      {(before || data.more) && (
        <nav className="pages" aria-label="Ledger pages">
          <button className="b alt" disabled={!before} onClick={() => setSeen(seen.slice(0, -1))}>
            Newer
          </button>
          <span className="mute">Page {seen.length + 1}</span>
          <button
            className="b alt"
            disabled={!data.more}
            onClick={() => setSeen([...seen, data.lines.at(-1).id])}
          >
            Older
          </button>
        </nav>
      )}
    </section>
  )
}
