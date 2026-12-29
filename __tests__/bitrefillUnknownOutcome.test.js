// APPS-F17: after a payment with an unknown outcome, the same Bitrefill order
// must never move money from the dollar balance (again).
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = { navigate: jest.fn(), goBack: jest.fn() };
const mockPay = jest.fn();
let mockWebView;
let mockButtons;

function mockNull() {
  return { __esModule: true, default: () => null };
}

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: ({ children }) => children },
  useAnimatedStyle: () => ({}),
  useSharedValue: value => ({ value }),
  withTiming: v => v,
}));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: jest.fn() },
}));
jest.mock('react-native-webview', () => props => {
  mockWebView = props;
  return null;
});
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
}));
jest.mock('react-i18next', () => {
  const t = key => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('bitcoin-address-parser', () => ({
  parseInput: async uri => ({
    data: { address: uri.replace('lightning:', ''), amountMsat: 3000000 },
  }),
}));
jest.mock('../app/constants', () => ({
  CONTENT_KEYBOARD_OFFSET: 10,
  EMAIL_REGEX: /@/,
  MAX_WEB_CONTENT_WIDTH: 400,
  SIZES: {},
}));
jest.mock('../app/constants/styles', () => ({ ANDROIDSAFEAREA: 0 }));
jest.mock('../app/constants/motion', () => ({
  useReducedMotion: () => true,
  ReduceMotion: {},
  fadeMs: 0,
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock('../app/functions/CustomElements/button', () => props => {
  mockButtons.push(props);
  return null;
});
jest.mock('../app/functions/CustomElements/loadingScreen', () => mockNull());
jest.mock('../app/functions/CustomElements/redesign/TopBar', () => mockNull());
jest.mock('../app/functions/CustomElements/redesign/TopHeader', () =>
  mockNull(),
);
jest.mock('../app/functions/CustomElements/redesign/IconButton', () =>
  mockNull(),
);
jest.mock('../app/functions/CustomElements/redesign/PageHeader', () =>
  mockNull(),
);
jest.mock('../app/functions/CustomElements/redesign/UserInput', () =>
  mockNull(),
);
jest.mock('../app/functions/CustomElements/redesign/TextButton', () =>
  mockNull(),
);
jest.mock('../app/hooks/themeColors', () => () => ({ tokens: {} }));
jest.mock('../app/hooks/useHandleBackPressNew', () => () => {});
jest.mock('../app/functions/displayAmount', () => ({ formatSats: String }));
jest.mock('../app/functions/noWrapDigits', () => String);
jest.mock('../app/functions/msatToPaidSats', () => ({
  msatToPaidSats: msat => msat / 1000,
}));
jest.mock('../app/functions/messaging/encodingAndDecodingMessages', () => ({
  decryptMessage: () => 'qa@example.test',
  encriptMessage: jest.fn(),
}));
jest.mock('../app/functions/spark/payments', () => ({
  sparkPaymenWrapper: args =>
    args.getFee ? { didWork: true, fee: 1 } : mockPay(args),
}));
jest.mock('../app/functions/spark/flashnet', () => ({
  USD_ASSET_ADDRESS: 'usdb',
  dollarsToMicros: d => d * 1e6,
  microsToSats: () => 1,
  getLightningPaymentQuote: async () => ({
    didWork: true,
    quote: { tokenAmountRequired: 1, estimatedLightningFee: 0 },
  }),
}));
jest.mock('../context-store/theme', () => ({
  useGlobalThemeContext: () => ({}),
}));
jest.mock('../context-store/context', () => {
  const masterInfoObject = { bitrefillEmail: 'enc' };
  return { useGlobalContextProvider: () => ({ masterInfoObject }) };
});
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'priv', publicKey: 'pub' }),
}));
jest.mock('../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({
    bitcoinBalance: 200000,
    dollarBalanceSat: 40000,
    dollarBalanceToken: 40,
  }),
}));
jest.mock('../context-store/sparkContext', () => ({
  useSparkWallet: () => ({ sparkInformation: {} }),
}));
jest.mock('../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({ currentWalletMnemoinc: 'm' }),
}));
jest.mock('../context-store/flashnetContext', () => ({
  useFlashnet: () => ({ poolInfoRef: {} }),
}));
jest.mock('../context-store/nodeContext', () => ({
  useNodeContext: () => ({ fiatStats: {} }),
}));
jest.mock('../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));

import BitrefillShopModal from '../app/components/admin/homeComponents/store/bitrefillModal';

const UNKNOWN = { didWork: false, outcome: 'unknown', error: 'reply lost' };
const REFUSED = { didWork: false, outcome: 'failed', error: 'refused' };
const UNKNOWN_TEXT = 'screens.inAccount.confirmTxPage.statusUnknownMessage';

let tree;
const order = (uri = 'lightning:lnbc1') =>
  act(async () => {
    await mockWebView.onMessage({
      nativeEvent: {
        data: JSON.stringify({ event: 'payment_intent', paymentUri: uri }),
      },
    });
  });
const pickers = () =>
  mockNavigate.navigate.mock.calls.filter(c => c[0] === 'CustomHalfModal');
const errors = () =>
  mockNavigate.navigate.mock.calls
    .filter(c => c[0] === 'ErrorScreen')
    .map(c => c[1].errorMessage);
const pick = method =>
  act(async () => {
    await pickers().at(-1)[1].onSelectMethod(method);
  });
// The "Complete payment" button currently on screen, if any.
const complete = () => {
  mockButtons = [];
  act(() => tree.update(<BitrefillShopModal key="shop" />));
  return mockButtons.find(
    b => b.textContent === 'screens.bitrefill.completePayment',
  );
};
const tapComplete = () => {
  const button = complete();
  return act(async () => button.actionFunction());
};
const methods = () => mockPay.mock.calls.map(c => c[0].usablePaymentMethod);

beforeEach(() => {
  jest.clearAllMocks();
  mockPay.mockReset();
  mockButtons = [];
  act(() => {
    tree = ReactTestRenderer.create(<BitrefillShopModal key="shop" />);
  });
});
afterEach(() => act(() => tree.unmount()));

it('dollars, unknown outcome: blocks that order, not the next one', async () => {
  mockPay.mockResolvedValueOnce(UNKNOWN).mockResolvedValue({ didWork: true });
  await order();
  await pick('USD');
  expect(errors()).toEqual([UNKNOWN_TEXT]);
  expect(complete()).toBeUndefined();

  await order();
  expect(pickers()).toHaveLength(1);

  await order('lightning:lnbc2');
  await pick('BTC');
  expect(methods()).toEqual(['USD', 'BTC']);
});

it('bitcoin, unknown outcome: retries from bitcoin without offering dollars', async () => {
  mockPay.mockResolvedValueOnce(UNKNOWN).mockResolvedValue({ didWork: true });
  await order();
  await pick('BTC');
  expect(errors()).toEqual(['reply lost']);

  await tapComplete();
  expect(pickers()).toHaveLength(1);
  expect(methods()).toEqual(['BTC', 'BTC']);
  expect(complete()).toBeUndefined();
});

it.each(['USD', 'BTC'])(
  '%s refused, nothing sent: offers both balances again',
  async method => {
    mockPay.mockResolvedValue(REFUSED);
    await order();
    await pick(method);
    expect(errors()).toEqual(['refused']);
    await tapComplete();
    expect(pickers()).toHaveLength(2);
  },
);

// APPS-F16: the picker reports the choice only once its sheet has closed.
it('an order that replaced the confirmed one is not paid', async () => {
  mockPay.mockResolvedValue({ didWork: true });
  await order();
  const confirmFirst = pickers()[0][1].onSelectMethod;
  await order('lightning:lnbc2');
  await act(async () => confirmFirst('BTC'));
  expect(mockPay).not.toHaveBeenCalled();

  await pick('BTC');
  expect(mockPay.mock.calls[0][0].address).toBe('lnbc2');
});
