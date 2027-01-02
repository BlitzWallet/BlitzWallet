/* eslint-env jest */
// The top-right selector is the currency the amount is typed in. It must never
// change the payout currency, and the dollars quoted must match what is shown.

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = jest.fn();
const mockQuote = jest.fn();
const mockEstimate = jest.fn();
const mockLoadRate = jest.fn();
const mockShowToast = jest.fn();
const mockPool = { currentPriceAInB: 1000 }; // $100,000 per BTC
const mockRate = (coin, value) => ({ coin, value, fetchedAt: Date.now() });
let mockNode;
let mockParams;
let mockMaster;

jest.mock('@react-navigation/native', () => {
  const navigation = {
    navigate: (...args) => mockNavigate(...args),
    addListener: () => () => {},
  };
  return {
    useNavigation: () => navigation,
    useRoute: () => ({ params: mockParams }),
  };
});
jest.mock('react-i18next', () => {
  const t = k => k;
  return { useTranslation: () => ({ t }) };
});
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
}));
jest.mock('../../app/constants', () => ({
  AMOUNT_HERO_SIZE: {},
  APPROXIMATE_SYMBOL: '~',
  CENTER: {},
  CONTENT_KEYBOARD_OFFSET: 0,
  SATSPERBITCOIN: 100000000,
  TYPE: {},
}));
jest.mock('../../app/constants/theme', () => ({ HIDDEN_OPACITY: 0.5 }));
jest.mock('../../app/functions/CustomElements', () => ({
  GlobalThemeView: 'GlobalThemeView',
  ThemeText: 'ThemeText',
}));
jest.mock('../../app/functions/CustomElements/button', () => 'CustomButton');
jest.mock(
  '../../app/functions/CustomElements/customNumberKeyboard',
  () => 'Keyboard',
);
jest.mock(
  '../../app/functions/CustomElements/scrollView',
  () => 'CustomScrollView',
);
jest.mock('../../app/functions/CustomElements/themeIcon', () => 'ThemeIcon');
jest.mock('../../app/functions/CustomElements/sliderButton', () => 'Slider');
jest.mock('../../app/functions/CustomElements/sendPaymentAnimation', () => ({
  SliderProgressAnimation: 'SliderProgressAnimation',
}));
jest.mock(
  '../../app/functions/CustomElements/redesign/AmountHero',
  () => 'AmountHero',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/BottomActions',
  () => 'BottomActions',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/CurrencyButton',
  () => 'CurrencyButton',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/FadedRows',
  () => 'FadedRows',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/PaymentMethod',
  () => 'PaymentMethod',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/SkeletonBar',
  () => 'SkeletonBar',
);
jest.mock('../../app/functions/CustomElements/redesign/TopBar', () => ({
  __esModule: true,
  default: ({ right }) => right || null,
  TOPBAR_SIDE: {},
}));
jest.mock(
  '../../app/functions/CustomElements/redesign/useContentWidth',
  () => () => 300,
);
jest.mock('../../context-store/theme', () => ({
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../../context-store/nodeContext', () => ({
  useNodeContext: () => mockNode,
}));
jest.mock('../../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({}),
}));
jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => ({ sparkInformation: {} }),
}));
jest.mock('../../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({
    bitcoinBalance: 1000000,
    dollarBalanceToken: 500,
  }),
}));
jest.mock('../../context-store/flashnetContext', () => ({
  useFlashnet: () => ({ poolInfoRef: mockPool }),
}));
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: mockMaster }),
}));
jest.mock('../../context-store/authContext', () => ({
  useAuthContext: () => ({ authResetkeyRef: {} }),
}));
jest.mock('../../context-store/keys', () => ({ useKeysContext: () => ({}) }));
jest.mock('../../context-store/toastManager', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('../../app/functions/saveAndUpdateFiatData', () => ({
  __esModule: true,
  default: (...args) => mockLoadRate(...args),
}));
jest.mock('../../app/hooks/useBudgetWarning', () => ({
  useBudgetWarning: () => ({ shouldWarn: false }),
}));
jest.mock('../../app/hooks/useWaitForForground', () => ({}));
jest.mock(
  '../../app/functions/unilateralExit/useBlockSendDuringExit',
  () => () => {},
);
jest.mock('../../app/functions/spark/flashnet', () =>
  jest.requireActual('../../app/functions/spark/swapAmountUtils'),
);
jest.mock('../../app/functions/displayAmount', () => ({
  formatFiat: (amount, code) => `${amount} ${code}`,
  formatSats: sats => `${sats} sats`,
  formatTyped: (amount, display) =>
    `${amount || 0} ${display.forceCurrency || 'SATS'}`,
}));
jest.mock('../../app/functions/peer/peerClient', () => ({
  estimatePayout: (...args) => mockEstimate(...args),
  getMinimumMicros: () => 1000000n,
}));
jest.mock('../../app/functions/peer/peerEngine', () => ({
  quotePayment: (...args) => mockQuote(...args),
  startPayment: jest.fn(),
}));
jest.mock('../../app/functions/peer/peerText', () => ({
  errorKey: () => 'error',
  etaText: seconds => (seconds ? `eta ${seconds}` : null),
}));
jest.mock('../../app/screens/inAccount/confirmTx/useHeroTop', () => () => 0);
jest.mock('../../app/screens/inAccount/confirmTx/AmountDust', () => 'Dust');
jest.mock(
  '../../app/screens/inAccount/confirmTx/useSendCommitMotion',
  () => () => ({}),
);
jest.mock('../../app/screens/inAccount/confirmTx/dustModel', () => ({}));
jest.mock(
  '../../app/components/admin/homeComponents/paymentApps/platformLogo',
  () => ({ PayeeAvatar: 'PayeeAvatar' }),
);

const Screen =
  require('../../app/components/admin/homeComponents/paymentApps/paymentAppSendScreen').default;

let tree;
const render = async (method, currency = 'GBP') => {
  mockParams = {
    platform: 'wise',
    currencies: ['EUR', 'GBP'],
    currency,
    payee: 'payee',
    label: '@payee',
    selectedPaymentMethod: method,
  };
  await act(async () => {
    tree = ReactTestRenderer.create(<Screen />);
  });
};
const find = type => tree.root.findByType(type).props;
const type = value =>
  act(() => find('Keyboard').setInputValue(() => String(value)));
const pick = async code => {
  act(() => find('CurrencyButton').onPress());
  const [, params] = mockNavigate.mock.calls.at(-1);
  expect(params.wantedContent).toBe('displayCurrencySelect');
  await act(async () => {
    await params.onSelectCurrency(code);
  });
};
const rowText = () =>
  tree.root
    .findAllByType('ThemeText')
    .map(node => node.props.content)
    .join('|');
const USD_ROW = 'wallet.stablecoinSend.usdAmount';
const BTC_ROW = 'wallet.stablecoinSend.bitcoinAmount';
const review = () => act(async () => find('CustomButton').actionFunction());

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockPool.currentPriceAInB = 1000;
  mockMaster = { fiatCurrency: 'EUR', userBalanceDenomination: 'sats' };
  mockNode = {
    fiatStats: mockRate('EUR', 80000),
    usdFiatStats: mockRate('USD', 100000),
  };
  mockEstimate.mockResolvedValue({ receiveAmount: 1 });
  // No GBP rate by default: entry falls back to the wallet's currency.
  mockLoadRate.mockResolvedValue({ didWork: false });
  mockQuote.mockResolvedValue({
    quote: { amountIn: 10000n, expiresAt: Date.now() + 60000 },
    gasBudget: 1n,
    amount: 1n,
  });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

test('dollars, no payout rate: starts in USD and quotes exactly what was typed', async () => {
  await render('USD');
  expect(find('CurrencyButton').label).toBe('USD');
  type('10.55');
  await review();
  expect(mockQuote).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 10550000n, currency: 'GBP' }),
  );
});

test('bitcoin, no payout rate: starts in the wallet unit and prices sats in dollars', async () => {
  await render('BTC');
  expect(find('CurrencyButton').label).toBe('SAT');
  expect(find('Keyboard').showDot).toBe(false);
  type('10000');
  await review();
  expect(mockQuote).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 10000000n, currency: 'GBP' }),
  );
});

test('switching converts the amount, not the payout currency', async () => {
  await render('USD');
  type('10');
  await pick('EUR');
  expect(find('CurrencyButton').label).toBe('EUR');
  expect(find('AmountHero').amount).toBe('8 EUR');
  await review();
  expect(mockQuote).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 10000000n, currency: 'GBP' }),
  );
});

test('a price move after Review does not change the amount', async () => {
  await render('BTC');
  type('10000');
  await review();
  mockPool.currentPriceAInB = 1100;
  // The held price runs out and the screen quotes again.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(61000);
  });
  expect(mockQuote.mock.calls.length).toBeGreaterThan(1);
  expect(mockQuote.mock.calls.at(-1)[0].amount).toBe(10000000n);
});

const bars = () => tree.root.findAllByType('SkeletonBar').length;

test('the amount step does not show the payout', async () => {
  await render('USD');
  type('10');
  expect(rowText()).not.toContain('paymentApps.payoutAmount');
  expect(bars()).toBe(0);
});

test('a failed estimate stops the skeleton', async () => {
  mockEstimate.mockRejectedValue(new Error('offline'));
  await render('USD');
  type('10');
  await review();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(600);
  });
  expect(rowText()).toContain('paymentApps.payoutAmount|—');
  expect(bars()).toBe(0);
});

test.each(['USD', 'EUR'])(
  'starts in the payout currency %s for either balance',
  async code => {
    for (const method of ['USD', 'BTC']) {
      await render(method, code);
      expect(find('CurrencyButton').label).toBe(code);
      if (method === 'USD') act(() => tree.unmount());
    }
    expect(mockLoadRate).not.toHaveBeenCalled();
  },
);

test('loads the payout rate first, and keeps a currency picked later', async () => {
  let finish;
  mockLoadRate.mockReturnValue(new Promise(resolve => (finish = resolve)));
  await render('USD');
  expect(find('CurrencyButton').disabled).toBe(true);
  type('40'); // Would be dollars now and pounds a moment later.
  expect(find('AmountHero').amount).toBe('0 USD');
  await act(async () =>
    finish({
      didWork: true,
      fiatRateResponse: { coin: 'GBP', value: 80000 },
      fetchedAt: Date.now(),
    }),
  );
  expect(find('CurrencyButton').label).toBe('GBP');
  type('40');
  expect(find('AmountHero').amount).toBe('40 GBP');
  await pick('USD');
  expect(find('AmountHero').amount).toBe('50 USD');
  await review();
  expect(mockQuote).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 50000000n, currency: 'GBP' }),
  );
});

test('the review row shows the skeleton too', async () => {
  await render('USD');
  type('10');
  await review();
  expect(bars()).toBe(1);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(600);
  });
  expect(rowText()).toContain('paymentApps.payoutAmount|~1 GBP');
  expect(bars()).toBe(0);
});

test.each([
  ['USD', 'USD', null],
  ['BTC', 'SATS', null],
  ['USD', 'EUR', `${USD_ROW}|10 USD`],
  ['BTC', 'USD', `${BTC_ROW}|10000 sats`],
  ['BTC', 'EUR', `${BTC_ROW}|10000 sats`],
])('review paying %s, typed in %s', async (method, entry, extra) => {
  await render(method);
  await pick(entry);
  type({ USD: 10, EUR: 8, SATS: 10000 }[entry]);
  await review();
  const text = rowText();
  expect(text).toContain('paymentApps.payoutAmount');
  if (extra) expect(text).toContain(extra);
  expect(text.includes(USD_ROW)).toBe(!!extra?.startsWith(USD_ROW));
  expect(text.includes(BTC_ROW)).toBe(!!extra?.startsWith(BTC_ROW));
});

test('a send shows that it may arrive in parts', async () => {
  mockEstimate.mockResolvedValue({ receiveAmount: 1, etaSeconds: 60 });
  await render('USD');
  type('30');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(600);
  });
  await review();
  expect(rowText()).toContain('eta 60');

  const row = tree.root.findAll(
    node => node.props.accessibilityHint && node.props.onPress,
  )[0];
  act(() => row.props.onPress());
  const [, sheet] = mockNavigate.mock.calls.at(-1);
  expect(sheet.split).toMatchObject({ platform: 'wise', receives: 1 });
});

test('says small payments can take longer, below 25 dollars only', async () => {
  await render('USD');
  expect(rowText()).not.toContain('paymentApps.smallAmount');
  type('24.99');
  expect(rowText()).toContain('paymentApps.smallAmount');
  type('25');
  expect(rowText()).not.toContain('paymentApps.smallAmount');
});

test('keys pressed while a quote loads are ignored, without dimming', async () => {
  let finish;
  mockQuote.mockReturnValue(new Promise(resolve => (finish = resolve)));
  await render('USD');
  type('10');
  act(() => {
    find('CustomButton').actionFunction();
  });
  expect(find('Keyboard').disabled).toBeFalsy();
  type('99');
  expect(find('AmountHero').amount).toBe('10 USD');
  await act(async () =>
    finish({ quote: { amountIn: 1n, expiresAt: Date.now() + 60000 } }),
  );
});
