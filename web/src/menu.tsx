import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRoute } from './lib.ts'

/** The pages at the top. On a phone they are behind a menu button, which carries the count that would be hidden. */
export function Menu({
  count = 0,
  logOut,
  settings,
  leave = 'Log out',
  children,
}: {
  count?: number
  logOut?: () => void // not there on a family tablet, which has its own button
  settings?: string // the address of the person's own page, if they have one
  leave?: string // what the last button says
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const nav = useRef<HTMLElement>(null)
  const route = useRoute()
  useEffect(() => setOpen(false), [route])
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const press = (e: PointerEvent) => {
      const at = e.target as Node
      if (!button.current?.contains(at) && !nav.current?.contains(at)) setOpen(false)
    }
    addEventListener('keydown', key)
    addEventListener('pointerdown', press)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('pointerdown', press)
    }
  }, [open])
  return (
    <>
      <button
        ref={button}
        type="button"
        className="burger"
        aria-expanded={open}
        aria-controls="pages"
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path d={open ? 'M5 5l14 14M19 5L5 19' : 'M3 6h18M3 12h18M3 18h18'} />
        </svg>
        <span className="sr">Menu</span>
        {count > 0 && !open && (
          <span className="count">
            {count}
            <span className="sr"> to do</span>
          </span>
        )}
      </button>
      {/* A press on the page someone is already on changes no route, so it closes the menu itself. */}
      <nav
        ref={nav}
        id="pages"
        aria-label="Pages"
        className={open ? 'menu open' : 'menu'}
        onClick={e => (e.target as Element).closest('a') && setOpen(false)}
      >
        {children}
        {settings && (
          <a className="own" href={`#${settings}`} aria-current={route === settings ? 'page' : undefined}>
            Your settings
          </a>
        )}
        {logOut && (
          <button type="button" className="logout" onClick={logOut}>
            {leave}
          </button>
        )}
      </nav>
      {logOut && (
        <button type="button" className="link logout" onClick={logOut}>
          {leave}
        </button>
      )}
    </>
  )
}
