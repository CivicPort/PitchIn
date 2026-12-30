import { writeFile } from 'node:fs/promises'
import { payMonthlyGrowth } from './bank.ts'
import { payEndedBonds } from './bonds.ts'
import { config } from './config.ts'
import { handOutDaily } from './daily.ts'
import { familyId, inFamily, lockNumber, one, pool, type Family } from './db.ts'
import { allFamilies } from './families.ts'
import { followMarket, moveFund } from './fund.ts'
import { audit } from './ledger.ts'
import { changed, flush, listen } from './live.ts'
import { growLoans } from './loans.ts'
import { eraseOld } from './platform.ts'
import { raisePrices } from './prices.ts'
import { stopBetting, tick } from './questions.ts'
import { runStarters } from './starter.ts'

const AT_ONCE = 5 // families looked after at the same time. Each needs up to two of the 15 connections
let stop = false
for (const s of ['SIGTERM', 'SIGINT'] as const)
  process.on(s, () => {
    stop = true
  })
console.log('worker started')
/** Everything that is due for one family. True when there was something to do. */
async function work() {
  const markets = [...(await tick(pool)), ...(await stopBetting(pool)), ...(await runStarters())]
  changed(...markets)
  let busy = markets.length > 0
  for (const pay of [
    raisePrices,
    growLoans,
    payMonthlyGrowth,
    payEndedBonds,
    moveFund,
    followMarket,
    handOutDaily,
  ])
    if (await pay()) {
      changed(0)
      busy = true
    }
  await checkLedger()
  return busy
}
/** Once an hour. One snapshot for the whole audit, so trades happening meanwhile cannot look like errors. */
async function checkLedger() {
  const db = await pool.connect()
  try {
    await db.query('begin isolation level repeatable read')
    const { ok: due } = await one(
      db,
      `select not exists (select 1 from audits where created_at > now()-interval '1 hour')
        and pg_try_advisory_xact_lock($1) ok`,
      [lockNumber(7218)],
    )
    if (due) {
      const problems = await audit(db)
      await db.query('insert into audits (problems) values ($1)', [JSON.stringify(problems)])
      if (problems.length) console.error('LEDGER PROBLEMS', where(), problems)
      else console.log('ledger check passed', where())
      await db.query(`delete from sessions where expires_at < now()`)
      await db.query(`delete from requests where created_at < now()-interval '7 days'`)
    }
    await db.query('commit')
  } catch (e) {
    await db.query('rollback').catch(() => {})
    throw e
  } finally {
    db.release()
  }
}
const where = () => (familyId() ? `in family ${familyId()}` : '')

/**
 * With many families, one where nothing happens is looked at a little less often each time, down to every 10 seconds.
 * As soon as someone there does something, it is looked at every second again. At home it is always every second.
 */
const QUIETEST = 10
const quiet = new Map<number, { looks: number; next: number }>()
const stopListening = config.manyFamilies
  ? listen(family => (family === null ? quiet.clear() : quiet.delete(family)))
  : async () => {}
const isDue = ({ id }: Family) => (quiet.get(id)?.next ?? 0) <= Date.now()
function rest({ id }: Family, busy: boolean) {
  if (!config.manyFamilies || busy) return quiet.delete(id)
  const looks = Math.min(QUIETEST, (quiet.get(id)?.looks ?? 0) + 1)
  quiet.set(id, { looks, next: Date.now() + looks * 1000 - 500 })
}

let eraseAt = 0
while (!stop) {
  try {
    if (config.manyFamilies && Date.now() > eraseAt) {
      eraseAt = Date.now() + 3600_000
      await eraseOld().catch(e => console.error('could not erase an old family:', e))
    }
    const waiting = (await allFamilies()).filter(isDue)
    let worked = !waiting.length
    // A problem in one family is written down and does not hold up the others.
    const helper = async () => {
      for (let family; !stop && (family = waiting.shift());)
        await inFamily(family, async () => {
          try {
            rest(family, await work())
            worked = true
          } catch (e) {
            console.error('worker error', where(), e)
          }
        })
    }
    await Promise.all(Array.from({ length: AT_ONCE }, helper))
    if (worked) await writeFile('/tmp/pitchin-worker', String(Date.now())) // read by the liveness check
  } catch (e) {
    console.error('worker error:', e)
  }
  await new Promise(r => setTimeout(r, 1000))
}
await flush()
await stopListening()
await pool.end()
