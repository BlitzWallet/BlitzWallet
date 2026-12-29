/* eslint-env jest */
// Recording a pool contribution must be safe to repeat (APPS-F24).
const mockDocs = {};
let mockLoseReply = false;
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: () => ({}),
  doc: (_db, ...path) => path.join('/'),
  serverTimestamp: () => 'now',
  getDoc: async ref => ({ exists: () => !!mockDocs[ref] }),
  runTransaction: async (_db, fn) => {
    const writes = [];
    await fn({
      get: async ref => ({
        exists: () => !!mockDocs[ref],
        data: () => mockDocs[ref],
      }),
      // The rules: contributions are append-only.
      set: (ref, data) => {
        if (mockDocs[ref]) throw new Error('permission-denied');
        writes.push(() => (mockDocs[ref] = data));
      },
      update: (ref, data) =>
        writes.push(() => (mockDocs[ref] = { ...mockDocs[ref], ...data })),
    });
    writes.forEach(write => write());
    if (mockLoseReply) throw new Error('unavailable');
  },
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

const { addContributionWithTransaction } = require('../../db');
const add = () =>
  addContributionWithTransaction('p', { contributionId: 'c' }, 5000);
const pool = () => mockDocs['blitzPools/p'];

beforeEach(() => {
  for (const key of Object.keys(mockDocs)) delete mockDocs[key];
  mockLoseReply = false;
  mockDocs['blitzPools/p'] = {
    status: 'active',
    currentAmount: 100,
    contributorCount: 1,
  };
});

it('counts a contribution once, however often it is recorded', async () => {
  mockLoseReply = true;
  expect(await add()).toBe(true); // landed, reply lost
  mockLoseReply = false;
  expect(await add()).toBe(true);
  expect(pool()).toMatchObject({ currentAmount: 5100, contributorCount: 2 });
});

it('reports a contribution that did not land', async () => {
  delete mockDocs['blitzPools/p'];
  expect(await add()).toBe(false);
});

it('leaves the amount of a closed pool alone', async () => {
  pool().status = 'closed';
  expect(await add()).toBe(true);
  expect(pool()).toMatchObject({ currentAmount: 100, contributorCount: 2 });
});
