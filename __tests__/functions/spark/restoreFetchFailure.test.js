// Regression tests for the restore "blank balance + empty history" bug.
//
// A failed history fetch must be distinguishable from a genuinely empty
// wallet: the full-pass marker is only persisted after a SUCCESSFUL
// listPayments pass that reaches the end of history, so a transient failure
// can never leave history permanently empty. (The old in-run retry loop and
// balance sanity check no longer exist: Breez history is a local store read.)

const mockListPayments = jest.fn();
const mockMarkFullPassDone = jest.fn();
const mockSync = jest.fn();
const mockProject = jest.fn();

jest.mock('../../../app/functions/spark', () => ({
  querySparkHodlLightningPayments: jest.fn(),
}));

jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(async () => ({
    sync: (...a) => mockSync(...a),
    lastVerifiedAt: () => null,
    listPayments: (...a) => mockListPayments(...a),
  })),
}));

jest.mock('../../../app/functions/spark/paymentIngest', () => ({
  isStuckPendingLightning: jest.fn(),
  getMigrationMarker: jest.fn().mockResolvedValue({ fullPassDone: false }),
  markFullPassDone: (...a) => mockMarkFullPassDone(...a),
  projectBreezPayments: (...a) => mockProject(...a),
}));

jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(),
  deleteUnpaidSparkLightningTransaction: jest.fn(),
  getAllPendingSparkPayments: jest.fn().mockResolvedValue({ response: [] }),
  getAllUnpaidSparkLightningInvoices: jest.fn().mockResolvedValue([]),
  getAllUnpaidHoldInvoicesFromTxs: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../db/handleBackend', () => jest.fn());
jest.mock('i18next', () => ({ t: k => k }));

const {
  fullRestoreSparkState,
} = require('../../../app/functions/spark/restore');

const ACCOUNT_ID = 'acc-1';

function runRestore(options) {
  return fullRestoreSparkState({
    sparkAddress: 'sparkAddr',
    isSendingPayment: false,
    mnemonic: 'seed words',
    identityPubKey: ACCOUNT_ID,
    isInitialRestore: true,
    ...options,
  });
}

describe('fullRestoreSparkState — restore-complete gating', () => {
  beforeEach(() => {
    mockSync.mockResolvedValue({ timedOut: false });
    mockProject.mockResolvedValue({ written: 0, records: [] });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('does NOT mark restore complete when the history fetch fails', async () => {
    mockListPayments.mockRejectedValue(new Error('fetch failed'));

    await runRestore();

    expect(mockMarkFullPassDone).not.toHaveBeenCalled();
  });

  it('marks complete on a successful empty batch', async () => {
    mockListPayments.mockResolvedValue([]);

    await runRestore();

    expect(mockMarkFullPassDone).toHaveBeenCalledWith(ACCOUNT_ID, {
      count: 0,
      newestTs: 0,
    });
  });

  // An unsynced store reads as empty: recording that as a full pass would show
  // "No transactions yet" for a history that was never downloaded.
  it('fails, without marking, when the sync could not reach Spark', async () => {
    mockSync.mockResolvedValue({ timedOut: false, syncError: 'offline' });
    mockListPayments.mockResolvedValue([]);

    await expect(runRestore()).resolves.toBe(false);
    expect(mockMarkFullPassDone).not.toHaveBeenCalled();
  });

  // Marking it would make later passes stop at the first known page, so a page
  // deeper down that was not saved would stay missing for good.
  it('fails, without marking, when a page could not be saved', async () => {
    mockListPayments.mockResolvedValue([{ timestamp: 1 }]);
    mockProject.mockResolvedValue({ written: 0, records: [{ id: 'a' }] });

    await expect(runRestore()).resolves.toBe(false);
    expect(mockMarkFullPassDone).not.toHaveBeenCalled();
  });

  it('stops at the page that could not be saved, then finishes next time', async () => {
    const page = n => Array.from({ length: n }, () => ({ timestamp: 1 }));
    mockListPayments.mockImplementation(async ({ offset }) =>
      page(offset < 300 ? 100 : 5),
    );
    mockProject.mockResolvedValue({ written: 0, records: [{ id: 'a' }] });
    await expect(runRestore()).resolves.toBe(false);
    expect(mockListPayments).toHaveBeenCalledTimes(1);

    mockProject.mockResolvedValue({ written: 1, records: [{ id: 'a' }] });
    await expect(runRestore()).resolves.toBe(4);
    expect(mockListPayments).toHaveBeenCalledTimes(5);
    expect(mockMarkFullPassDone).toHaveBeenCalledTimes(1);
  });

  it('does not mark a pass that skipped sends because one was in flight', async () => {
    mockListPayments.mockResolvedValue([{ timestamp: 1 }]);
    mockProject.mockResolvedValue({ written: 1, records: [{ id: 'a' }] });

    await expect(runRestore({ isSendingPayment: true })).resolves.toBe(1);
    expect(mockMarkFullPassDone).not.toHaveBeenCalled();
  });

  it('neither marks nor fails while the sync is still running', async () => {
    mockSync.mockResolvedValue({ timedOut: true });
    mockListPayments.mockResolvedValue([]);

    await expect(runRestore()).resolves.toBe(0);
    expect(mockMarkFullPassDone).not.toHaveBeenCalled();
  });
});
