/* eslint-env jest */
// A payment-app payment is two payments: the swap to Base (this row) and the
// payout. The sheet and the list must follow the payout.

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

let mockOp;
let mockContacts = [];

jest.mock('../../app/functions/peer/peerEngine', () => ({
  usePeerOperation: id => (id && id === mockOp?.id ? mockOp : undefined),
}));
jest.mock('../../app/functions/localStorage', () => ({}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  FadeIn: { duration: () => null },
}));
jest.mock('../../app/constants/motion', () => ({
  useReducedMotion: () => true,
  enterAnim: () => undefined,
}));
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: () => {} }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('../../app/constants', () => ({
  APPROXIMATE_SYMBOL: '≈',
  FONT: {},
  TYPE: {},
  USDB_TOKEN_ID: 'usdb',
}));
jest.mock('../../app/functions', () => ({ copyToClipboard: () => {} }));
jest.mock('../../app/functions/CustomElements', () => ({
  ThemeText: 'ThemeText',
}));
jest.mock(
  '../../app/functions/CustomElements/scrollView',
  () => 'CustomScrollView',
);
jest.mock('../../app/functions/CustomElements/satTextDisplay', () => 'Sats');
jest.mock('../../app/functions/CustomElements/button', () => 'CustomButton');
jest.mock('../../app/functions/CustomElements/themeIcon', () => 'ThemeIcon');
jest.mock(
  '../../app/functions/CustomElements/redesign/CurrencyIcon',
  () => 'CurrencyIcon',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/UserInput',
  () => 'UserInput',
);
jest.mock('../../app/functions/CustomElements/redesign/Disc', () => 'Disc');
jest.mock(
  '../../app/functions/CustomElements/redesign/ListRow',
  () =>
    ({ lead }) =>
      lead,
);
jest.mock('../../app/functions/CustomElements/redesign/Skeleton', () => ({}));
jest.mock(
  '../../app/functions/CustomElements/adaptiveButtonRow',
  () => () => null,
);
jest.mock(
  '../../app/components/admin/homeComponents/paymentApps/platformLogo',
  () => 'PlatformLogo',
);
jest.mock(
  '../../app/components/admin/homeComponents/contacts/internalComponents/contactAvatar',
  () => 'ContactAvatar',
);
jest.mock(
  '../../app/components/admin/homeComponents/contacts/utils/navigateToExpandedContact',
  () => ({ useNavigateToContact: () => () => {} }),
);
jest.mock('../../context-store/theme', () => ({
  useGlobalThemeContext: () => ({ tokens: {} }),
}));
jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => ({ sparkInformation: {}, tokensImageCache: {} }),
}));
jest.mock('../../context-store/toastManager', () => ({
  useToast: () => ({}),
}));
jest.mock('../../context-store/nodeContext', () => ({
  useNodeContext: () => ({}),
}));
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: {} }),
}));
jest.mock('../../context-store/globalContacts', () => ({
  useGlobalContactsInfo: () => ({ decodedAddedContacts: mockContacts }),
}));
jest.mock('../../context-store/imageCache', () => ({
  useImageCache: () => ({ cache: {} }),
}));
jest.mock('../../app/functions/spark/transactions', () => ({
  sparkTransactionsEventEmitter: { on() {}, removeListener() {} },
}));
jest.mock('../../app/functions/displayAmount', () => ({
  formatFiat: () => '',
  formatSats: () => '',
}));
jest.mock('../../app/functions/spark/flashnet', () => ({}));
jest.mock('../../app/functions/spark/orchestraLightning', () => ({
  isOrchestraSwapFailed: () => false,
}));
jest.mock('../../app/functions/spark/enrichedTxCache', () => ({}));
jest.mock('../../app/functions/spark/filterTransactions', () => ({
  twoSidedTitleKey: () => null,
}));
jest.mock('../../app/functions/boltz/rootstock/swapProgress', () => ({}));
jest.mock('../../app/functions/crashlyticsLogs', () => ({}));
jest.mock('../../app/functions/openWebBrowser', () => () => {});
jest.mock('../../app/functions/lrc20/utils', () => ({}));
jest.mock('../../app/functions/lrc20/formatTokensBalance', () => () => '');
jest.mock('../../app/functions/formatDate', () => () => 'date');
jest.mock('../../app/functions/txFiatValue', () => ({
  txFiatAmount: () => null,
}));

const ExpandedTx =
  require('../../app/screens/inAccount/expandedTxPage').default;
const ActivityRow =
  require('../../app/components/admin/homeComponents/viewAllComponents/activityRow').default;

// The swap to Base is done in every case but the ones that say otherwise.
const transfer = (paymentStatus = 'completed', details) => ({
  sparkID: 'tx',
  paymentStatus,
  paymentType: 'spark',
  details: {
    direction: 'OUTGOING',
    amount: 1000,
    time: 1,
    isFlashnetStablecoin: true,
    peerOperationId: 'op',
    ...details,
  },
});
const operation = (phase, extra) => ({
  id: 'op',
  kind: 'send',
  platform: 'venmo',
  label: '@maria',
  phase,
  ...extra,
});

const render = element => {
  let renderer;
  act(() => {
    renderer = ReactTestRenderer.create(element);
  });
  return renderer.root;
};
const sheet = tx => {
  const root = render(<ExpandedTx transaction={tx} />);
  const texts = root.findAllByType('ThemeText').map(n => n.props.content);
  const after = label => texts[texts.indexOf(label) + 1];
  return {
    root,
    to: texts.includes('constants.to') ? after('constants.to') : null,
    status: after('screens.inAccount.expandedTxPage.status'),
  };
};
const rowIcon = tx =>
  render(
    <ActivityRow
      item={{ tx, time: 1, isFailed: tx.paymentStatus === 'failed' }}
    />,
  ).findByType('Disc').props.icon;

beforeEach(() => {
  mockOp = undefined;
  mockContacts = [];
});

const PENDING = 'transactionLabelText.pending';

test.each([
  ['funding', {}],
  ['depositing', {}],
  ['depositing', { blocked: 'STEP_REVERTED' }],
  ['live', { order: null }],
  ['withdrawing', {}],
  ['returning', {}],
])('swap done, payment still %s %j: pending', (phase, extra) => {
  mockOp = operation(phase, extra);
  expect(sheet(transfer()).status).toBe(PENDING);
  expect(rowIcon(transfer())).toBe('Clock');
});

test.each([
  ['delivered', 'paymentApps.states.sent', 'ArrowUp'],
  ['returned', 'paymentApps.states.returned', 'ArrowUp'],
  ['failed', 'transactionLabelText.failed', 'CircleX'],
])('%s payment: its own outcome', (phase, status, icon) => {
  mockOp = operation(phase);
  // Whatever the transfer row says.
  for (const swap of ['completed', 'pending', 'failed']) {
    expect(sheet(transfer(swap)).status).toBe(status);
    expect(rowIcon(transfer(swap))).toBe(icon);
  }
});

test('shows the app and the username paid', () => {
  mockOp = operation('live', { order: null });
  const { root, to } = sheet(transfer());
  expect(to).toBe('@maria');
  const avatar = root.findByType('ContactAvatar');
  expect(avatar.findByType('PlatformLogo').props.platform).toBe('venmo');
});

test('an added contact keeps their own picture', () => {
  mockOp = operation('live', { order: null });
  mockContacts = [{ uuid: 'c', name: 'Maria' }];
  const { root, to } = sheet(transfer('completed', { sendingUUID: 'c' }));
  expect(to).toBe('Maria');
  expect(root.findAllByType('ContactAvatar')).toHaveLength(1);
  expect(root.findAllByType('PlatformLogo')).toHaveLength(0);
});

test('other payments still follow their transfer', () => {
  const tx = status => transfer(status, { peerOperationId: undefined });
  expect(sheet(tx('pending')).status).toBe(PENDING);
  expect(sheet(tx('completed')).status).toBe('transactionLabelText.successful');
  expect(rowIcon(tx('completed'))).toBe('ArrowUp');
});
