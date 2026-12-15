// The swap's payout must be recognized whatever id format Orchestra reports
// for USDB deliveries (audit M6), and never by an older or different payment.
jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(),
}));
const { acquire } = require('../../../app/functions/spark/walletRuntime');
const {
  waitForSwapCompletion,
} = require('../../../app/functions/spark/waitForSwapCompletion');

const UUID = '0195f1a2-1234-7abc-8def-0123456789ab';
const now = () => Math.floor(Date.now() / 1000);
const pay = (over = {}) => ({
  id: 'abc:0',
  status: 'completed',
  amount: 5000000n,
  timestamp: now(),
  details: { txHash: 'abc' },
  ...over,
});
const wallet = (payments, getPayment = async () => null) =>
  acquire.mockResolvedValue({
    getPayment: jest.fn(getPayment),
    listPayments: jest.fn(async () => payments),
  });

describe('waitForSwapCompletion', () => {
  beforeEach(() => jest.useRealTimers());

  test('token payout matched by txHash', async () => {
    wallet([pay()]);
    await expect(waitForSwapCompletion('m', 'abc')).resolves.toMatchObject({
      id: 'abc:0',
    });
  });

  test('token payout matched by payment id "{hash}:{vout}"', async () => {
    wallet([pay({ details: {} })]);
    await expect(waitForSwapCompletion('m', 'abc:0')).resolves.toMatchObject({
      id: 'abc:0',
    });
  });

  test('unknown id format falls back to the exact amount since the deposit', async () => {
    wallet([pay({ id: 'zzz:0', details: { txHash: 'zzz' } })]);
    await expect(
      waitForSwapCompletion('m', 'opaque-id', {
        amount: '5000000',
        since: Date.now() - 1000,
      }),
    ).resolves.toMatchObject({ id: 'zzz:0' });
  });

  test('a UUID payout that getPayment cannot find also falls back', async () => {
    wallet([pay({ id: 'zzz:0', details: { txHash: 'zzz' } })], async () => {
      throw new Error('not found');
    });
    await expect(
      waitForSwapCompletion('m', UUID, {
        amount: '5000000',
        since: Date.now() - 1000,
      }),
    ).resolves.toMatchObject({ id: 'zzz:0' });
  });

  test('no payout id at all still matches by amount', async () => {
    wallet([pay({ id: 'zzz:0', details: { txHash: 'zzz' } })]);
    await expect(
      waitForSwapCompletion('m', '', {
        amount: '5000000',
        since: Date.now() - 1000,
      }),
    ).resolves.toMatchObject({ id: 'zzz:0' });
  });

  test('a payment before the deposit or of another amount never matches', async () => {
    jest.useFakeTimers();
    wallet([
      pay({ id: 'old:0', details: {}, timestamp: now() - 120 }),
      pay({ id: 'other:0', details: {}, amount: 4999999n }),
    ]);
    const p = waitForSwapCompletion('m', 'opaque-id', {
      amount: '5000000',
      since: Date.now(),
    });
    await Promise.all([
      expect(p).rejects.toThrow('Swap completion timeout'),
      jest.advanceTimersByTimeAsync(61_000),
    ]);
  });

  test('a failed payout throws', async () => {
    wallet([pay({ status: 'failed' })]);
    await expect(waitForSwapCompletion('m', 'abc')).rejects.toThrow(
      'Swap failed',
    );
  });
});
