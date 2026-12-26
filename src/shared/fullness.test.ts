import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNearlyFull, isWorthCompacting } from './fullness.ts'

test('a session is nearly full well before the harness compacts it, and sooner with a small window', () => {
  assert.equal(isNearlyFull(199_000, 1_000_000), false)
  assert.equal(isNearlyFull(200_000, 1_000_000), true)
  assert.equal(isNearlyFull(121_000, 200_000), true)
  assert.equal(isNearlyFull(200_000, 0), true)
})

test('a compaction is offered in a long chat, and after "Later" only once it grew much or was compacted', () => {
  const at = (tokens: number, compactions = 0) => ({ tokens, compactions })
  assert.equal(isWorthCompacting(at(90_000), 1_000_000), false)
  assert.equal(isWorthCompacting(at(210_000), 1_000_000), true)
  assert.equal(isWorthCompacting(at(130_000), 200_000), true)
  assert.equal(isWorthCompacting(at(215_000), 1_000_000, at(210_000)), false)
  assert.equal(isWorthCompacting(at(310_000), 1_000_000, at(210_000)), true)
  assert.equal(isWorthCompacting(at(205_000, 1), 1_000_000, at(210_000)), true)
  // Right after a compaction nobody knows yet what it holds.
  assert.equal(isWorthCompacting(at(0, 1), 1_000_000, at(210_000)), false)
})
