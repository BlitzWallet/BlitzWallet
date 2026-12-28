import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = jest.fn();
const mockLoad = jest.fn();
const mockComponents = {};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, args) => (args?.amount ? `${key} ${args.amount}` : key),
  }),
}));
jest.mock('../../context-store/context', () => {
  const value = {
    masterInfoObject: {
      userBalanceDenomination: 'sats',
      satDisplay: 'symbol',
      thousandsSeperator: 'space',
      fiatCurrency: 'USD',
    },
  };
  return { useGlobalContextProvider: () => value };
});
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'priv', publicKey: 'pub' }),
}));
jest.mock('../../context-store/theme', () => ({
  useGlobalThemeContext: () => ({}),
}));
jest.mock('../../context-store/globalContacts', () => {
  const value = { globalContactsInformation: { myProfile: { name: 'Me' } } };
  return { useGlobalContactsInfo: () => value };
});
jest.mock('../../context-store/nodeContext', () => {
  const value = { fiatStats: { coin: 'USD', value: 100000 } };
  return { useNodeContext: () => value };
});
jest.mock('../../app/hooks/useDisplayUsdRate', () => ({
  __esModule: true,
  // The price doubled since the requests below were made at $50,000.
  default: () => ({ coin: 'USD', value: 100000, fetchedAt: Date.now() }),
}));
jest.mock('../../app/hooks/themeColors', () => ({
  __esModule: true,
  default: () => ({ tokens: {} }),
}));
jest.mock('../../app/functions/saveAndUpdateFiatData', () => ({
  __esModule: true,
  default: (...args) => mockLoad(...args),
}));
jest.mock('../../app/functions/messaging/publishMessage', () => ({}));
jest.mock('../../app/functions/messaging/cachedMessages', () => ({}));
jest.mock('../../app/functions/messaging/payContactRequest', () => ({}));
jest.mock('../../app/functions/messaging/parentAccountTransferMessage', () => ({
  PARENT_ACCOUNT_TRANSFER_MARKER: 'parentTransfer',
}));
jest.mock(
  '../../app/components/admin/homeComponents/contacts/internalComponents/getReceiveAddressAndKindForPayment',
  () => ({
    __esModule: true,
    default: async () => ({ didWork: true, receiveAddress: 'spark1alice' }),
  }),
);
jest.mock(
  '../../app/components/admin/homeComponents/contacts/internalComponents/giftCardTxItem',
  () => ({ __esModule: true, default: () => null }),
);
jest.mock('../../app/functions/contacts', () => ({ getTimeDisplay: () => '' }));
jest.mock('../../app/functions/formatDate', () => ({
  __esModule: true,
  default: () => '',
}));
jest.mock('../../app/functions/CustomElements/satTextDisplay', () => ({
  __esModule: true,
  default: 'FormattedSatText',
}));
jest.mock('../../app/functions/CustomElements/textTheme', () => ({
  __esModule: true,
  default: 'ThemeText',
}));
jest.mock('../../app/functions/CustomElements/redesign/ListRow', () => ({
  __esModule: true,
  default: props => {
    mockComponents.row = props;
    return props.trailing || null;
  },
}));
jest.mock('../../app/functions/CustomElements/redesign/Disc', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../app/functions/CustomElements/adaptiveButtonRow', () => ({
  __esModule: true,
  default: ({ children }) => children({}),
}));
jest.mock('../../app/functions/CustomElements/button', () => ({
  __esModule: true,
  default: props => {
    mockComponents[props.textContent] = props;
    return null;
  },
}));

const ContactsTransactionItem =
  require('../../app/components/admin/homeComponents/contacts/internalComponents/contactsTransactions').default;

const contact = { uuid: 'alice', name: 'Alice' };
const request = message => ({
  timestamp: 1,
  message: {
    uuid: 'r1',
    isRequest: true,
    isRedeemed: null,
    didSend: false,
    amountMsat: 10000000,
    paymentDenomination: 'BTC',
    amountDollars: null,
    ...message,
  },
});

let tree;
const render = message =>
  act(async () => {
    tree = ReactTestRenderer.create(
      <ContactsTransactionItem
        selectedContact={contact}
        transaction={request(message)}
        currentTime={2}
      />,
    );
  });
const pay = async message => {
  await render(message);
  await act(async () => mockComponents['constants.pay'].actionFunction());
  const [screen, params] = mockNavigate.mock.calls.at(-1);
  return { screen, params };
};

beforeEach(() => {
  mockNavigate.mockReset();
  mockLoad.mockReset();
  mockLoad.mockImplementation(async code => ({
    didWork: true,
    fiatRateResponse: { coin: code, value: { BRL: 550000, EUR: 90000 }[code] },
    fetchedAt: Date.now(),
  }));
});

test('an old dollar request pays the dollars on the card', async () => {
  const { screen, params } = await pay({
    paymentDenomination: 'USD',
    amountDollars: '5.00',
  });
  expect(mockComponents.row.title).toContain('$5.00');
  expect(screen).toBe('ConfirmPaymentScreen');
  expect(params.enteredPaymentInfo).toMatchObject({
    amount: 5000,
    displayAmount: '5.00',
    displayDenomination: 'fiat',
    displayCurrency: 'USD',
    endReceiveType: 'USD',
    inputCurrency: 'USD',
  });
  expect(params.paymentDisplayCurrency).toBe('USD');
  expect(params.paymentDisplayFiatStats.value).toBe(100000);
});

test.each([
  ['BRL', '50', 'BTC', 'R$50,00', 9091],
  ['EUR', '45', 'BTC', '€45,00', 50000],
  ['EUR', '45', 'USD', '€45,00', 50000],
  ['USD', '5', 'BTC', '$5.00', 5000],
])(
  '%s %s received as %s is shown and paid at today’s rate',
  async (currency, amount, paymentDenomination, text, sats) => {
    const { params } = await pay({
      requestedFiat: { amount, currency },
      paymentDenomination,
      amountDollars: paymentDenomination === 'USD' ? '9.99' : null,
    });
    expect(mockComponents.row.title).toContain(text);
    expect(params.enteredPaymentInfo).toMatchObject({
      amount: sats,
      displayAmount: amount,
      displayCurrency: currency,
      endReceiveType: paymentDenomination,
    });
    expect(params.paymentDisplayCurrency).toBe(currency);
  },
);

test('a sats request is paid as is, without a rate', async () => {
  const { params } = await pay({});
  expect(params.enteredPaymentInfo.amount).toBe(10000);
  expect(params.enteredPaymentInfo.displayAmount).toBeUndefined();
  expect(params.paymentDisplayCurrency).toBeUndefined();
  expect(mockLoad).not.toHaveBeenCalled();
});

test('no rate: an error, never the old bitcoin amount', async () => {
  mockLoad.mockResolvedValue({ didWork: false });
  const { screen, params } = await pay({
    requestedFiat: { amount: '50', currency: 'BRL' },
  });
  expect(screen).toBe('ErrorScreen');
  expect(params.errorMessage).toBe(
    'contacts.sendAndRequestPage.fiatRateLoadFailed',
  );
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  // Pay can be tapped again.
  expect(mockComponents['constants.pay'].useLoading).toBe(false);
});

test('a paid fiat request keeps its amount in the history', async () => {
  await render({
    requestedFiat: { amount: '50', currency: 'BRL' },
    isRedeemed: true,
  });
  expect(tree.root.findByType('ThemeText').props.content).toBe('-R$50,00');
});
