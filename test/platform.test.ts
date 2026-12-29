// The super admin's page: only they get in, it shows no family's private life, and pausing and deleting work.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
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
async function ask(cookie: string, method: string, path: string, body?: unknown, base = BASE) {
  const r = await fetch(base + path, {
    method,
    headers: { cookie, 'x-pitchin': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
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
  run('src/server.ts')
  await until('the app', async () => (await fetch(BASE + '/readyz')).ok)
  mom = await signIn('jones-home', `${PRIVATE} Mom`)
  kid = await signIn('jones-home', `${PRIVATE} Kid`)
})
after(async () => {
  for (const p of started) p.kill('SIGKILL')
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
    '/api/platform/families/:id': { status: 'paused', note: '' },
    '/api/platform/families/:id/delete': { name: 'jones-home' },
  }
  for (const { method, url } of found)
    for (const cookie of tries)
      for (const spelled of [url, url.replace('/api', '/%61pi'), url.replace('platform', 'platf%6Frm')]) {
        if (/login|start/.test(url) && !cookie.startsWith('session')) continue // the sign-in page itself is open
        const r = await ask(cookie, method, spelled.replace(':id', String(jones)), bodies[url])
        assert.equal(r.status, 404, `${method} ${spelled} with ${cookie.slice(0, 12)} gave ${r.status}`)
      }
  assert.equal(await state(), before)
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
test('it shows how many people a family has, but nothing about them', async () => {
  const { text } = await ask(boss, 'GET', '/api/platform')
  assert.ok(!text.includes(PRIVATE))
  const f = await row('jones-home')
  assert.deepEqual([f.people, f.status, f.email], [2, 'trial', null])
  assert.deepEqual(Object.keys(f).sort(), [
    'created_at',
    'deleted_at',
    'email',
    'erased_at',
    'first',
    'id',
    'name',
    'note',
    'people',
    'status',
  ])
})
test('a paused family keeps its data, parents see why, and it can come back', async () => {
  const set = (status: string, note = '') =>
    ask(boss, 'PUT', `/api/platform/families/${jones}`, { status, note })
  assert.equal((await set('paused', 'Your card did not work')).status, 200)
  const me = async (cookie: string) => JSON.parse((await ask(cookie, 'GET', '/api/me')).text).paused
  assert.deepEqual(await me(mom), { status: 'paused', note: 'Your card did not work' })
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
  assert.equal((await row('jones-home')).people, 2)
  assert.ok(!(await one(platform, `select 1 from log where what like '%card%'`)))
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
  assert.equal((await row('jones-home')).people, 2)
  await migrate() // and the app still starts

  const home = (await familyByName('home'))!
  const first = await ask(boss, 'POST', `/api/platform/families/${home.id}/delete`, { name: 'home' })
  assert.equal(first.status, 409)
  const log = (await view()).log.map((l: any) => `${l.who}: ${l.what}`)
  for (const line of ['evan: Deleted the family', 'evan: Brought the family back', 'evan: Added the family'])
    assert.ok(log.includes(line), line)
  assert.ok(log.some((l: string) => l.startsWith('Pitch In: Erased for good')))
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
    { family: 'x' },
  ])
    assert.equal((await start(bad)).status, 400, JSON.stringify(bad))
  assert.equal(await row('new-home'), undefined) // nothing is left behind by a failed try
  const dad = await start()
  assert.equal(dad.status, 200)
  assert.match((await ask(dad.cookie, 'GET', '/api/me')).text, /"role":"admin"/)
  assert.equal((await start({ name: 'Thief' })).status, 409)
  const f = await row('new-home')
  assert.deepEqual([f.people, f.status, f.email], [1, 'trial', 'parent@example.com'])
  await ask(boss, 'PUT', '/api/platform/signups', { on: false })
  assert.equal((await start({ family: 'another' })).status, 404)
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
