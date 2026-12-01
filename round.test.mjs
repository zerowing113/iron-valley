import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundResult } from './round.mjs';

const base = { yugo: 150, long: 150, maximum: 150, timedOut: false, acted: true };

test('both fighters stay live before the bell', () => {
  assert.equal(roundResult({ ...base, yugo: 1, long: 1 }), null);
});

for (const [label, state, outcome, reason, reward] of [
  ['win after taking damage', { yugo: 1, long: 0 }, 'Win', 'Knockout', 1],
  [
    'loss after removing 40 percent of Long’s health',
    { yugo: 0, long: 90 },
    'Loss',
    'Knockout',
    0.4,
  ],
  ['double knockout', { yugo: 0, long: 0 }, 'Tie', 'Knockout', 0],
  ['one-point health lead', { yugo: 2, long: 1, timedOut: true }, 'Win', 'Time', 1],
  ['equal health at the bell', { yugo: 10, long: 10, timedOut: true }, 'Tie', 'Time', 0],
  ['trailing at the bell', { yugo: 89, long: 90, timedOut: true }, 'Loss', 'Time', 0.4],
  [
    'idle despite an apparent lead',
    { yugo: 100, long: 10, timedOut: true, acted: false },
    'Win',
    'Time',
    0,
  ],
]) {
  test(label, () => {
    assert.deepEqual(roundResult({ ...base, ...state }), { outcome, reason, reward });
  });
}
