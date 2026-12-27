import test from 'node:test'
import assert from 'node:assert/strict'
import { scorecardStatusLabel } from './scorecard-status.js'

test('formats batting and innings statuses for the scorecard', () => {
  assert.equal(scorecardStatusLabel('DISMISSED'), 'Out')
  assert.equal(scorecardStatusLabel('NOT_OUT'), 'Not out')
  assert.equal(scorecardStatusLabel('LIVE'), 'In progress')
  assert.equal(scorecardStatusLabel('COMPLETED'), 'Finished')
  assert.equal(scorecardStatusLabel('NOT_STARTED'), 'Not started')
  assert.equal(scorecardStatusLabel('RETIRED_HURT'), 'retired hurt')
})
