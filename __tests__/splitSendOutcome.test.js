// SEND-F09: a split that may have been paid must say "status unknown", never
// "Failed to send". SEND-F10: leaving mid-split let the whole split be resent.
// Real screen + real bulkSparkPayment; only the wallet and storage are mocked.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockListeners = {};
const mockNavigate = {
  navigate: jest.fn(),
  addListener: (name, cb) => {
    mockListeners[name] = cb;
    return () => {};
  },
};
const mockSendPayment = jest.fn();
const mockBatch = jest.fn();
const mockSetState = jest.fn();
let mockRows = [];

const mockStub = name => {
  const MockReact = require('react');
  const RN = require('react-native');
  const Stub = ({ children, ...props }) =>
    MockReact.createElement(RN.View, { testID: name, ...props }, children);
  return { __esModule: true, default: Stub };
};

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
}));
jest.mock('react-i18next', () => {
  const t = key => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('../app/constants', () => ({
  ...jest.requireActual('../app/constants/theme'),
  CENTER: {},
  TYPE: {},
  USDB_TOKEN_ID: 'usdb',
  CONTENT_KEYBOARD_OFFSET: 10,
  AMOUNT_HERO_SIZE: { primary: 40 },
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock('../app/functions/CustomElements/sliderButton', () =>
  mockStub('slider'),
);
jest.mock('../app/functions/CustomElements/sendPaymentAnimation', () => ({
  SliderProgressAnimation: () => null,
}));
jest.mock('../app/functions/CustomElements/redesign/TopBar', () =>
  mockStub('topbar'),
);
jest.mock('../app/functions/CustomElements/redesign/AmountHero', () =>
  mockStub('hero'),
);
jest.mock('../app/functions/CustomElements/redesign/FadedRows', () =>
  mockStub('rows'),
);
jest.mock('../app/functions/CustomElements/redesign/BottomActions', () =>
  mockStub('actions'),
);
jest.mock('../app/functions/CustomElements/redesign/useContentWidth', () => ({
  __esModule: true,
  default: () => 400,
}));
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/errorScreen',
  () => mockStub('error'),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/splitRecipients',
  () => ({ SplitAvatars: () => null, formatSplitNames: () => 'names' }),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/functions/formatSendText',
  () => ({
    formatAmountText: String,
    formatFeeText: String,
    formatSecondaryText: () => '',
  }),
);
jest.mock('../app/functions/displayAmount', () => ({
  formatSats: String,
  formatUsd: String,
}));
jest.mock('../app/functions/displayCurrency', () => ({
  getDefaultDisplayCurrency: () => 'USD',
}));
jest.mock('../app/hooks/themeColors', () => () => ({ tokens: {} }));
jest.mock('../app/hooks/useDisplayUsdRate', () => () => ({ value: 100000 }));
jest.mock('../app/hooks/useBudgetWarning', () => ({
  useBudgetWarning: () => ({ shouldWarn: false }),
}));
jest.mock('../app/hooks/useWaitForForground', () => ({
  waitForForground: async () => {},
}));
jest.mock('../app/hooks/useDisplayCurrencyController', () => () => ({
  displayCurrency: 'USD',
}));
jest.mock('../app/hooks/useCurrencyDisplay', () => {
  const primaryDisplay = { denomination: 'sats' };
  return () => ({ primaryDisplay, convertSatsToDisplay: v => v });
});
jest.mock('../app/screens/inAccount/confirmTx/useHeroTop', () => () => 0);
jest.mock('../app/screens/inAccount/confirmTx/AmountDust', () => () => null);
jest.mock(
  '../app/screens/inAccount/confirmTx/useSendCommitMotion',
  () => () => ({ reduced: true }),
);
jest.mock('../app/screens/inAccount/confirmTx/dustModel', () => ({
  waitForDustSpread: async () => {},
}));
jest.mock('../context-store/context', () => {
  const masterInfoObject = {};
  return { useGlobalContextProvider: () => ({ masterInfoObject }) };
});
jest.mock('../context-store/nodeContext', () => ({
  useNodeContext: () => ({ fiatStats: {} }),
}));
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'priv' }),
}));
jest.mock('../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({ currentWalletMnemoinc: 'm' }),
}));
jest.mock('../context-store/globalContacts', () => ({
  useGlobalContacts: () => ({
    globalContactsInformation: { myProfile: { uuid: 'me' } },
  }),
}));
jest.mock('../context-store/sparkContext', () => ({
  isSendingPayingEventEmiiter: { emit: jest.fn() },
  SENDING_PAYMENT_EVENT_NAME: 'sending',
  useSparkWallet: () => ({
    sparkInformation: {
      identityPubKey: 'acct',
      tokens: {
        usdb: { availableToSendBalance: 42500000n, balance: 42500000n },
      },
    },
  }),
}));
jest.mock('../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({ bitcoinBalance: 250000 }),
}));
jest.mock('../context-store/authContext', () => {
  const authResetkeyRef = { current: 0 };
  return { useAuthContext: () => ({ authResetkeyRef }) };
});
jest.mock('../app/functions/payments/validateSplitPayment', () => ({
  usdbBalanceCents: () => 4250,
  validateSplitPayment: () => ({ canPay: true }),
}));
jest.mock('../app/functions/spark', () => ({
  sendSparkPayment: (...args) => mockSendPayment(...args),
  batchSendTokens: (...args) => mockBatch(...args),
  checkSendIntentStatus: jest.fn(),
}));
jest.mock('../app/functions/spark/sendIntents', () => ({
  beginBulkGroup: async ({ rows }) => {
    mockRows = rows.map((r, i) => ({
      ...r,
      state: 'planned',
      idempotency_key: `key-${i}`,
    }));
  },
  listBulkItems: async () => mockRows,
  setBulkItemState: (...args) => mockSetState(...args),
}));
jest.mock('../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(async () => true),
}));
jest.mock('../app/functions/messaging/publishMessage', () => ({
  publishBulkMessages: jest.fn(async () => true),
}));
jest.mock('../app/functions/customUUID', () => () => 'group-1');
jest.mock(
  '../app/components/admin/homeComponents/contacts/internalComponents/getReceiveAddressAndKindForPayment',
  () => jest.fn(),
);

const Screen =
  require('../app/components/admin/homeComponents/sendBitcoin/confirmSplitPayment').default;

const ok = { didWork: true, response: { id: 'tx' }, payment: { fees: 0 } };
const lost = { didWork: false, error: 'timeout', outcome: 'unknown' };
const refused = { didWork: false, error: 'refused', outcome: 'failed' };

const tick = ms =>
  act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

let tree;
const byId = id => tree.root.findAll(n => n.props.testID === id)[0];
const open = async currency => {
  const splitRecipients = ['alice', 'bob', 'chidi'].map(name => ({
    contact: { uuid: name, receiveAddress: `sp1${name}` },
    amountSats: 1000,
    amountCents: currency === 'USD' ? 100 : null,
    currency,
  }));
  await act(async () => {
    tree = ReactTestRenderer.create(
      <Screen
        route={{ params: { splitRecipients, paymentCurrency: currency } }}
      />,
    );
  });
};
const slide = () => act(async () => void byId('slider').props.onSwipeSuccess());
// Opens, slides, returns the ConfirmTxPage params.
const send = async currency => {
  await open(currency);
  await slide();
  await tick(2000);
  const calls = mockNavigate.navigate.mock.calls;
  expect(calls.map(c => c[0])).toEqual(['ConfirmTxPage']);
  return calls[0][1];
};
// True when the screen refused to be removed.
const isBlocked = async type => {
  const preventDefault = jest.fn();
  await act(async () =>
    mockListeners.beforeRemove?.({
      data: { action: { type } },
      preventDefault,
    }),
  );
  return preventDefault.mock.calls.length > 0;
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  [mockSendPayment, mockBatch, mockSetState].forEach(m => m.mockReset());
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  global.requestAnimationFrame = cb => setTimeout(cb, 0);
  mockSetState.mockResolvedValue();
  mockSendPayment.mockResolvedValue(ok);
  mockBatch.mockResolvedValue({ didWork: true, invoice: 'hash' });
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('split result', () => {
  test.each([
    ['every reply lost', [lost, lost, lost]],
    ['one lost, the rest refused', [refused, lost, refused]],
  ])('bitcoin: %s is unknown', async (_, replies) => {
    replies.forEach(r => mockSendPayment.mockResolvedValueOnce(r));
    expect(await send('BTC')).toMatchObject({
      paymentStatus: 'unknown',
      intentId: 'group-1',
    });
    expect(mockSendPayment).toHaveBeenCalledTimes(3);
  });

  test('dollars: a lost reply is unknown', async () => {
    mockBatch.mockResolvedValue(lost);
    expect(await send('USD')).toMatchObject({
      paymentStatus: 'unknown',
      intentId: 'group-1',
      error: 'timeout',
    });
  });

  test('dollars: a batch that throws is unknown', async () => {
    mockBatch.mockRejectedValue(new Error('bridge'));
    expect((await send('USD')).paymentStatus).toBe('unknown');
  });

  test.each(['BTC', 'USD'])('%s: definite failures say failed', async c => {
    mockSendPayment.mockResolvedValue(refused);
    mockBatch.mockResolvedValue(refused);
    const params = await send(c);
    expect(params.error).toBe('refused');
    expect(params.paymentStatus).toBeUndefined();
  });

  // Its text already covers payments that "couldn't be confirmed".
  test.each([
    ['refused', refused],
    ['lost', lost],
  ])('some paid, one %s is still a partial failure', async (_, reply) => {
    mockSendPayment.mockResolvedValueOnce(ok).mockResolvedValueOnce(reply);
    const params = await send('BTC');
    expect(params.splitHasFailures).toBe(true);
    expect(params.paymentStatus).toBeUndefined();
    expect(params.error).toBeUndefined();
  });

  test.each(['BTC', 'USD'])('%s: success is unchanged', async c => {
    const params = await send(c);
    expect(params.transaction.paymentStatus).toBe('completed');
    expect(params.splitHasFailures).toBe(false);
    expect(params.error).toBeUndefined();
    expect(params.paymentStatus).toBeUndefined();
  });

  // The money left; only our own record of it failed.
  test.each(['BTC', 'USD'])(
    '%s: a failed "sent" write is a success',
    async c => {
      mockSetState.mockImplementation(async (g, i, state) => {
        if (state === 'sent') throw new Error('db locked');
      });
      const params = await send(c);
      expect(params.splitHasFailures).toBe(false);
      expect(params.error).toBeUndefined();
    },
  );

  test.each(['BTC', 'USD'])(
    '%s: a failed "unknown" write is unknown',
    async c => {
      mockSendPayment.mockResolvedValue(lost);
      mockBatch.mockResolvedValue(lost);
      mockSetState.mockImplementation(async (g, i, state) => {
        if (state === 'unknown') throw new Error('db locked');
      });
      expect((await send(c)).paymentStatus).toBe('unknown');
    },
  );

  test('a write that fails before the send still sends nothing', async () => {
    mockSetState.mockRejectedValue(new Error('db locked'));
    const params = await send('BTC');
    expect(mockSendPayment).not.toHaveBeenCalled();
    expect(params.error).toBe('db locked');
    expect(params.paymentStatus).toBeUndefined();
  });
});

describe('leaving during a split', () => {
  const REMOVALS = ['GO_BACK', 'POP', 'POP_TO', 'POP_TO_TOP'];

  test('blocked from the slide until the result, app lock is not', async () => {
    let finish;
    mockSendPayment.mockReturnValueOnce(new Promise(res => (finish = res)));
    await open('BTC');
    expect(byId('topbar').props.showBack).toBe(true);
    expect(await isBlocked('GO_BACK')).toBe(false);

    await slide();
    expect(byId('topbar').props.showBack).toBe(false);
    for (const type of REMOVALS) expect(await isBlocked(type)).toBe(true);
    expect(await isBlocked('RESET')).toBe(false);

    await act(async () => finish(ok));
    await tick(2000);
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(1);
    // ConfirmTxPage must be able to clear this screen from beneath it.
    for (const type of REMOVALS) expect(await isBlocked(type)).toBe(false);
  });

  test('a split that throws releases the screen', async () => {
    await open('USD');
    mockSetState.mockRejectedValue(new Error('db locked'));
    await slide();
    await tick(2000);
    expect(mockNavigate.navigate.mock.calls[0][0]).toBe('ConfirmSplitPayment');
    expect(mockBatch).not.toHaveBeenCalled();
    expect(await isBlocked('POP_TO')).toBe(false);
  });
});
