/* eslint-env jest */
// "Create new wallet" must never adopt a restored/claimed seed, and must never
// hand out a second generated seed (the user may have written the first down).
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import DisclaimerPage from '../../app/screens/createAccount/disclaimer';
import { KeysContextProvider, useKeysContext } from '../../context-store/keys';
import { createAccountMnemonic } from '../../app/functions';

const words = word => Array(12).fill(word).join(' ');
const RESTORED = words('restored');

let mockAuthResetkey = 0;
jest.mock('../../context-store/authContext', () => ({
  useAuthContext: () => ({ authResetkey: mockAuthResetkey }),
}));
jest.mock('../../app/functions/spark/orchestraSwaps', () => ({
  setSwapAuthKeys: jest.fn(),
}));
jest.mock('../../app/functions', () => ({ createAccountMnemonic: jest.fn() }));
jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
jest.mock('../../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
}));
jest.mock(
  '../../app/functions/CustomElements/scrollView',
  () =>
    ({ children }) =>
      children,
);
jest.mock('../../app/functions/CustomElements/button', () => 'Button');
jest.mock('../../app/functions/CustomElements/redesign/TopBar', () => 'TopBar');
jest.mock(
  '../../app/functions/CustomElements/redesign/PageHeader',
  () => 'PageHeader',
);
jest.mock('../../app/functions/CustomElements/redesign/ListCard', () => 'Card');
jest.mock('../../app/functions/CustomElements/redesign/ListRow', () => 'Row');
jest.mock('../../app/functions/CustomElements/redesign/Disc', () => 'Disc');
jest.mock(
  '../../app/functions/CustomElements/redesign/ConsentRow',
  () => 'ConsentRow',
);
jest.mock(
  '../../app/functions/CustomElements/redesign/BottomActions',
  () => 'BottomActions',
);
jest.mock('../../app/functions/CustomElements/redesign/BottomFade', () => ({
  FADE: 0,
}));
jest.mock('../../app/functions/CustomElements/redesign/TopFade', () => ({
  FADE_TOP: 0,
}));

const navigate = jest.fn();
let keys;
const Probe = () => {
  keys = useKeysContext();
  return null;
};
const tree = nextPage => (
  <KeysContextProvider>
    <Probe />
    {nextPage && (
      <DisclaimerPage
        navigation={{ navigate }}
        route={{ params: { nextPage } }}
      />
    )}
  </KeysContextProvider>
);

let renderer;
const render = nextPage => act(() => renderer.update(tree(nextPage)));

// Fork > disclaimer > accept > continue > back out to the fork.
const accept = async nextPage => {
  render(nextPage);
  act(() => renderer.root.findByType('ConsentRow').props.onPress());
  await act(() => renderer.root.findByType('Button').props.actionFunction());
  render(null);
};

beforeEach(() => {
  mockAuthResetkey = 0;
  let count = 0;
  navigate.mockClear();
  createAccountMnemonic.mockReset();
  createAccountMnemonic.mockImplementation(async () =>
    words(`generated${++count}`),
  );
  act(() => {
    renderer = TestRenderer.create(tree(null));
  });
});
afterEach(() => act(() => renderer.unmount()));

test('create after a backed-out restore/claim uses a fresh seed', async () => {
  act(() => keys.setAccountMnemonic(RESTORED));
  await accept('PinSetup');
  expect(keys.accountMnemoinc).toBe(words('generated1'));
  expect(navigate).toHaveBeenLastCalledWith('PinSetup');
});

test('re-entering create keeps the seed the user may have written down', async () => {
  await accept('PinSetup');
  await accept('PinSetup');
  expect(keys.accountMnemoinc).toBe(words('generated1'));

  act(() => keys.setAccountMnemonic(RESTORED));
  await accept('PinSetup');
  expect(keys.accountMnemoinc).toBe(words('generated1'));
  expect(createAccountMnemonic).toHaveBeenCalledTimes(1);
});

test('the restore path neither generates nor changes a seed', async () => {
  act(() => keys.setAccountMnemonic(RESTORED));
  await accept('RestoreWallet');
  expect(createAccountMnemonic).not.toHaveBeenCalled();
  expect(keys.accountMnemoinc).toBe(RESTORED);
});

test('failed generation stops instead of continuing with a restored seed', async () => {
  createAccountMnemonic.mockResolvedValue(false);
  act(() => keys.setAccountMnemonic(RESTORED));
  await accept('PinSetup');
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('ErrorScreen', expect.anything());
});

test('an auth reset drops the remembered seed from memory', async () => {
  await accept('PinSetup');
  mockAuthResetkey = 1;
  render(null);
  expect(keys.accountMnemoinc).toBe('');
  expect(keys.newWalletMnemonicRef.current).toBe('');
});
