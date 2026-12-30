import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bank } from './bank.tsx'
import { Home } from './home.tsx'
import { House } from './house.tsx'
import { Chores } from './chores.tsx'
import { amt, api, usd, useRoute } from './lib.ts'
import { Ledger } from './ledger.tsx'
import { Limits } from './limits.tsx'
import { MarketPage } from './market.tsx'
import { Markets } from './markets.tsx'
import { Menu } from './menu.tsx'
import { NewMarket } from './new-market.tsx'
import { Err } from './parts.tsx'
import { Paused, TrialNotice } from './paused.tsx'
import { Account } from './account.tsx'
import { Avatar } from './avatar.tsx'
import { NewPassword } from './reset.tsx'
import { Results } from './results.tsx'
import { SignIn } from './signin.tsx'
import './style.css'

/** The family and code in a link for choosing a new password. */
const resetLink = (route: string) => route.match(/^\/reset\/([a-z0-9-]+)\/([\w-]+)$/)

function App() {
  const [me, setMe] = useState<any>()
  const route = useRoute()
  const [link, setLink] = useState(() => resetLink(route))
  useEffect(() => {
    const opened = resetLink(route) // in a tab where Pitch In was already open
    if (opened) setLink(opened)
  }, [route])
  const refreshMe = () => {
    api('/me')
      .then(setMe)
      .catch(e => {
        if (e.status === 401) setMe(null)
        else setMe((m: any) => m ?? { failed: e.message })
      })
  }
  useEffect(() => {
    refreshMe()
    const out = () => setMe(null)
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
        <button className="b" onClick={refreshMe}>
          Try again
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
  const over = !me.settings.betting && !me.settings.unsettled // betting is off and every market is settled
  const home = me.settings.chores // playing for minutes starts on Home, and playing for cash on the markets
  const asked = route === '/' && !home ? '/bets' : route === '/portfolio' ? '/ledger' : route // its old address
  const wanted = asked === '/bank' && !me.settings.bank ? '/chores' : asked
  const page = over && ['/bets', '/new', '/limits'].includes(wanted) ? (home ? '/' : '/chores') : wanted
  const tabs = [
    ...(home ? [['/', 'Home']] : []),
    ...(home || me.minutes > 0 ? [['/chores', 'Chores']] : []),
    ...(me.settings.bank ? [['/bank', 'Bank']] : []),
    ...(over
      ? [['/ledger', 'Ledger']]
      : [
          ['/bets', 'Bets'],
          ['/ledger', 'Ledger'],
        ]),
    ...(me.settings.betting ? [['/limits', 'Bet limits']] : []),
    ...(me.settings.betting && !me.settings.selfOnly ? [] : [['/results', 'How betting went']]),
    ...(me.role === 'admin' ? [['/admin', 'House']] : []),
  ]
  return (
    <>
      <header>
        <div className="bar">
          <a className="logo" href="#/">
            Pitch In
          </a>
          <Menu count={home ? me.todo : 0} logOut={logOut} settings="/me">
            {tabs.map(([h, t]) => (
              <a
                key={h}
                href={`#${h}`}
                aria-current={
                  page === h || (h === '/admin' && page.startsWith('/admin/')) ? 'page' : undefined
                }
              >
                {t}
                {h === '/chores' && me.todo > 0 && (
                  <span className="count">
                    {me.todo}
                    <span className="sr"> to do</span>
                  </span>
                )}
              </a>
            ))}
          </Menu>
          <div className="bal">
            {me.settings.chores ? (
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
          <a
            className="who"
            href="#/me"
            aria-label={`Your settings, ${me.name}`}
            aria-current={page === '/me' ? 'page' : undefined}
          >
            <Avatar person={me} />
          </a>
        </div>
      </header>
      <main>
        <TrialNotice ends={me.trialEnds} />
        {marketRoute ? (
          <MarketPage key={marketRoute[1]} id={+marketRoute[1]} me={me} refreshMe={refreshMe} />
        ) : page === '/results' ? (
          <Results me={me} />
        ) : page === '/ledger' ? (
          <Ledger over={over} refreshMe={refreshMe} />
        ) : page === '/chores' ? (
          <Chores me={me} refreshMe={refreshMe} />
        ) : page === '/bank' && me.settings.bank ? (
          <Bank me={me} refreshMe={refreshMe} />
        ) : page === '/limits' ? (
          <Limits me={me} refreshMe={refreshMe} />
        ) : page.startsWith('/admin') && me.role === 'admin' ? (
          <House me={me} tab={page.split('/')[2] ?? ''} refreshMe={refreshMe} />
        ) : page === '/me' ? (
          <Account me={me} refreshMe={refreshMe} />
        ) : page === '/new' ? (
          <NewMarket me={me} />
        ) : page === '/' ? (
          <Home me={me} />
        ) : (
          <Markets me={me} />
        )}
      </main>
      <footer>Signed in as {me.name}.</footer>
    </>
  )
}
// The same can happen to the styles alone.
if (import.meta.env.PROD && !document.querySelector<HTMLLinkElement>('link[rel=stylesheet]')?.sheet)
  setTimeout(() => location.reload(), 1500)
createRoot(document.getElementById('root')!).render(<App />)
