import { Avatar } from './avatar.tsx'
import { zone } from './chores.tsx'
import { moved, Spark } from './kid-charts.tsx'
import { Owes, streak } from './kid.tsx'
import { amt, stateName, useData } from './lib.ts'
import { Err } from './parts.tsx'
import { Waiting } from './waiting.tsx'

/** A parent's first page: what waits for them, then how each kid is doing. Kids are in order of name, never ranked. */
export function ParentHome({ me, refreshMe }: { me: any; refreshMe: () => void }) {
  const house = useData('/admin')
  const chores = useData('/admin/chores')
  const bets = useData('/questions?filter=all')
  const kids = useData<any[]>('/admin/kids?tz=' + zone)
  const error = house.error || chores.error || bets.error || kids.error
  if (!house.data || !chores.data || !bets.data || !kids.data)
    return error ? <Err>{error}</Err> : <p>Loading…</p>
  const refresh = async () => {
    await Promise.all([house.reload(), chores.reload(), bets.reload(), kids.reload()])
    refreshMe()
  }
  const decide = bets.data.questions.filter(
    (q: any) => q.needs && q.state !== 'ASKED' && q.state !== 'POSTED',
  )
  return (
    <>
      <h1 className="hi">
        <Avatar person={me} size={48} />
        Hi {me.name}!
      </h1>
      <Err>{error}</Err>
      <Waiting me={me} data={house.data} chores={chores.data} reload={refresh} />
      {decide.length > 0 && (
        <section>
          <h2>Bets to decide</h2>
          <div className="card">
            {decide.map((q: any) => (
              <a className="line bet" key={q.id} href={`#/q/${q.id}`}>
                <span>
                  {q.title}
                  <small>{stateName(q)}</small>
                </span>
                <b>Decide</b>
              </a>
            ))}
          </div>
        </section>
      )}
      {!me.waiting && <p>Nothing is waiting for you.</p>}
      <section>
        <h2>Your kids</h2>
        {kids.data.length ? (
          <div className="kids">
            {kids.data.map(kid => (
              <a className="card kid" key={kid.id} href={`#/kid/${kid.id}`}>
                <span className="who-is">
                  <Avatar person={kid} size={44} />
                  <strong>{kid.name}</strong>
                </span>
                <span className="figure">{amt(kid.total, true)}</span>
                <span className="mute">{moved(kid.history)}</span>
                <Spark history={kid.history} />
                <span className="mute">{streak(kid.streak)}</span>
                {kid.loan && <Owes loan={kid.loan} />}
              </a>
            ))}
          </div>
        ) : (
          <div className="card panel next">
            <h3>No kids yet</h3>
            <a className="b" href="#/admin/settings">
              Add someone
            </a>
          </div>
        )}
      </section>
    </>
  )
}
