/* eslint-env jest */
// The activity page must never read as "No transactions yet" while history is
// still being imported or after the import failed.

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const NS = 'screens.inAccount.viewAllTxPage';

const mockSpark = {};
let mockRows = [];

jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => mockSpark,
}));
jest.mock('../../context-store/activitySeen', () => ({
  useActivitySeen: () => ({
    hasUnseenActivity: false,
    markActivitySeen: () => {},
  }),
}));
jest.mock('../../context-store/flashnetContext', () => ({
  useFlashnet: () => ({}),
}));
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: {} }),
}));
jest.mock('../../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: () => {} }),
  useIsFocused: () => true,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('../../app/functions/spark/transactions', () => ({
  getFilteredTransactions: async () => mockRows,
  getActionIndex: async () => null,
}));
jest.mock('../../app/hooks/useAfterTransition', () => () => true);
jest.mock('../../app/constants', () => ({ CENTER: {}, TYPE: {} }));
jest.mock('../../app/constants/theme', () => ({ FONT: {} }));
jest.mock('../../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: 'ThemeText',
}));
jest.mock('../../app/functions/CustomElements/redesign/TopBar', () => ({
  __esModule: true,
  default: () => null,
  TOPBAR_SIDE: {},
}));
jest.mock(
  '../../app/functions/CustomElements/redesign/IconButton',
  () => () => null,
);
jest.mock(
  '../../app/functions/CustomElements/redesign/EmptyState',
  () => 'EmptyState',
);
jest.mock(
  '../../app/functions/CustomElements/loadingScreen',
  () => 'FullLoadingScreen',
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
  FADE_TOP_BUFFER: 0,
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
jest.mock(
  '../../app/components/admin/homeComponents/exportTransactions/exportTracker',
  () => ({ exportTransactionsCsv: async () => {} }),
);
jest.mock(
  '../../app/components/admin/homeComponents/homeLightning/txFilterHalfModal',
  () => () => null,
);

const ViewAllTxPage =
  require('../../app/screens/inAccount/viewAllTxPage').default;

async function render({ historyStatus, rows = [], identityPubKey = 'acc' }) {
  Object.assign(mockSpark, {
    sparkInformation: { identityPubKey, tokens: {} },
    showTokensInformation: false,
    txsVersion: 0,
    historyStatus,
    retryHistorySync: jest.fn(),
  });
  mockRows = rows;
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ViewAllTxPage />);
  });
  return renderer.root;
}

const count = (root, type) => root.findAll(n => n.type === type).length;
const emptyTitle = root =>
  root.findAll(n => n.type === 'EmptyState')[0]?.props.title;

test.each([
  ['nothing yet', []],
  ['some rows already written', [{ id: '1' }]],
])('loading, %s: the loader, not a history', async (_name, rows) => {
  const root = await render({ historyStatus: 'loading', rows });
  expect(count(root, 'EmptyState')).toBe(0);
  expect(root.findByType('FullLoadingScreen').props.text).toBe(
    `${NS}.downloadingHistory`,
  );
});

test('ready and empty: the normal empty state', async () => {
  const root = await render({ historyStatus: 'ready' });
  expect(emptyTitle(root)).toBe(`${NS}.noTxHistoryTitle`);
});

test('failed and empty: error state with retry', async () => {
  const root = await render({ historyStatus: 'failed' });
  expect(emptyTitle(root)).toBe(`${NS}.historyErrorTitle`);
  act(() => {
    root.findAll(n => n.type === 'EmptyState')[0].props.onRetry();
  });
  expect(mockSpark.retryHistorySync).toHaveBeenCalled();
});

test('failed before the wallet has an identity: error, not endless skeleton', async () => {
  const root = await render({ historyStatus: 'failed', identityPubKey: '' });
  expect(emptyTitle(root)).toBe(`${NS}.historyErrorTitle`);
});

test('failed with cached rows: the rows stay', async () => {
  const root = await render({ historyStatus: 'failed', rows: [{ id: '1' }] });
  expect(count(root, 'EmptyState')).toBe(0);
  expect(count(root, 'FullLoadingScreen')).toBe(0);
});
