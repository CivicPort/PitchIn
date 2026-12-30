import { amt, api, useAction } from './lib.ts'
import { Confetti, Err } from './parts.tsx'

/** Good news on any page, until they answer it: a parent put minutes behind a bet they make on themselves. */
export function Cheers({ cheers, done }: { cheers: any[]; done: () => void }) {
  const action = useAction()
  if (!cheers.length) return null
  const seen = () =>
    void action.run(async () => {
      await Promise.all(
        cheers.map(({ question, parent, amount }) => api('/cheers/seen', { question, parent, amount })),
      )
      done()
    })
  const [first] = cheers
  return (
    <>
      <Confetti key={cheers.map(c => `${c.question}-${c.parent}-${c.amount}`).join()} />
      <section className="card panel cheer" role="status">
        <h2>
          <span aria-hidden="true">💪</span>{' '}
          {cheers.length > 1 ? 'You have fans!' : `${first.name} believes in you!`}
        </h2>
        {cheers.map(c => (
          <p key={`${c.question}-${c.parent}`}>
            {c.name} added <b>{amt(c.added, true)}</b> to “{c.title}”.{' '}
            {c.bet ? 'Do it and you get them.' : 'Bet on yourself and do it to get them.'}
          </p>
        ))}
        <Err>{action.error}</Err>
        <div className="cheer-acts">
          <button className="b" disabled={action.busy} onClick={seen}>
            Thanks!
          </button>
          <a className="b alt" href={`#/q/${first.question}`} onClick={seen}>
            See the bet
          </a>
        </div>
      </section>
    </>
  )
}
