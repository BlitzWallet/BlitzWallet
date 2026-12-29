// Failure modes the send pages must not bring back, driven through the real
// screens with useSendPaymentDetails faked:
// - a raw LNURL with comments crashes the note page
// - a disconnect being reported as a swap rate change
// - a method nobody picked flipping when Flashnet connects late
// - swap rate drift leaving the flow, or looping on a stale quote
// - an unpayable amount leaving the keypad
// - a late Next result navigating after back or an edit
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = {
  navigate: jest.fn(),
  replace: jest.fn(),
  popTo: jest.fn(),
  goBack: jest.fn(),
  setParams: jest.fn(),
  reset: jest.fn(),
};
let mockDetails = () => ({});
const mockWrapper = jest.fn();

const mockStub = name => {
  const MockReact = require('react');
  const RN = require('react-native');
  const Stub = ({ children, ...props }) =>
    MockReact.createElement(RN.View, { testID: name, ...props }, children);
  Stub.displayName = name;
  return { __esModule: true, default: Stub };
};

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    FadeIn: { duration: () => undefined },
    Easing: { out: () => undefined, cubic: undefined },
    useSharedValue: v => ({ value: v }),
    useAnimatedStyle: fn => fn(),
    withTiming: v => v,
    useReducedMotion: () => false,
  };
});
jest.mock('../app/screens/inAccount/confirmTx/AmountDust', () => ({
  __esModule: true,
  default: () => null,
  useSwipeDust: () => {},
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
  useFocusEffect: () => {},
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
jest.mock('i18next', () => ({
  __esModule: true,
  default: { t: key => key },
}));
jest.mock('bitcoin-address-parser', () => ({
  InputTypes: { LNURL_PAY: 'lnUrlPay', BOLT11: 'bolt11' },
}));
jest.mock('../app/constants', () => ({
  ...jest.requireActual('../app/constants/theme'),
  CENTER: {},
  ICONS: {},
  USDB_TOKEN_ID: 'usdb-token-id',
  QUICK_PAY_STORAGE_KEY: 'fastPay',
  CONTENT_KEYBOARD_OFFSET: 10,
  MAX_WEB_CONTENT_WIDTH: 500,
  AMOUNT_HERO_SIZE: { primary: 40, secondary: 24 },
  SATSPERBITCOIN: 100000000,
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('../app/functions/unilateralExit/useBlockSendDuringExit', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('react-native-country-flag', () => mockStub('flag'));
jest.mock('../context-store/theme', () => ({
  useGlobalThemeContext: () => ({
    theme: false,
    darkModeType: false,
    tokens: {},
  }),
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../context-store/authContext', () => ({
  useAuthContext: () => ({ authResetkeyRef: { current: 0 } }),
}));
jest.mock('../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('../context-store/sparkContext', () => ({
  isSendingPayingEventEmiiter: { emit: jest.fn() },
  SENDING_PAYMENT_EVENT_NAME: 'sending',
  useSparkWallet: () => ({ tokensImageCache: {} }),
}));
jest.mock('../app/hooks/themeColors', () => () => ({ tokens: {} }));
jest.mock('../app/hooks/useHandleBackPressNew', () => ({
  __esModule: true,
  default: () => {},
}));
jest.mock('../app/hooks/useBudgetWarning', () => ({
  useBudgetWarning: () => ({ shouldWarn: false }),
}));
jest.mock('../app/hooks/useChildSpendingLimitGate', () => ({
  useChildSpendingLimitGate: () => ({ isOverLimit: false }),
}));
jest.mock('../app/hooks/useWaitForForground', () => ({
  waitForForground: async () => {},
}));
jest.mock('../app/functions/CustomElements', () => {
  const MockReact = require('react');
  const RN = require('react-native');
  const Box = ({ children }) =>
    MockReact.createElement(RN.View, null, children);
  return {
    CustomKeyboardAvoidingView: Box,
    GlobalThemeView: Box,
    ThemeText: ({ content }) => MockReact.createElement(RN.Text, null, content),
  };
});
jest.mock('../app/functions/CustomElements/textTheme', () => {
  const MockReact = require('react');
  const RN = require('react-native');
  return {
    __esModule: true,
    default: ({ content }) => MockReact.createElement(RN.Text, null, content),
  };
});
jest.mock('../app/functions/CustomElements/themeIcon', () => mockStub('icon'));
jest.mock('../app/functions/CustomElements/scrollView', () =>
  mockStub('scroll'),
);
jest.mock('../app/functions/CustomElements/button', () => mockStub('button'));
jest.mock('../app/functions/CustomElements/sliderButton', () =>
  mockStub('slider'),
);
jest.mock('../app/functions/CustomElements/sendPaymentAnimation', () => {
  const MockReact = require('react');
  return {
    SliderProgressAnimation: ({ ref }) => {
      MockReact.useImperativeHandle(ref, () => ({
        startAtBeginning: () => {},
        startProgress: () => {},
        completeProgress: () => {},
      }));
      return null;
    },
  };
});
jest.mock('../app/functions/CustomElements/emojiBar', () => mockStub('emoji'));
jest.mock('../app/functions/CustomElements/redesign/TopBar', () => ({
  ...mockStub('topbar'),
  TOPBAR_SIDE: { icon: 44, pill: 80 },
}));
jest.mock('../app/functions/CustomElements/redesign/AmountHero', () =>
  mockStub('hero'),
);
jest.mock('../app/functions/CustomElements/redesign/ListCard', () =>
  mockStub('card'),
);
jest.mock('../app/functions/CustomElements/redesign/ListRow', () =>
  mockStub('row'),
);
jest.mock('../app/functions/CustomElements/redesign/KeyValueRow', () =>
  mockStub('kv'),
);
jest.mock('../app/functions/CustomElements/redesign/SkeletonBar', () =>
  mockStub('skeleton'),
);
jest.mock('../app/functions/CustomElements/redesign/CurrencyButton', () =>
  mockStub('currency'),
);
jest.mock('../app/functions/CustomElements/redesign/PaymentMethod', () =>
  mockStub('method'),
);
jest.mock('../app/functions/CustomElements/redesign/useContentWidth', () => ({
  __esModule: true,
  default: () => 350,
}));
jest.mock(
  '../app/components/admin/homeComponents/contacts/internalComponents/contactAvatar',
  () => mockStub('avatar'),
);
jest.mock(
  '../app/components/admin/homeComponents/contacts/internalComponents/profileImage',
  () => mockStub('profile'),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/recipientRow',
  () => ({
    ...mockStub('recipient'),
    recipientView: () => ({ hasTo: false, name: '' }),
  }),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/swapRatesChangedState',
  () => mockStub('ratesChanged'),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/numberInput',
  () => mockStub('keypad'),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/components/errorScreen',
  () => mockStub('errorScreen'),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/functions/formatSendText',
  () => ({
    formatAmountText: () => 'amount',
    formatFeeText: () => 'fee',
    formatSecondaryText: () => 'secondary',
  }),
);
jest.mock(
  '../app/components/admin/homeComponents/sendBitcoin/hooks/useSendPaymentDetails',
  () => ({ __esModule: true, default: args => mockDetails(args) }),
);
jest.mock('../app/functions/spark/payments', () => ({
  sparkPaymenWrapper: (...args) => mockWrapper(...args),
  onchainFeeForSpeed: () => 0,
}));
jest.mock('../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(),
}));
jest.mock('../app/functions/spark/flashnet', () => ({
  satsToDollars: () => 1,
}));
jest.mock('../app/functions/messaging/publishMessage', () => ({
  publishMessage: jest.fn(),
}));
jest.mock('../app/functions/customUUID', () => ({
  __esModule: true,
  default: () => 'uuid',
}));
jest.mock('../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('../app/functions/lnurl/normalizeLNURLAddress', () => ({
  __esModule: true,
  // Non-Blitz raw LNURLs normalize to null; address forms pass through.
  default: value =>
    value?.toLowerCase().startsWith('lnurl') ? null : value || null,
}));
jest.mock('../app/functions/sendBitcoin/lnurlCurrencyRate', () => ({
  lnurlCurrencyToRate: () => null,
}));
jest.mock('../app/functions/sendBitcoin/getPhonePaymentAddress', () => ({
  PROVIDER_COUNTRY_CURRENCY: {},
  getPhonePaymentDisplay: () => null,
}));
jest.mock('../app/functions/currencyOptions', () => ({ fiatCurrencies: [] }));
jest.mock('../app/functions/lrc20/utils', () => ({
  getTokenIcon: () => null,
}));
jest.mock('../app/functions/lrc20/formatTokensBalance', () => ({
  __esModule: true,
  default: () => '0',
}));
jest.mock('../app/functions/formatNumber', () => ({
  __esModule: true,
  default: value => String(value),
}));
jest.mock('../app/functions/displayCorrectDenomination', () => ({
  __esModule: true,
  default: ({ amount }) => String(amount),
}));
jest.mock('../app/functions/displayCurrency', () => ({
  normalizeDisplayCurrency: value => value,
}));

const B = '../app/components/admin/homeComponents/sendBitcoin';
const SendReviewScreen = require(`${B}/sendReviewScreen`).default;
const SendAmountScreen = require(`${B}/sendAmountScreen`).default;
const SendDescriptionScreen = require(`${B}/sendDescriptionScreen`).default;

const validation = (isValid = true, message = 'blocked message') => ({
  isValid,
  canProceed: isValid,
  primaryError: isValid ? undefined : 'ERR',
  getErrorMessage: () => message,
});

const baseDetails = overrides => ({
  poolInfoRef: { currentPriceAInB: 1 },
  swapLimits: { usd: 1, bitcoin: 1000 },
  min_usd_swap_amount: 1000,
  swapUSDPriceDollars: 100,
  balanceRef: {
    current: {
      bitcoinBalance: 50000,
      dollarBalanceSat: 50000,
      dollarBalanceToken: 50,
    },
  },
  bitcoinBalance: 50000,
  dollarBalanceToken: 50,
  sendWebViewRequest: jest.fn(),
  currentWalletMnemoinc: 'seed',
  sparkInformation: { didConnect: true, identityPubKey: 'id' },
  sparkInfoRef: { current: { identityPubKey: 'id' } },
  masterInfoObject: {},
  fiatStats: {},
  globalContactsInformation: { myProfile: {} },
  combinedPaymentDescription: '',
  isLightningPayment: true,
  isLiquidPayment: false,
  isSparkPayment: false,
  isLNURLPayment: false,
  selectedLRC20Asset: 'Bitcoin',
  isUsingLRC20: false,
  useFullTokensDisplay: false,
  sendingAmount: '5000',
  receiverExpectsCurrency: 'sats',
  flashnetReady: true,
  resolvedPaymentMethod: 'BTC',
  userPaymentMethod: undefined,
  effectivePaymentFee: 5,
  displayAmount: '5000',
  convertedSendAmount: 5000,
  paymentValidation: validation(),
  primaryDisplay: { denomination: 'sats' },
  conversionFiatStats: {},
  displayCurrency: 'SATS',
  buildAmountSnapshot: () => ({}),
  decodePayment: jest.fn(),
  ...overrides,
});

const invoice = {
  type: 'bolt11',
  paymentNetwork: 'lightning',
  amountSat: 5000,
  sendAmount: '5000',
  data: {},
};

async function render(Screen, params) {
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<Screen route={{ params }} />);
  });
  return renderer;
}

async function rerender(renderer, Screen, params) {
  await act(async () => {
    renderer.update(<Screen route={{ params }} />);
  });
}

const has = (renderer, testID) =>
  renderer.root.findAllByProps({ testID }).length > 0;

const buttonNamed = (renderer, textContent) =>
  renderer.root.findByProps({ testID: 'button', textContent });

const texts = renderer =>
  renderer.root
    .findAllByType(require('react-native').Text)
    .flatMap(node => node.props.children)
    .filter(child => typeof child === 'string');

beforeEach(() => {
  jest.clearAllMocks();
  mockDetails = () => baseDetails();
});

describe('SendDescription recipient', () => {
  const params = {
    paymentInfo: {
      type: 'lnUrlPay',
      data: { address: 'lnurl1abc', commentAllowed: 100 },
    },
    basePaymentInfo: {},
    preparedEntry: {},
  };

  test('a raw LNURL with no name renders the asset label instead of crashing', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    let renderer;
    try {
      renderer = await render(SendDescriptionScreen, params);
    } finally {
      spy.mockRestore();
    }
    expect(texts(renderer)).toContain(
      'wallet.sendPages.sendPaymentScreen.lightningPayment',
    );
  });
});

describe('SendReview late Flashnet', () => {
  const lateFlashnet = async params => {
    mockDetails = () => baseDetails({ flashnetReady: false });
    const renderer = await render(SendReviewScreen, params);
    expect(mockNavigate.replace).not.toHaveBeenCalled();
    mockDetails = () =>
      baseDetails({
        flashnetReady: true,
        userPaymentMethod: params.selectedPaymentMethod,
      });
    await rerender(renderer, SendReviewScreen, params);
  };

  test('an unpicked method hands back to the choice page when both can pay', async () => {
    await lateFlashnet({ paymentInfo: invoice });
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'SendAmount',
      expect.objectContaining({ paymentInfo: invoice, lockedAmount: true }),
    );
  });

  test('a pinned method stays', async () => {
    await lateFlashnet({ paymentInfo: invoice, selectedPaymentMethod: 'BTC' });
    expect(mockNavigate.replace).not.toHaveBeenCalled();
  });
});

// SEND-F20: the link was only marked paid when a deep link started the send, so
// a pasted or scanned one could be paid again.
describe('SendReview paylink', () => {
  const send = async (params, response = { didWork: true }) => {
    mockWrapper.mockResolvedValue({ response: { id: 'tx' }, ...response });
    const renderer = await render(SendReviewScreen, params);
    await act(async () => {
      renderer.root.findByProps({ testID: 'slider' }).props.onSwipeSuccess();
      // The stubbed progress animation has no methods to call.
      renderer.unmount();
    });
    while (!mockNavigate.navigate.mock.calls.length)
      await new Promise(res => setTimeout(res, 10));
    expect(mockNavigate.navigate).toHaveBeenCalledWith(
      'ConfirmTxPage',
      expect.anything(),
    );
    expect(mockWrapper).toHaveBeenCalledTimes(1);
  };

  test.each(['', 'slideCamera', 'paylink', undefined])(
    'a paid link is marked paid when the send came from %p',
    async fromPage => {
      const markPaid = jest.fn(async () => {});
      await send({
        fromPage,
        paymentInfo: { ...invoice, markPaylinkPaid: markPaid },
      });
      expect(markPaid).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ['a paylink', { markPaylinkPaid: () => Promise.reject() }, {}, null],
    ['a contact', {}, { publishMessageFunc: () => Promise.reject() }, false],
  ])(
    'the undelivered message notice after paying %s',
    async (_, info, params, messageDelivery) => {
      await send({
        fromPage: 'contacts',
        ...params,
        paymentInfo: { ...invoice, ...info },
      });
      expect(mockNavigate.navigate).toHaveBeenCalledWith(
        'ConfirmTxPage',
        expect.objectContaining({ messageDelivery }),
      );
    },
  );

  test('a failed payment leaves the link unpaid', async () => {
    const markPaid = jest.fn(async () => {});
    await send(
      {
        fromPage: '',
        paymentInfo: { ...invoice, markPaylinkPaid: markPaid },
      },
      { didWork: false, error: 'no' },
    );
    expect(markPaid).not.toHaveBeenCalled();
  });

  test('a contact message still only goes out from the contacts flow', async () => {
    const publishMessageFunc = jest.fn(async () => {});
    const params = { paymentInfo: invoice, publishMessageFunc };
    await send({ ...params, fromPage: '' });
    expect(publishMessageFunc).not.toHaveBeenCalled();
    jest.clearAllMocks();
    await send({ ...params, fromPage: 'contacts' });
    expect(publishMessageFunc).toHaveBeenCalledTimes(1);
  });
});

// CONT-F02: the send must run inside the request's guard, with its intent id.
describe('SendReview paying a request', () => {
  const pay = async payRequestFunc => {
    mockWrapper.mockResolvedValue({ didWork: true, response: { id: 'tx' } });
    const publishMessageFunc = jest.fn(async () => true);
    const renderer = await render(SendReviewScreen, {
      paymentInfo: invoice,
      fromPage: 'contacts',
      publishMessageFunc,
      payRequestFunc,
    });
    await act(async () => {
      renderer.root.findByProps({ testID: 'slider' }).props.onSwipeSuccess();
      await new Promise(res => setTimeout(res, 50));
    });
    return publishMessageFunc;
  };

  test('sends with the intent id of the saved attempt', async () => {
    const told = await pay(send => send('intent-1'));
    expect(mockWrapper).toHaveBeenCalledTimes(1);
    expect(mockWrapper.mock.calls[0][0].intentId).toBe('intent-1');
    expect(told).toHaveBeenCalledTimes(1);
  });

  test('sends nothing when the request refuses', async () => {
    const told = await pay(() => Promise.reject(new Error('open already')));
    expect(mockWrapper).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConfirmPaymentScreen',
      expect.objectContaining({ errorMessage: 'open already' }),
    );
  });
});

// SEND-F40: fast pay sent an invoice Branta had reported as tampered with.
describe('Branta flagged payment', () => {
  const fastPayOn = () =>
    baseDetails({
      masterInfoObject: {
        fastPay: { isFastPayEnabled: true, fastPayThresholdSats: 5000 },
      },
    });
  const flagged = status => ({
    paymentInfo: { ...invoice, brantaVerificationStatus: status },
  });
  const settle = () =>
    act(async () => {
      await new Promise(res => setTimeout(res, 400));
    });
  const slide = renderer =>
    act(async () => {
      renderer.root.findByProps({ testID: 'slider' }).props.onSwipeSuccess();
    });

  beforeEach(() => {
    mockDetails = fastPayOn;
    mockWrapper.mockResolvedValue({ didWork: true, response: { id: 'tx' } });
  });

  test('fast pay still sends an unflagged invoice', async () => {
    await render(SendReviewScreen, flagged(undefined));
    await settle();
    expect(mockWrapper).toHaveBeenCalledTimes(1);
  });

  test.each(['tampered', 'incomplete'])(
    'fast pay does not send a %s invoice',
    async status => {
      const renderer = await render(SendReviewScreen, flagged(status));
      await settle();
      expect(has(renderer, 'slider')).toBe(true);
      expect(mockWrapper).not.toHaveBeenCalled();
    },
  );

  test('sliding a tampered invoice opens the warning, every time', async () => {
    const renderer = await render(SendReviewScreen, flagged('tampered'));
    await slide(renderer);
    await slide(renderer);
    await settle();
    expect(mockWrapper).not.toHaveBeenCalled();
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(2);
    expect(mockNavigate.navigate).toHaveBeenLastCalledWith(
      'CustomHalfModal',
      expect.objectContaining({
        wantedContent: 'brantaVerified',
        verificationStatus: 'tampered',
      }),
    );
  });

  test('an incomplete check can still be sent by sliding', async () => {
    const renderer = await render(SendReviewScreen, flagged('incomplete'));
    await act(async () => {
      renderer.root.findByProps({ testID: 'slider' }).props.onSwipeSuccess();
      renderer.unmount();
    });
    await settle();
    expect(mockWrapper).toHaveBeenCalledTimes(1);
  });

  test.each([
    [undefined, 'constants.confirm'],
    ['tampered', 'constants.review'],
    ['incomplete', 'constants.review'],
  ])('the amount page button for status %p is %s', async (status, label) => {
    const renderer = await render(SendAmountScreen, {
      ...flagged(status),
      lockedAmount: true,
    });
    expect(buttonNamed(renderer, label)).toBeTruthy();
  });
});

// SEND-F44: tokens can be hidden or synced away while Review is open.
describe('SendReview asset', () => {
  const slide = async masterTokenInfo => {
    const renderer = await render(SendReviewScreen, {
      paymentInfo: { ...invoice, type: 'spark', paymentNetwork: 'spark' },
      masterTokenInfo,
    });
    await act(async () => {
      renderer.root.findByProps({ testID: 'slider' }).props.onSwipeSuccess();
    });
  };
  beforeEach(() => {
    mockWrapper.mockResolvedValue({ didWork: true, response: { id: 'tx' } });
  });

  test('refuses an amount typed in another asset', async () => {
    await slide({ tokenName: 'usdb-token-id' });
    expect(mockWrapper).not.toHaveBeenCalled();
    expect(mockNavigate.popTo).toHaveBeenCalledWith(
      'SendAmount',
      { validationError: expect.any(String) },
      { merge: true },
    );
  });

  test('fast pay does not send it either', async () => {
    mockDetails = () =>
      baseDetails({
        masterInfoObject: {
          fastPay: { isFastPayEnabled: true, fastPayThresholdSats: 5000 },
        },
      });
    await render(SendReviewScreen, {
      paymentInfo: invoice,
      masterTokenInfo: { tokenName: 'usdb-token-id' },
    });
    await act(async () => {
      await new Promise(res => setTimeout(res, 400));
    });
    expect(mockWrapper).not.toHaveBeenCalled();
  });

  test.each([[{ tokenName: 'Bitcoin' }], [undefined]])(
    'sends when it matches: %j',
    async token => {
      await slide(token);
      expect(mockWrapper).toHaveBeenCalledTimes(1);
    },
  );
});

describe('SendReview rate reset', () => {
  const pressReenter = async (params, overrides) => {
    mockDetails = () => baseDetails(overrides);
    const renderer = await render(SendReviewScreen, params);
    mockDetails = () =>
      baseDetails({
        ...overrides,
        swapUSDPriceDollars: 101,
        resolvedPaymentMethod: 'USD',
        paymentValidation: validation(false),
      });
    await rerender(renderer, SendReviewScreen, params);
    await act(async () => {
      buttonNamed(
        renderer,
        'wallet.sendPages.sendPaymentScreen.swapRatesChangedButton',
      ).props.actionFunction();
    });
  };

  test('a disconnect is not reported as a rate change', async () => {
    const params = { paymentInfo: invoice, lockedAmount: true };
    const renderer = await render(SendReviewScreen, params);
    mockDetails = () =>
      baseDetails({
        sparkInformation: { didConnect: false },
        swapUSDPriceDollars: 101,
        resolvedPaymentMethod: 'USD',
        paymentValidation: validation(false),
      });
    await rerender(renderer, SendReviewScreen, params);
    expect(has(renderer, 'ratesChanged')).toBe(false);
  });

  test('an amount the user typed goes back to the keypad', async () => {
    await pressReenter({ paymentInfo: invoice, lockedAmount: false });
    expect(mockNavigate.popTo).toHaveBeenCalledWith(
      'SendAmount',
      {},
      { merge: true },
    );
  });

  test.each([
    ['Spark', { isSparkPayment: true }],
    ['LNURL', { isLNURLPayment: true }],
  ])('a fixed %s payment decodes again in place', async (_name, flags) => {
    const params = {
      btcAdress: 'addr',
      paymentInfo: invoice,
      lockedAmount: true,
    };
    await pressReenter(params, flags);
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConfirmPaymentScreen',
      expect.objectContaining({ btcAdress: 'addr' }),
    );
    expect(mockNavigate.goBack).not.toHaveBeenCalled();
  });

  test('a fixed invoice goes back', async () => {
    await pressReenter({ paymentInfo: invoice, lockedAmount: true });
    expect(mockNavigate.goBack).toHaveBeenCalled();
    expect(mockNavigate.replace).not.toHaveBeenCalled();
  });
});

describe('SendAmount Next', () => {
  // A rate/display change that doesn't go through the currency picker.
  const usdDisplay = {
    primaryDisplay: { denomination: 'fiat', forceCurrency: 'USD' },
    conversionFiatStats: { coin: 'USD', value: 100000 },
    displayCurrency: 'USD',
  };
  const draft = { ...invoice, canEditPayment: true };
  const params = { paymentInfo: draft, lockedAmount: false };
  const next = 'constants.review';
  const editAmount = renderer =>
    act(async () => {
      renderer.root
        .findByProps({ testID: 'keypad' })
        .props.setPaymentInfo(prev => ({ ...prev, sendAmount: '6000' }));
    });

  const expectErrorScreen = errorMessage =>
    expect(mockNavigate.navigate).toHaveBeenCalledWith('ErrorScreen', {
      errorMessage,
    });

  test('an unpayable amount opens the error screen and goes no further', async () => {
    mockDetails = () => baseDetails({ paymentValidation: validation(false) });
    const renderer = await render(SendAmountScreen, params);
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expectErrorScreen('blocked message');
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(1);
  });

  test('a real fee that makes it unpayable blocks Next until the amount is edited', async () => {
    const decoded = { ...invoice, paymentFee: 900 };
    const decodePayment = jest.fn(async () => ({ decoded }));
    mockDetails = ({ paymentInfo }) =>
      baseDetails({
        decodePayment,
        paymentValidation: validation(paymentInfo?.paymentFee !== 900),
      });
    const renderer = await render(SendAmountScreen, params);
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expectErrorScreen('blocked message');
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(1);
    expect(buttonNamed(renderer, next).props.disabled).toBe(true);
    await editAmount(renderer);
    expect(buttonNamed(renderer, next).props.disabled).toBe(false);
  });

  test('a decode failure opens the error screen and can be retried', async () => {
    const decodePayment = jest.fn(async () => ({ error: 'no route' }));
    mockDetails = () => baseDetails({ decodePayment });
    const renderer = await render(SendAmountScreen, params);
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expectErrorScreen('no route');
    expect(buttonNamed(renderer, next).props.disabled).toBe(false);
  });

  test('a failed note re-check opens the error screen and blocks Next', async () => {
    const renderer = await render(SendAmountScreen, {
      ...params,
      validationError: 'fee moved',
    });
    expectErrorScreen('fee moved');
    expect(buttonNamed(renderer, next).props.disabled).toBe(true);
  });

  test('a passing amount moves forward with the method pinned', async () => {
    const decoded = { ...invoice, paymentFee: 5 };
    const decodePayment = jest.fn(async () => ({ decoded }));
    mockDetails = () => baseDetails({ decodePayment });
    const renderer = await render(SendAmountScreen, params);
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expect(mockNavigate.navigate).toHaveBeenCalledWith(
      'SendReview',
      expect.objectContaining({
        paymentInfo: decoded,
        selectedPaymentMethod: 'BTC',
        preSelectedPaymentMethod: undefined,
      }),
    );
  });

  // SEND-F44: Review fell back to the default spend token, so the typed number
  // was sent in another currency.
  test.each([
    ['Bitcoin', {}],
    ['usdb-token-id', { tokenMetadata: { decimals: 6 } }],
  ])('a %s amount stays in that asset', async (asset, token) => {
    const typedIn = seen =>
      seen.masterTokenInfo?.tokenName ||
      (seen.preSelectedPaymentMethod ? asset : 'default token');
    const decodePayment = jest.fn(async () => ({ decoded: invoice }));
    const checked = [];
    mockDetails = ({ params: seen }) => {
      checked.push(typedIn(seen));
      return baseDetails({
        decodePayment,
        selectedLRC20Asset: typedIn(seen),
        seletctedToken: token,
      });
    };
    const renderer = await render(SendAmountScreen, {
      ...params,
      preSelectedPaymentMethod: asset === 'Bitcoin' ? 'BTC' : 'USD',
    });
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expect(new Set(checked)).toEqual(new Set([asset]));
    expect(mockNavigate.navigate).toHaveBeenCalledWith(
      'SendReview',
      expect.objectContaining({
        masterTokenInfo: { tokenName: asset, details: token },
      }),
    );
  });

  describe('a late result', () => {
    const pending = () => {
      let finish;
      const decodePayment = jest.fn(
        () => new Promise(resolve => (finish = resolve)),
      );
      mockDetails = () => baseDetails({ decodePayment });
      return {
        finish: () => finish({ decoded: invoice }),
      };
    };

    test('is dropped after going back', async () => {
      const { finish } = pending();
      const renderer = await render(SendAmountScreen, params);
      await act(async () => {
        buttonNamed(renderer, next).props.actionFunction();
      });
      await act(async () => renderer.unmount());
      await act(async () => finish());
      expect(mockNavigate.navigate).not.toHaveBeenCalled();
    });

    test('is dropped after editing the amount', async () => {
      const { finish } = pending();
      const renderer = await render(SendAmountScreen, params);
      await act(async () => {
        buttonNamed(renderer, next).props.actionFunction();
      });
      await editAmount(renderer);
      await act(async () => finish());
      expect(mockNavigate.navigate).not.toHaveBeenCalled();
    });

    test('is dropped after the display unit flips without the picker', async () => {
      const { finish } = pending();
      const renderer = await render(SendAmountScreen, params);
      await act(async () => {
        buttonNamed(renderer, next).props.actionFunction();
      });
      const decodePayment = mockDetails().decodePayment;
      mockDetails = () => baseDetails({ decodePayment, ...usdDisplay });
      await rerender(renderer, SendAmountScreen, params);
      await act(async () => finish());
      expect(mockNavigate.navigate).not.toHaveBeenCalled();
      expect(buttonNamed(renderer, next).props.disabled).toBe(false);
    });
  });

  test('a display unit flip unblocks Next like the picker does', async () => {
    const decoded = { ...invoice, paymentFee: 900 };
    const decodePayment = jest.fn(async () => ({ decoded }));
    let extra = {};
    mockDetails = ({ paymentInfo }) =>
      baseDetails({
        decodePayment,
        paymentValidation: validation(paymentInfo?.paymentFee !== 900),
        ...extra,
      });
    const renderer = await render(SendAmountScreen, params);
    await act(async () => buttonNamed(renderer, next).props.actionFunction());
    expect(buttonNamed(renderer, next).props.disabled).toBe(true);
    extra = usdDisplay;
    await rerender(renderer, SendAmountScreen, params);
    expect(buttonNamed(renderer, next).props.disabled).toBe(false);
  });
});
