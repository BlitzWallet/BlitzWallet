/* eslint-env jest */
// APPS-F40: "could not read" must not look like "this account has none".
let mockServer;
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: () => ({}),
  collection: () => ({}),
  where: () => ({}),
  query: () => ({}),
  // Like the real SDK: offline, getDocs answers from the cache without an error.
  getDocs: async () => mockServer().catch(() => ({ docs: [] })),
  getDocsFromServer: async () => mockServer(),
}));
jest.mock('../../db/initializeFirebase', () => ({ db: {} }));
jest.mock('../../db/appProxy', () => ({}));
jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));
jest.mock('../../app/functions/messaging/cachedMessages', () => ({}));
jest.mock(
  '../../app/functions/messaging/encodingAndDecodingMessages',
  () => ({}),
);
jest.mock('../../app/functions/accounts/childAccounts', () => ({}));
jest.mock('../../app/functions/accounts/childPairing', () => ({}));
jest.mock('../../app/functions/blitzProxyFetch', () => ({}));

const { getPoolsByCreator, reloadGiftsOnDomesday } = require('../../db');

test('returns the gifts, or an empty list when there are none', async () => {
  mockServer = async () => ({ docs: [{ id: 'a', data: () => ({ amount: 5 }) }] });
  expect(await reloadGiftsOnDomesday('me')).toEqual([{ id: 'a', amount: 5 }]);
  mockServer = async () => ({ docs: [] });
  expect(await reloadGiftsOnDomesday('me')).toEqual([]);
});

test.each([
  ['gifts', reloadGiftsOnDomesday],
  ['pools', getPoolsByCreator],
])('%s: returns null when the server cannot be reached', async (_, load) => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockServer = async () => {
    throw new Error('unavailable');
  };
  expect(await load('me')).toBe(null);
});
