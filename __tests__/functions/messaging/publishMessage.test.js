/* eslint-env jest */
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  __esModule: true,
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));
jest.mock('../../../app/functions/blitzProxyFetch', () => ({
  __esModule: true,
  blitzProxyFetch: jest.fn(),
}));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../../app/functions/messaging/cachedMessages', () => ({
  __esModule: true,
  getCachedMessages: jest.fn(),
  queueSetCashedMessages: jest.fn(),
}));
jest.mock(
  '../../../app/functions/messaging/encodingAndDecodingMessages',
  () => ({
    __esModule: true,
    decryptMessage: jest.fn(),
    encriptMessage: jest.fn((_k, _to, m) => `enc:${m}`),
  }),
);
jest.mock('../../../app/functions/accounts/childAccounts', () => ({
  __esModule: true,
  getNextChildDerivationIndex: jest.fn(),
}));
jest.mock('../../../app/functions', () => ({
  __esModule: true,
  getLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(),
}));
jest.mock('@react-native-firebase/firestore', () => ({
  __esModule: true,
  getFirestore: () => ({}),
}));

const { blitzProxyFetch } = require('../../../app/functions/blitzProxyFetch');
const fetchBackend = require('../../../db/handleBackend').default;
const {
  queueSetCashedMessages,
} = require('../../../app/functions/messaging/cachedMessages');
const {
  publishMessage,
  publishBulkMessages,
  buildContactNotification,
} = require('../../../app/functions/messaging/publishMessage');

const payment = { amountMsat: 5000, amountDollars: 1.5 };
const base = (data, extra = {}) => ({
  toPubKey: 'to',
  fromPubKey: 'from',
  data,
  privateKey: 'pk',
  retrivedContact: { isUsingEncriptedMessaging: true },
  currentTime: 1,
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  blitzProxyFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
});

test('buildContactNotification maps all four types', () => {
  expect(buildContactNotification({ isUpdate: true, option: 'paid' })).toEqual({
    type: 'updateMessage',
    option: 'paidLower',
  });
  expect(buildContactNotification({ isUpdate: true, option: 'x' }).option).toBe(
    'declinedLower',
  );
  expect(buildContactNotification({ isRequest: true, ...payment })).toEqual({
    type: 'request',
    amountSat: 5,
    paymentDenomination: 'BTC',
    amountDollars: 1.5,
  });
  expect(
    buildContactNotification({ giftCardInfo: { name: 'Amazon' } }),
  ).toEqual({ type: 'giftCard', giftCardName: 'Amazon' });
  expect(
    buildContactNotification({ ...payment, paymentDenomination: 'USD' }),
  ).toEqual({
    type: 'payment',
    amountSat: 5,
    paymentDenomination: 'USD',
    amountDollars: 1.5,
  });
});

test('publishMessage sends one /app/messages request with notification', async () => {
  await publishMessage(base(payment));
  expect(blitzProxyFetch).toHaveBeenCalledTimes(1);
  const [path, opts] = blitzProxyFetch.mock.calls[0];
  expect(path).toBe('/app/messages');
  const [item] = JSON.parse(opts.body).messages;
  expect(item.notification.type).toBe('payment');
  expect(item.message).toMatch(/^enc:/);
  expect(item).not.toHaveProperty('timestamp');
  expect(fetchBackend).not.toHaveBeenCalled();
});

test('LNURL payments only save locally', async () => {
  await publishMessage(base(payment, { isLNURLPayment: true }));
  expect(queueSetCashedMessages).toHaveBeenCalledTimes(1);
  expect(blitzProxyFetch).not.toHaveBeenCalled();
  expect(fetchBackend).not.toHaveBeenCalled();
});

test('publishBulkMessages sends one request with N items', async () => {
  const ok = await publishBulkMessages([
    base(payment),
    base({ isRequest: true, ...payment }, { toPubKey: 'to2' }),
    base({ giftCardInfo: { name: 'G' } }, { toPubKey: 'to3' }),
  ]);
  expect(ok).toBe(true);
  expect(blitzProxyFetch).toHaveBeenCalledTimes(1);
  const { messages } = JSON.parse(blitzProxyFetch.mock.calls[0][1].body);
  expect(messages.map(m => m.notification.type)).toEqual([
    'payment',
    'request',
    'giftCard',
  ]);
  expect(messages[2].isGiftCard).toBe(true);
  expect(fetchBackend).not.toHaveBeenCalled();
});
