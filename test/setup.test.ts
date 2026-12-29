import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { all, pool } from '../src/db.ts'
import { addPerson, login, needsSetup, register, setFamilyCode } from '../src/users.ts'

const pass = 'a long password'
after(() => pool.end())

test('the first person to sign up is the admin, even if two try at once', async () => {
  assert.equal(await needsSetup(pool), true)
  const tries = await Promise.allSettled(['Ana', 'Ben', 'Cy'].map(name => register('', name, pass)))
  assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1)
  assert.equal(await needsSetup(pool), false)
  assert.deepEqual(
    (await all(pool, 'select role from users')).map(u => u.role),
    ['admin'],
  )
})
test('everyone after that needs a code, and never becomes an admin by signing up', async () => {
  await assert.rejects(register('', 'Dee', pass), /Enter a family code/)
  await assert.rejects(register('wrong', 'Dee', pass), /not valid/)
  const id = await register((await setFamilyCode(pool, true))!, 'Dee', pass)
  assert.equal((await all(pool, 'select role from users where id=$1', [id]))[0].role, 'member')
})
test('an admin can add members and other admins', async () => {
  const child = await addPerson('Steve', pass, 'member')
  const parent = await addPerson('Mom', pass, 'admin')
  const roles = await all(pool, 'select role from users where id=any($1) order by id', [[child, parent]])
  assert.deepEqual(
    roles.map(u => u.role),
    ['member', 'admin'],
  )
  assert.equal(await login('steve', pass), child)
  assert.equal((await all(pool, 'select 1 from accounts where user_id=$1', [child])).length, 4)
  await assert.rejects(addPerson('steve', pass, 'member'), /name is taken/)
  await assert.rejects(addPerson('Zed', 'short', 'member'), /10 or more/)
})
test('the app is not up for grabs again if its admin is removed', async () => {
  await pool.query(`update users set role='member'`)
  assert.equal(await needsSetup(pool), false)
  await assert.rejects(register('', 'Eve', pass), /Enter a family code/)
})
