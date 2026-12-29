import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { one, pool } from '../src/db.ts'
import { familyCode, invite, register, setFamilyCode } from '../src/users.ts'
import { clean, minutes, person, wallet } from './helpers.ts'
after(() => pool.end())
const pass = 'a long password'
const role = async (id: number) => (await one(pool, 'select role from users where id=$1', [id])).role

test('the family code lets many people join as members with nothing', async () => {
  await person(0) // so the app is already set up
  await setFamilyCode(pool, false)
  assert.equal(await familyCode(pool), null)
  for (const bad of ['-', 'null', 'AAAA-AAAA'])
    await assert.rejects(register(bad, 'Nobody', pass), /not valid/)
  const code = (await setFamilyCode(pool, true))!
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.equal(await familyCode(pool), code)
  const ids = await Promise.all(
    [code, code.toLowerCase(), ` ${code.replace('-', ' ')} `].map((c, i) => register(c, `Cousin ${i}`, pass)),
  )
  for (const i of ids) assert.deepEqual([await role(i), await wallet(i), await minutes(i)], ['member', 0, 0])
  await assert.rejects(register(code, 'cousin 1', pass), /name is taken/)
  await assert.rejects(register(code, 'Shorty', 'short'), /10 or more/)
  await clean()
})
test('a new code or turning it off stops the old one, and invites still work', async () => {
  const old = (await setFamilyCode(pool, true))!
  const next = (await setFamilyCode(pool, true))!
  assert.notEqual(old, next)
  await assert.rejects(register(old, 'Too Late', pass), /not valid/)
  await register(next, 'In Time', pass)
  await setFamilyCode(pool, false)
  await assert.rejects(register(next, 'Too Late', pass), /not valid/)
  const one = await invite(pool, await person(), 0)
  await register(one, 'Invited One', pass)
  await assert.rejects(register(one, 'Invited Two', pass), /not valid/)
})
