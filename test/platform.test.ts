// The super admin's page: only they get in, it shows no family's private life, and pausing and deleting work.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { after, before, test } from 'node:test'
import Fastify from 'fastify'
process.env.FAMILIES = 'many' // read when the modules below load
const { all, inFamily, one, platform, pool } = await import('../src/db.ts')
const { addFamily, allFamilies, familyByName } = await import('../src/families.ts')
const { migrate } = await import('../src/migrate.ts')
const superAdmin = await import('../src/platform.ts')
const { platformRoutes } = await import('../src/routes/platform.ts')
const { addPerson } = await import('../src/users.ts')

const PORT = 40_000 + (process.pid % 20_000)
const BASE = `http://127.0.0.1:${PORT}`
const PASS = 'a long password'
const PRIVATE = 'Zebra' // in the names of everyone in the family, and nowhere else
const started: ChildProcess[] = []
/** A pretend mail server. It keeps every message and sends nothing on. */
const mails: { to: string; text: string }[] = []
const post = createServer(socket => {
  let [to, text, reading, rest] = ['', '', false, '']
  const say = (line: string) => socket.write(line + '\r\n')
  say('220 test')
  socket.on('error', () => {})
  socket.on('data', part => {
    const lines = (rest + part).split('\r\n')
    rest = lines.pop()!
    for (const line of lines)
      if (reading) {
        if (line !== '.') text += line + '\n'
        else {
          mails.push({ to, text: text.replace(/=\n/g, '').replace(/=3D/g, '=') })
          reading = false
          say('250 ok')
        }
      } else if (/^RCPT TO/i.test(line)) {
        to = /<(.*)>/.exec(line)![1]
        say('250 ok')
      } else if (/^DATA/i.test(line)) {
        ;[reading, text] = [true, '']
        say('354 go on')
      } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
      else say('250 ok')
  })
})
const MAIL = {
  SMTP_HOST: '127.0.0.1',
  MAIL_FROM: 'Pitch In <hello@example.com>',
  PUBLIC_URL: 'https://pitchin.test',
}
const run = (file: string, env = {}) => {
  const p = spawn('node', [file], { env: { ...process.env, PORT: String(PORT), ...env }, stdio: 'pipe' })
  started.push(p)
  return p
}
const until = async (what: string, ok: () => Promise<unknown>) => {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(r => setTimeout(r, 100)))
    if (await ok().catch(() => false)) return
  throw new Error(`timed out waiting for ${what}`)
}
async function ask(cookie: string, method: string, path: string, body?: unknown, base = BASE, more = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { cookie, 'x-pitchin': '1', ...more, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, text: await r.text(), cookie: (r.headers.getSetCookie()[0] ?? '').split(';')[0] }
}
const signIn = async (family: string, name: string) =>
  (await ask('', 'POST', '/api/login', { family, name, password: PASS })).cookie
let boss = '' // the super admin's cookie
let mom = '' // a family admin's
let kid = ''
let jones = 0
/** Looked up in the family's own tables, since the platform does not say. */
const peopleIn = async (name: string) => {
  const f = await one(platform, 'select schema_name from families where name=$1', [name])
  return (await one(platform, `select count(*)::int n from "${f.schema_name}".users where not is_bot`)).n
}
const view = async () => JSON.parse((await ask(boss, 'GET', '/api/platform')).text)
const row = async (name: string) => (await view()).families.find((f: any) => f.name === name)

before(async () => {
  await migrate()
  await addFamily('jones-home')
  jones = (await familyByName('jones-home'))!.id
  await inFamily((await familyByName('jones-home'))!, async () => {
    await addPerson(`${PRIVATE} Mom`, PASS, 'admin')
    await addPerson(`${PRIVATE} Kid`, PASS, 'member')
  })
  await new Promise<void>(ready => post.listen(0, '127.0.0.1', ready))
  run('src/server.ts', { ...MAIL, SMTP_PORT: String((post.address() as { port: number }).port) })
  await until('the app', async () => (await fetch(BASE + '/readyz')).ok)
  mom = await signIn('jones-home', `${PRIVATE} Mom`)
  kid = await signIn('jones-home', `${PRIVATE} Kid`)
})
after(async () => {
  for (const p of started) p.kill('SIGKILL')
  post.close()
  await pool.end()
})

test('a super admin is only made with a code from the server, which works once', async () => {
  const start = (name: string, code: string, password = 'a longer password') =>
    ask('', 'POST', '/api/platform/start', { name, code, password })
  const nobody = await ask('', 'POST', '/api/platform/login', { name: 'evan', password: PASS })
  assert.equal(nobody.status, 401)
  const { code } = await superAdmin.adminCode('Evan')
  assert.equal((await ask('', 'POST', '/api/platform/login', { name: 'evan', password: '' })).status, 400)
  assert.equal((await start('evan', 'guess')).status, 401)
  assert.equal((await start('someone', code)).status, 401)
  assert.equal((await start('evan', code, 'short')).status, 400)
  const ok = await start('evan', code)
  assert.equal(ok.status, 200)
  assert.equal((await start('evan', code)).status, 401)
  boss = ok.cookie
  assert.equal((await view()).admin, 'evan')
  const wrong = await ask('', 'POST', '/api/platform/login', { name: 'evan', password: PASS })
  assert.deepEqual([wrong.status, wrong.text], [nobody.status, nobody.text]) // says nothing about which names exist
  const again = await ask('', 'POST', '/api/platform/login', { name: 'evan', password: 'a longer password' })
  assert.equal(again.status, 200)
  const old = await superAdmin.adminCode('evan')
  await platform.query(`update admins set code_expires_at=now()-interval '1 second'`)
  assert.equal((await start('evan', old.code)).status, 401)
})
test('to a family account, and to anyone not signed in, none of it exists', async () => {
  const found: { method: string; url: string }[] = []
  const list = Fastify()
  list.addHook('onRoute', r => {
    for (const method of [r.method].flat()) if (method !== 'HEAD') found.push({ method, url: r.url })
  })
  platformRoutes(list)
  assert.ok(found.length >= 10)
  const state = async () =>
    JSON.stringify([
      await all(platform, 'select * from families order by id'),
      await all(platform, 'select * from log order by id'),
      await all(platform, 'select * from settings'),
      await all(platform, 'select * from admins'),
    ])
  const before = await state()
  const token = mom.replace(/^session=\d+\./, '')
  const tries = [mom, kid, `platform=${token}`, `platform=${mom.replace('session=', '')}`, 'platform=x', '']
  // Everything a real request would have, so only the missing sign-in can stop it.
  const bodies: Record<string, object> = {
    '/api/platform/login': { name: 'evan', password: 'a longer password' },
    '/api/platform/start': { name: 'evan', code: 'x', password: 'a longer password' },
    '/api/platform/signups': { on: true },
    '/api/platform/families': { name: 'sneaky' },
    '/api/platform/test-email': { to: 'thief@example.com' },
    '/api/platform/families/:id/email': { email: 'thief@example.com' },
    '/api/platform/families/:id': { status: 'paused', note: '' },
    '/api/platform/families/:id/delete': { name: 'jones-home' },
  }
  for (const { method, url } of found)
    for (const cookie of tries)
      for (const spelled of [url, url.replace('/api', '/%61pi'), url.replace('platform', 'platf%6Frm')]) {
        if (/login|start/.test(url) && !cookie.startsWith('session')) continue // the sign-in page itself is open
        const r = await ask(
          cookie,
          method,
          spelled.replace(':id', String(jones)).replace(':user', '1'),
          bodies[url],
        )
        assert.equal(r.status, 404, `${method} ${spelled} with ${cookie.slice(0, 12)} gave ${r.status}`)
      }
  assert.equal(await state(), before)
  assert.equal(mails.length, 0)
  // And the super admin is nobody in a family.
  for (const path of ['/api/me', '/api/chores', '/api/admin'])
    assert.equal((await ask(boss, 'GET', path)).status, 401)
  if (existsSync('dist/platform.html')) {
    const pages = await Promise.all([mom, kid, '', boss].map(c => ask(c, 'GET', '/platform')))
    assert.deepEqual(
      pages.map(p => p.status),
      [404, 404, 200, 200],
    )
    assert.equal((await ask(mom, 'GET', '/platform.html')).status, 404)
  }
})
test('an oddly spelled address still needs an account', async () => {
  for (const path of ['/%61pi/me', '/%61pi/questions', '/ap%69/chores', '/api/%6De', '/%61pi/admin'])
    assert.equal((await ask('', 'GET', path)).status, 401, path)
  const noHeader = await fetch(BASE + '/%61pi/logout', { method: 'POST', headers: { cookie: mom } })
  assert.equal(noHeader.status, 403) // nor can another site act for someone
})
test('it shows a family and its license, but not who is in it or how many', async () => {
  const { text } = await ask(boss, 'GET', '/api/platform')
  assert.ok(!text.includes(PRIVATE))
  const f = await row('jones-home')
  assert.deepEqual([f.started, f.status, f.email], [true, 'trial', null])
  assert.deepEqual(Object.keys(f).sort(), [
    'created_at',
    'deleted_at',
    'email',
    'erased_at',
    'first',
    'id',
    'name',
    'note',
    'started',
    'status',
    'trial_ends_at',
  ])
})
test('a paused family keeps its data, parents see why, and it can come back', async () => {
  const set = (status: string, note = '') =>
    ask(boss, 'PUT', `/api/platform/families/${jones}`, { status, note })
  assert.equal((await set('paused', 'Your card did not work')).status, 200)
  const me = async (cookie: string) => JSON.parse((await ask(cookie, 'GET', '/api/me')).text).paused
  assert.deepEqual(await me(mom), { status: 'paused', note: 'Your card did not work', contact: null })
  assert.deepEqual(await me(kid), {})
  for (const path of ['/api/chores', '/api/questions', '/api/admin', '/api/people'])
    assert.equal((await ask(mom, 'GET', path)).status, 403, path)
  assert.equal((await ask(kid, 'POST', '/api/chores/done', { choreId: 1 })).status, 403)
  assert.ok(!(await allFamilies()).some(f => f.id === jones)) // the worker leaves it alone
  assert.ok(await signIn('jones-home', `${PRIVATE} Mom`)) // parents can still log in to see why
  assert.equal((await set('overdue')).status, 200)
  assert.equal((await ask(mom, 'GET', '/api/chores')).status, 200) // a late payment alone stops nothing
  assert.equal((await set('nonsense')).status, 400)
  assert.equal((await set('active')).status, 200)
  assert.equal(await peopleIn('jones-home'), 2)
  assert.ok(!(await one(platform, `select 1 from log where what like '%card%'`)))
})
test('a parent sees what a kid sees, and can change nothing that way', async () => {
  const id = async (cookie: string) => JSON.parse((await ask(cookie, 'GET', '/api/me')).text).id
  const [kidId, momId] = [await id(kid), await id(mom)]
  const as = (who: number | string, method: string, path: string, cookie = mom, body?: unknown) =>
    ask(cookie, method, path, body, BASE, { 'x-look-as': String(who) })
  const seen = await as(kidId, 'GET', '/api/me')
  assert.equal(seen.status, 200)
  assert.deepEqual(JSON.parse(seen.text), JSON.parse((await ask(kid, 'GET', '/api/me')).text))
  for (const path of ['/api/chores', '/api/bank', '/api/ledger', '/api/questions', '/api/portfolio'])
    assert.equal((await as(kidId, 'GET', path)).status, 200, path)
  // No change, no parent's page and nothing private, whoever is named.
  for (const [method, path, body] of [
    ['POST', '/api/chores/done', { choreId: 1 }],
    ['POST', '/api/logout', {}],
    ['PUT', '/api/account/avatar', { avatar: '' }],
    ['GET', '/api/account'],
    ['GET', '/api/admin'],
    ['GET', '/api/stream'],
  ] as const)
    assert.equal((await as(kidId, method, path, mom, body)).status, 403, path)
  assert.equal((await as(momId, 'GET', '/api/me')).status, 404) // parents do not look at each other
  assert.equal((await as(99_999, 'GET', '/api/me')).status, 404)
  assert.equal((await as('1 or 1=1', 'GET', '/api/me')).status, 404)
  assert.equal((await as(momId, 'GET', '/api/me', kid)).status, 403) // nor does a kid look at anyone
  assert.equal((await ask(kid, 'GET', `/api/admin/kids/${kidId}`)).status, 403)
  assert.equal((await ask(mom, 'GET', `/api/admin/kids/${kidId}/ledger`)).status, 200)
  assert.equal((await ask(mom, 'GET', `/api/admin/kids/${momId}/ledger`)).status, 404)
})
test('the users page lists parents, and says nothing about kids', async () => {
  const { text } = await ask(boss, 'GET', '/api/platform/users')
  assert.ok(!/kid/i.test(text))
  const { users } = JSON.parse(text)
  const parent = users.find((u: any) => u.name === `${PRIVATE} Mom`)
  assert.equal(parent.family, 'jones-home')
  assert.ok(parent.devices >= 1)
  assert.deepEqual(Object.keys(parent).sort(), [
    'created_at',
    'devices',
    'email',
    'family',
    'family_id',
    'id',
    'name',
  ])
  const signOut = (user: number) =>
    ask(boss, 'POST', `/api/platform/families/${jones}/users/${user}/sign-out`, {})
  const kidId = JSON.parse((await ask(kid, 'GET', '/api/me')).text).id
  assert.equal((await signOut(kidId)).status, 404) // a kid's account is out of reach here
  assert.equal((await ask(kid, 'GET', '/api/me')).status, 200)
  assert.equal((await signOut(parent.id)).status, 200)
  assert.equal((await ask(mom, 'GET', '/api/me')).status, 401)
  mom = await signIn('jones-home', `${PRIVATE} Mom`) // the password still works
  assert.equal((await ask(mom, 'GET', '/api/me')).status, 200)
})
test('a trial ends on its date, which pauses the family until it gets more time', async () => {
  const set = (status: string, trialEnds?: string | null) =>
    ask(boss, 'PUT', `/api/platform/families/${jones}`, { status, note: '', trialEnds })
  const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
  const me = async (cookie: string) => JSON.parse((await ask(cookie, 'GET', '/api/me')).text)
  const working = async () => (await allFamilies()).some(f => f.id === jones)
  assert.equal((await set('trial', soon(-1))).status, 400)
  assert.equal((await set('trial', 'someday')).status, 400)
  const ends = soon(3)
  assert.equal((await set('trial', ends)).status, 200)
  assert.equal((await row('jones-home')).trial_ends_at, ends)
  assert.deepEqual([(await me(mom)).trialEnds, (await me(kid)).trialEnds], [ends, null]) // kids are not told
  assert.equal((await set('trial')).status, 200)
  assert.equal((await row('jones-home')).trial_ends_at, ends) // leaving it out keeps it

  await platform.query(`update families set trial_ends_at=now()-interval '1 second' where id=$1`, [jones])
  const contact = (email: string) => ask(boss, 'PUT', '/api/platform/contact', { email })
  assert.equal((await contact('nope')).status, 400)
  assert.equal((await contact('Hello@example.com')).status, 200)
  assert.deepEqual((await me(mom)).paused, { status: 'ended', note: '', contact: 'hello@example.com' })
  assert.deepEqual((await me(kid)).paused, {})
  assert.equal((await ask(mom, 'GET', '/api/chores')).status, 403)
  assert.equal(await working(), false)
  assert.equal((await set('active')).status, 200) // an active family has no trial to end
  assert.deepEqual([(await ask(mom, 'GET', '/api/chores')).status, (await me(mom)).trialEnds], [200, null])
  assert.deepEqual((await me(mom)).license, { status: 'active', contact: 'hello@example.com' })
  assert.equal((await me(kid)).license, null)
  assert.equal((await set('trial', soon(30))).status, 200)
  assert.equal((await ask(mom, 'GET', '/api/chores')).status, 200)
  assert.equal((await set('trial', null)).status, 200)
  assert.deepEqual([(await row('jones-home')).trial_ends_at, await working()], [null, true])
  const log = (await view()).log.map((l: any) => l.what)
  for (const line of ['Changed when the trial ends', 'Took away the end of the trial'])
    assert.ok(log.includes(line), line)
})
test('deleting needs the name typed, can be undone, and erases for good after 30 days', async () => {
  const made = JSON.parse((await ask(boss, 'POST', '/api/platform/families', { name: 'Gone Soon' })).text)
  assert.equal(made.name, 'gone-soon')
  const family = (await familyByName('gone-soon'))!
  const act = (what: string, body: object = {}) =>
    ask(boss, 'POST', `/api/platform/families/${family.id}/${what}`, body)
  const code = JSON.parse((await act('code')).text).code // replaces the first one
  const join = (c: string, name: string) =>
    ask('', 'POST', '/api/register', { family: 'gone-soon', name, password: PASS, code: c })
  assert.equal((await join(made.code, 'Mom')).status, 400)
  const parent = await join(code, 'Mom')
  assert.equal(parent.status, 200)
  assert.equal((await act('code')).status, 409) // it has an admin now

  assert.equal((await act('delete', { name: 'jones-home' })).status, 400)
  assert.equal((await ask(parent.cookie, 'GET', '/api/me')).status, 200)
  assert.equal((await act('delete', { name: 'gone-soon' })).status, 200)
  assert.equal((await ask(parent.cookie, 'GET', '/api/me')).status, 401)
  assert.equal(await signIn('gone-soon', 'Mom'), '')
  assert.equal((await act('restore')).status, 200)
  assert.equal((await ask(parent.cookie, 'GET', '/api/me')).status, 200)

  await act('delete', { name: 'gone-soon' })
  await superAdmin.eraseOld()
  assert.ok(await row('gone-soon')) // too early
  await platform.query(`update families set deleted_at=now()-interval '31 days' where id=$1`, [family.id])
  await superAdmin.eraseOld()
  assert.equal(await row('gone-soon'), undefined)
  assert.equal(
    (await one(platform, 'select to_regnamespace($1) is null as gone', [family.schema])).gone,
    true,
  )
  assert.equal(
    (await one(platform, 'select count(*)::int n from pg_roles where rolname=$1', [family.schema])).n,
    0,
  )
  assert.equal((await act('restore')).status, 404)
  assert.equal(await peopleIn('jones-home'), 2)
  await migrate() // and the app still starts

  const home = (await familyByName('home'))!
  const first = await ask(boss, 'POST', `/api/platform/families/${home.id}/delete`, { name: 'home' })
  assert.equal(first.status, 409)
  const log = (await view()).log.map((l: any) => `${l.who}: ${l.what}`)
  for (const line of ['evan: Deleted the family', 'evan: Brought the family back', 'evan: Added the family'])
    assert.ok(log.includes(line), line)
  assert.ok(log.some((l: string) => l.startsWith('Pitch In: Erased for good')))
})
test('a new family gets a free ID made from its last name', async () => {
  const add = async (last: string) => (await addFamily(last, '', true)).name
  assert.equal(await add('Garcia'), 'garcia')
  assert.equal(await add(' García '), 'garcia-family') // the same letters without the accent
  // Two at the same moment never get the same one.
  const both = await Promise.all([add('GARCIA'), add('garcia')])
  assert.ok(both.includes('garcia-home'), both.join())
  assert.match(
    both.find(name => name !== 'garcia-home')!,
    /^garcia-\d{3}$/,
  )
  for (const [last, id] of [
    ["O'Brien", 'obrien'],
    ['van der Berg', 'van-der-berg'],
    ['Sørensen', 'sorensen'],
    ['Li', 'li-family'], // an ID has at least 3 letters
  ])
    assert.equal(await add(last), id)
  assert.match(await add('王'), /^family-\d{3}$/)
  const long = await add('Wolfeschlegelsteinhausenbergerdorff')
  assert.ok(long.length <= 30 && (await familyByName(long)), long)
  await platform.query(`update families set deleted_at=now() where name='obrien'`)
  assert.equal(await add('OBrien'), 'obrien-family') // a deleted one can come back
  await platform.query(`update families set deleted_at=null where name='obrien'`)
})
test('parents can start a family only while sign-ups are open', async () => {
  const start = (more = {}) =>
    ask('', 'POST', '/api/families', {
      family: 'New Home',
      email: 'parent@example.com',
      name: 'Dad',
      password: PASS,
      ...more,
    })
  const open = async () => JSON.parse((await ask('', 'GET', '/api/name')).text).signups
  assert.equal(await open(), false)
  assert.equal((await start()).status, 404)
  assert.equal((await ask(boss, 'PUT', '/api/platform/signups', { on: true })).status, 200)
  assert.equal(await open(), true)
  for (const bad of [
    { email: 'nope' },
    { email: ' ' },
    { password: 'short' },
    { name: '!' },
    { family: '' },
    { family: ' ' },
  ])
    assert.equal((await start(bad)).status, 400, JSON.stringify(bad))
  assert.equal(await row('new-home'), undefined) // nothing is left behind by a failed try
  const dad = await start()
  assert.equal(dad.status, 200)
  assert.match((await ask(dad.cookie, 'GET', '/api/me')).text, /"role":"admin"/)
  assert.equal((await start({ name: 'Thief' })).status, 409)
  // Another family with the same last name gets an ID of its own, and is told which.
  const same = await start({ name: 'Second Dad', email: 'second@example.com' })
  assert.deepEqual([same.status, JSON.parse(same.text).family], [200, 'new-home-family'])
  assert.equal(
    JSON.parse((await ask(same.cookie, 'GET', '/api/admin/family-code')).text).family,
    'new-home-family',
  )
  const f = await row('new-home')
  assert.deepEqual([f.started, f.status, f.email], [true, 'trial', 'parent@example.com'])
  assert.equal(Math.round((Date.parse(f.trial_ends_at) - Date.now()) / 86_400_000), 60)
  // The email address is what a parent logs in with, however it is typed, and it belongs to one parent only.
  const enter = (name: string, password = PASS, family = '') =>
    ask('', 'POST', '/api/login', { family, name, password })
  const entered = await enter(' Parent@Example.com ', PASS, 'jones-home')
  assert.deepEqual([entered.status, JSON.parse(entered.text).family], [200, 'new-home'])
  const no = [await enter('parent@example.com', 'wrong password'), await enter('nobody@example.com')]
  assert.deepEqual([no[0].status, no[0].text], [no[1].status, no[1].text])
  assert.equal(no[0].status, 401)
  assert.equal((await start({ family: 'second-home', email: 'PARENT@example.com' })).status, 409)
  assert.equal(await row('second-home'), undefined)

  // A second parent joins with the family code and their own address. Until they are made an admin they get nothing more.
  const { code } = JSON.parse((await ask(dad.cookie, 'PUT', '/api/admin/family-code', { on: true })).text)
  assert.equal(
    JSON.parse((await ask(dad.cookie, 'GET', '/api/admin/family-code')).text).family,
    'new-home', // for the link that fills it in
  )
  const join = (name: string, email: string, typed = code) =>
    ask('', 'POST', '/api/register', { family: 'new-home', code: typed, name, email, password: PASS })
  assert.equal((await join('Mum', 'parent@example.com')).status, 409)
  assert.doesNotMatch((await join('Mum', 'parent@example.com', 'wrong')).text, /already uses/)
  assert.equal(await peopleIn('new-home'), 1) // a taken address leaves nobody behind
  assert.equal((await join('Mum', 'mum@example.com')).status, 200)
  const mum = await enter('mum@example.com')
  assert.match((await ask(mum.cookie, 'GET', '/api/me')).text, /"role":"member"/)
  assert.equal((await row('new-home')).email, 'parent@example.com')
  const own = await ask(mum.cookie, 'PUT', '/api/account/email', { email: 'x@example.com', password: PASS })
  assert.equal(own.status, 403)
  assert.equal((await join('Sam', '')).status, 200) // a kid gives none
  assert.ok(!(await ask(boss, 'GET', '/api/platform/users')).text.includes('mum@'))
  mails.length = 0
  await forgot('', 'MUM@example.com')
  await until('the email', async () => mails.length === 1)
  assert.equal(mails[0].to, 'mum@example.com')
  mails.length = 0
  await ask(boss, 'PUT', '/api/platform/signups', { on: false })
  assert.equal((await start({ family: 'another' })).status, 404)
})
const forgot = (family: string, name: string) => ask('', 'POST', '/api/forgot', { family, name })
const useCode = (family: string, code: string, password: string) =>
  ask('', 'POST', '/api/reset', { family, code, password })
const settle = () => new Promise(r => setTimeout(r, 700)) // time for an email that should not come
const lastCode = () => /pitchin\.test\/#\/reset\/jones-home\/([\w-]+)/.exec(mails.at(-1)!.text)![1]
const MOM = `${PRIVATE} Mom`
test('a parent gets a link by email, which works once and signs every device out', async () => {
  const own = (email: string, password = PASS, who = mom) =>
    ask(who, 'PUT', '/api/account/email', { email, password })
  await forgot('jones-home', MOM) // no address yet
  assert.equal((await own('mom@example.com', 'not my password')).status, 403)
  assert.equal((await own('mom@example.com', PASS, kid)).status, 403)
  assert.equal((await own('nope')).status, 400)
  assert.equal((await own('mom@example.com, thief@example.com')).status, 400)
  assert.equal((await own('mom@example.com')).status, 200)
  assert.match((await ask(mom, 'GET', '/api/account')).text, /mom@example.com/)
  assert.ok(!(await ask(kid, 'GET', '/api/account')).text.includes('mom@'))

  // The answer is the same whoever is asked about, and only a parent gets an email.
  const answers = [
    await forgot('nobody-home', MOM),
    await forgot('jones-home', 'Nobody'),
    await forgot('jones-home', `${PRIVATE} Kid`),
  ]
  await settle()
  assert.equal(mails.length, 0)
  answers.push(await forgot('Jones Home', MOM.toLowerCase()))
  assert.deepEqual([...new Set(answers.map(a => `${a.status} ${a.text}`))], ['200 {"ok":true}'])
  await until('the email', async () => mails.length === 1)
  assert.equal(mails[0].to, 'mom@example.com')
  const code = lastCode()
  assert.equal((await ask(mom, 'GET', '/api/me')).status, 200) // asking alone changes nothing

  assert.equal((await useCode('jones-home', 'guess', 'brand new password')).status, 400)
  assert.equal((await useCode('home', code, 'brand new password')).status, 400) // another family's link
  assert.equal((await useCode('nobody-home', code, 'brand new password')).status, 400)
  assert.equal((await useCode('jones-home', code, 'short')).status, 400) // and does not use the link up
  const tries = await Promise.all([1, 2, 3].map(() => useCode('jones-home', code, 'brand new password')))
  assert.deepEqual(tries.map(t => t.status).sort(), [200, 400, 400])
  assert.equal((await ask(mom, 'GET', '/api/me')).status, 401)
  mom = tries.find(t => t.status === 200)!.cookie
  assert.match((await ask(mom, 'GET', '/api/me')).text, /Zebra Mom/)
  assert.equal(await signIn('jones-home', MOM), '') // the old password is gone
  assert.equal((await ask(kid, 'GET', '/api/me')).status, 200) // the kid notices nothing
})
test('links run out, stop when the address changes, and cannot flood an inbox', async () => {
  const jonesFamily = (await familyByName('jones-home'))!
  const clear = () => inFamily(jonesFamily, () => pool.query('delete from resets'))
  await clear()
  mails.length = 0
  await forgot('jones-home', MOM)
  await until('the email', async () => mails.length === 1)
  await inFamily(jonesFamily, () => pool.query(`update resets set expires_at=now()-interval '1 second'`))
  assert.equal((await useCode('jones-home', lastCode(), 'brand new password')).status, 400)

  await clear()
  mails.length = 0
  await Promise.all(Array.from({ length: 9 }, () => forgot('jones-home', MOM)))
  await until('five emails', async () => mails.length === 5)
  await settle()
  assert.equal(mails.length, 5)

  const code = lastCode()
  const change = await ask(boss, 'PUT', `/api/platform/families/${jones}/email`, { email: 'new@example.com' })
  assert.equal(change.status, 200)
  await until('a word to the old address', async () => mails.length === 6)
  assert.equal(mails[5].to, 'mom@example.com')
  assert.ok(!mails[5].text.includes('new@'))
  assert.equal((await useCode('jones-home', code, 'brand new password')).status, 400)
})
test('the super admin can send a link, but not to a kid, and never sees it', async () => {
  mails.length = 0
  const { users } = JSON.parse((await ask(boss, 'GET', '/api/platform/users')).text)
  const send = (user: number) => ask(boss, 'POST', `/api/platform/families/${jones}/users/${user}/reset`, {})
  const kidId = JSON.parse((await ask(kid, 'GET', '/api/me')).text).id
  assert.equal((await send(kidId)).status, 409)
  const sent = await send(users.find((u: any) => u.name === MOM).id)
  assert.deepEqual([sent.status, sent.text], [200, '{"ok":true}'])
  await until('the email', async () => mails.length === 1)
  assert.equal(mails[0].to, 'new@example.com')
  const overview = (await ask(boss, 'GET', '/api/platform')).text
  assert.ok(!overview.includes(lastCode()))
  assert.equal((await ask(boss, 'POST', '/api/platform/test-email', { to: 'me@example.com' })).status, 200)
  assert.equal(mails[1].to, 'me@example.com')
})
test('a parent gives a kid a new password, but not another parent', async () => {
  const people = JSON.parse((await ask(mom, 'GET', '/api/admin')).text).people
  const idOf = (name: string) => people.find((p: any) => p.name === `${PRIVATE} ${name}`).id
  const set = (who: string, id: number, password = 'kid new password') =>
    ask(who, 'POST', `/api/admin/people/${id}/password`, { password })
  assert.equal((await set(kid, idOf('Mom'))).status, 403)
  assert.equal((await set(mom, idOf('Mom'))).status, 403)
  assert.equal((await set(mom, idOf('Kid'), 'short')).status, 400)
  assert.equal((await set(mom, 999_999)).status, 404)
  assert.equal((await set(mom, idOf('Kid'))).status, 200)
  assert.equal((await ask(kid, 'GET', '/api/me')).status, 401)
  const again = await ask('', 'POST', '/api/login', {
    family: 'jones-home',
    name: `${PRIVATE} Kid`,
    password: 'kid new password',
  })
  assert.equal(again.status, 200)
})
test('a parent changes minutes and says why, and the kid sees it', async () => {
  const me = async () => JSON.parse((await ask(kid2, 'GET', '/api/me')).text)
  const kid2 = (
    await ask('', 'POST', '/api/login', {
      family: 'jones-home',
      name: `${PRIVATE} Kid`,
      password: 'kid new password',
    })
  ).cookie
  const { id, minutes: before } = await me()
  const change = (who: string, minutes: number, reason: string, to = id) =>
    ask(who, 'POST', `/api/admin/people/${to}/minutes`, { minutes, reason })
  await inFamily((await familyByName('jones-home'))!, () =>
    pool.query('update play_settings set chores=true'),
  )
  assert.equal((await change(kid2, 30, 'Please')).status, 403)
  assert.equal((await change(mom, 30, '  ')).status, 400)
  assert.equal((await change(mom, 0, 'Nothing')).status, 400)
  assert.equal((await change(mom, 1.5, 'Half')).status, 400)
  assert.equal((await change(mom, 30, 'Birthday', 999_999)).status, 404)
  assert.equal((await change(mom, 30, ' Birthday ')).status, 200)
  assert.equal((await change(mom, -10, 'Counted twice')).status, 200)
  assert.equal((await me()).minutes, before + 20 * 100_000)
  const tooMuch = await change(mom, -1000, 'Too much')
  assert.deepEqual([tooMuch.status, /has only \d+ minutes/.test(tooMuch.text)], [409, true])
  const { lines } = JSON.parse((await ask(kid2, 'GET', '/api/ledger')).text)
  assert.deepEqual(
    lines.slice(0, 2).map((l: any) => [l.kind, l.amount, l.note, l.by]),
    [
      ['adjust', -10 * 100_000, 'Counted twice', MOM],
      ['adjust', 30 * 100_000, 'Birthday', MOM],
    ],
  )
  const { audit } = await import('../src/ledger.ts')
  assert.deepEqual(await inFamily((await familyByName('jones-home'))!, () => audit(pool)), [])
})
test('one market key serves every family, with one lookup for all of them, and is never shown', async () => {
  const { followMarket, myFund, setFundSource, turnFund } = await import('../src/fund.ts')
  const { turnBank } = await import('../src/bank.ts')
  const KEY = 'SHAREDKEY123'
  await addFamily('market-one')
  await addFamily('market-two')
  const both = await Promise.all(['market-one', 'market-two'].map(async n => (await familyByName(n))!))
  const each = <T>(work: () => Promise<T>) => Promise.all(both.map(f => inFamily(f, work)))
  await each(async () => {
    await turnBank(true)
    await turnFund(true)
    await assert.rejects(setFundSource(true), /not set up/)
    await assert.rejects(setFundSource(true, 'FAMILYKEY123'), /do not need/)
  })
  const save = (cookie: string, key: string) => ask(cookie, 'PUT', '/api/platform/market-key', { key })
  assert.equal((await save(mom, KEY)).status, 404)
  assert.equal((await save(boss, 'no spaces allowed')).status, 400)
  assert.equal((await save(boss, KEY)).status, 200)
  assert.equal((await view()).market.ready, true)
  await each(() => setFundSource(true))
  await each(() => pool.query(`update play_settings set fund_after=now()-interval '1 hour'`))
  const seen: string[] = []
  const lookUp = async (key: string) => {
    seen.push(key)
    return [{ closed: new Date(Date.now() - 60_000), change: 200 }]
  }
  const price = async () => ((await myFund(pool, 0)) as any).funds.find((f: any) => f.id === 'market').price
  const before = await each(price)
  for (const family of both) await inFamily(family, () => followMarket(lookUp))
  assert.deepEqual(seen, [KEY])
  assert.deepEqual(
    await each(price),
    before.map(p => Math.round(p * 1.02)),
  )
  const shown = JSON.stringify([await view(), await each(() => myFund(pool, 0))])
  assert.ok(!shown.includes(KEY))

  const again = () => each(() => pool.query('update play_settings set fund_look_at=now()'))
  await platform.query('update settings set market_look_at=now()')
  await again()
  await inFamily(both[0], () => followMarket(async () => Promise.reject(new Error(`bad key ${KEY}`))))
  const trouble = (await view()).market.trouble
  assert.ok(trouble && !trouble.includes(KEY))
  assert.equal((await save(boss, '')).status, 200)
  await again()
  await each(() => followMarket(lookUp))
  assert.equal(seen.length, 1)
  assert.match(((await inFamily(both[0], () => myFund(pool, 0))) as any).trouble, /not set up/)
})
test('signing out ends it, and a new password signs every device out', async () => {
  const { code } = await superAdmin.adminCode('evan')
  const next = await ask('', 'POST', '/api/platform/start', {
    name: 'evan',
    code,
    password: 'another password',
  })
  assert.equal((await ask(boss, 'GET', '/api/platform')).status, 404)
  assert.equal((await ask(next.cookie, 'GET', '/api/platform')).status, 200)
  assert.equal((await ask(next.cookie, 'POST', '/api/platform/logout', {})).status, 200)
  assert.equal((await ask(next.cookie, 'GET', '/api/platform')).status, 404)
})
test('behind a proxy, wrong passwords from one visitor do not lock another out', async () => {
  const base = `http://127.0.0.1:${PORT + 1}`
  run('src/server.ts', { PORT: String(PORT + 1), PROXIES: '1' })
  await until('the server behind a proxy', async () => (await fetch(base + '/readyz')).ok)
  // The proxy adds the last address. Anything before it was typed by the visitor, so it must not count.
  const attempt = async (forwarded: string) =>
    (
      await fetch(base + '/api/login', {
        method: 'POST',
        headers: { 'x-pitchin': '1', 'content-type': 'application/json', 'x-forwarded-for': forwarded },
        body: JSON.stringify({ family: 'jones-home', name: 'Nobody', password: 'wrong' }),
      })
    ).status
  for (let i = 0; i < 10; i++) assert.equal(await attempt(`10.0.0.${i}, 203.0.113.5`), 401)
  assert.equal(await attempt('10.0.0.99, 203.0.113.5'), 429)
  assert.equal(await attempt('203.0.113.6'), 401)
})
