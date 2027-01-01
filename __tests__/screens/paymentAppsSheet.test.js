/* eslint-env jest */
// Picking an app that pays out in several currencies asks which one first;
// the choice must reach the send screen, and back must retrace the steps.

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockReplace = jest.fn();
const scrollTo = jest.fn();
let mockFiat = 'USD';
const mockRegisterPayee = jest.fn(async () => {});
let mockBack;
const setContentHeight = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: mockReplace }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardController: { dismiss: () => {} },
  useKeyboardState: () => false,
}));
jest.mock('react-native-localize', () => ({
  getCurrencies: () => ['USD', 'INR'],
}));
jest.mock('../../app/hooks/useHandleBackPressNew', () => callback => {
  mockBack = callback;
});
jest.mock('../../app/constants', () => ({ SIZES: {} }));
jest.mock('../../app/functions/CustomElements', () => ({
  ThemeText: 'ThemeText',
}));
jest.mock('../../app/functions/CustomElements/themeIcon', () => 'ThemeIcon');
jest.mock('../../app/functions/CustomElements/button', () => 'CustomButton');
jest.mock(
  '../../app/functions/CustomElements/scrollView',
  () => 'CustomScrollView',
);
jest.mock('../../app/functions/CustomElements/redesign/AnimatedStep', () => ({
  __esModule: true,
  default: ({ active, children }) => (active ? children : null),
}));
jest.mock('../../app/functions/CustomElements/redesign/CurrencyIcon', () => ({
  ASSET_ICON_DENSE: 36,
  assetDividerInset: () => 0,
}));
jest.mock(
  '../../app/functions/CustomElements/redesign/EmptyState',
  () => 'EmptyState',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/IconButton',
  () => 'IconButton',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/ListCard',
  () => 'ListCard',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/ListRow',
  () => 'ListRow',
);
jest.mock('../../app/functions/CustomElements/redesign/Note', () => 'Note');
jest.mock(
  '../../app/functions/CustomElements/redesign/SheetHeader',
  () => 'SheetHeader',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/Spinner',
  () => 'Spinner',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/UserInput',
  () => 'UserInput',
);
jest.mock(
  '../../app/components/admin/homeComponents/currencyPicker/currencyCoin',
  () => 'CurrencyCoin',
);
jest.mock(
  '../../app/components/admin/homeComponents/paymentApps/platformLogo',
  () => 'PlatformLogo',
);
jest.mock('../../context-store/theme', () => ({
  useTheme: () => ({ tokens: {}, mode: 'light' }),
}));
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ screenDimensions: { height: 800 } }),
}));
jest.mock('../../context-store/keys', () => ({ useKeysContext: () => ({}) }));
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    masterInfoObject: { fiatCurrency: mockFiat },
  }),
}));
jest.mock('../../db/handleBackend', () => jest.fn());
jest.mock('../../app/functions/peer/peerText', () => ({
  errorKey: () => 'error',
}));
jest.mock('../../app/functions/peer/peerClient', () => ({
  personalizePlatforms: jest.requireActual(
    '../../app/functions/peer/peerClient',
  ).personalizePlatforms,
  currencyName: code => `${code} name`,
  getPlatformsByVolume: async () => [
    { platform: 'upi', currencies: ['INR'] },
    { platform: 'revolut', currencies: ['EUR', 'GBP'] },
    { platform: 'venmo', currencies: ['USD'] },
    { platform: 'wise', currencies: ['EUR', 'GBP', 'USD'] },
  ],
  parseHandle: () => ({ payee: 'payee', label: '@payee' }),
  registerPayee: (...args) => mockRegisterPayee(...args),
}));

const PaymentAppsSheet =
  require('../../app/components/admin/homeComponents/paymentApps/paymentAppsSheet').default;

let tree;
const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(300);
  });
const title = () => tree.root.findByType('SheetHeader').props.title;
const press = async name => {
  act(() =>
    tree.root
      .findAllByType('ListRow')
      .find(row => row.props.title === name)
      .props.onPress(),
  );
  await settle();
};
const back = async () => {
  let handled;
  act(() => {
    handled = mockBack();
  });
  await settle();
  return handled;
};

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  act(() => {
    tree = ReactTestRenderer.create(
      <PaymentAppsSheet
        setContentHeight={setContentHeight}
        handleBackPressFunction={run => run()}
      />,
      { createNodeMock: () => ({ scrollTo }) },
    );
  });
  await settle();
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

test('only local apps until the more row is opened; it closes again', async () => {
  const names = () =>
    tree.root.findAllByType('ListRow').map(row => row.props.title);
  const local = ['Venmo', 'Wise', 'paymentApps.moreApps'];
  expect(names()).toEqual(local);
  await press('paymentApps.moreApps');
  expect(names()).toEqual([...local, 'UPI', 'Revolut']);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  await press('paymentApps.moreApps');
  expect(names()).toEqual(local);
  // Closing leaves the list where it is.
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

test('an unsupported currency warns and lists everything ungrouped', async () => {
  const notes = () =>
    tree.root.findAllByType('Note').map(note => note.props.text);
  expect(notes()).toEqual([]);
  mockFiat = 'BRL';
  await press('paymentApps.moreApps');
  mockFiat = 'USD';
  expect(notes()).toEqual(['paymentApps.currencyUnsupported']);
  expect(
    tree.root.findAllByType('ListRow').map(row => row.props.title),
  ).toEqual(['UPI', 'Revolut', 'Venmo', 'Wise']);
});

test('only local currencies until the more row is opened', async () => {
  const more = 'settings.fiatCurrency.moreCurrencies';
  const names = () =>
    tree.root.findAllByType('ListRow').map(row => row.props.title);
  await press('Wise');
  expect(names()).toEqual(['USD', more]);
  await press(more);
  expect(names()).toEqual(['USD', more, 'EUR', 'GBP']);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  await press('GBP');
  // Still open on the way back, so the picked one is in view.
  await back();
  expect(names()).toEqual(['USD', more, 'EUR', 'GBP']);
  await press(more);
  expect(names()).toEqual(['USD', more]);
});

test('an app without a local currency lists all of them', async () => {
  await press('paymentApps.moreApps');
  await press('Revolut');
  expect(
    tree.root.findAllByType('ListRow').map(row => row.props.title),
  ).toEqual(['EUR', 'GBP']);
});

test('several currencies: the picked one reaches the send screen', async () => {
  await press('Wise');
  expect(title()).toBe('paymentApps.selectCurrency');
  await press('settings.fiatCurrency.moreCurrencies');
  const row = tree.root.findAllByType('ListRow')[3];
  expect([row.props.title, row.props.sub]).toEqual(['GBP', 'GBP name']);

  await press('GBP');
  expect(title()).toBe('paymentApps.whoTitle');
  await act(async () =>
    tree.root.findByType('CustomButton').props.actionFunction(),
  );
  expect(mockRegisterPayee).toHaveBeenCalledWith(
    expect.objectContaining({ platform: 'wise', currency: 'GBP' }),
  );
  expect(mockReplace).toHaveBeenCalledWith(
    'PaymentAppSendScreen',
    expect.objectContaining({ currency: 'GBP' }),
  );
});

test('back retraces recipient, currency, list', async () => {
  await press('Wise');
  await press('USD');
  expect(await back()).toBe(true);
  expect(title()).toBe('paymentApps.selectCurrency');
  expect(await back()).toBe(true);
  expect(title()).toBe('paymentApps.sendTitle');
  expect(await back()).toBe(false);
});

test('one currency: no currency step either way', async () => {
  await press('Venmo');
  expect(title()).toBe('paymentApps.whoTitle');
  await back();
  expect(title()).toBe('paymentApps.sendTitle');
});

test('the sheet keeps one height through every step', async () => {
  await press('Wise');
  await press('USD');
  // 64 % of the 800 high screen, set once.
  expect(setContentHeight.mock.calls).toEqual([[512]]);
});
