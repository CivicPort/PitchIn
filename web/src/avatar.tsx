import { tint } from './lib.ts'

type Person = { id: number; name: string; avatar?: string | null }
/** Someone's picture, avatar or first letter. Their name is always next to it, so it is not read out. */
export function Avatar({ person, size = 36 }: { person: Person; size?: number }) {
  const { id, name, avatar } = person
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * (avatar ? 0.62 : 0.5),
        background: avatar ? undefined : tint[id % tint.length],
      }}
    >
      {avatar?.startsWith('photo-') ? (
        <img src={`/api/people/${id}/photo/${avatar}`} alt="" />
      ) : (
        avatar || name[0]
      )}
    </span>
  )
}
