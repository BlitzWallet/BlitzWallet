/* eslint-env jest */
// The loading screen starts nothing, not even the Spark connection, until this
// preload settles, so it must always settle.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ publicKey: 'pub' }),
}));
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ appState: 'active', didGetToHomepage: false }),
}));
jest.mock('../../navigation/navigationService', () => ({
  navigationRef: { current: null },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { changeLanguage: jest.fn() } }),
}));
jest.mock('../../db/interactionManager', () => ({ sendDataToDB: jest.fn() }));
jest.mock('../../db', () => ({
  addDataToCollection: jest.fn(),
  getDataFromCollection: jest.fn(),
}));
jest.mock('../../db/initializeFirebase', () => ({
  firebaseAuth: { currentUser: { uid: 'pub' } },
}));
jest.mock('../../app/functions/nwc/sharedStorage', () => ({
  NWC_NATIVE_HANDLER_VERSION: 1,
}));
jest.mock('../../app/functions/nwc', () => ({
  getNWCData: jest.fn(),
  splitAndStoreNWCData: jest.fn(),
}));

const { getDataFromCollection } = require('../../db');
const {
  GlobalContextProvider,
  useGlobalContextProvider,
} = require('../../context-store/context');

let context;
const Probe = () => {
  context = useGlobalContextProvider();
  return null;
};
const open = () =>
  act(async () => {
    renderer.create(
      <GlobalContextProvider>
        <Probe />
      </GlobalContextProvider>,
    );
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('a read that never answers stops blocking, and a late answer is dropped', async () => {
  let land;
  getDataFromCollection.mockReturnValue(new Promise(r => (land = r)));
  await open();
  expect(context.preloadedUserData).toEqual({ isLoading: true, data: null });
  await act(async () => jest.advanceTimersByTimeAsync(12000));
  expect(context.preloadedUserData).toEqual({ isLoading: false, data: null });
  await act(async () => land({ uuid: 'pub' }));
  expect(context.preloadedUserData.data).toBe(null);
});

test('a normal read is handed over', async () => {
  getDataFromCollection.mockResolvedValue({ uuid: 'pub' });
  await open();
  expect(context.preloadedUserData.data).toEqual({ uuid: 'pub' });
});
