/* eslint-env jest */
// A server-mode wallet never syncs itself. The viewer throttles syncs, so after
// money moves the caller must be able to force one or it reads the old balance.

const mockSync = jest.fn();
let mockServerBalance;
let mockLocalBalance;

const mockHandle = {
  identity: 'savings-identity',
  mode: 'server',
  sync: (...a) => mockSync(...a),
  getInfo: async () => ({
    balanceSats: 0n,
    tokenBalances: new Map([['usdb', { balance: mockLocalBalance }]]),
  }),
};

jest.mock('../../app/constants', () => ({ USDB_TOKEN_ID: 'usdb' }));
jest.mock('../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(async () => mockHandle),
  release: jest.fn(),
  identityFor: jest.fn(async () => 'savings-identity'),
  peek: jest.fn(() => null),
}));
jest.mock('../../app/functions/gift/deriveGiftWallet', () => ({
  deriveSparkIdentityKey: jest.fn(async () => ({ publicKey: 'pk' })),
  deriveSparkAddress: jest.fn(() => ({ success: true, address: 'spark-addr' })),
}));

const {
  initializeSparkWalletViewer,
  disposeWalletViewer,
  expireViewerSync,
  getTokensBalance,
} = require('../../app/functions/spark/walletViewer');

beforeEach(async () => {
  disposeWalletViewer();
  mockServerBalance = 1000000n;
  mockLocalBalance = 0n;
  mockSync.mockReset();
  mockSync.mockImplementation(async () => {
    mockLocalBalance = mockServerBalance;
    return { timedOut: false };
  });
  await initializeSparkWalletViewer('mnemonic');
});

it('serves the synced balance until a resync is forced', async () => {
  expect(await getTokensBalance('spark-addr')).toBe(1000000);

  mockServerBalance = 2000000n; // a deposit lands
  expect(await getTokensBalance('spark-addr')).toBe(1000000);

  expireViewerSync();
  expect(await getTokensBalance('spark-addr')).toBe(2000000);
  expect(mockSync).toHaveBeenCalledTimes(2);
});

it('does not let an older sync finishing late hide a forced one', async () => {
  let finishOld;
  let finishNew;
  mockSync
    .mockImplementationOnce(() => new Promise(r => (finishOld = r)))
    .mockImplementationOnce(
      () =>
        new Promise(r => {
          finishNew = () => {
            mockLocalBalance = mockServerBalance;
            r({ timedOut: false });
          };
        }),
    );
  const flush = () => new Promise(r => setImmediate(r));

  const old = getTokensBalance('spark-addr');
  await flush();
  expireViewerSync();
  const forced = getTokensBalance('spark-addr');
  await flush();

  finishOld({ timedOut: false });
  await old;
  const late = getTokensBalance('spark-addr');
  await flush();
  finishNew();

  expect(await forced).toBe(1000000);
  expect(await late).toBe(1000000);
});
