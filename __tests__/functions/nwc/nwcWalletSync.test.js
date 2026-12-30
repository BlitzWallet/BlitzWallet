/* eslint-env jest */
// When the JS NWC wallet talks to the Spark operators. Ways this can go wrong:
//  1. make_invoice pays for a full wallet sync it does not use.
//  2. lookup_invoice polls answer from a 15 s old snapshot, so a paid invoice
//     looks unpaid.
//  3. A sync that failed quietly (Breez resolves with lastSyncError) is served
//     as a real balance.
//  4. A failure to collect unilateral-exit backup data, which Breez throws after
//     the balance is already up to date, fails the request.
//  5. A hung SDK call never settles and blocks every later request.

const mockHandle = {
  mode: 'server',
  sync: jest.fn(),
  getInfo: jest.fn(),
  receive: jest.fn(),
  getPayment: jest.fn(),
  listPayments: jest.fn(),
};
jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  identityFor: jest.fn(async () => 'identity'),
  peek: jest.fn(() => null),
  acquire: jest.fn(async () => mockHandle),
  release: jest.fn(),
  withTimeout: jest.requireActual('../../../app/functions/spark/walletRuntime')
    .withTimeout,
}));
jest.mock('../../../app/functions/secureStore', () => ({
  retrieveData: jest.fn(async () => ({ value: 'seed words' })),
}));
jest.mock('../../../app/functions/decodeBolt11', () => ({
  decode: jest.fn(() => ({
    tags: [{ tagName: 'payment_hash', data: 'ab'.repeat(32) }],
  })),
}));

const wallet = require('../../../app/functions/nwc/wallet');
const HASH = 'ab'.repeat(32);
const nowSecs = () => Math.floor(Date.now() / 1000);

beforeEach(() => {
  jest.clearAllMocks();
  wallet.clearNwcWalletCache();
  mockHandle.sync.mockResolvedValue({ timedOut: false });
  mockHandle.getInfo.mockResolvedValue({ balanceSats: 7n });
  mockHandle.receive.mockResolvedValue({ request: 'lnbc1' });
  mockHandle.getPayment.mockResolvedValue(null);
  mockHandle.listPayments.mockResolvedValue([]);
});
afterEach(() => jest.useRealTimers());

test('make_invoice never syncs (1)', async () => {
  expect(await wallet.initializeNWCWallet()).toEqual({ isConnected: true });
  const res = await wallet.receiveNWCSparkLightningPayment({ amountSats: 1 });
  expect(res.didWork).toBe(true);
  expect(mockHandle.sync).not.toHaveBeenCalled();
});

test('invoice lookups see a payment within a couple of seconds (2)', async () => {
  jest.useFakeTimers({ now: 1_000_000 });
  await wallet.getNWCSparkViewerBalance();
  expect(mockHandle.sync).toHaveBeenCalledTimes(1);
  jest.setSystemTime(1_003_000);
  await wallet.getNWCLightningReceiveRequest(HASH, Date.now(), HASH);
  expect(mockHandle.sync).toHaveBeenCalledTimes(2);
});

test('a quietly failed sync is not served as a balance (3)', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockHandle.sync.mockResolvedValue({
    timedOut: false,
    syncError: { tag: 'Network' },
  });
  expect(await wallet.getNWCSparkViewerBalance()).toBe(0); // handler: error
});

test('failing to collect exit data does not fail the request (4)', async () => {
  mockHandle.sync.mockResolvedValue({
    timedOut: false,
    error: { message: 'x' },
  });
  mockHandle.getInfo.mockImplementation(async () => ({
    balanceSats: 7n,
    lastSyncedAt: nowSecs(),
  }));
  expect(await wallet.getNWCSparkViewerBalance()).toEqual({ balance: 7 });
});

test('a sync error with an old lastSyncedAt still fails (3, 4)', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockHandle.sync.mockResolvedValue({
    timedOut: false,
    error: { message: 'x' },
  });
  mockHandle.getInfo.mockResolvedValue({
    balanceSats: 7n,
    lastSyncedAt: nowSecs() - 60,
  });
  expect(await wallet.getNWCSparkViewerBalance()).toBe(0);
});

test('a hung SDK call gives up (5)', async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.useFakeTimers();
  mockHandle.receive.mockReturnValue(new Promise(() => {}));
  let result;
  wallet
    .receiveNWCSparkLightningPayment({ amountSats: 1 })
    .then(r => (result = r));
  await jest.advanceTimersByTimeAsync(30000);
  expect(result?.didWork).toBe(false);
});
