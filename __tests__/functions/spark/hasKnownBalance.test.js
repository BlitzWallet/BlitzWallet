/* eslint-env jest */
// Breez saves the balance, then downloads history, and only then emits Synced.
// Home must not wait for Synced when the wallet already holds a spendable
// balance, and must not show a zero nothing has confirmed.

const {
  hasKnownBalance,
} = require('../../../app/functions/spark/balanceEngine');

const connected = {
  didConnect: true,
  didSync: false,
  balance: 0,
  tokens: {},
};

test.each([
  ['sats held before the first sync ends', { balance: 5000 }],
  [
    'tokens held before the first sync ends',
    { tokens: { a: { balance: 1n } } },
  ],
  ['a zero confirmed in an earlier session', { balanceVerifiedAt: 1700000000 }],
  ['any synced balance, zero included', { didSync: true }],
])('known: %s', (_name, patch) => {
  expect(hasKnownBalance({ ...connected, ...patch })).toBe(true);
});

test.each([
  ['an unconfirmed zero (restore before sync)', {}],
  ['a zeroed token entry', { tokens: { a: { balance: 0n } } }],
  ['a zero only ever cached unverified', { balanceVerifiedAt: 0 }],
  [
    'a cached amount before the wallet connects',
    { balance: 5000, didConnect: null },
  ],
  [
    'a cached amount after a failed connect',
    { balance: 5000, didConnect: false },
  ],
])('unknown: %s', (_name, patch) => {
  expect(hasKnownBalance({ ...connected, ...patch })).toBe(false);
});
