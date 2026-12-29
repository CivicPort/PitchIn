import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compound } from '../web/src/growth.ts'

test('growth splits into your minutes, growth on them, and growth on growth', () => {
  const m = 100_000
  assert.deepEqual(compound(100 * m, 5, 1), { total: 105 * m, own: 100 * m, onOwn: 5 * m, onGrowth: 0 })
  assert.deepEqual(compound(100 * m, 5, 2), {
    total: 110.25 * m,
    own: 100 * m,
    onOwn: 10 * m,
    onGrowth: 0.25 * m,
  })
  for (const own of [1, 7, 333_333, 10 * m])
    for (const percent of [1, 5, 8, 25])
      for (let months = 1; months <= 12; months++) {
        const s = compound(own, percent, months)
        assert.equal(s.own + s.onOwn + s.onGrowth, s.total)
        assert.ok(s.onOwn >= 0 && s.onGrowth >= 0)
        if (months === 1) assert.ok(s.onGrowth <= 1)
      }
})
