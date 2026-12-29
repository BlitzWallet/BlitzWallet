/* eslint-env jest */
// A history that failed to load must never read as "No activity yet".

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const NS = 'screens.inAccount.viewAllTxPage';

const mockViewer = {
  initializeSparkWalletViewer: jest.fn(),
  getBitcoinWithdrawls: jest.fn(),
  getTokenTransactions: jest.fn(),
  expireViewerSync: jest.fn(),
};

jest.mock('../../app/functions/spark/walletViewer', () => mockViewer);
jest.mock('../../app/functions/spark/walletViewerTransactions', () => ({
  mapTransferToRow: t => ({ id: t.id, details: '{"time":1}' }),
  mapTokenTxToRow: () => ({ id: 'token', details: '{"time":1}' }),
}));
jest.mock('../../app/functions/spark', () => ({
  getSparkAddress: async () => ({ didWork: true, response: 'spark-addr' }),
  getSparkIdentityPubKey: async () => 'pubkey',
}));
jest.mock('../../app/functions/accounts/childAccounts', () => ({
  deriveChildMnemonic: async () => 'child mnemonic',
}));
jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => ({ sparkInformation: {} }),
}));
jest.mock('../../context-store/flashnetContext', () => ({
  useFlashnet: () => ({}),
}));
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: {} }),
}));
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ accountMnemoinc: 'seed' }),
}));
jest.mock('../../context-store/activeAccount', () => ({
  useActiveCustodyAccount: () => ({}),
}));
jest.mock('../../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { accountId: 'child', childIndex: 0 } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('../../app/hooks/useAfterTransition', () => () => true);
jest.mock('../../app/constants', () => ({
  CENTER: {},
  MAX_WEB_CONTENT_WIDTH: 500,
  USDB_TOKEN_ID: 'usdb',
}));
jest.mock('../../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
}));
jest.mock('../../app/functions/CustomElements/button', () => 'CustomButton');
jest.mock(
  '../../app/functions/CustomElements/redesign/TopBar',
  () => () => null,
);
jest.mock(
  '../../app/functions/CustomElements/redesign/EmptyState',
  () => 'EmptyState',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/SectionHeader',
  () => () => null,
);
jest.mock('../../app/functions/CustomElements/redesign/ListCard', () => ({
  __esModule: true,
  default: ({ children }) => children ?? null,
  ListDivider: () => null,
}));
jest.mock('../../app/functions/CustomElements/redesign/TopFade', () => ({
  FADE_TOP: 0,
}));
jest.mock(
  '../../app/components/admin/homeComponents/viewAllComponents/activityRow',
  () => ({
    __esModule: true,
    default: 'ActivityRow',
    ActivityRowSkeleton: 'ActivityRowSkeleton',
    buildActivitySections: ({ transactions }) =>
      transactions.length ? [{ title: 'Today', data: transactions }] : [],
  }),
);

const Page =
  require('../../app/screens/inAccount/managedAccountActivityPage').default;

const emptyBtc = { transfers: [], offset: 0 };
const emptyToken = { transactions: [], pageResponse: {} };

let view;
const render = async () => {
  await act(async () => {
    view = ReactTestRenderer.create(<Page />);
  });
};
const emptyState = () => view.root.findByType('EmptyState').props;

beforeEach(() => {
  jest.clearAllMocks();
  mockViewer.initializeSparkWalletViewer.mockResolvedValue(true);
  mockViewer.getBitcoinWithdrawls.mockResolvedValue(emptyBtc);
  mockViewer.getTokenTransactions.mockResolvedValue(emptyToken);
});

afterEach(() => act(() => view.unmount()));

it('says there is no activity only when both reads worked', async () => {
  await render();
  expect(emptyState().title).toBe('settings.childAccounts.page.noTransactions');
  expect(emptyState().onRetry).toBeUndefined();
});

it.each([
  ['the viewer cannot start', 'initializeSparkWalletViewer'],
  ['the bitcoin read fails', 'getBitcoinWithdrawls'],
  ['the token read fails', 'getTokenTransactions'],
])('shows an error with retry when %s', async (_, name) => {
  mockViewer[name].mockResolvedValue(false);
  await render();
  expect(emptyState().title).toBe(`${NS}.historyErrorTitle`);
  expect(emptyState().onRetry).toEqual(expect.any(Function));
  expect(view.root.findAllByType('CustomButton')).toHaveLength(0);
});

it('retry forces a resync and loads from the first page', async () => {
  mockViewer.getBitcoinWithdrawls.mockResolvedValue(false);
  await render();
  mockViewer.getBitcoinWithdrawls.mockResolvedValue({
    transfers: [{ id: 'a' }],
    offset: 1,
  });
  await act(async () => emptyState().onRetry());
  expect(mockViewer.expireViewerSync).toHaveBeenCalled();
  expect(mockViewer.getBitcoinWithdrawls).toHaveBeenLastCalledWith(
    'spark-addr',
    { limit: 20, offset: 0 },
  );
  expect(view.root.findByType('ActivityRow').props.item.id).toBe('a');
});

it('keeps the rows it has when only one read fails', async () => {
  mockViewer.getTokenTransactions.mockResolvedValue(false);
  mockViewer.getBitcoinWithdrawls.mockResolvedValue({
    transfers: [{ id: 'a' }],
    offset: 1,
  });
  await render();
  expect(view.root.findByType('ActivityRow').props.item.id).toBe('a');
  expect(view.root.findAllByType('EmptyState')).toHaveLength(0);
});
