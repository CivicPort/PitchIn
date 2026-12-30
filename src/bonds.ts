// Bonds: minutes locked for a set time at a rate that is fixed when they are bought.
import { payIn } from './bank.ts'
import { enterBank } from './chores.ts'
import { USD } from './config.ts'
import { all, one, Oops, pool, tx, type Db } from './db.ts'
import { freePledges } from './loans.ts'
import { issue } from './users.ts'

export type BondMonths = 1 | 3 | 6
const MOST_OPEN = 20
const PROMISED = `exists (select 1 from loans l where l.pledge_bond=b.id and l.status='open')`

export async function myBonds(db: Db, user: number) {
  const settings = await one(db, 'select bonds, bond_rate_1, bond_rate_3, bond_rate_6 from play_settings')
  const list = await all(
    db,
    `select id, months, rate, amount, pays, ends_at, ${PROMISED} promised
      from bonds b where user_id=$1 and status='open' order by ends_at, id`,
    [user],
  )
  return {
    on: settings.bonds,
    rates: { 1: settings.bond_rate_1, 3: settings.bond_rate_3, 6: settings.bond_rate_6 },
    list,
  }
}

export const buyBond = (user: number, months: BondMonths, minutes: number) =>
  tx(async db => {
    const settings = await enterBank(db, user, 'bonds')
    const { open } = await one(
      db,
      `select count(*)::int open from bonds where user_id=$1 and status='open'`,
      [user],
    )
    if (open >= MOST_OPEN) throw new Oops(`You can have ${MOST_OPEN} bonds at a time.`, 409)
    await issue(db, 'bond_in', user, -minutes * USD, true)
    await db.query(
      `insert into bonds (user_id, months, rate, amount, pays, bought_at, ends_at)
        select $1, $2::int, $3::int, $4::bigint, floor($4::numeric * (1 + $3::numeric / 100) ^ $2::int), t,
          t + make_interval(months => $2::int) from clock_timestamp() t`,
      [user, months, settings[`bond_rate_${months}`], minutes * USD],
    )
  })

/** Locks the bond first, so it is only ever paid once. */
export async function payBond(db: Db, id: number, status: 'paid' | 'early' | 'returned', amount: number) {
  const bond = await one(
    db,
    `update bonds set status=$2, paid=$3 where id=$1 and status='open' returning user_id`,
    [id, status, amount],
  )
  if (bond) await issue(db, 'bond_out', bond.user_id, amount, true)
}

/** Cashing in early gives back what was put in, with no growth. A bond promised for a loan has to stay. */
export const cashInBond = (user: number, id: number) =>
  tx(async db => {
    await enterBank(db, user, 'bonds')
    const bond = await one(
      db,
      `select amount, pays, ends_at <= clock_timestamp() as ended, ${PROMISED} promised from bonds b
        where id=$1 and user_id=$2 and status='open' for update`,
      [id, user],
    )
    if (!bond) throw new Oops('This bond is already paid out.', 409)
    if (bond.promised) throw new Oops('This bond is promised for your loan. Pay it back first.', 409)
    await payBond(db, id, bond.ended ? 'paid' : 'early', bond.ended ? bond.pays : bond.amount)
  })

/**
 * Pays every bond that has ended. What a loan still needs of a promised one goes to savings and stays locked there.
 * True when it paid something.
 */
export async function payEndedBonds() {
  const ended = `status='open' and ends_at <= clock_timestamp()`
  if (!(await one(pool, `select 1 from bonds where ${ended} limit 1`))) return false
  return tx(async db => {
    // Not while an admin is turning bonds off, or saying yes to a loan. Loans are locked before bonds and wallets.
    await one(db, 'select 1 from play_settings for update')
    const loans = await all(
      db,
      `select id, user_id, pledge_bond, borrowed, cover from loans
        where status='open' and pledge_bond in (select id from bonds where ${ended}) order by id for update`,
    )
    const due = await all(db, `select id, pays from bonds where ${ended} order by id for update`)
    for (const bond of due) {
      await payBond(db, bond.id, 'paid', bond.pays)
      const loan = loans.find(l => l.pledge_bond === bond.id)
      if (!loan) continue
      const needed = (loan.borrowed * USD * loan.cover) / 100
      await payIn(db, loan.user_id, needed)
      await db.query(`update loans set pledge='savings', pledge_bond=null, pledge_amount=$2 where id=$1`, [
        loan.id,
        needed,
      ])
    }
    return due.length > 0
  })
}

/** Everyone gets what they put in, with the growth for the time that has passed. The settings row must be locked. */
export async function closeBonds(db: Db) {
  await freePledges(db, ['bond'])
  const open = await all(
    db,
    `select id, amount + floor((pays - amount)
        * least(1, extract(epoch from clock_timestamp() - bought_at) / extract(epoch from ends_at - bought_at)))::bigint worth
      from bonds where status='open' order by id for update`,
  )
  for (const bond of open) await payBond(db, bond.id, 'returned', bond.worth)
  await db.query('update play_settings set bonds=false')
}
export const turnBonds = (on: boolean) =>
  tx(async db => {
    const { bank } = await one(db, 'select bank from play_settings for update')
    if (!on) return closeBonds(db)
    if (!bank) throw new Oops('Turn on the Bank first.', 409)
    await db.query('update play_settings set bonds=true')
  })
/** New rates are for new bonds. Bonds people already have keep theirs. */
export async function setBondRates(db: Db, one: number, three: number, six: number) {
  const { rowCount } = await db.query(
    `update play_settings set bond_rate_1=$1, bond_rate_3=$2, bond_rate_6=$3
      where bank_rate < $1 and $1 < $2::int and $2::int < $3::int`,
    [one, three, six],
  )
  if (!rowCount)
    throw new Oops('Bonds have to grow more than savings, and longer bonds more than shorter ones.')
}
