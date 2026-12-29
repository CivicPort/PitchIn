// Load test for many families, against a test copy started with FAMILIES=many: 200 families at once, each checking that
// it only ever sees its own people, while the worker looks after all of them.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Person, sleep, until } from './client.ts'
const COUNT = Number(process.env.COUNT ?? 200)
const SECONDS = 15
const RATE = 200
const kube = async (...a: string[]) =>
  (
    await promisify(execFile)('kubectl', ['--context', 'kind-pitchin', '-n', 'pitchin-test', ...a], {
      maxBuffer: 1e8,
    })
  ).stdout
const sql = (q: string) => kube('exec', 'postgres-0', '--', 'psql', '-U', 'pitchin', '-Atc', q)
const run = Date.now().toString(36)
const timed = async <T>(what: string, fn: () => Promise<T>) => {
  const start = performance.now()
  const r = await fn()
  console.log(`${what}: ${((performance.now() - start) / 1000).toFixed(1)}s`)
  return r
}
/** Runs `fn` for each, ten at a time. */
const each = async <T, R>(xs: T[], fn: (x: T, i: number) => Promise<R>) => {
  const out: R[] = []
  let next = 0
  const helper = async () => {
    for (let i; (i = next++) < xs.length;) out[i] = await fn(xs[i], i)
  }
  await Promise.all(Array.from({ length: 10 }, helper))
  return out
}

const names = Array.from({ length: COUNT }, (_, i) => `load-${run}-${i}`)
const added = await timed(`adding ${COUNT} families`, () =>
  kube('exec', 'deploy/worker', '-c', 'worker', '--', 'node', 'src/families.ts', 'add', ...names),
)
const codes = new Map(
  added
    .trim()
    .split('\n')
    .map(line => line.split('\t') as [string, string]),
)
const families = await timed('signing everyone up', () =>
  each(names, async name => {
    const admin = await new Person('Parent', name).join(codes.get(name))
    await admin.call('/admin/play', { chores: true }, 'PUT')
    await admin.call('/admin/bank', { on: true }, 'PUT')
    await admin.call('/admin/inflation', { on: true }, 'PUT')
    await admin.call('/admin/chores', { name: `Chore of ${name}`, minutes: 10 })
    return { name, admin }
  }),
)

let broken = 0
let mixed = 0
const times: number[] = []
const work: Promise<void>[] = []
const start = performance.now()
for (let n = 0; n < RATE * SECONDS; n++) {
  const due = start + (n * 1000) / RATE
  const wait = due - performance.now()
  if (wait > 1) await sleep(wait)
  const { name, admin } = families[Math.floor(Math.random() * COUNT)]
  const path = ['/chores', '/bank', '/questions', '/admin/chores'][n % 4]
  work.push(
    admin
      .call(path)
      .then(
        r => {
          const seen = JSON.stringify(r).match(/Chore of [\w-]+/g) ?? []
          if (path.endsWith('/chores') ? seen.join() !== `Chore of ${name}` : seen.length) mixed++
        },
        () => {
          broken++
        },
      )
      .then(() => {
        times.push(performance.now() - due)
      }),
  )
}
await Promise.all(work)
times.sort((a, b) => a - b)
const at = (q: number) => Math.round(times[Math.floor(times.length * q)])
console.log({ requests: times.length, broken, mixed, ms: { median: at(0.5), p95: at(0.95), p99: at(0.99) } })

// The worker: make something due in every family at the same moment, and see how long until the last one is done.
const schemas = (await sql(`select schema_name from platform.families where name like 'load-${run}-%'`))
  .trim()
  .split('\n')
await sql(schemas.map(s => `update ${s}.play_settings set prices_rise_at=now()`).join(';'))
const left = schemas.map(s => `(select count(*) from ${s}.play_settings where price_level=1)`).join('+')
await timed('the worker reaching every family', () =>
  until('prices', async () => +(await sql(`select ${left}`)) === 0),
)

// What it costs when nobody is doing anything.
const cpu = async (pod: string) =>
  +/usage_usec (\d+)/.exec(await kube('exec', pod, '--', 'cat', '/sys/fs/cgroup/cpu.stat'))![1]
const memory = async (pod: string) =>
  Math.round(+(await kube('exec', pod, '--', 'cat', '/sys/fs/cgroup/memory.current')) / 1048576)
const pods = ['postgres-0', 'deploy/worker', 'deploy/app']
const before = await Promise.all(pods.map(cpu))
await sleep(8000)
const later = await Promise.all(pods.map(cpu))
for (const [i, pod] of pods.entries())
  console.log(
    `${pod} when idle: ${((later[i] - before[i]) / 80_000).toFixed(0)}% of one processor, ${await memory(pod)} MB`,
  )
const problems = at(0.95) >= 300 || broken || mixed
console.log(problems ? 'Not good enough.' : 'All good.')
process.exit(problems ? 1 : 0)
