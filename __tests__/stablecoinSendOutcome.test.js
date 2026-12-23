// SEND-F04: once a stablecoin deposit may have left the wallet, the result page
// must say "status unknown", never "Failed to send" (which invites a resend).
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = { navigate: jest.fn(), addListener: () => () => {} };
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
jest.mock('react-i18next', () => {
  const t = key => key;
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
  default: () => null,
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
// $5 -> quote -> Review -> slide; returns the ConfirmTxPage params.
const send = async () => {
  await act(async () => {
    tree = ReactTestRenderer.create(<Screen />);
  });
  const byId = id => tree.root.findAll(n => n.props.testID === id)[0];
  await act(async () => byId('keyboard').props.setInputValue('5'));
  await tick(2000);
  await act(async () => byId('button').props.actionFunction());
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
