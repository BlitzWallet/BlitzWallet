// 'failed' tells callers a new send is safe, so it needs a sync that worked.
const mockHandle = {
  getPayment: jest.fn(),
  listPayments: jest.fn(),
  sync: jest.fn(),
};
const mockMarkIntent = jest.fn();
const mockGetIntent = jest.fn();

jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(async () => mockHandle),
  release: jest.fn(),
  disposeIdentity: jest.fn(),
  identityFor: jest.fn(async () => 'acct-1'),
  peek: jest.fn(),
}));
jest.mock('../../../app/functions/spark/sendIntents', () => ({
  getIntent: (...args) => mockGetIntent(...args),
  listClaimedPaymentIds: jest.fn(async () => new Set()),
  markIntent: (...args) => mockMarkIntent(...args),
  withSendIntent: jest.fn(),
}));
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));

const {
  checkSendIntentStatus,
  getSparkTransactions,
} = require('../../../app/functions/spark');

describe('checkSendIntentStatus with no payment found after the grace', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockHandle.getPayment.mockResolvedValue(null);
    mockHandle.listPayments.mockResolvedValue([]);
    await getSparkTransactions(1, 0, 'test mnemonic'); // caches the wallet
  });

  describe.each(['tokenAddress', 'sparkAddress'])('%s', rail => {
    beforeEach(() => {
      mockGetIntent.mockResolvedValue({
        intent_id: 'intent-1',
        account_id: 'acct-1',
        rail,
        amount: '5000000',
        token_id: 'usdb',
        created_at: Date.now() - 16 * 60 * 1000,
        state: 'unknown',
      });
    });

    it.each([
      ['resolved with a sync error', { timedOut: false, syncError: 'offline' }],
      ['failed', { timedOut: false, error: { kind: 'network' } }],
      ['timed out', { timedOut: true }],
    ])('stays unknown when the sync %s', async (_, sync) => {
      mockHandle.sync.mockResolvedValue(sync);

      expect(await checkSendIntentStatus({ intentId: 'intent-1' })).toEqual({
        status: 'unknown',
      });
      expect(mockMarkIntent).not.toHaveBeenCalled();
    });

    it('is failed when the sync worked', async () => {
      mockHandle.sync.mockResolvedValue({
        timedOut: false,
        syncError: undefined,
      });

      expect(await checkSendIntentStatus({ intentId: 'intent-1' })).toEqual({
        status: 'failed',
      });
      expect(mockMarkIntent).toHaveBeenCalledWith('intent-1', 'abandoned', {
        error: 'no payment found',
      });
    });
  });
});
