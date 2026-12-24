/* eslint-env jest */
// A paid contact request must be marked paid on this device even when the
// "paid" message can't be posted, and the message must be retried (CONT-F01).
let mockRow = null;
const mockStore = {};
const mockDb = {
  getAllAsync: jest.fn(async () => (mockRow ? [mockRow] : [])),
  getFirstAsync: jest.fn(async () => mockRow),
  runAsync: jest.fn(async (sql, [message, timestamp]) => {
    mockRow = { ...mockRow, message, timestamp };
  }),
  execAsync: jest.fn(async () => {}),
};
jest.mock('../../../app/functions/database/createSelfHealingDatabase', () => ({
  createSelfHealingDatabase: () => ({
    db: mockDb,
    isOpen: () => true,
    ensureReady: async () => {},
  }),
}));
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async key => mockStore[key] ?? null),
  setLocalStorageItem: jest.fn(async (key, value) => {
    mockStore[key] = value;
  }),
}));
jest.mock('../../../app/functions/rotateAddressDateChecker', () => ({
  getTwoWeeksAgoDate: () => 1000,
}));
jest.mock('../../../app/functions/handleEventEmitters', () => ({
  handleEventEmitterPost: jest.fn(),
}));
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  addBulkUnpaidSparkContactTransactions: jest.fn(),
  bulkUpdateSparkTransactions: jest.fn(),
  deleteBulkSparkContactTransactions: jest.fn(),
  getAllSparkContactInvoices: jest.fn(),
  getBulkSparkTransactions: jest.fn(async () => new Map()),
}));
jest.mock('i18next', () => ({ t: k => k }));
jest.mock('../../../db', () => ({
  getPublicUser: jest.fn(),
  updateMessage: jest.fn(),
  bulkUpdateMessages: jest.fn(),
}));

const { getPublicUser, updateMessage } = require('../../../db');
const {
  getCachedMessages,
  getUnsentPaidRequests,
  markRequestPaid,
  queueSetCashedMessages,
} = require('../../../app/functions/messaging/cachedMessages');
const {
  addBulkUnpaidSparkContactTransactions,
} = require('../../../app/functions/spark/transactions');
const { RETRY } = require('../../../app/functions/retryWithBackoff');
const {
  retryPaidUpdates,
  sendRequestPaid,
} = require('../../../app/functions/messaging/publishMessage');

const PAID_AT = Date.now();
const REQUESTED_AT = PAID_AT - 60000;
const makeRequest = (uuid = 'r1') => ({
  fromPubKey: 'peer',
  toPubKey: 'me',
  isReceived: true,
  sendersPubkey: 'peer',
  timestamp: REQUESTED_AT,
  message: {
    uuid,
    isRequest: true,
    isRedeemed: null,
    amountMsat: 5000000,
    didSend: false,
    wasSeen: true,
    senderProfileSnapshot: { uniqueName: 'peername' },
  },
});
const sender = {
  myProfile: { name: 'Me', uniqueName: 'myname' },
  publicKey: 'me',
  privateKey: 'sk',
};
const saved = () => JSON.parse(mockRow.message);
// Lets the queued SQLite write (or a timer's async work) finish. setImmediate
// stays real because the React Native preset may run promises on it.
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
};

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
  jest.spyOn(Math, 'random').mockReturnValue(1);
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  jest.clearAllMocks();
  const request = makeRequest();
  mockRow = {
    contactPubKey: 'peer',
    messageUUID: 'r1',
    timestamp: REQUESTED_AT,
    message: JSON.stringify(request),
  };
  getPublicUser.mockResolvedValue({ isUsingEncriptedMessaging: true });
  updateMessage.mockResolvedValue(true);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const echo = () => ({
  fromPubKey: 'me',
  toPubKey: 'peer',
  isReceived: false,
  timestamp: PAID_AT,
  message: { uuid: 'r1', isRequest: true, isRedeemed: true, txid: 'tx1' },
});

describe('marking a request paid on this device', () => {
  it('saves paid + txid and keeps the update pending', async () => {
    markRequestPaid({ request: makeRequest(), txid: 'tx1', myPubKey: 'me' });
    await settle();
    expect(saved().message).toMatchObject({ isRedeemed: true, txid: 'tx1' });
    const pending = getUnsentPaidRequests(await getCachedMessages());
    expect(pending.map(r => r.message.uuid)).toEqual(['r1']);
  });

  it('does not move the sync cursor or relabel my outgoing payment', async () => {
    markRequestPaid({ request: makeRequest(), txid: 'tx1', myPubKey: 'me' });
    await settle();
    // A cursor at "now" would skip messages this device has not received yet.
    expect((await getCachedMessages()).lastMessageTimestamp).toBe(REQUESTED_AT);
    expect(addBulkUnpaidSparkContactTransactions).not.toHaveBeenCalled();
  });

  it('is no longer pending once the server echoes the update', async () => {
    markRequestPaid({ request: makeRequest(), txid: 'tx1', myPubKey: 'me' });
    queueSetCashedMessages({ newMessagesList: [echo()], myPubKey: 'me' });
    await settle();
    expect(saved().message.isRedeemed).toBe(true);
    expect(getUnsentPaidRequests(await getCachedMessages())).toEqual([]);
  });

  it('survives an old copy of the request being written again', async () => {
    markRequestPaid({ request: makeRequest(), txid: 'tx1', myPubKey: 'me' });
    queueSetCashedMessages({
      newMessagesList: [makeRequest()],
      myPubKey: 'me',
    });
    await settle();
    expect(saved().message).toMatchObject({ isRedeemed: true, txid: 'tx1' });
    expect(getUnsentPaidRequests(await getCachedMessages())).toHaveLength(1);
  });

  it('writes nothing when the contact was deleted meanwhile', async () => {
    mockRow = null;
    markRequestPaid({ request: makeRequest(), txid: 'tx1', myPubKey: 'me' });
    await settle();
    expect(mockDb.runAsync).not.toHaveBeenCalled();
  });

  it('handles a failed cache read', () => {
    expect(getUnsentPaidRequests(false)).toEqual([]);
  });
});

const paidRequest = uuid => {
  const r = makeRequest(uuid);
  return { ...r, message: { ...r.message, isRedeemed: true, txid: 'tx1' } };
};

describe('retrying the paid update', () => {
  it('backs off up to a fixed cap, then stops', async () => {
    const at = [];
    const t0 = Date.now();
    updateMessage.mockImplementation(async () => {
      at.push(Date.now() - t0);
      return false;
    });
    retryPaidUpdates([paidRequest('cap')], sender);
    for (let i = 0; i < RETRY.maxAttempts + 5; i++) {
      jest.advanceTimersByTime(RETRY.maxDelayMs);
      await settle();
    }
    expect(at).toHaveLength(RETRY.maxAttempts);

    const delays = Array.from({ length: RETRY.maxAttempts }, (_, i) =>
      RETRY.delay(i),
    );
    expect(delays.slice(0, 3)).toEqual([5000, 10000, 20000]);
    expect(Math.max(...delays)).toBe(RETRY.maxDelayMs);
  });

  it('delivers after an outage and does not send again', async () => {
    getPublicUser.mockResolvedValueOnce(null); // profile lookup down too
    updateMessage.mockResolvedValueOnce(false);
    retryPaidUpdates([paidRequest('outage')], sender);
    for (let i = 0; i < 8; i++) {
      jest.advanceTimersByTime(RETRY.delay(i));
      await settle();
    }
    expect(updateMessage).toHaveBeenCalledTimes(2);
    expect(updateMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fromPubKey: 'me',
        toPubKey: 'peer',
        newMessage: expect.objectContaining({
          uuid: 'outage',
          isRedeemed: true,
          txid: 'tx1',
          name: 'Me',
          senderProfileSnapshot: { uniqueName: 'myname' },
        }),
      }),
    );
    const { newMessage } = updateMessage.mock.calls[1][0];
    expect(newMessage).not.toHaveProperty('didSend');
    expect(newMessage).not.toHaveProperty('wasSeen');
  });

  it('does not post while the first post is still in flight', async () => {
    let finish;
    updateMessage.mockReturnValueOnce(new Promise(r => (finish = r)));
    const first = sendRequestPaid({
      ...sender,
      request: makeRequest('busy'),
      txid: 'tx1',
    });
    retryPaidUpdates([paidRequest('busy')], sender);
    await settle();
    jest.advanceTimersByTime(RETRY.delay(0));
    await settle();
    expect(updateMessage).toHaveBeenCalledTimes(1);
    finish(true);
    expect(await first).toBe(true);
    jest.advanceTimersByTime(RETRY.maxDelayMs);
    await settle();
    expect(updateMessage).toHaveBeenCalledTimes(1);
  });

  it('stops when cancelled', async () => {
    retryPaidUpdates([paidRequest('stop')], sender)();
    jest.advanceTimersByTime(RETRY.maxDelayMs);
    await settle();
    expect(updateMessage).not.toHaveBeenCalled();
  });
});
