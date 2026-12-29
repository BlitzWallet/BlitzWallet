/* eslint-env jest */
// The connect loop runs up to 9 attempts over several minutes: each failure is
// reported as it happens, and a logout ends the loop.
jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(),
  identityFor: jest.fn(async () => 'id'),
}));
const { acquire } = require('../../../app/functions/spark/walletRuntime');
const { initializeSparkWallet } = require('../../../app/functions/spark');

beforeEach(() => {
  jest.useFakeTimers();
  acquire.mockReset();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('reports each failed attempt and still connects on a later one', async () => {
  acquire
    .mockRejectedValueOnce(new Error('timed out'))
    .mockResolvedValue({ getInfo: async () => ({ identityPubkey: 'id' }) });
  const onAttemptFailed = jest.fn();
  const connecting = initializeSparkWallet('seed', true, { onAttemptFailed });
  await jest.advanceTimersByTimeAsync(0);
  expect(onAttemptFailed).toHaveBeenCalledTimes(1);
  expect(onAttemptFailed).toHaveBeenCalledWith('timed out');
  await jest.advanceTimersByTimeAsync(15000);
  expect(await connecting).toEqual({ isConnected: true, identity: 'id' });
  expect(onAttemptFailed).toHaveBeenCalledTimes(1);
});

test('a logout between attempts opens nothing more', async () => {
  acquire.mockRejectedValue(new Error('timed out'));
  let isLoggedOut = false;
  const connecting = initializeSparkWallet('seed', true, {
    shouldCancel: () => isLoggedOut,
  });
  await jest.advanceTimersByTimeAsync(0);
  isLoggedOut = true;
  await jest.advanceTimersByTimeAsync(15000);
  expect(await connecting).toEqual({ isConnected: false, cancelled: true });
  expect(acquire).toHaveBeenCalledTimes(1);
});
