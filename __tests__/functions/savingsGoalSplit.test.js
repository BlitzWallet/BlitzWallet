/* eslint-env jest */
// Goals can never add up to more than the SDK says the savings wallet holds.

jest.mock('../../app/constants', () => ({ DEFAULT_GOAL_EMOJI: '💰' }));
jest.mock('../../app/functions/formatDate', () => jest.fn());

const {
  splitGoalBalancesMicros,
} = require('../../app/components/admin/homeComponents/savings/utils');

const goals = [{ id: 'a' }, { id: 'b' }];
const deposit = (goalId, amountMicros, type = 'deposit') => ({
  goalId,
  amountMicros,
  type,
});
const transactions = [deposit('a', 12e6), deposit('b', 4e6)];

it.each([
  ['an empty wallet', 0, [0, 0]],
  ['a short wallet', 8e6, [6e6, 2e6]],
  ['a covering wallet', 20e6, [12e6, 4e6]],
  ['an unknown balance', null, [12e6, 4e6]],
])('splits goals for %s', (_, wallet, expected) => {
  expect(splitGoalBalancesMicros(goals, transactions, wallet)).toEqual(
    expected,
  );
});

it('never lets an overdrawn goal reduce the others', () => {
  const overdrawn = [deposit('a', 5e6), deposit('b', 3e6, 'withdrawal')];
  expect(splitGoalBalancesMicros(goals, overdrawn, 20e6)).toEqual([5e6, 0]);
});
