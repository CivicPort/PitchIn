// The tablet a family shares: who gets in, for how long, and what a PIN is not enough for.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { after, before, test } from 'node:test'
import { one, pool } from '../src/db.ts'
import { addPerson } from '../src/users.ts'

const PORT = 41_000 + (process.pid % 10_000)
const BASE = `http://127.0.0.1:${PORT}`
const PASS = 'a long password'
let server: ChildProcess
type Answer = { status: number; data: any; cookies: Record<string, string> }
async function ask(cookies: Record<string, string>, method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + '/api' + path, {
    method,
    headers: {
      cookie: Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; '),
      'x-pitchin': '1',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const set = r.headers.getSetCookie().map(c => c.split(';')[0].split(/=(.*)/s))
  const type = r.headers.get('content-type') ?? ''
  const data = type.includes('json') ? await r.json() : await r.arrayBuffer()
  return { status: r.status, data, cookies: Object.fromEntries(set) } as Answer
}
const login = async (name: string) => (await ask({}, 'POST', '/login', { name, password: PASS })).cookies
const ids: Record<string, number> = {}
let mom: Record<string, string>
let tablet: Record<string, string> // only the cookie that says whose tablet it is
const enter = (name: string, typed = {}, on = tablet) =>
  ask(on, 'POST', '/tablet/enter', { user: ids[name], ...typed })
const setWay = (name: string, way: string, pin?: string) =>
  ask(mom, 'PUT', `/admin/people/${ids[name]}/tablet`, { way, ...(pin ? { pin } : {}) })
const status = async (cookies: Record<string, string>) => (await ask(cookies, 'GET', '/me')).status
/** As if the PIN had rested long enough. */
const rested = (name: string) =>
  pool.query(`update users set pin_locked_until=now()-interval '1 second' where id=$1`, [ids[name]])

before(async () => {
  for (const [name, role] of [
    ['Mom', 'admin'],
    ['Dad', 'admin'],
    ['Ana', 'member'],
    ['Ben', 'member'],
    ['Tot', 'member'],
  ])
    ids[name] = await addPerson(name, PASS, role)
  server = spawn('node', ['src/server.ts'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' })
  for (const end = Date.now() + 20_000; ; await new Promise(r => setTimeout(r, 100))) {
    if (
      await fetch(BASE + '/readyz').then(
        r => r.ok,
        () => false,
      )
    )
      break
    if (Date.now() > end) throw new Error('the app did not start')
  }
  mom = await login('Mom')
})
after(async () => {
  server.kill('SIGKILL')
  await pool.end()
})

test('only a parent makes a tablet, and it signs them out there', async () => {
  assert.deepEqual((await ask({}, 'GET', '/tablet')).data, { tablet: null })
  assert.equal((await ask(await login('Ana'), 'POST', '/admin/tablets', { name: 'Mine' })).status, 403)
  assert.equal((await ask({}, 'POST', '/admin/tablets', { name: 'Mine' })).status, 401)
  const dad = await login('Dad')
  const made = await ask(dad, 'POST', '/admin/tablets', { name: ' Kitchen ' })
  assert.equal(made.status, 200)
  assert.equal(await status(dad), 401)
  tablet = { tablet: made.cookies.tablet }
  const seen = (await ask(tablet, 'GET', '/tablet')).data
  assert.equal(seen.tablet, 'Kitchen')
  assert.deepEqual(
    seen.people.map((p: any) => [p.name, p.way]),
    ['Ana', 'Ben', 'Tot', 'Dad', 'Mom'].map((name, i) => [name, i < 3 ? 'new' : 'password']),
  )
  assert.deepEqual(Object.keys(seen.people[0]).sort(), ['avatar', 'id', 'name', 'way'])
  // Being a family tablet opens nothing by itself.
  for (const path of ['/me', '/people', '/admin', '/ledger'])
    assert.equal((await ask(tablet, 'GET', path)).status, 401)
  const hashed = await one(pool, 'select token_hash::text h from tablets')
  assert.ok(!hashed.h.includes(tablet.tablet))
})

test('a PIN opens a kid’s pages on the tablet, and nowhere else', async () => {
  for (const bad of ['123', 'abcd', '١٢٣٤', '']) assert.equal((await setWay('Ana', 'pin', bad)).status, 400)
  assert.equal((await setWay('Ana', 'pin', '4821')).status, 200)
  assert.equal((await setWay('Mom', 'pin', '4821')).status, 404)
  const ana = await login('Ana')
  assert.equal((await ask(ana, 'PUT', `/admin/people/${ids.Ben}/tablet`, { way: 'tap' })).status, 403)
  assert.equal((await enter('Ana')).status, 403)
  assert.equal((await enter('Ana', { pin: '1111' })).status, 403)
  const open = await enter('Ana', { pin: '4821' })
  assert.equal(open.status, 200)
  const me = (await ask(open.cookies, 'GET', '/me')).data
  assert.deepEqual([me.name, me.tablet], ['Ana', true])
  assert.equal((await ask(ana, 'GET', '/me')).data.tablet, false)
  // Without the tablet, with a made up one, and at the usual page.
  assert.equal((await enter('Ana', { pin: '4821' }, {})).status, 404)
  assert.equal((await enter('Ana', { pin: '4821' }, { tablet: 'made-up' })).status, 404)
  assert.equal((await ask({}, 'POST', '/login', { name: 'Ana', password: '4821' })).status, 401)
  assert.equal((await ask(tablet, 'POST', '/login', { name: 'Ana', password: '4821' })).status, 401)
  const stored = await one(pool, 'select pin from users where id=$1', [ids.Ana])
  assert.ok(!stored.pin.includes('4821'))
})

test('parents need their password, whatever else is sent', async () => {
  for (const typed of [{}, { pin: '4821' }, { password: 'wrong' }])
    assert.equal((await enter('Mom', typed)).status, 403)
  const open = await enter('Mom', { password: PASS })
  assert.equal(open.status, 200)
  assert.equal((await ask(open.cookies, 'GET', '/admin/tablets')).data[0].here, true)
  assert.equal((await ask(mom, 'GET', '/admin/tablets')).data[0].here, false)
  assert.equal((await ask(open.cookies, 'POST', '/admin/tablets', { name: 'Again' })).status, 409)
})

test('a kid without a PIN uses their password, or just taps when a parent chose that', async () => {
  assert.equal((await enter('Ben')).status, 403)
  assert.equal((await enter('Ben', { password: PASS })).status, 200)
  assert.equal((await enter('Tot')).status, 403)
  assert.equal((await setWay('Tot', 'tap')).status, 200)
  assert.equal((await enter('Tot')).status, 200)
  assert.equal((await enter('Tot', {}, {})).status, 404)
})

test('the first time, a kid picks a PIN after their password', async () => {
  const pick = (cookies: Record<string, string>, pin: string) => ask(cookies, 'POST', '/tablet/pin', { pin })
  const me = async (cookies: Record<string, string>) => (await ask(cookies, 'GET', '/me')).data
  const { cookies } = await enter('Ben', { password: PASS })
  assert.equal((await me(cookies)).choosePin, true)
  const phone = await login('Ben')
  assert.equal((await me(phone)).choosePin, false)
  assert.equal((await pick(phone, '7305')).status, 403)
  assert.equal((await pick(tablet, '7305')).status, 401)
  for (const easy of ['1111', '1234', '4321', '7890', '12', 'abcd'])
    assert.equal((await pick(cookies, easy)).status, 400, easy)
  assert.equal((await pick(cookies, '7305')).status, 200)
  assert.equal((await me(cookies)).choosePin, false) // and they stay in
  assert.equal((await pick(cookies, '7306')).status, 403) // from now on a parent changes it
  assert.equal((await enter('Ben', { pin: '7305' })).status, 200)
  // Not for parents, nor when a parent chose something else.
  const mum = (await enter('Mom', { password: PASS })).cookies
  assert.equal((await me(mum)).choosePin, false)
  assert.equal((await pick(mum, '7305')).status, 403)
  await setWay('Ben', 'password')
  const again = (await enter('Ben', { password: PASS })).cookies
  assert.equal((await me(again)).choosePin, false)
  assert.equal((await pick(again, '7305')).status, 403)
})

test('guessing stops after 5 wrong tries, also when they come all at once', async () => {
  await setWay('Ben', 'pin', '7305')
  const tries = await Promise.all(
    ['0001', '0002', '0003', '0004', '0005', '0006', '0007'].map(pin => enter('Ben', { pin })),
  )
  assert.equal(tries.filter(t => t.status === 403).length, 5)
  assert.equal(tries.filter(t => t.status === 429).length, 2)
  assert.equal((await enter('Ben', { pin: '7305' })).status, 429) // even the right one waits
  const minutes = async () =>
    (
      await one(
        pool,
        'select round(extract(epoch from pin_locked_until-now())/60)::int m from users where id=$1',
        [ids.Ben],
      )
    ).m
  assert.equal(await minutes(), 5)
  assert.equal((await enter('Ana', { pin: '4821' })).status, 200) // nobody else waits
})
test('it rests longer each time, and the right PIN or a new one starts over', async () => {
  // Straight at the rules, because the app also slows down many tries a minute.
  const { enter: go, tabletOf } = await import('../src/tablets.ts')
  const { id } = (await tabletOf(tablet.tablet))!
  await rested('Ben')
  for (let i = 0; i < 5; i++) await assert.rejects(go(id, ids.Ben, { pin: '0000' }))
  const wait = await one(
    pool,
    "select pin_tries, pin_locked_until > now()+interval '9 minutes' long from users where id=$1",
    [ids.Ben],
  )
  assert.deepEqual(wait, { pin_tries: 10, long: true })
  await pool.query('update users set pin_tries=5000 where id=$1', [ids.Ben])
  await rested('Ben')
  await go(id, ids.Ben, { pin: '7305' })
  assert.equal((await one(pool, 'select pin_tries n from users where id=$1', [ids.Ben])).n, 0)
  await pool.query('update users set pin_tries=4999 where id=$1', [ids.Ben])
  await assert.rejects(go(id, ids.Ben, { pin: '0000' }), /Too many/)
  const day = await one(
    pool,
    `select pin_locked_until between now()+interval '23 hours' and now()+interval '1 day' ok from users where id=$1`,
    [ids.Ben],
  )
  assert.ok(day.ok)
  assert.equal((await setWay('Ben', 'pin', '7306')).status, 200)
  await go(id, ids.Ben, { pin: '7306' })
})

test('what is open closes after 3 minutes without a touch, however someone got in', async () => {
  const left = async (cookies: Record<string, string>) =>
    (
      await one(
        pool,
        `select extract(epoch from expires_at-now())::int s from sessions where token_hash=sha256($1::bytea)`,
        [Buffer.from(cookies.session)],
      )
    )?.s as number
  const short = (s: number) => assert.ok(s > 100 && s <= 180, `${s} seconds`)
  const { cookies } = await enter('Ana', { pin: '4821' })
  short(await left(cookies))
  // Loading pages does not keep it open, because pages also load by themselves. Touching it does.
  const age = () =>
    pool.query(`update sessions set expires_at=now()+interval '20 seconds' where tablet_id is not null`)
  await age()
  assert.equal(await status(cookies), 200)
  assert.ok((await left(cookies)) <= 20)
  assert.equal((await ask(cookies, 'POST', '/tablet/stay')).status, 200)
  short(await left(cookies))
  await pool.query(`update sessions set expires_at=now()-interval '1 second' where tablet_id is not null`)
  assert.equal(await status(cookies), 401)
  assert.equal((await ask(cookies, 'POST', '/tablet/stay')).status, 401)
  // The usual way in, on the tablet.
  short(await left((await ask(tablet, 'POST', '/login', { name: 'Mom', password: PASS })).cookies))
  // Anywhere else nothing is different.
  assert.ok((await left(mom)) > 13 * 86400)
  await ask(mom, 'POST', '/tablet/stay')
  assert.ok((await left(mom)) > 13 * 86400)
})

test('a kid cannot change how they get in, or how they look, from the tablet', async () => {
  const { cookies } = await enter('Tot')
  for (const [method, path, body] of [
    ['POST', '/account/password', { old: PASS, password: 'a newer password' }],
    ['PUT', '/account/avatar', { avatar: '🦊' }],
    ['PUT', '/account/color', { color: 'teal' }],
  ] as const)
    assert.equal((await ask(cookies, method, path, body)).status, 403)
  assert.equal((await ask(await login('Tot'), 'PUT', '/account/avatar', { avatar: '🦊' })).status, 200)
})

test('the tablet shows pictures before anyone is in, and other devices do not', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500, 7)]).toString('base64')
  await ask(await login('Ana'), 'PUT', '/account/photo', { jpeg })
  const { people } = (await ask(tablet, 'GET', '/tablet')).data
  const { avatar } = people.find((p: any) => p.name === 'Ana')
  assert.match(avatar, /^photo-/)
  assert.equal((await ask(tablet, 'GET', `/people/${ids.Ana}/photo/${avatar}`)).status, 200)
  assert.equal((await ask({}, 'GET', `/people/${ids.Ana}/photo/${avatar}`)).status, 401)
  assert.equal((await ask(tablet, 'DELETE', `/admin/people/${ids.Ana}/photo`)).status, 401)
})

test('a family can have many tablets, and removing one leaves the others alone', async () => {
  const more: Record<string, string>[] = []
  for (const name of ['Playroom', 'Upstairs', 'Upstairs']) {
    const made = await ask(await login('Dad'), 'POST', '/admin/tablets', { name })
    assert.equal(made.status, 200)
    more.push({ tablet: made.cookies.tablet })
  }
  const list = async () => (await ask(mom, 'GET', '/admin/tablets')).data
  assert.deepEqual(
    (await list()).map((t: any) => t.name),
    ['Kitchen', 'Playroom', 'Upstairs', 'Upstairs'],
  )
  // One PIN, and open on all of them at the same time.
  ids.Eve = await addPerson('Eve', PASS, 'member')
  await setWay('Eve', 'pin', '2958')
  const open = await Promise.all([tablet, ...more].map(on => enter('Eve', { pin: '2958' }, on)))
  for (const { cookies } of open) assert.equal(await status(cookies), 200)
  const playroom = (await list()).find((t: any) => t.name === 'Playroom')
  assert.equal((await ask(mom, 'DELETE', `/admin/tablets/${playroom.id}`)).status, 200)
  assert.deepEqual(await Promise.all(open.map(o => status(o.cookies))), [200, 401, 200, 200])
  for (const t of await list()) if (t.name !== 'Kitchen') await ask(mom, 'DELETE', `/admin/tablets/${t.id}`)
})

test('a new PIN, becoming a parent and removing the tablet all close what is open', async () => {
  const ana = (await enter('Ana', { pin: '4821' })).cookies
  const phone = await login('Ana')
  await setWay('Ana', 'pin', '9164')
  assert.equal(await status(ana), 401)
  assert.equal(await status(phone), 200)

  const tot = (await enter('Tot')).cookies
  assert.equal((await ask(mom, 'POST', `/admin/people/${ids.Tot}/role`, { role: 'admin' })).status, 200)
  assert.equal(await status(tot), 401)
  assert.equal((await enter('Tot')).status, 403) // tapping was only for a kid

  const again = (await enter('Ana', { pin: '9164' })).cookies
  const [{ id }] = (await ask(mom, 'GET', '/admin/tablets')).data
  assert.equal((await ask(again, 'DELETE', `/admin/tablets/${id}`)).status, 403)
  assert.equal((await ask(mom, 'DELETE', `/admin/tablets/${id}`)).status, 200)
  assert.equal(await status(again), 401)
  assert.equal(await status(phone), 200)
  assert.deepEqual((await ask(tablet, 'GET', '/tablet')).data, { tablet: null })
  assert.equal((await enter('Ana', { pin: '9164' })).status, 404)
})
