import { BADGES, earned, howTo, nextBadge, type Badge, type Streak } from './badge-list.ts'
import { mins, tint } from './lib.ts'
import { Fold } from './parts.tsx'

/** A medal on a ribbon once it is earned, and an empty outline until then. */
export function Medal({ text, color, got }: { text: string | number; color: string; got: boolean }) {
  const edge = got ? '#0e3140' : '#7f979d'
  const dashes = got ? undefined : '5 5'
  return (
    <svg className="medal" viewBox="0 0 64 80" aria-hidden="true">
      <path
        d="M18 44 12 78l11-7 9 7 9-7 11 7-6-34z"
        fill={got ? color : 'none'}
        stroke={edge}
        strokeWidth="2.5"
        strokeDasharray={dashes}
      />
      <circle
        cx="32"
        cy="30"
        r="27"
        fill={got ? '#ffd04a' : '#fff'}
        stroke={edge}
        strokeWidth="2.5"
        strokeDasharray={dashes}
      />
      {got && <circle cx="32" cy="30" r="20.5" fill="#fff" stroke="#0e3140" strokeWidth="1.5" />}
      <text
        x="32"
        y="36.5"
        textAnchor="middle"
        fontSize="18"
        fontWeight="800"
        fill={got ? '#0e3140' : '#47646e'}
      >
        {text}
      </text>
    </svg>
  )
}
/** Badges parents made and gave. The same one given more than once is shown once, with how often. The newest messages go below. */
function FromParents({ given }: { given: any[] }) {
  const kinds = [...new Map(given.map(b => [b.badge_id, b])).keys()].map(id =>
    given.filter(b => b.badge_id === id),
  )
  const notes = given.filter(b => b.message)
  return (
    <>
      <ul className="badges">
        {kinds.map(([b, ...more]) => (
          <li key={b.badge_id} className="got">
            <span className="medalbox">
              <Medal text="★" color={tint[b.badge_id % tint.length]} got />
              {more.length > 0 && (
                <b className="times" aria-hidden="true">
                  {more.length + 1}
                </b>
              )}
            </span>
            <span>
              {b.name}
              {more.length > 0 && <span className="sr">, {more.length + 1} times</span>}
              <small>
                {b.about}
                {b.minutes > 0 && `${b.about ? ', ' : ''}+${mins(b.minutes)}`}
              </small>
            </span>
          </li>
        ))}
      </ul>
      {notes.length > 0 && (
        <div className="notes">
          {notes.slice(0, 5).map(b => (
            <blockquote key={b.id}>
              “{b.message}”
              <small>
                {b.giver}, for {b.name}
              </small>
            </blockquote>
          ))}
        </div>
      )}
    </>
  )
}
function Shelf({ badges, have }: { badges: Badge[]; have: Badge[] }) {
  return (
    <ul className="badges">
      {badges.map(badge => {
        const got = have.includes(badge)
        return (
          <li key={badge.name} className={got ? 'got' : ''}>
            <Medal text={badge.goal} color={tint[BADGES.indexOf(badge) % tint.length]} got={got} />
            <span>
              {badge.name}
              <small>{howTo(badge)}</small>
            </span>
            <span className="sr">{got ? ', earned' : ', not earned yet'}</span>
          </li>
        )
      })}
    </ul>
  )
}
function Next({ s }: { s: Streak }) {
  const next = nextBadge(s)
  if (!next) return <p>You earned every badge!</p>
  return (
    <div className="nextbadge">
      <p>
        Next badge: <b>{next.badge.name}</b>, {next.left}
      </p>
      <progress max={next.badge.goal} value={next.done} aria-label={`On the way to ${next.badge.name}`} />
    </div>
  )
}

/** Chores page: the streak, what comes next, and every badge there is. */
export function Streaks({ s, given }: { s: Streak; given: any[] }) {
  const count = earned(s).length + given.length
  const days = s.now ? `${s.now} day${s.now === 1 ? '' : 's'} in a row` : ''
  const have = count ? `${count} badge${count === 1 ? '' : 's'}` : ''
  return (
    <Fold title="Streak and badges" hint={[days, have].filter(Boolean).join(', ') || 'Earn your first one'}>
      <p className="mute">
        {s.now
          ? s.today
            ? 'You did a chore today. Come back tomorrow to keep it going.'
            : 'Do a chore today to keep it going.'
          : 'Do a chore on two days in a row to start a streak.'}
        {s.best > s.now ? ` Your best is ${s.best}.` : ''} Days count once an admin confirms the chore.
      </p>
      <Next s={s} />
      {given.length > 0 && (
        <>
          <h3>From your parents</h3>
          <FromParents given={given} />
          <h3>From your chores</h3>
        </>
      )}
      <Shelf badges={BADGES} have={earned(s)} />
    </Fold>
  )
}

/** Home: only the badges they have, and the next one. */
export function MyBadges({ s, given }: { s: Streak; given: any[] }) {
  const have = earned(s)
  return (
    <section className="card panel mybadges">
      <h2>Your badges</h2>
      {given.length > 0 && <FromParents given={given} />}
      {have.length > 0 && <Shelf badges={have} have={have} />}
      <Next s={s} />
    </section>
  )
}
