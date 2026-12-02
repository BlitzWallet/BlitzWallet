/* eslint-env jest */
// Push notifications must show sub-cent fiat as "<0.01", not "0.00".
// Both amount paths in formatPushNotification are covered: the pre-formatted
// contacts/USD path (convertAmount: false) and the sats -> fiat path.

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(() => ({})),
  setBackgroundMessageHandler: jest.fn(),
  onMessage: jest.fn(),
}));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => true),
  defineTask: jest.fn(),
}));
jest.mock('expo-notifications', () => ({
  registerTaskAsync: jest.fn(async () => {}),
}));
jest.mock('../app/functions/nwc/backgroundNofifications', () => ({
  __esModule: true,
  default: jest.fn(async () => {}),
}));
jest.mock('../app/functions/notifications', () => ({
  pushInstantNotification: jest.fn(),
}));
jest.mock('i18next', () => ({
  __esModule: true,
  default: {
    language: 'en',
    changeLanguage: jest.fn(async () => {}),
    // Only the amount matters here, so t() just emits the interpolated value.
    t: (key, vars) => `${key}:${vars?.totalAmount ?? vars?.amount ?? ''}`,
  },
}));

const storage = {};
jest.mock('../app/functions', () => ({
  // Real formatter — the formatting is what's under test.
  formatBalanceAmount: require('../app/functions/formatNumber').default,
  getLocalStorageItem: jest.fn(async key => storage[key] ?? null),
}));

const { pushInstantNotification } = require('../app/functions/notifications');
const { formatPushNotification } = require('../index.background');

const setStorage = values => {
  Object.keys(storage).forEach(key => delete storage[key]);
  Object.entries(values).forEach(([key, value]) => {
    storage[key] = JSON.stringify(value);
  });
};

const lastMessage = () =>
  pushInstantNotification.mock.calls[
    pushInstantNotification.mock.calls.length - 1
  ][0];

beforeEach(() => {
  pushInstantNotification.mockClear();
  setStorage({
    userSelectedLanguage: 'en',
    satDisplay: 'symbol',
    thousandsSeperator: 'space',
  });
});

describe('push notification sub-cent fiat', () => {
  it('shows a pre-formatted sub-cent USD contact payment as <$0.01', async () => {
    await formatPushNotification({
      notificationType: 'contacts',
      paymentDenomination: 'USD',
      type: 'received',
      name: 'Alex',
      amountDollars: 0.004,
    });

    expect(lastMessage()).toContain('<$0.01');
  });

  it('leaves a normal USD contact payment unprefixed', async () => {
    await formatPushNotification({
      notificationType: 'contacts',
      paymentDenomination: 'USD',
      type: 'received',
      name: 'Alex',
      amountDollars: 5.5,
    });

    expect(lastMessage()).toContain('$5.5');
    expect(lastMessage()).not.toContain('<');
  });

  it('shows a sub-cent sats-to-fiat amount as <$0.01', async () => {
    setStorage({
      userSelectedLanguage: 'en',
      satDisplay: 'symbol',
      thousandsSeperator: 'space',
      userBalanceDenomination: 'fiat',
      // 1 sat = $0.001 at $100k/BTC.
      cachedBitcoinPrice: { coin: 'USD', value: 100000 },
    });

    await formatPushNotification({
      notificationType: 'POS',
      amountSat: 1,
    });

    expect(lastMessage()).toContain('<$0.01');
  });

  it('leaves a normal sats-to-fiat amount unprefixed', async () => {
    setStorage({
      userSelectedLanguage: 'en',
      satDisplay: 'symbol',
      thousandsSeperator: 'space',
      userBalanceDenomination: 'fiat',
      cachedBitcoinPrice: { coin: 'USD', value: 100000 },
    });

    await formatPushNotification({
      notificationType: 'POS',
      amountSat: 10000,
    });

    expect(lastMessage()).toContain('$10.00');
    expect(lastMessage()).not.toContain('<');
  });
});
