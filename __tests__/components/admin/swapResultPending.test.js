// 2.3: a swap whose deposit left (or may have) and is still processing must
// never render as a success or a terminal error; it renders a processing state
// the user can leave (the swap row and poller keep tracking it).
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('../../../app/functions/CustomElements', () => {
  const { Text } = require('react-native');
  return { ThemeText: ({ content }) => <Text>{content}</Text> };
});
jest.mock('../../../app/functions/CustomElements/button', () => {
  const { Text } = require('react-native');
  return ({ textContent }) => <Text>{textContent}</Text>;
});
jest.mock(
  '../../../app/functions/CustomElements/redesign/ResultAnimation',
  () => () => 'SUCCESS_ANIMATION',
);
jest.mock(
  '../../../app/functions/CustomElements/themeIcon',
  () =>
    ({ iconName }) =>
      `ICON_${iconName}`,
);
jest.mock(
  '../../../app/functions/CustomElements/redesign/EmptyState',
  () =>
    ({ icon, title, sub }) => {
      const { Text } = require('react-native');
      return <Text>{`ICON_${icon} ${title} ${sub}`}</Text>;
    },
);
jest.mock('../../../app/constants', () => ({ FONT: {}, TYPE: {} }));
jest.mock(
  '../../../app/components/admin/homeComponents/swaps/swapParts',
  () => ({ SwapBackRow: () => 'BACK_ROW' }),
);

const SwapSuccess =
  require('../../../app/components/admin/homeComponents/swaps/SwapSuccess').default;

const render = props => {
  let r;
  act(() => {
    r = ReactTestRenderer.create(
      <SwapSuccess onDone={() => {}} onNewSwap={() => {}} {...props} />,
    );
  });
  return JSON.stringify(r.toJSON());
};

test('pending: processing title and funds-safe message, no success check', () => {
  const out = render({ pending: true });
  expect(out).toContain('constants.processing');
  expect(out).toContain('screens.inAccount.swapsPage.swapPendingMessage');
  expect(out).toContain('ICON_Clock');
  expect(out).not.toContain('swapConfimred');
  expect(out).not.toContain('SUCCESS_ANIMATION');
  expect(out).toContain('constants.done'); // the user can leave
});

test('completed: success title and animation', () => {
  const out = render({});
  expect(out).toContain('screens.inAccount.swapsPage.swapConfimred');
  expect(out).toContain('SUCCESS_ANIMATION');
  expect(out).not.toContain('swapPendingMessage');
});

test('failed: error state with a back row, no confirm/done/new swap', () => {
  const out = render({ error: 'Swap failed. Contact support.' });
  expect(out).toContain('BACK_ROW');
  expect(out).toContain('ICON_CircleAlert');
  expect(out).toContain('swapFailedBackupError');
  expect(out).toContain('Swap failed. Contact support.');
  expect(out).not.toContain('constants.done');
  expect(out).not.toContain('newSwap');
  expect(out).not.toContain('SUCCESS_ANIMATION');
});
