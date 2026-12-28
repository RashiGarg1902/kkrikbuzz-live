import test from 'node:test'
import assert from 'node:assert/strict'
import { groupDeliveriesByOver, mergeDeliveryFeed } from './merge-deliveries.js'

test('older history merges with live deliveries in sequence without replacing player details', () => {
  const history = [
    { id: 'd2', seq: 2, striker: { name: 'Batter' }, bowler: { name: 'Bowler' } },
    { id: 'd1', seq: 1 },
  ]
  const live = [
    { ballSeq: 3, deliveryId: 'd3', delivery: { strikerId: 'a', bowlerId: 'b' } },
    { ballSeq: 2, deliveryId: 'd2', delivery: { strikerId: 'a', bowlerId: 'b' } },
  ]
  const merged = mergeDeliveryFeed(history, live)
  assert.deepEqual(merged.map((item) => item.seq), [1, 2, 3])
  assert.equal(merged[1].striker.name, 'Batter')
  assert.equal(merged[1].bowler.name, 'Bowler')
})

test('live deliveries expose player names before history is loaded', () => {
  const [delivery] = mergeDeliveryFeed([], [{
    ballSeq: 1,
    deliveryId: 'd1',
    delivery: {
      strikerId: 'a',
      striker: { id: 'a', name: 'Batter' },
      bowlerId: 'b',
      bowler: { id: 'b', name: 'Bowler' },
    },
  }])
  assert.equal(delivery.striker.name, 'Batter')
  assert.equal(delivery.bowler.name, 'Bowler')
})

test('groups each over including illegal deliveries, separating innings and cycles', () => {
  const deliveries = mergeDeliveryFeed([
    { id: 'd1', seq: 1, cycleId: 'c1', inningsId: 'i1', overNumber: 1, attemptNumber: 1 },
    { id: 'd2', seq: 2, cycleId: 'c1', inningsId: 'i1', overNumber: 1, attemptNumber: 2, isLegal: false },
    { id: 'd3', seq: 3, cycleId: 'c1', inningsId: 'i1', overNumber: 2, attemptNumber: 1 },
    { id: 'd4', seq: 4, cycleId: 'c1', inningsId: 'i2', overNumber: 1, attemptNumber: 1 },
    { id: 'd5', seq: 5, cycleId: 'c2', inningsId: 'i3', overNumber: 1, attemptNumber: 1 },
  ], [
    { ballSeq: 6, deliveryId: 'd6', cycleId: 'c2', inningsId: 'i3', delivery: { overNumber: 1, attemptNumber: 2 } },
  ])
  assert.deepEqual(groupDeliveriesByOver(deliveries).map(
    (over) => over.map((delivery) => delivery.seq),
  ), [[1, 2], [3], [4], [5, 6]])
  assert.deepEqual(groupDeliveriesByOver([]), [])
})
