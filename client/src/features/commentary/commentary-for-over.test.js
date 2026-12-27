import test from 'node:test'
import assert from 'node:assert/strict'
import { commentaryForOver } from './commentary-for-over.js'

test('shows only commentary for the selected over, preferring live updates', () => {
  const deliveries = [
    { seq: 7, commentary: { content: 'saved' } },
    { seq: 8, commentary: { content: 'older version' } },
    { seq: 9, commentary: { status: 'PENDING', content: null } },
  ]
  const live = [
    { deliverySeq: 10, content: 'another over' },
    { deliverySeq: 8, content: 'updated' },
  ]
  assert.deepEqual(commentaryForOver(deliveries, live), [
    { seq: 8, content: 'updated' },
    { seq: 7, content: 'saved' },
  ])
})
