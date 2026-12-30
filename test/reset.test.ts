// Password links in the home version, where they are made on the server.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { one, pool } from '../src/db.ts'
import { useLink } from '../src/reset.ts'
import { addPerson, login, sessionUser } from '../src/users.ts'
after(() => pool.end())
const command = (...args: string[]) => promisify(execFile)('node', ['src/reset.ts', ...args])

test('a link made on the server works once, for the right person', async () => {
  const dad = await addPerson('Dad', 'the old password', 'admin')
  await addPerson('Other', 'the old password', 'admin')
  const { stdout } = await command('dad')
  const [, code] = /^\/#\/reset\/home\/([\w-]{32})\n$/.exec(stdout)!
  assert.equal(
    (await one(pool, 'select count(*)::int n from resets where code_hash::text like $1', [`%${code}%`])).n,
    0,
  )
  const token = await useLink(code, 'the new password')
  assert.equal((await sessionUser(pool, token))!.id, dad)
  assert.equal(await login('Dad', 'the new password'), dad)
  await assert.rejects(login('Dad', 'the old password'))
  await login('Other', 'the old password')
  await assert.rejects(useLink(code, 'the new password'), /already used/)
  await assert.rejects(command('nobody'), /nobody with that name/)
})
