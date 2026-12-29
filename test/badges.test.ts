import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BADGES, earned, nextBadge } from '../web/src/badge-list.ts'
const at = (now: number, best: number, confirmed: number) => ({ now, best, confirmed, today: true })

test('badges come from streaks and chore counts, and a broken streak keeps them', () => {
  assert.deepEqual(earned(at(0, 0, 0)), [])
  assert.deepEqual(
    earned(at(1, 7, 9)).map(b => b.name),
    ['First Pitch In', 'On a Roll', 'Whole Week'],
  )
  assert.equal(earned(at(0, 30, 100)).length, BADGES.length)
})
test('the next badge is the closest one, counting from the streak going on now', () => {
  assert.equal(nextBadge(at(0, 0, 0))!.left, '1 more chore')
  const roll = nextBadge(at(2, 2, 2))!
  assert.deepEqual([roll.badge.name, roll.left], ['On a Roll', '1 more day in a row'])
  // The best was 5, but after a break the count starts over.
  assert.equal(nextBadge(at(1, 5, 9))!.badge.name, 'Helping Hand')
  assert.equal(nextBadge(at(0, 30, 100)), null)
})
