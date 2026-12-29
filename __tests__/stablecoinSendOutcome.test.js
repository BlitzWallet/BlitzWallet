// SEND-F04: once a stablecoin deposit may have left the wallet, the result page
// must say "status unknown", never "Failed to send" (which invites a resend).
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
const mockFetchBackend = jest.fn();
const mockSendPayment = jest.fn();
const mockSendTokens = jest.fn();
const mockFee = jest.fn();
const mockSaveTx = jest.fn();
let mockMethod = 'BTC';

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
  useRoute: () => ({
    params: {
      address: '0xabc',
      chain: 'base',
      chainLabel: 'Base',
      asset: 'USDC',
      selectedPaymentMethod: mockMethod,
    },
  }),
}));
let mockT = key => key;
jest.mock('react-i18next', () => {
  const t = (...args) => mockT(...args);
  return { useTranslation: () => ({ t }) };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../app/constants', () => ({
  ...jest.requireActual('../app/constants/theme'),
  CENTER: {},
  ICONS: {},
  TYPE: {},
  APPROXIMATE_SYMBOL: '~',
  USDB_TOKEN_ID: 'usdb',
  CONTENT_KEYBOARD_OFFSET: 10,
  AMOUNT_HERO_SIZE: { primary: 40 },
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock('../app/functions/CustomElements/scrollView', () =>
  mockStub('scroll'),
);
jest.mock('../app/functions/CustomElements/button', () => mockStub('button'));
jest.mock('../app/functions/CustomElements/sliderButton', () =>
  mockStub('slider'),
);
jest.mock('../app/functions/CustomElements/customNumberKeyboard', () =>
  mockStub('keyboard'),
);
jest.mock('../app/functions/CustomElements/themeIcon', () => mockStub('icon'));
jest.mock('../app/functions/CustomElements/sendPaymentAnimation', () => ({
  SliderProgressAnimation: () => null,
}));
jest.mock('../app/functions/CustomElements/redesign/TopBar', () => ({
  __esModule: true,
  default: mockStub('topbar').default,
  TOPBAR_SIDE: {},
}));
jest.mock('../app/functions/CustomElements/redesign/TopFade', () => ({
  FADE_TOP: 0,
}));
jest.mock('../app/functions/CustomElements/redesign/AmountHero', () =>
  mockStub('hero'),
);
jest.mock('../app/functions/CustomElements/redesign/CurrencyButton', () =>
  mockStub('currency'),
);
jest.mock('../app/functions/CustomElements/redesign/PaymentMethod', () =>
  mockStub('method'),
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
  const primaryDisplay = { denomination: 'fiat', forceCurrency: 'USD' };
  const convertDisplayToSats = v => Number(v) * 1000;
  return () => ({
    primaryDisplay,
    conversionFiatStats: {},
    convertDisplayToSats,
  });
});
jest.mock('../app/hooks/useAmountInputConversion', () => () => ({}));
jest.mock('../context-store/nodeContext', () => ({
  useNodeContext: () => ({ fiatStats: {} }),
}));
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'priv', publicKey: 'pub' }),
}));
jest.mock('../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({ currentWalletMnemoinc: 'm' }),
}));
jest.mock('../context-store/sparkContext', () => ({
  isSendingPayingEventEmiiter: { emit: jest.fn() },
  SENDING_PAYMENT_EVENT_NAME: 'sending',
  useSparkWallet: () => ({
    sparkInformation: { sparkAddress: 'sp1me', identityPubKey: 'acct' },
  }),
}));
jest.mock('../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({
    bitcoinBalance: 250000,
    dollarBalanceToken: 42.5,
    dollarBalanceSat: 42500,
  }),
}));
jest.mock('../context-store/flashnetContext', () => {
  const poolInfoRef = { currentPriceAInB: 1 };
  return { useFlashnet: () => ({ poolInfoRef }) };
});
jest.mock('../context-store/context', () => {
  const masterInfoObject = {};
  return { useGlobalContextProvider: () => ({ masterInfoObject }) };
});
jest.mock('../context-store/authContext', () => {
  const authResetkeyRef = { current: 0 };
  return { useAuthContext: () => ({ authResetkeyRef }) };
});
jest.mock('../db/handleBackend', () => ({
  __esModule: true,
  default: (...args) => mockFetchBackend(...args),
}));
jest.mock('../app/functions/spark', () => ({
  sendSparkPayment: (...args) => mockSendPayment(...args),
  sendSparkTokens: (...args) => mockSendTokens(...args),
  getSparkPaymentFeeEstimate: (...args) => mockFee(...args),
}));
jest.mock('../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: (...args) => mockSaveTx(...args),
}));
jest.mock('../app/functions/spark/flashnet', () => ({
  calculateFlashnetAmountIn: ({ baseAmountIn }) => baseAmountIn,
  dollarsToMicros: v => Number(v) * 1e6,
  microsToSats: v => v,
}));
jest.mock('../app/functions/displayAmount', () => ({
  formatSats: String,
  formatToken: String,
}));
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/functions/formatSendText',
  () => ({ formatAmountText: String, formatFeeText: String }),
);
jest.mock('../app/functions/sendBitcoin', () => ({
  formatStablecoinAmount: String,
}));
jest.mock('../app/functions/displayCurrency', () => ({
  getDefaultDisplayCurrency: () => 'USD',
  normalizeDisplayCurrency: v => v,
}));
jest.mock('../app/functions/timeFormatter', () => ({
  formatCountdown: String,
}));
jest.mock('../app/functions/unilateralExit/useBlockSendDuringExit', () => ({
  __esModule: true,
  default: () => {},
}));
jest.mock('../app/screens/inAccount/confirmTx/useHeroTop', () => () => 0);
jest.mock('../app/screens/inAccount/confirmTx/AmountDust', () => () => null);
jest.mock(
  '../app/screens/inAccount/confirmTx/useSendCommitMotion',
  () => () => ({
    reduced: true,
  }),
);
jest.mock('../app/screens/inAccount/confirmTx/dustModel', () => ({
  waitForDustSpread: async () => {},
}));

const Screen =
  require('../app/components/admin/homeComponents/sendBitcoin/stablecoinSendScreen').default;

const tick = ms =>
  act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

let tree;
const byId = id => tree.root.findAll(n => n.props.testID === id)[0];
// $5 -> quote -> Review
const review = async () => {
  await act(async () => {
    tree = ReactTestRenderer.create(<Screen />);
  });
  await act(async () => byId('keyboard').props.setInputValue('5'));
  await tick(2000);
  await act(async () => byId('button').props.actionFunction());
};
// Review -> slide; returns the ConfirmTxPage params.
const send = async () => {
  await review();
  await act(async () => void byId('slider').props.onSwipeSuccess());
  await tick(2000);
  const calls = mockNavigate.navigate.mock.calls;
  expect(calls.map(c => c[0])).toEqual(['ConfirmTxPage']);
  return calls[0][1];
};
const submitted = () =>
  mockFetchBackend.mock.calls.filter(
    c => c[0] === 'submitFlashnetStablecoinOrder',
  );

describe('stablecoin send result', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    global.requestAnimationFrame = cb => setTimeout(cb, 0);
    mockMethod = 'BTC';
    mockFee.mockResolvedValue({ didWork: true, response: 0 });
    mockSaveTx.mockResolvedValue(true);
    mockFetchBackend.mockResolvedValue({
      quoteId: 'q1',
      depositAddress: 'sp1dep',
      amountIn: '5000',
      fee: 1,
      estimatedOut: 5,
    });
  });
  afterEach(async () => {
    await act(async () => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test.each([
    ['BTC', mockSendPayment],
    ['USD', mockSendTokens],
  ])('a lost reply paying with %s is unknown', async (method, sender) => {
    mockMethod = method;
    sender.mockResolvedValue({
      didWork: false,
      error: 'timeout',
      outcome: 'unknown',
      intentId: 'intent-1',
    });
    expect(await send()).toMatchObject({
      paymentStatus: 'unknown',
      intentId: 'intent-1',
      error: 'timeout',
    });
    // Nothing proves the deposit exists: no phantom row, no order.
    expect(mockSaveTx).not.toHaveBeenCalled();
    expect(submitted()).toHaveLength(0);
  });

  test('an error after the deposit was sent is unknown, not failed', async () => {
    mockSendPayment.mockResolvedValue({
      didWork: true,
      response: { id: 'tx-1' },
      intentId: 'intent-1',
    });
    mockSaveTx.mockRejectedValue(new Error('db'));
    expect(await send()).toMatchObject({
      paymentStatus: 'unknown',
      intentId: 'intent-1',
    });
  });

  test('a definite failure still says failed', async () => {
    mockSendPayment.mockResolvedValue({
      didWork: false,
      error: 'insufficient funds',
      outcome: 'failed',
      intentId: 'intent-1',
    });
    const params = await send();
    expect(params.error).toBe('insufficient funds');
    expect(params.paymentStatus).toBeUndefined();
  });

  test('a failure before the send still says failed', async () => {
    mockFee.mockResolvedValue({ didWork: false, error: 'no fee' });
    const params = await send();
    expect(params.error).toBe('no fee');
    expect(params.paymentStatus).toBeUndefined();
    expect(mockSendPayment).not.toHaveBeenCalled();
  });

  test('a successful send is unchanged', async () => {
    mockSendPayment.mockResolvedValue({
      didWork: true,
      response: { id: 'tx-1' },
      intentId: 'intent-1',
    });
    const params = await send();
    expect(params.transaction).toMatchObject({
      id: 'tx-1',
      paymentStatus: 'pending',
    });
    expect(params.error).toBeUndefined();
    expect(params.paymentStatus).toBeUndefined();
    expect(submitted()).toHaveLength(1);
  });
});

// SEND-F05: leaving mid-send let the same payment be sent twice.
describe('leaving during a stablecoin send', () => {
  // True when the screen refused to be removed.
  const isBlocked = async type => {
    const preventDefault = jest.fn();
    await act(async () =>
      mockListeners.beforeRemove({
        data: { action: { type } },
        preventDefault,
      }),
    );
    return preventDefault.mock.calls.length > 0;
  };
  let finishSend;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    global.requestAnimationFrame = cb => setTimeout(cb, 0);
    mockMethod = 'BTC';
    mockFee.mockResolvedValue({ didWork: true, response: 0 });
    mockSaveTx.mockResolvedValue(true);
    mockFetchBackend.mockResolvedValue({
      quoteId: 'q1',
      depositAddress: 'sp1dep',
      amountIn: '5000',
      fee: 1,
      estimatedOut: 5,
    });
    mockSendPayment.mockReturnValue(new Promise(res => (finishSend = res)));
    await review();
  });
  afterEach(async () => {
    await act(async () => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('back before sending returns to the amount step', async () => {
    expect(byId('topbar').props.showBack).toBe(true);
    // The app lock's jump to login must not be swallowed.
    expect(await isBlocked('RESET')).toBe(false);
    expect(await isBlocked('GO_BACK')).toBe(true);
    expect(byId('keyboard')).toBeTruthy();
    expect(await isBlocked('GO_BACK')).toBe(false);
  });

  // The result page picks the dust up at Review's height, and `fade` would lift
  // this screen's 48pt above it.
  test('the confirm step uses the same header as the Review screen', async () => {
    expect(byId('topbar').props.fade).toBe(false);
    await isBlocked('GO_BACK');
    expect(byId('topbar').props.fade).toBe(true);
  });

  test('the expiry stays put while the rows fade out, and stops running', async () => {
    // formatCountdown is mocked to String, so the row shows raw milliseconds.
    const expiry = () =>
      tree.root.findAll(n => /^\d{5,6}$/.test(n.props.content))[0]?.props
        .content;
    const shown = expiry();
    expect(shown).toBeTruthy();
    await act(async () => {
      byId('slider').props.onSwipeSuccess();
    });
    expect(expiry()).toBe(shown);
    await tick(5000);
    expect(expiry()).toBe(shown);
  });

  test('back is blocked from the slide until the result, app lock is not', async () => {
    await act(async () => {
      byId('slider').props.onSwipeSuccess();
      // Same tick as the slide, before React has re-rendered.
      const preventDefault = jest.fn();
      mockListeners.beforeRemove({
        data: { action: { type: 'GO_BACK' } },
        preventDefault,
      });
      expect(preventDefault).toHaveBeenCalled();
    });
    expect(byId('keyboard')).toBeUndefined(); // still on the confirm step
    expect(byId('topbar').props.showBack).toBe(false);
    for (const type of ['GO_BACK', 'POP', 'POP_TO', 'POP_TO_TOP']) {
      expect(await isBlocked(type)).toBe(true);
    }
    expect(await isBlocked('RESET')).toBe(false);

    await act(async () =>
      finishSend({ didWork: true, response: { id: 'tx-1' }, intentId: 'i' }),
    );
    await tick(2000);
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(1);
    // ConfirmTxPage must be able to clear this screen from beneath it.
    for (const type of ['RESET', 'POP_TO_TOP', 'GO_BACK']) {
      expect(await isBlocked(type)).toBe(false);
    }
  });

  test('a failed send also releases the screen', async () => {
    await act(async () => void byId('slider').props.onSwipeSuccess());
    expect(await isBlocked('GO_BACK')).toBe(true);
    await act(async () =>
      finishSend({ didWork: false, error: 'x', outcome: 'failed' }),
    );
    await tick(2000);
    expect(await isBlocked('POP_TO_TOP')).toBe(false);
  });
});

// SEND-F24: a failed quote showed a TypeError or a raw translation key.
describe('stablecoin quote errors', () => {
  const messages = require('../locales/en/translation.json');
  const generic = messages.wallet.stablecoinSend.quoteError;
  const codes = messages.flashnetUSDCUSDTMessages;
  const keyT = mockT;

  beforeAll(async () => {
    const i18n = require('i18next').createInstance();
    await i18n.init({
      lng: 'en',
      resources: { en: { translation: messages } },
    });
    mockT = i18n.t.bind(i18n);
  });
  afterAll(() => {
    mockT = keyT;
  });
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockMethod = 'BTC';
  });
  afterEach(async () => {
    await act(async () => tree.unmount());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test.each([
    ['a failed request', false, generic],
    ['an empty reply', null, generic],
    ['an unknown code', { error: { code: 'foo' } }, generic],
    ['an error without a code', { error: 'boom' }, generic],
    ['a known code', { error: { code: 'rate_limited' } }, codes.rate_limited],
    [
      'a minimum amount',
      { error: { code: 'amount_too_small', minimumSats: 5000 } },
      codes.amount_too_small_minimum.replace('{{minimumSats}}', '5000'),
    ],
    [
      'an amount below chain fees',
      { error: { code: 'amount_too_small' } },
      codes.amount_too_small_chain_fees,
    ],
  ])('%s', async (_, reply, expected) => {
    mockFetchBackend.mockResolvedValue(reply);
    await review();
    expect(mockNavigate.navigate.mock.calls).toEqual([
      ['ErrorScreen', { errorMessage: expected }],
    ]);
  });
});
