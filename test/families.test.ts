// Many families in one copy: whatever one family tries, it must not see or change anything of another.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { after, before, test } from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
process.env.FAMILIES = 'many' // read when the modules below load
const { all, familyId, inFamily, lockNumber, one, platform, pool } = await import('../src/db.ts')
const { addFamily, familyByName } = await import('../src/families.ts')
const { migrate } = await import('../src/migrate.ts')
const { addTo, assignChore, listOf, turnChores } = await import('../src/chores.ts')
const { putInBank, turnBank } = await import('../src/bank.ts')
const { buyBond, turnBonds } = await import('../src/bonds.ts')
const { buyFund, turnFund } = await import('../src/fund.ts')
const { giveBadge, familyBadges, makeBadge } = await import('../src/family-badges.ts')
const { startJar } = await import('../src/jar.ts')
const { askForLoan, decideLoan, familyLoans, setLoanTerms, turnBorrowing } = await import('../src/loans.ts')
const { askForRaise } = await import('../src/raises.ts')
const { turnInflation } = await import('../src/prices.ts')
const { addPerson, grant, setFamilyCode } = await import('../src/users.ts')
const { createQuestion } = await import('../src/questions.ts')
const routes = await Promise.all([
  import('../src/routes/signin.ts').then(m => m.signInRoutes),
  import('../src/routes/reading.ts').then(m => m.readingRoutes),
  import('../src/routes/trading.ts').then(m => m.tradingRoutes),
  import('../src/routes/chores.ts').then(m => m.choreRoutes),
  import('../src/routes/bank.ts').then(m => m.bankRoutes),
  import('../src/routes/admin.ts').then(m => m.adminRoutes),
  import('../src/routes/account.ts').then(m => m.accountRoutes),
  import('../src/routes/tablets.ts').then(m => m.tabletRoutes),
])
type Family = { id: number; schema: string }

const PORT = 20_000 + (process.pid % 20_000)
const BASE = `http://127.0.0.1:${PORT}`
const PASS = 'a long password'
const MARK = 'Zebra' // in everything the Jones family has, so it stands out wherever it should not be
const owner = new pg.Client(process.env.DATABASE_URL) // may open every table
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
async function ask(cookie: string, method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, {
    method,
    headers: { cookie, 'x-pitchin': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, text: await r.text(), cookie: (r.headers.getSetCookie()[0] ?? '').split(';')[0] }
}
/** Changes when any row in any of the family's tables does. */
async function fingerprint({ schema }: Family) {
  const tables = await all(owner, 'select tablename t from pg_tables where schemaname=$1 order by 1', [
    schema,
  ])
  const sums: Record<string, string> = {}
  for (const { t } of tables)
    sums[t] = (
      await one(
        owner,
        `select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) m from "${schema}"."${t}" x`,
      )
    ).m
  return sums
}
let home: Family, smith: Family, jones: Family
let smithCode = ''
let mom = '' // the Smith admin's cookie
let sam = '' // and a Smith child's
const jonesIds: Record<string, number> = {}

before(async () => {
  await owner.connect()
  await migrate()
  smithCode = (await addFamily('Smith Home')).code
  await addFamily('jones-home')
  ;[home, smith, jones] = (await Promise.all(
    ['home', 'smith-home', 'jones-home'].map(familyByName),
  )) as Family[]
  run('src/server.ts')
  await until('the app', async () => (await fetch(BASE + '/readyz')).ok)
})
after(async () => {
  for (const p of started) p.kill('SIGKILL')
  await owner.end()
  await pool.end()
})

test('a database used at home becomes the first family, and new ones get their own tables', async () => {
  assert.equal(home.schema, 'public')
  assert.deepEqual([smith.schema, jones.schema], [`family_${smith.id}`, `family_${jones.id}`])
  await assert.rejects(addFamily('smith-home'), /taken/)
  await assert.rejects(addFamily('x; drop schema public'), /letters, numbers or dashes/)
  await migrate() // starting again changes nothing
  assert.equal((await all(platform, 'select 1 from families')).length, 3)
})
test('database work without a family fails instead of guessing', async () => {
  await assert.rejects(pool.query('select 1'), /no family was chosen/)
  await assert.rejects(pool.connect(), /no family was chosen/)
  assert.throws(familyId, /no family was chosen/)
})
test('the database refuses to open another family, or the list of families', async () => {
  for (const table of [`${jones.schema}.users`, 'public.users', 'platform.families'])
    await assert.rejects(
      inFamily(smith, () => pool.query(`select * from ${table}`)),
      /permission denied/,
    )
  await assert.rejects(
    inFamily(smith, () => pool.query(`update ${jones.schema}.play_settings set chores=true`)),
    /permission denied/,
  )
})
test('many at once never mix, even while sharing connections', async () => {
  const seen = await Promise.all(
    Array.from({ length: 300 }, (_, i) => {
      const family = [home, smith, jones][i % 3]
      return inFamily(family, async () => {
        const { schema } = await one(pool, 'select current_schema() as schema, pg_sleep(random() / 100)')
        return schema === family.schema && familyId() === family.id
      })
    }),
  )
  assert.ok(seen.every(Boolean))
  assert.notEqual(
    inFamily(smith, () => lockNumber(7217)),
    inFamily(jones, () => lockNumber(7217)),
  )
})
test('only the setup code makes the first admin, and only once', async () => {
  const join = (family: string, name: string, code: string) =>
    ask('', 'POST', '/api/register', { family, name, password: PASS, code })
  for (const [family, code] of [
    ['smith-home', ''],
    ['smith-home', 'guess'],
    ['jones-home', smithCode],
    ['nobody-home', smithCode],
  ])
    assert.equal((await join(family, 'Burglar', code)).status, 400)
  const first = await join(' Smith Home ', 'Mom', smithCode)
  assert.equal(first.status, 200)
  mom = first.cookie
  assert.match((await ask(mom, 'GET', '/api/me')).text, /"role":"admin"/)
  assert.equal(JSON.parse((await ask(mom, 'GET', '/api/me')).text).settings.chores, true) // where a family starts
  assert.equal((await join('smith-home', 'Second', smithCode)).status, 400)
})
test('the same name can be in two families, and each signs in only to its own', async () => {
  await inFamily(smith, async () => {
    await turnChores(pool, true)
    await addPerson('Sam', PASS, 'member')
  })
  await inFamily(jones, async () => {
    // Jones has more of everything, so many of its ids do not exist in the Smith family.
    await turnChores(pool, true)
    for (const part of [turnBank, turnBonds, turnFund, turnInflation]) await part(true)
    const boss = await addPerson(`${MARK} Boss`, PASS, 'admin')
    const other = await addPerson(`${MARK} Other`, PASS, 'admin')
    const kid = await addPerson('Sam', `${PASS} two`, 'member')
    for (let i = 0; i < 12; i++) await addPerson(`${MARK} Kid ${i}`, PASS, 'member')
    await grant(pool, kid, 100 * 100_000 * 5, true)
    for (let i = 0; i < 8; i++) {
      await addTo(pool, 'chores', `${MARK} chore ${i}`, 20)
      await addTo(pool, 'rewards', `${MARK} reward ${i}`, 20)
    }
    const chore = (await listOf(pool, 'chores')).find(c => c.name === `${MARK} chore 7`)!.id
    await assignChore(boss, kid, chore)
    await askForRaise(kid, chore, 60, `${MARK} works very hard`)
    await turnBorrowing(true)
    await addTo(pool, 'rewards', `${MARK} trip`, 600)
    const [reward, trip] = ['reward 0', 'trip'].map(
      async n => (await listOf(pool, 'rewards')).find(r => r.name === `${MARK} ${n}`)!.id,
    )
    await setLoanTerms(pool, 5, 10, 600, 4, 5, 2)
    const saver = await addPerson(`${MARK} Saver`, PASS, 'member')
    await grant(pool, saver, 5 * 100_000, true)
    await askForLoan(saver, await reward, 20, 5)
    await grant(pool, other, 50 * 100_000, true)
    await askForLoan(other, await trip, 600, 50)
    await decideLoan(boss, (await familyLoans(pool)).find(l => l.user_id === other)!.id, true)
    await startJar(pool, boss, `${MARK} night`, 200)
    await makeBadge(pool, `${MARK} badge`, `${MARK} was kind`, 5)
    await giveBadge(boss, (await familyBadges(pool))[0].id, kid)
    await putInBank(kid, 20)
    await buyBond(kid, 3, 20)
    await buyFund(kid, 'steady', 20)
    await setFamilyCode(pool, true)
    for (let i = 0; i < 4; i++)
      jonesIds.question = await createQuestion(boss, {
        title: `Will the ${MARK} win ${i}?`,
        category: 'Sports',
        closesAt: new Date(Date.now() + 36e5),
        outcomes: [],
        resolverId: other,
        reviewerId: boss,
      })
  })
  const login = (family: string, password: string) =>
    ask('', 'POST', '/api/login', { family, name: 'sam', password })
  const ours = await login('smith-home', PASS)
  assert.equal(ours.status, 200)
  sam = ours.cookie
  assert.equal((await login('jones-home', `${PASS} two`)).status, 200)
  const wrong = await login('jones-home', PASS) // right in the Smith family only
  const nowhere = await login('nobody-home', PASS)
  assert.deepEqual([wrong.status, wrong.text], [nowhere.status, nowhere.text])
  assert.equal(wrong.status, 401)
})
test('a name that only one family has is enough to sign in, and nothing tells which names exist', async () => {
  const login = (name: string, password: string, family?: string) =>
    ask('', 'POST', '/api/login', { name, password, ...(family === undefined ? {} : { family }) })
  const boss = await login(` ${MARK} boss `, PASS)
  assert.equal(boss.status, 200)
  assert.equal(JSON.parse(boss.text).family, 'jones-home')
  assert.match(boss.cookie, new RegExp(`^session=${jones.id}\\.`))
  assert.equal((await login('Mom', PASS, ' ')).status, 200)
  const both = await login('Sam', PASS) // right in one family, but two have a Sam
  const wrong = await login(`${MARK} Boss`, 'not the password')
  const nobody = await login('Nobody Here', PASS)
  assert.equal(both.status, 401)
  for (const other of [wrong, nobody]) assert.deepEqual([other.status, other.text], [both.status, both.text])
})
test('a cookie cannot be pointed at another family', async () => {
  const token = mom.replace(/^session=\d+\./, '')
  assert.notEqual(token, mom)
  for (const id of [jones.id, home.id, 999, 0, `${jones.id}.${smith.id}`, '', -1])
    assert.equal((await ask(`session=${id}.${token}`, 'GET', '/api/me')).status, 401)
  assert.equal((await ask(`session=${token}`, 'GET', '/api/me')).status, 401)
})
test('people change their own password and picture, and only their family sees it', async () => {
  const lee = await inFamily(smith, () => addPerson('Lee', PASS, 'member'))
  const login = async (password: string) =>
    ask('', 'POST', '/api/login', { family: 'smith-home', name: 'Lee', password })
  const [here, there] = [(await login(PASS)).cookie, (await login(PASS)).cookie]
  const change = (old: string, password: string) =>
    ask(here, 'POST', '/api/account/password', { old, password })
  assert.equal((await change('not it', 'a newer password')).status, 403)
  assert.equal((await change(PASS, 'short')).status, 400)
  assert.equal((await change(PASS, 'a newer password')).status, 200)
  assert.equal((await ask(here, 'GET', '/api/me')).status, 200)
  assert.equal((await ask(there, 'GET', '/api/me')).status, 401)
  assert.equal((await login(PASS)).status, 401)
  assert.equal((await login('a newer password')).status, 200)

  const avatar = async () => JSON.parse((await ask(here, 'GET', '/api/me')).text).avatar as string | null
  const put = (what: string, value: string) =>
    ask(here, 'PUT', `/api/account/${what}`, { [what === 'photo' ? 'jpeg' : what]: value })
  assert.equal((await put('avatar', '🦊')).status, 200)
  assert.equal(await avatar(), '🦊')
  assert.equal((await put('avatar', '<b>')).status, 400)
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500, 7)])
  assert.equal((await put('photo', Buffer.from('<svg>'.repeat(50)).toString('base64'))).status, 400)
  assert.equal(
    (await put('photo', Buffer.concat([jpeg, Buffer.alloc(100_000)]).toString('base64'))).status,
    400,
  )
  assert.equal((await put('photo', jpeg.toString('base64'))).status, 200)
  const photo = `/api/people/${lee}/photo/${await avatar()}`
  const seen = await fetch(BASE + photo, { headers: { cookie: mom } })
  assert.equal(seen.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await seen.arrayBuffer()), jpeg)
  const jones = await ask('', 'POST', '/api/login', { name: `${MARK} Boss`, password: PASS })
  assert.equal((await ask(jones.cookie, 'GET', photo)).status, 404)
  assert.equal((await ask('', 'GET', photo)).status, 401)
  // A parent can take a picture down. Another kid cannot.
  assert.equal((await ask(sam, 'DELETE', `/api/admin/people/${lee}/photo`)).status, 403)
  assert.equal((await ask(mom, 'DELETE', `/api/admin/people/${lee}/photo`)).status, 200)
  assert.equal((await ask(mom, 'GET', photo)).status, 404)
  assert.equal(await avatar(), null)
})
test('a family tablet shows and opens only its own family', async () => {
  const { cookie: dad } = await ask('', 'POST', '/api/login', {
    family: 'smith-home',
    name: 'Mom',
    password: PASS,
  })
  const made = await fetch(BASE + '/api/admin/tablets', {
    method: 'POST',
    headers: { cookie: dad, 'x-pitchin': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Kitchen' }),
  })
  assert.equal(made.status, 200)
  const tablet = made.headers
    .getSetCookie()
    .find(c => c.startsWith('tablet='))!
    .split(';')[0]
  assert.match(tablet, new RegExp(`^tablet=${smith.id}\\.`))
  const seen = await ask(tablet, 'GET', '/api/tablet')
  assert.match(seen.text, /"Sam"/)
  assert.ok(!seen.text.includes(MARK))
  // Its token means nothing in another family, and it is no session.
  const moved = tablet.replace(`=${smith.id}.`, `=${jones.id}.`)
  assert.deepEqual(JSON.parse((await ask(moved, 'GET', '/api/tablet')).text), { tablet: null })
  assert.equal((await ask(tablet.replace('tablet=', 'session='), 'GET', '/api/me')).status, 401)
  // A person's number in the Jones family that the Smith family does not have.
  const other = await inFamily(jones, () => one(pool, 'select max(id) id from users'))
  const enter = (user: number, password: string) =>
    ask(tablet, 'POST', '/api/tablet/enter', { user, password })
  assert.equal((await enter(other.id, PASS)).status, 404)
  const { id } = await inFamily(smith, () => one(pool, `select id from users where name='Sam'`))
  const open = await enter(id, PASS)
  assert.match(open.cookie, new RegExp(`^session=${smith.id}\\.`))
  assert.match((await ask(open.cookie, 'GET', '/api/me')).text, /"tablet":true/)
})
test('no route shows or changes anything of another family', async () => {
  // The routes list themselves, so a new one is covered without being added here.
  const found: { method: string; url: string; schema: any }[] = []
  const list = Fastify()
  list.addHook('onRoute', r => {
    for (const method of [r.method].flat())
      if (method !== 'HEAD') found.push({ method, url: r.url, schema: r.schema })
  })
  for (const add of routes) add(list)
  assert.ok(found.length > 50, `only ${found.length} routes`)
  // Last, so there is something, and someone still signed in, to try the rest with.
  const ends = (r: { method: string; url: string }) => +(r.method === 'DELETE' || r.url.endsWith('/password'))
  found.sort((a, b) => ends(a) - ends(b))

  const value = (key: string, s: any, id: number): unknown => {
    if (s.enum) return s.enum[id % s.enum.length]
    const type = [s.type].flat()[0]
    if (type === 'array') return [value(key, s.items, id)]
    if (type === 'integer') return Math.min(s.maximum ?? id, Math.max(s.minimum ?? id, id))
    if (type === 'boolean') return id % 2 === 0
    if (key === 'closesAt') return new Date(Date.now() + 36e5).toISOString()
    if (key === 'key') return crypto.randomUUID()
    return `try ${id} ${'x'.repeat(Math.max(0, (s.minLength ?? 0) - 5))}`.slice(0, s.maxLength ?? 40)
  }
  const before = [await fingerprint(jones), await fingerprint(home)]
  const answers = new Map<string, Set<number>>()
  for (const { method, url, schema } of found) {
    if (url === '/api/logout' || url === '/api/register' || url === '/api/login') continue
    if (method === 'POST' && url === '/api/admin/tablets') continue // signs the parent out. It has its own test
    for (const id of url.includes(':') ? [1, 2, 3, 4, 6, 9, 13, 15] : [1, 4, 13])
      for (const cookie of [mom, sam]) {
        const body =
          schema?.body &&
          Object.fromEntries(Object.entries(schema.body.properties).map(([k, s]) => [k, value(k, s, id)]))
        const r = await ask(
          cookie,
          method,
          url.replace(/:\w+/g, String(id)),
          method === 'GET' ? undefined : body,
        )
        assert.ok(
          !r.text.includes(MARK),
          `${method} ${url} showed another family's data: ${r.text.slice(0, 200)}`,
        )
        assert.ok(r.status < 500, `${method} ${url} gave ${r.status}`)
        answers.set(`${method} ${url}`, (answers.get(`${method} ${url}`) ?? new Set()).add(r.status))
      }
  }
  assert.deepEqual([await fingerprint(jones), await fingerprint(home)], before)
  // Prove the calls were real: most routes must have done something in the Smith family.
  const worked = [...answers].filter(([, s]) => s.has(200)).length
  assert.ok(worked > answers.size / 2, `only ${worked} of ${answers.size} routes ever answered`)
  console.log(`tried ${answers.size} routes, ${worked} did something in their own family`)
})
test('live updates reach only the family they are about', async () => {
  const inJones = await ask('', 'POST', '/api/login', {
    family: 'jones-home',
    name: 'Sam',
    password: `${PASS} two`,
  })
  const sent: string[] = [] // every update the app sends, and for which family
  owner.on('notification', n => sent.push(n.payload!))
  await owner.query('listen changed')
  // Updates wait a moment before they are sent, so let those of the test before this one go out first.
  for (let seen = -1; seen !== sent.length; await new Promise(r => setTimeout(r, 600))) seen = sent.length
  sent.length = 0
  const heard: Record<string, string> = { smith: '', jones: '' }
  const stop = new AbortController()
  for (const [who, cookie] of [
    ['smith', mom],
    ['jones', inJones.cookie],
  ])
    void fetch(BASE + '/api/stream', { headers: { cookie }, signal: stop.signal })
      .then(async r => {
        for await (const part of r.body as any) heard[who] += Buffer.from(part).toString()
      })
      .catch(() => {})
  await until('both pages', async () => heard.smith && heard.jones)
  const moved = await ask(inJones.cookie, 'POST', '/api/bank/in', { minutes: 1 })
  assert.equal(moved.status, 200)
  await until('the update', async () => heard.jones.includes('data: 0'))
  await new Promise(r => setTimeout(r, 500))
  stop.abort()
  assert.deepEqual(sent, [`${jones.id}:0`])
  assert.ok(!heard.smith.includes('data:'), heard.smith)
})
test('the worker looks after every family, and one with a problem does not hold up the rest', async () => {
  await owner.query(`alter table ${jones.schema}.trades rename to broken_trades`)
  await owner.query(`alter table ${jones.schema}.play_settings rename to broken_settings`)
  for (const f of [home, smith])
    await owner.query(
      `update "${f.schema}".play_settings set chores=true, inflation=true, inflation_rate=10, price_level=1, prices_rise_at=now()`,
    )
  const level = async (f: Family) =>
    (await one(owner, `select price_level from "${f.schema}".play_settings`)).price_level as number
  const worker = run('src/worker.ts')
  let errors = ''
  worker.stderr!.on('data', d => (errors += d))
  await until('prices to rise', async () => (await level(home)) > 1 && (await level(smith)) > 1)
  assert.match(errors, new RegExp(`worker error in family ${jones.id}`))
  assert.doesNotMatch(errors, new RegExp(`in family (${home.id}|${smith.id})\\b`))
})
test('the home version refuses to start on a database that holds many families', async () => {
  const p = run('src/migrate.ts', { FAMILIES: '' })
  let errors = ''
  p.stderr!.on('data', d => (errors += d))
  assert.equal(await new Promise(r => p.on('exit', r)), 1)
  assert.match(errors, /holds many families/)
})
