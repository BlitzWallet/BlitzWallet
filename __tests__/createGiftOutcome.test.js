// APPS-F01: a gift's wallet is derived from currentDerivedGiftIndex. Once a
// payment may have left, that index must never be handed to another gift and the
// gift record must survive, or the next recipient sweeps both amounts.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = jest.fn();
const mockPay = jest.fn();
const mockFee = jest.fn();
const mockSave = jest.fn();
const mockBulkSave = jest.fn();
const mockDelete = jest.fn();
const mockBulkDelete = jest.fn();
const mockSendBulk = jest.fn();
const mockDerive = jest.fn();
const mockReserve = jest.fn();
// Outlives a screen, like the provider does.
let mockMaster = {};
let mockGifts = [];

// A declaration, so it exists when the hoisted import runs the mocks.
function mockStub(name) {
  const MockReact = require('react');
  const RN = require('react-native');
  return {
    __esModule: true,
    default: props =>
      MockReact.createElement(RN.View, { testID: name, ...props }),
  };
}

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('react-i18next', () => {
  const t = key => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('uuid', () => {
  let n = 0;
  return { v4: () => `gift-${++n}` };
});
jest.mock('nostr-tools', () => ({ getPublicKey: () => 'pub' }));
jest.mock('react-native-quick-crypto', () => ({ randomBytes: () => 'secret' }));
jest.mock('../app/constants', () => ({
  ...jest.requireActual('../app/constants/theme'),
  CENTER: {},
  TYPE: {},
  CONTENT_KEYBOARD_OFFSET: 10,
  MAX_WEB_CONTENT_WIDTH: 600,
  STARTING_INDEX_FOR_GIFTS_DERIVE: 1000,
  USDB_TOKEN_ID: 'usdb',
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock('../app/functions/CustomElements/button', () => mockStub('button'));
jest.mock('../app/functions/CustomElements/loadingScreen', () =>
  mockStub('loading'),
);
jest.mock('../app/functions/CustomElements/redesign/TopBar', () =>
  mockStub('topbar'),
);
jest.mock('../app/functions/CustomElements/redesign/PageHeader', () =>
  mockStub('header'),
);
jest.mock('../app/functions/CustomElements/redesign/Note', () =>
  mockStub('note'),
);
jest.mock('../app/functions/displayAmount', () => ({ formatSats: () => '' }));
jest.mock('../app/functions/customUUID', () => () => 'group');
jest.mock('../app/hooks/useDisplayUsdRate', () => () => ({}));
jest.mock('../app/functions/gift/deriveGiftWallet', () => ({
  deriveSparkGiftMnemonic: async (_, index) => {
    mockDerive(index);
    return { derivedMnemonic: `seed-${index}` };
  },
  deriveSparkIdentityKey: async seed => ({
    publicKey: seed,
    publicKeyHex: seed,
  }),
  deriveSparkAddress: key => ({ success: true, address: `sp-${key}` }),
}));
jest.mock('../app/functions/messaging/encodingAndDecodingMessages', () => ({
  encriptMessage: () => 'enc',
}));
jest.mock('../app/functions/gift/encodeDecodeSecret', () => ({
  createGiftUrl: id => ({ webUrl: `url-${id}`, qrData: '' }),
}));
jest.mock('../app/functions/spark/payments', () => ({
  sparkPaymenWrapper: (...a) => mockPay(...a),
}));
jest.mock('../app/functions/spark/index', () => ({
  getSparkPaymentFeeEstimate: (...a) => mockFee(...a),
  sendSparkPayment: (...a) => mockSendBulk(...a),
  batchSendTokens: jest.fn(),
}));
jest.mock('../app/functions/spark/sendIntents', () => {
  let rows = [];
  return {
    beginBulkGroup: async g => {
      rows = g.rows.map((r, i) => ({ ...r, idempotency_key: `k${i}` }));
    },
    listBulkItems: async () => rows,
    setBulkItemState: async () => {},
  };
});
jest.mock('../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: async () => {},
}));
jest.mock('../app/functions/spark/handleFlashnetTransferIds', () => ({
  linkTxs: jest.fn(),
  unlinkTxs: jest.fn(),
}));
jest.mock('../app/functions/spark/flashnet', () => ({
  dollarsToMicros: v => Math.round(v * 1e6),
  convertToDecimals: v => v,
  satsToDollars: v => v,
}));
jest.mock('../context-store/sparkContext', () => {
  const sparkInformation = { sparkAddress: 'me', identityPubKey: 'acct' };
  return {
    isSendingPayingEventEmiiter: { emit: jest.fn() },
    SENDING_PAYMENT_EVENT_NAME: 'sending',
    useSparkWallet: () => ({
      sparkInformation,
      sparkInfoRef: { current: sparkInformation },
    }),
  };
});
jest.mock('../context-store/userBalanceContext', () => ({
  useUserBalanceContext: () => ({
    bitcoinBalance: 250000,
    dollarBalanceSat: 0,
    dollarBalanceToken: 0,
  }),
}));
jest.mock('../context-store/flashnetContext', () => ({
  useFlashnet: () => ({
    poolInfoRef: { currentPriceAInB: 1 },
    swapLimits: { bitcoin: 1000, usd: 1 },
  }),
}));
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ accountMnemoinc: 'm' }),
}));
jest.mock('../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({ currentWalletMnemoinc: 'm' }),
}));
jest.mock('../context-store/theme', () => ({
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    masterInfoObject: mockMaster,
    toggleMasterInfoObject: mockReserve,
  }),
}));
jest.mock('../context-store/giftContext', () => ({
  useGifts: () => ({
    giftsArray: mockGifts,
    saveGiftToCloud: mockSave,
    bulkSaveGiftsToCloud: mockBulkSave,
    deleteGiftFromCloudAndLocal: mockDelete,
    bulkDeleteGiftsFromCloudAndLocal: mockBulkDelete,
  }),
}));

import CreateGiftDuration from '../app/components/admin/homeComponents/gifts/createGiftDuration';

const flush = () => act(async () => new Promise(r => setTimeout(r, 0)));
// A fresh screen each time, like walking the create flow again.
const createGift = async (giftQuantity = 1) => {
  let tree;
  await act(async () => {
    tree = ReactTestRenderer.create(
      <CreateGiftDuration
        route={{ params: { amount: 2000, dollarAmount: 2, giftQuantity } }}
      />,
    );
  });
  await act(async () => {
    tree.root.findAllByProps({ testID: 'button' })[0].props.actionFunction();
  });
  await flush();
};
const popup = () =>
  mockNavigate.mock.calls.find(([name]) => name === 'ErrorScreen')?.[1]
    .errorMessage;

beforeEach(() => {
  jest.clearAllMocks();
  mockMaster = { uuid: 'me', currentDerivedGiftIndex: 2 };
  mockGifts = [];
  mockReserve.mockImplementation(async update => {
    mockMaster = { ...mockMaster, ...update };
  });
  mockFee.mockResolvedValue({ didWork: true, response: 0 });
  mockSave.mockResolvedValue(true);
  mockBulkSave.mockResolvedValue(true);
  mockPay.mockResolvedValue({ didWork: true });
  mockSendBulk.mockResolvedValue({ didWork: true, response: { id: 'tx' } });
});

test('lost reply: the gift is kept, the user is not told to try again, and the next gift gets its own wallet', async () => {
  mockPay.mockResolvedValueOnce({ didWork: false, outcome: 'unknown' });
  await createGift();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(popup()).toBe('screens.inAccount.confirmTxPage.statusUnknownMessage');

  await createGift();
  expect(mockDerive.mock.calls).toEqual([[1002], [1003]]);
  expect(mockPay.mock.calls[0][0].address).not.toBe(
    mockPay.mock.calls[1][0].address,
  );
});

test('definite failure: the gift is removed and the user can try again', async () => {
  mockPay.mockResolvedValueOnce({ didWork: false, outcome: 'failed' });
  await createGift();
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(popup()).toBe('errormessages.paymentError');
});

test.each([
  ['the send', () => mockPay],
  ['the fee estimate', () => mockFee],
])(
  'app killed or screen left during %s: the index is already taken',
  async (_, call) => {
    call().mockReturnValueOnce(new Promise(() => {}));
    await createGift();
    expect(mockMaster.currentDerivedGiftIndex).toBe(3);
    await createGift();
    expect(new Set(mockDerive.mock.calls.flat()).size).toBe(
      mockDerive.mock.calls.length,
    );
    expect(mockDerive).toHaveBeenLastCalledWith(1003);
  },
);

test.each([1, 3])(
  'success with %i gift(s): the range is reserved once',
  async count => {
    await createGift(count);
    expect(mockReserve.mock.calls).toEqual([
      [{ currentDerivedGiftIndex: 2 + count }],
    ]);
    expect(mockDerive.mock.calls.flat()).toEqual(
      Array.from({ length: count }, (_, i) => 1002 + i),
    );
    expect(mockNavigate).toHaveBeenCalledWith(
      'GiftConfirmation',
      expect.anything(),
    );
  },
);

// Older versions could fund and keep a gift without advancing the counter.
test.each([
  ['counter behind the gifts', 2, [1002, 1001], 1, 1003],
  ['counter behind, bulk', 2, [1003, 1002], 3, 1004],
  ['counter missing', undefined, [1007], 1, 1008],
  ['counter ahead of the gifts', 9, [1002], 1, 1009],
  ['a gift with no number', 2, [undefined, 1002], 1, 1003],
])('%s: no wallet is reused', async (_, saved, nums, count, first) => {
  mockMaster.currentDerivedGiftIndex = saved;
  mockGifts = nums.map(giftNum => ({ giftNum }));
  await createGift(count);
  expect(mockDerive.mock.calls.flat()).toEqual(
    Array.from({ length: count }, (__, i) => first + i),
  );
  expect(mockMaster.currentDerivedGiftIndex).toBe(first - 1000 + count);
});
