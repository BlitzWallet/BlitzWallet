/* eslint-env jest */
// The native lock screen picks its method from storage as it mounts, never from
// route params or cached flags that a cut-short switch or auto-lock left stale.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockReadLoginState = jest.fn();

jest.mock('../app/functions/handleMnemonic', () => ({
  readLoginState: () => mockReadLoginState(),
}));
jest.mock('../app/constants', () => ({
  CENTER: {},
  MAX_WEB_CONTENT_WIDTH: 500,
}));
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
}));
const mockHost = name => ({
  __esModule: true,
  default: props => require('react').createElement(name, props),
});
jest.mock('../app/components/admin/loginComponents/pinPage', () =>
  mockHost('PinLock'),
);
jest.mock('../app/components/admin/loginComponents/biometricsPage', () =>
  mockHost('BiometricLock'),
);
jest.mock('../app/components/admin/loginComponents/passwordPage', () =>
  mockHost('PasswordLock'),
);
jest.mock('../app/components/admin/loginComponents/passkeyPage', () =>
  mockHost('PasskeyLock'),
);
jest.mock('../app/components/admin/loginComponents/storageError', () => ({
  __esModule: true,
  default: props => require('react').createElement('StorageErrorScreen', props),
}));

jest.mock('../app/functions/CustomElements/redesign/TextButton', () => ({
  __esModule: true,
  default: props => require('react').createElement('SwitchMethod', props),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));

const AdminLogin = require('../app/screens/inAccount/login').default;

const mount = async params => {
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<AdminLogin route={{ params }} />);
  });
  return renderer;
};
const has = (renderer, type) =>
  renderer.root.findAll(node => node.type === type).length === 1;

test.each([
  [false, true, 'BiometricLock'],
  [true, false, 'PinLock'],
])(
  'stored method wins over route params (params biometric=%s)',
  async (param, stored, expected) => {
    mockReadLoginState.mockResolvedValue({
      settings: { isBiometricEnabled: stored },
    });
    const renderer = await mount({ isBiometricEnabled: param });
    expect(has(renderer, expected)).toBe(true);
  },
);

test('a failed read shows retry, not a guessed lock screen', async () => {
  mockReadLoginState.mockRejectedValueOnce(new Error('keychain'));
  const renderer = await mount({ isBiometricEnabled: false });
  expect(has(renderer, 'PinLock')).toBe(false);
  expect(has(renderer, 'BiometricLock')).toBe(false);

  mockReadLoginState.mockResolvedValue({
    settings: { isBiometricEnabled: true },
  });
  await act(async () => {
    renderer.root.findByType('StorageErrorScreen').props.onRetry();
  });
  expect(has(renderer, 'BiometricLock')).toBe(true);
});

test('offers the other method only after 3 failed tries, and only when the stored method is uncertain', async () => {
  mockReadLoginState.mockResolvedValue({
    settings: { isBiometricEnabled: true },
    isMethodUncertain: true,
  });
  const renderer = await mount({});
  const fail = (target, type, count) =>
    act(async () => target.root.findByType(type).props.onFailedTries(count));
  expect(has(renderer, 'SwitchMethod')).toBe(false);
  await fail(renderer, 'BiometricLock', 2);
  expect(has(renderer, 'SwitchMethod')).toBe(false);
  await fail(renderer, 'BiometricLock', 3);
  const press = () =>
    act(async () => renderer.root.findByType('SwitchMethod').props.onPress());
  await press();
  expect(has(renderer, 'PinLock')).toBe(true);
  // The other method starts at 0 tries: the way back must stay.
  await fail(renderer, 'PinLock', 0);
  await press();
  expect(has(renderer, 'BiometricLock')).toBe(true);

  mockReadLoginState.mockResolvedValue({
    settings: { isBiometricEnabled: false },
    isMethodUncertain: false,
  });
  const known = await mount({});
  await fail(known, 'PinLock', 7);
  expect(has(known, 'SwitchMethod')).toBe(false);
});

test('a method switch that lands behind the lock screen changes the lock', async () => {
  mockReadLoginState.mockResolvedValue({
    settings: { isBiometricEnabled: false },
  });
  const renderer = await mount({});
  const recheck = async type => {
    let changed;
    await act(async () => {
      changed = await renderer.root
        .findByType(type)
        .props.didLoginMethodChange();
    });
    return changed;
  };
  expect(await recheck('PinLock')).toBe(false);

  mockReadLoginState.mockResolvedValue({
    settings: { isBiometricEnabled: true },
  });
  expect(await recheck('PinLock')).toBe(true);
  expect(has(renderer, 'BiometricLock')).toBe(true);

  mockReadLoginState.mockRejectedValue(new Error('keychain'));
  expect(await recheck('BiometricLock')).toBe(false);
  expect(has(renderer, 'BiometricLock')).toBe(true);
});

test('a read that never answers shows retry without offering a reset, and still opens if it lands', async () => {
  jest.useFakeTimers();
  try {
    let land;
    mockReadLoginState.mockImplementation(() => new Promise(r => (land = r)));
    const renderer = await mount({});
    await act(async () => jest.advanceTimersByTimeAsync(10000));
    expect(
      renderer.root.findByType('StorageErrorScreen').props.allowReset,
    ).toBe(false);
    await act(async () => land({ settings: { isBiometricEnabled: false } }));
    expect(has(renderer, 'PinLock')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});
