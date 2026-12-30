import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bank } from './bank.tsx'
import { Home } from './home.tsx'
import { House } from './house.tsx'
import { Cheers } from './cheer.tsx'
import { Chores } from './chores.tsx'
import { amt, api, lookAt, usd, useRoute } from './lib.ts'
import { Ledger } from './ledger.tsx'
import { Kid } from './kid.tsx'
import { Looking } from './look.tsx'
import { Limits } from './limits.tsx'
import { MarketPage } from './market.tsx'
import { Markets } from './markets.tsx'
import { Menu } from './menu.tsx'
import { NewMarket } from './new-market.tsx'
import { Err } from './parts.tsx'
import { ParentHome } from './parent-home.tsx'
import { BettingSwitch } from './settings.tsx'
import { Paused, TrialNotice } from './paused.tsx'
import { Account } from './account.tsx'
import { Avatar } from './avatar.tsx'
import { NewPassword } from './reset.tsx'
import { Results } from './results.tsx'
import { SignIn } from './signin.tsx'
import './style.css'

/** The family and code in a link for choosing a new password. */
const resetLink = (route: string) => route.match(/^\/reset\/([a-z0-9-]+)\/([\w-]+)$/)

/** Where a parent ends up. Pages about someone's own minutes are only for those who play. */
function parentPage(page: string, plays: boolean) {
  if (page === '/admin' || page === '/admin/people') return '/admin/settings'
  if (page === '/admin/betting') return '/bets'
  if (plays) return page
  const running: Record<string, string> = { '/chores': '/admin/chores', '/bank': '/admin/bank' }
  return running[page] ?? (['/mine', '/ledger', '/limits'].includes(page) ? '/' : page)
}

function App() {
  const [me, setMe] = useState<any>()
  const route = useRoute()
  const [link, setLink] = useState(() => resetLink(route))
  useEffect(() => {
    const opened = resetLink(route) // in a tab where Pitch In was already open
    if (opened) setLink(opened)
  }, [route])
  const [kid, setKid] = useState<any>() // whose pages a parent is looking at
  const asks = useRef(0)
  const refreshMe = () => {
    const ask = ++asks.current // only the newest answer counts, so it is never someone else's
    api('/me')
      .then(d => ask === asks.current && setMe(d))
      .catch(e => {
        if (ask !== asks.current) return
        if (e.status === 401) setMe(null)
        else setMe((m: any) => m ?? { failed: e.message })
      })
  }
  useEffect(() => {
    refreshMe()
    const out = () => {
      lookAt(null)
      setKid(undefined)
      setMe(null)
    }
    addEventListener('signed-out', out)
    return () => removeEventListener('signed-out', out)
  }, [])
  useEffect(() => {
    if (!me?.id) return
    const stream = new EventSource('/api/stream')
    let timer: ReturnType<typeof setTimeout> | undefined
    stream.onmessage = e => {
      dispatchEvent(new CustomEvent('changed', { detail: e.data }))
      timer ??= setTimeout(() => {
        timer = undefined
        refreshMe()
      }, 1000)
    }
    return () => {
      stream.close()
      clearTimeout(timer)
    }
  }, [me?.id])
  /** Shows a kid's pages, or the parent's own again. */
  const look = (who: any) => {
    lookAt(who?.id ?? null)
    setKid(who)
    setMe(undefined)
    location.hash = who ? '/' : `/kid/${kid.id}`
    refreshMe()
  }
  if (link)
    return (
      <NewPassword
        family={link[1]}
        code={link[2]}
        done={() => {
          setLink(null)
          location.hash = '/'
          refreshMe()
        }}
      />
    )
  if (me === undefined)
    return (
      <main>
        <p>Loading…</p>
      </main>
    )
  if (me?.failed)
    return (
      <main>
        <Err>{me.failed}</Err>
        <button className="b" onClick={kid ? () => look(undefined) : refreshMe}>
          {kid ? 'Stop looking' : 'Try again'}
        </button>
      </main>
    )
  if (!me) return <SignIn done={refreshMe} />
  const logOut = () =>
    void api('/logout', {})
      .then(() => {
        location.hash = ''
        setMe(null)
      })
      .catch(refreshMe)
  if (me.paused) return <Paused me={me} logOut={logOut} />
  const marketRoute = route.match(/^\/q\/(\d+)$/)
  const kidRoute = route.match(/^\/kid\/(\d+)$/)
  const over = !me.settings.betting && !me.settings.unsettled // betting is off and every market is settled
  const home = me.settings.chores // playing for minutes starts on Home, and playing for cash on the markets
  const parent = home && me.role === 'admin' // parents get pages for running things, and their own only if they play
  const asked = route === '/' && !home ? '/bets' : route === '/portfolio' ? '/ledger' : route // its old address
  const wanted = asked === '/bank' && !me.settings.bank ? '/chores' : asked
  const open = over && ['/bets', '/new', '/limits'].includes(wanted) ? (home ? '/' : '/chores') : wanted
  const page = parent ? parentPage(wanted === '/bets' ? wanted : open, me.plays) : open
  const betTabs = [
    ...(me.settings.betting ? [['/limits', 'Bet limits']] : []),
    ...(me.settings.betting && !me.settings.selfOnly ? [] : [['/results', 'How betting went']]),
  ]
  const mine = [
    ['/mine', 'Overview'],
    ['/chores', 'Chores'],
    ...(me.settings.bank ? [['/bank', 'Bank']] : []),
    ['/ledger', 'Ledger'],
    ...betTabs,
  ]
  const onMine = parent && me.plays && mine.some(([h]) => h === page)
  const tabs = parent
    ? [
        ['/', 'Home'],
        ['/admin/chores', 'Chores'],
        ['/admin/bank', 'Bank'],
        ['/bets', 'Bets'],
        ['/admin/settings', 'Family'],
        ...(me.plays ? [['/mine', 'My minutes']] : []),
      ]
    : [
        ...(home ? [['/', 'Home']] : []),
        ...(home || me.minutes > 0 ? [['/chores', 'Chores']] : []),
        ...(me.settings.bank ? [['/bank', 'Bank']] : []),
        ...(over ? [] : [['/bets', 'Bets']]),
        ['/ledger', 'Ledger'],
        ...betTabs,
        ...(me.role === 'admin' ? [['/admin', 'House']] : []),
      ]
  const isOn = (h: string) =>
    h === '/mine'
      ? onMine
      : page === h || (h === '/admin' && page.startsWith('/admin/')) || (h === '/' && !!kidRoute)
  const counts: Record<string, number> = {
    [parent ? '/mine' : '/chores']: me.todo,
    ...(parent ? { '/': me.waiting } : {}),
  }
  const todo = (parent && !me.plays ? 0 : me.todo) + (parent ? me.waiting : 0)
  return (
    <>
      <header>
        <div className="bar">
          <a className="logo" href="#/">
            Pitch In
          </a>
          <Menu
            count={home ? todo : 0}
            logOut={kid ? () => look(undefined) : logOut}
            leave={kid ? 'Stop looking' : undefined}
            settings={kid ? undefined : '/me'}
          >
            {tabs.map(([h, t]) => (
              <a key={h} href={`#${h}`} aria-current={isOn(h) ? 'page' : undefined}>
                {t}
                {counts[h] > 0 && (
                  <span className="count">
                    {counts[h]}
                    <span className="sr"> to do</span>
                  </span>
                )}
              </a>
            ))}
          </Menu>
          <div className="bal">
            {parent && !me.plays ? null : me.settings.chores ? (
              <>
                <span>
                  <b>{amt(me.minutes, true)}</b>
                  To use
                </span>
                {!over && (
                  <span>
                    <b>{amt(me.minutes_shares, true)}</b>In bets
                  </span>
                )}
                {me.minutes_hold > 0 && (
                  <span>
                    <b>{amt(me.minutes_hold, true)}</b>In orders
                  </span>
                )}
              </>
            ) : (
              <>
                <span>
                  <b>{usd(me.wallet)}</b>Available
                </span>
                <span>
                  <b>{usd(me.shares)}</b>Shares
                </span>
                {me.hold > 0 && (
                  <span>
                    <b>{usd(me.hold)}</b>In orders
                  </span>
                )}
              </>
            )}
          </div>
          {/* A parent who looks at a kid's pages does not get into the kid's own settings. */}
          <a
            className="who"
            href={kid ? undefined : '#/me'}
            aria-label={`Your settings, ${me.name}`}
            aria-current={page === '/me' ? 'page' : undefined}
          >
            <Avatar person={me} />
          </a>
        </div>
      </header>
      <main>
        {kid && <Looking name={kid.name} stop={() => look(undefined)} />}
        <TrialNotice ends={me.trialEnds} contact={me.license?.contact} />
        {onMine && !marketRoute && (
          <nav className="tabs" aria-label="My minutes">
            {mine.map(([h, t]) => (
              <a key={h} href={`#${h}`} aria-current={page === h ? 'page' : undefined}>
                {t}
              </a>
            ))}
          </nav>
        )}
        {marketRoute ? (
          <MarketPage key={marketRoute[1]} id={+marketRoute[1]} me={me} refreshMe={refreshMe} />
        ) : kidRoute && parent ? (
          <Kid key={kidRoute[1]} id={+kidRoute[1]} me={me} look={look} />
        ) : page === '/me' && kid ? (
          <p>This page is only for {kid.name}.</p>
        ) : page === '/results' ? (
          <Results me={me} />
        ) : page === '/ledger' ? (
          <Ledger chores={me.settings.chores} over={over} refreshMe={refreshMe} />
        ) : page === '/chores' ? (
          <Chores me={me} refreshMe={refreshMe} />
        ) : page === '/bank' && me.settings.bank ? (
          <Bank me={me} refreshMe={refreshMe} />
        ) : page === '/limits' ? (
          <Limits me={me} refreshMe={refreshMe} />
        ) : page.startsWith('/admin') && me.role === 'admin' ? (
          <House
            key={parent ? page : ''}
            me={me}
            tab={page.split('/')[2] ?? ''}
            refreshMe={refreshMe}
            one={parent}
          />
        ) : page === '/me' ? (
          <Account me={me} refreshMe={refreshMe} />
        ) : page === '/new' ? (
          <NewMarket me={me} />
        ) : page === '/' && parent ? (
          <ParentHome me={me} refreshMe={refreshMe} />
        ) : page === '/' || page === '/mine' ? (
          <Home me={me} />
        ) : parent ? (
          <>
            {over ? <h1>Bets</h1> : <Markets me={me} title="Bets" />}
            <section className="apart">
              <BettingSwitch key={String(me.settings.betCap)} me={me} done={refreshMe} />
            </section>
          </>
        ) : (
          <Markets me={me} />
        )}
      </main>
      {!kid && <Cheers cheers={me.cheers} done={refreshMe} />}
      <footer>{kid ? `Looking at the pages of ${kid.name}.` : `Signed in as ${me.name}.`}</footer>
    </>
  )
}
// The same can happen to the styles alone.
if (import.meta.env.PROD && !document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')?.sheet)
  setTimeout(() => location.reload(), 1500)
createRoot(document.getElementById('root')!).render(<App />)
