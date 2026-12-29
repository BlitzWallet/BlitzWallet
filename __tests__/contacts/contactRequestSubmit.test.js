import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockPublish = jest.fn();
let mockUuid = 0;
let mockDisplay = { denomination: 'sats' };

jest.mock('../../app/functions/messaging/publishMessage', () => ({
  publishMessage: (...args) => mockPublish(...args),
}));
jest.mock('../../app/functions/customUUID', () => ({
  __esModule: true,
  default: () => `uuid-${++mockUuid}`,
}));
jest.mock('bitcoin-address-parser', () => ({
  InputTypes: {},
  parseInput: jest.fn(),
}));
jest.mock('../../app/constants', () => ({ USDB_TOKEN_ID: 'usdb' }));
jest.mock('../../context-store/context', () => {
  const value = { masterInfoObject: {} };
  return { useGlobalContextProvider: () => value };
});
jest.mock('../../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({
    dollarBalanceSat: 0,
    dollarBalanceToken: 0,
    bitcoinBalance: 0,
  }),
}));
jest.mock('../../context-store/flashnetContext', () => {
  const value = { poolInfoRef: {}, swapLimits: {} };
  return { useFlashnet: () => value };
});
jest.mock('../../context-store/sparkContext', () => {
  const value = { sparkInformation: { balance: 0 } };
  return { useSparkWallet: () => value };
});
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'key' }),
}));
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ isConnectedToTheInternet: true }),
}));
jest.mock('../../context-store/nodeContext', () => {
  const value = { fiatStats: { coin: 'USD', value: 100000 } };
  return { useNodeContext: () => value };
});
jest.mock('../../app/hooks/useDisplayUsdRate', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../context-store/serverTime', () => ({
  useServerTimeOnly: () => () => 1,
}));
jest.mock('../../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({ currentWalletMnemoinc: 'm' }),
}));
jest.mock('../../context-store/globalContacts', () => {
  const value = {
    globalContactsInformation: { myProfile: { uuid: 'me', uniqueName: 'me' } },
    getContactReceiveOption: jest.fn(),
  };
  return { useGlobalContactsInfo: () => value };
});
jest.mock('../../context-store/toastManager', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));
jest.mock('../../app/functions/displayAmount', () => ({}));
jest.mock('../../app/functions/spark/flashnet', () => ({
  dollarsToSats: () => 0,
}));
jest.mock('../../app/functions/spark/payments', () => ({}));
jest.mock(
  '../../app/components/admin/homeComponents/sendBitcoin/functions/payments',
  () => ({}),
);
jest.mock(
  '../../app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation',
  () => ({
    __esModule: true,
    default: () => ({
      canProceed: true,
      isValid: true,
      getErrorMessage: () => 'no amount',
    }),
  }),
);
jest.mock('../../app/hooks/useCurrencyDisplay', () => ({
  __esModule: true,
  default: () => ({
    primaryDisplay: mockDisplay,
    conversionFiatStats: {},
    convertDisplayToSats: Number,
    convertSatsToDisplay: String,
  }),
}));
jest.mock('../../app/hooks/useAmountInputConversion', () => ({
  __esModule: true,
  default: () => ({ exactSats: null }),
}));
jest.mock('../../app/hooks/useDisplayCurrencyController', () => ({
  __esModule: true,
  default: () => ({ displayCurrency: 'SATS', currencyRates: {} }),
}));
jest.mock('../../app/hooks/useDebounce', () => ({
  __esModule: true,
  default: fn => fn,
}));
jest.mock(
  '../../app/components/admin/homeComponents/contacts/internalComponents/getReceiveAddressAndKindForPayment',
  () => ({
    __esModule: true,
    default: async () => ({ didWork: true, retrivedContact: {} }),
  }),
);
jest.mock('../../app/functions/displayCurrency', () => ({
  getDefaultDisplayCurrency: () => 'SATS',
  normalizeDisplayCurrency: c => c,
}));
jest.mock('../../app/functions/sendBitcoin/lnurlCurrencyRate', () => ({}));
jest.mock('../../app/functions/sendBitcoin/getPhonePaymentAddress', () => ({
  getPhonePaymentCountry: () => null,
  PROVIDER_COUNTRY_CURRENCY: {},
}));
jest.mock('../../app/functions/currencyOptions', () => ({
  fiatCurrencies: [],
}));

const useContactPayment =
  require('../../app/components/admin/homeComponents/contacts/hooks/useContactPayment').default;

const contact = { uuid: 'alice', name: 'Alice' };
const t = key => key;

async function setup() {
  const result = {};
  function TestHost() {
    result.current = useContactPayment({
      selectedContact: contact,
      paymentType: 'request',
      t,
    });
    return null;
  }
  await act(async () => {
    ReactTestRenderer.create(<TestHost />);
  });
  const setAmount = v => act(async () => result.current.setAmountValue(v));
  const submit = async () => {
    let out;
    await act(async () => {
      out = await result.current.submitRequest();
    });
    return out;
  };
  await setAmount('2500');
  return { result, setAmount, submit };
}
const sent = i => mockPublish.mock.calls[i][0].data;

beforeEach(() => {
  mockPublish.mockReset();
  mockDisplay = { denomination: 'sats' };
});

test('a request the server did not take is reported as failed', async () => {
  mockPublish.mockResolvedValue(false);
  const { result, submit } = await setup();
  expect(await submit()).toEqual({
    didWork: false,
    errorMessage: 'errormessages.requestError',
  });
  expect(result.current.isLoading).toBe(false);
});

test('trying the same request again keeps its uuid, so it cannot show twice', async () => {
  mockPublish.mockResolvedValueOnce(false).mockResolvedValue(true);
  const { submit } = await setup();
  await submit();
  expect(await submit()).toEqual({ didWork: true });
  expect(sent(1)).toEqual(sent(0));

  // Once sent, asking again on purpose is a new request.
  await submit();
  expect(sent(2).uuid).not.toBe(sent(1).uuid);
});

test('an edited request gets a new uuid', async () => {
  mockPublish.mockResolvedValueOnce(false).mockResolvedValue(true);
  const { setAmount, submit } = await setup();
  await submit();
  await setAmount('3000');
  await submit();
  expect(sent(1).amountMsat).toBe(3000000);
  expect(sent(1).uuid).not.toBe(sent(0).uuid);
});

test('a request typed in a fiat currency carries that amount', async () => {
  mockPublish.mockResolvedValue(true);
  mockDisplay = { denomination: 'fiat', forceCurrency: 'BRL' };
  const { setAmount, submit } = await setup();
  await setAmount('50.');
  await submit();
  expect(sent(0).requestedFiat).toEqual({ amount: '50', currency: 'BRL' });
  // What older apps read is still there.
  expect(sent(0)).toMatchObject({
    amountMsat: 50000,
    paymentDenomination: 'BTC',
    amountDollars: null,
  });
});

test('a request typed in sats carries no fiat amount', async () => {
  mockPublish.mockResolvedValue(true);
  const { submit } = await setup();
  await submit();
  expect(sent(0)).not.toHaveProperty('requestedFiat');
});

test('a request for nothing cannot go on', async () => {
  const { result, setAmount, submit } = await setup();
  expect(result.current.canReview).toBe(true);
  for (const amount of ['0', '0.', '0.00', '']) {
    await setAmount(amount);
    expect(result.current.canReview).toBe(false);
  }
  expect((await submit()).didWork).toBe(false);
  expect(mockPublish).not.toHaveBeenCalled();
});
