/* eslint-env jest */
// The backend wakes a phone through the push token and connection list it was
// last sent. Ways that goes stale and leaves NWC dead for days, covered below:
//  1. The saved token belongs to a previous install (settings come from the
//     account's server copy), and nothing ever replaces it.
//  2. The connections never reached the backend.
//  3. A failed check (offline) turns push off or is not tried again.
//  4. Every foreground re-registers, which would be a request per app switch.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { PushNotificationProvider } from '../../context-store/notificationManager';

let mockMaster;
let mockAppState = 'active';
const mockToggleMaster = jest.fn();
const mockToggleNWC = jest.fn(async () => true);
const mockResend = jest.fn(async () => {});
const mockGetToken = jest.fn();

jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    masterInfoObject: mockMaster,
    toggleMasterInfoObject: mockToggleMaster,
    toggleNWCInformation: mockToggleNWC,
    resendNWCRegistration: mockResend,
  }),
}));
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ contactsPrivateKey: 'key' }),
}));
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ appState: mockAppState, didGetToHomepage: true }),
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { MAX: 5 },
  dismissAllNotificationsAsync: jest.fn(async () => {}),
  getExpoPushTokenAsync: (...a) => mockGetToken(...a),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(),
  setBadgeCountAsync: jest.fn(async () => {}),
  setNotificationChannelAsync: jest.fn(),
}));
jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  encriptMessage: jest.fn((_priv, _pub, text) => `enc:${text}`),
}));
jest.mock('../../app/functions/checkGoogleServices', () => ({
  checkGooglePlayServices: jest.fn(() => true),
}));
jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(() => ({})),
  getAPNSToken: jest.fn(async () => 'apns'),
  isDeviceRegisteredForRemoteMessages: jest.fn(() => true),
  registerDeviceForRemoteMessages: jest.fn(),
}));
jest.mock('react-native-device-info', () => ({ getBundleId: jest.fn() }));
jest.mock('../../app/functions/hash', () => ({
  __esModule: true,
  default: value => `hash:${value}`,
}));

const push = hash => ({
  isEnabled: true,
  permissionSynced: true,
  hash,
  platform: 'ios',
  key: { encriptedText: 'enc:old' },
  enabledServices: { NWC: true },
});
const element = () => (
  <PushNotificationProvider>
    <></>
  </PushNotificationProvider>
);
const open = async () => {
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(element());
  });
  return renderer;
};
const foregroundAgain = async renderer => {
  for (const state of ['background', 'active']) {
    mockAppState = state;
    await act(async () => renderer.update(element()));
  }
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAppState = 'active';
  mockGetToken.mockResolvedValue({ data: 'current' });
  mockMaster = { pushNotifications: push('hash:current'), NWC: {} };
});

test("a previous install's token is replaced on app open (1)", async () => {
  mockMaster.pushNotifications = push('hash:old-install');
  await open();
  expect(mockToggleMaster.mock.calls[0][0].pushNotifications).toMatchObject({
    hash: 'hash:current',
    key: { encriptedText: 'enc:current' },
    isEnabled: true,
  });
  expect(mockToggleNWC.mock.calls[0][0].pushNotifications).toMatchObject({
    hash: 'hash:current',
    isEnabled: true,
  });
});

test('connections are resent once the token is confirmed (2)', async () => {
  await open();
  expect(mockToggleMaster).not.toHaveBeenCalled();
  expect(mockResend).toHaveBeenCalledTimes(1);
});

test('a failed check keeps push on and retries next time (3)', async () => {
  mockGetToken.mockRejectedValueOnce(new Error('offline'));
  const renderer = await open();
  expect(mockToggleMaster).not.toHaveBeenCalled();
  expect(mockResend).not.toHaveBeenCalled();
  await foregroundAgain(renderer);
  expect(mockResend).toHaveBeenCalledTimes(1);
});

test('later foregrounds do not register again (4)', async () => {
  const renderer = await open();
  await foregroundAgain(renderer);
  await foregroundAgain(renderer);
  expect(mockGetToken).toHaveBeenCalledTimes(1);
});
