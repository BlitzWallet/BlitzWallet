/* eslint-env jest */
// A stats reply without the per-period lists must show the empty state with its
// retry. Reading a missing list threw while rendering and closed the whole app.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockFetchBackend = jest.fn();
let mockExploreData;

const mockHost = name => ({
  __esModule: true,
  default: ({ children, ...props }) =>
    require('react').createElement(name, props, children),
});

jest.mock('../db/handleBackend', () => ({
  __esModule: true,
  default: (...args) => mockFetchBackend(...args),
}));
jest.mock('../context-store/context', () => ({
  useGlobalContextProvider: () => {
    const [exploreData, setExploreData] =
      require('react').useState(mockExploreData);
    return {
      masterInfoObject: { exploreData },
      toggleMasterInfoObject: update => setExploreData(update.exploreData),
    };
  },
}));
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'priv', publicKey: 'pub' }),
}));
jest.mock('../context-store/serverTime', () => ({
  useServerTimeOnly: () => () => 1767225600000,
}));
jest.mock('../context-store/theme', () => ({
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../context-store/insetsProvider', () => ({
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
jest.mock('react-native-svg', () => ({ Stop: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  FadeIn: { duration: () => ({}) },
}));
jest.mock('react-native-wagmi-charts', () => ({ LineChart: () => null }));
jest.mock('../app/constants', () => ({
  BLITZ_GOAL_USER_COUNT: 1000,
  MAX_WEB_CONTENT_WIDTH: 500,
  TYPE: {},
}));
jest.mock('../app/constants/theme', () => ({ FONT: {}, SIZES: {} }));
jest.mock('../app/constants/motion', () => ({
  useReducedMotion: () => true,
  enterAnim: () => undefined,
}));
jest.mock('../app/functions', () => ({
  formatBalanceAmount: value => `amount:${value}`,
  getLocalStorageItem: async () => null,
  setLocalStorageItem: jest.fn(async () => true),
}));
jest.mock('../app/functions/formatDate', () => () => '');
jest.mock('../app/functions/timeFormatter', () => ({
  getNoonChicagoUtcMs: time => time,
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: ({ content }) =>
    require('react').createElement('ThemeText', { content }),
}));
jest.mock('../app/functions/CustomElements/scrollView', () =>
  mockHost('ScrollView'),
);
jest.mock('../app/functions/CustomElements/redesign/TopBar', () =>
  mockHost('TopBar'),
);
jest.mock('../app/functions/CustomElements/redesign/TopFade', () => ({
  FADE_TOP: 0,
}));
jest.mock('../app/functions/CustomElements/redesign/Skeleton', () =>
  mockHost('Skeleton'),
);
jest.mock('../app/functions/CustomElements/redesign/ProgressBar', () =>
  mockHost('ProgressBar'),
);
jest.mock('../app/functions/CustomElements/redesign/IconButton', () =>
  mockHost('IconButton'),
);
jest.mock('../app/functions/CustomElements/redesign/EmptyState', () =>
  mockHost('EmptyState'),
);

const ExploreUsers = require('../app/screens/inAccount/explorePage').default;

const STATS = { day: [{ value: 40 }, { value: 30 }, { value: 20 }] };

const mount = async () => {
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ExploreUsers />);
  });
  return renderer;
};
const texts = renderer =>
  renderer.root.findAllByType('ThemeText').map(node => node.props.content);

beforeEach(() => {
  mockExploreData = undefined;
});

test.each([
  ['a number', 1000],
  ['an empty object', {}],
  ['an error object', { error: 'unavailable' }],
  ['the unfilled local preset', { lastUpdated: 1, data: null }],
])('shows the empty state when the reply is %s', async (_, reply) => {
  mockFetchBackend.mockResolvedValue(reply);
  const renderer = await mount();
  expect(renderer.root.findAllByType('EmptyState')).toHaveLength(1);

  mockFetchBackend.mockResolvedValue(STATS);
  await act(async () => {
    await renderer.root.findByType('EmptyState').props.onRetry();
  });
  expect(texts(renderer)).toContain('amount:40');
});

test('a malformed saved reply does not stop the page from loading', async () => {
  mockExploreData = { error: 'unavailable' };
  mockFetchBackend.mockResolvedValue(STATS);
  expect(texts(await mount())).toContain('amount:40');
});

test('shows the newest total and leaves the stored lists in order', async () => {
  mockFetchBackend.mockResolvedValue(STATS);
  expect(texts(await mount())).toContain('amount:40');
  expect(STATS.day.map(point => point.value)).toEqual([40, 30, 20]);
});
