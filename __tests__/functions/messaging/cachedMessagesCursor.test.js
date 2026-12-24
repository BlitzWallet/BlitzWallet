/* eslint-env jest */
// A far-future message timestamp must never advance (or poison) the contact
// message sync cursor.
const mockDb = {
  getAllAsync: jest.fn(),
  getFirstAsync: jest.fn(async () => null),
  runAsync: jest.fn(async () => ({})),
  execAsync: jest.fn(async () => {}),
};
const mockStore = {};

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
jest.mock('../../../app/functions/spark/transactions', () => ({
  addBulkUnpaidSparkContactTransactions: jest.fn(),
  bulkUpdateSparkTransactions: jest.fn(),
  deleteBulkSparkContactTransactions: jest.fn(),
  getAllSparkContactInvoices: jest.fn(),
  getBulkSparkTransactions: jest.fn(async () => []),
}));
jest.mock('i18next', () => ({ t: k => k }));

const {
  getCachedMessages,
  markRequestPaid,
  queueSetCashedMessages,
  LOCALSTORAGE_LAST_RECEIVED_TIME_KEY: KEY,
} = require('../../../app/functions/messaging/cachedMessages');

const DAY = 86400000;
const row = (timestamp, i) => ({
  contactPubKey: 'c',
  message: JSON.stringify({ id: i }),
  messageUUID: `u${i}`,
  timestamp,
});

beforeEach(() => {
  for (const k of Object.keys(mockStore)) delete mockStore[k];
});

it('ignores a future-dated cached message when computing the cursor', async () => {
  const good = Date.now() - 5000;
  mockDb.getAllAsync.mockResolvedValue([row(good, 1), row(Date.now() + DAY, 2)]);
  const res = await getCachedMessages();
  expect(res.lastMessageTimestamp).toBe(good);
});

it('discards a poisoned saved cursor and falls back to the newest real message', async () => {
  const good = Date.now() - 5000;
  mockStore[KEY] = JSON.stringify(Date.now() + 365 * DAY);
  mockDb.getAllAsync.mockResolvedValue([row(good, 1)]);
  const res = await getCachedMessages();
  expect(res.lastMessageTimestamp).toBe(good);
});

it('keeps a sane saved cursor', async () => {
  const saved = Date.now() - 1000;
  mockStore[KEY] = JSON.stringify(saved);
  mockDb.getAllAsync.mockResolvedValue([row(Date.now() - 9000, 1)]);
  const res = await getCachedMessages();
  expect(res.lastMessageTimestamp).toBe(saved);
});

it('never stores a future timestamp as the saved cursor', async () => {
  const good = Date.now() - 2000;
  const msg = (timestamp, n) => ({
    fromPubKey: 'me',
    toPubKey: 'peer',
    timestamp,
    message: { uuid: `m${n}` },
  });
  queueSetCashedMessages({
    newMessagesList: [msg(good, 1), msg(Date.now() + DAY, 2)],
    myPubKey: 'me',
  });
  await new Promise(r => setTimeout(r, 50));
  expect(JSON.parse(mockStore[KEY])).toBe(good);
});

it('persists wasSeen on a saved non-request message (no mark-seen loop)', async () => {
  const saved = {
    fromPubKey: 'peer',
    toPubKey: 'me',
    timestamp: 1,
    message: { uuid: 'p1', amountMsat: 1000, wasSeen: false, didSend: false },
  };
  mockDb.getFirstAsync.mockResolvedValueOnce({
    contactPubKey: 'peer',
    message: JSON.stringify(saved),
  });
  mockDb.runAsync.mockClear();
  queueSetCashedMessages({
    newMessagesList: [
      { ...saved, message: { ...saved.message, wasSeen: true, amountMsat: 9 } },
    ],
    myPubKey: 'me',
  });
  await new Promise(r => setTimeout(r, 50));
  const update = mockDb.runAsync.mock.calls.find(c => /UPDATE/.test(c[0]));
  const written = JSON.parse(update[1][0]).message;
  expect(written.wasSeen).toBe(true);
  expect(written.amountMsat).toBe(1000);
});

// Delete a contact whose messages are the newest, then re-save an older one: a
// cursor that moves back downloads the deleted messages again on next launch.
describe('re-saving an older message keeps the cursor', () => {
  const newest = Date.now() - DAY;
  const older = {
    fromPubKey: 'peer',
    toPubKey: 'me',
    timestamp: newest - 2 * DAY,
    message: { uuid: 'r1', isRequest: true, isRedeemed: null, wasSeen: false },
  };
  const cursorAfter = async write => {
    const saved = { contactPubKey: 'peer', message: JSON.stringify(older) };
    mockDb.getFirstAsync.mockResolvedValueOnce(saved);
    // Only the older message is left on the phone.
    mockDb.getAllAsync.mockResolvedValue([row(older.timestamp, 1)]);
    write();
    await new Promise(r => setTimeout(r, 50));
    return (await getCachedMessages()).lastMessageTimestamp;
  };
  const markSeen = () =>
    queueSetCashedMessages({
      newMessagesList: [
        { ...older, message: { ...older.message, wasSeen: true } },
      ],
      myPubKey: 'me',
    });

  it.each([
    [
      'paying a request',
      () => markRequestPaid({ request: older, txid: 'tx', myPubKey: 'me' }),
    ],
    ['opening an unread chat', markSeen],
  ])('%s', async (_, write) => {
    mockStore[KEY] = JSON.stringify(newest);
    expect(await cursorAfter(write)).toBe(newest);
  });

  it('but still replaces a poisoned cursor', async () => {
    mockStore[KEY] = JSON.stringify(Date.now() + 365 * DAY);
    await cursorAfter(markSeen);
    expect(JSON.parse(mockStore[KEY])).toBe(older.timestamp);
  });
});
