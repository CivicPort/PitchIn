/** Stays on top while a parent looks at a kid's pages, so nobody mixes the two up. */
export function Looking({ name, stop }: { name: string; stop: () => void }) {
  return (
    <div className="looking" role="status">
      <span>
        <b>You see what {name} sees.</b> Nothing you tap changes anything.
      </span>
      <button className="b alt" onClick={stop}>
        Stop looking
      </button>
    </div>
  )
}
