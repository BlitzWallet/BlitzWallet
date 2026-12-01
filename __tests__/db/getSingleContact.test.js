/* eslint-env jest */
// getSingleContact resolves usernames via the usernames/ reservation first,
// matching the VPS proxy: a copied name never wins over the reservation owner.

jest.mock('../../app/functions/crashlyticsLogs', () => ({
  __esModule: true,
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));
jest.mock('../../app/functions/messaging/cachedMessages', () => ({
  __esModule: true,
  getCachedMessages: jest.fn(),
  queueSetCashedMessages: jest.fn(),
}));
jest.mock('../../app/functions', () => ({
  __esModule: true,
  getLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(),
}));
jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  __esModule: true,
  decryptMessage: jest.fn(),
  encriptMessage: jest.fn(),
}));
jest.mock('../../app/functions/accounts/childAccounts', () => ({
  __esModule: true,
  getNextChildDerivationIndex: jest.fn(),
}));

jest.mock('@react-native-firebase/firestore', () => {
  const store = new Map(); // "col/id" → data
  const snap = key => ({
    exists: () => store.has(key),
    data: () => store.get(key),
  });
  return {
    __esModule: true,
    __store: store,
    getFirestore: () => ({}),
    doc: (_db, col, id) => ({ _key: `${col}/${id}` }),
    collection: (_db, col) => ({ _col: col }),
    where: (field, op, val) => ({ field, op, val }),
    limit: n => ({ limit: n }),
    query: (ref, w, l) => ({ ref, w, l }),
    getDoc: async ref => snap(ref._key),
    getDocs: async q => {
      const docs = [...store]
        .filter(
          ([k, v]) =>
            k.startsWith(`${q.ref._col}/`) &&
            v?.contacts?.myProfile?.uniqueNameLower === q.w.val,
        )
        .slice(0, q.l?.limit ?? Infinity)
        .map(([, v]) => ({ data: () => v }));
      return { size: docs.length, empty: !docs.length, docs };
    },
    setDoc: jest.fn(),
    deleteDoc: jest.fn(),
    runTransaction: jest.fn(),
    addDoc: jest.fn(),
    writeBatch: jest.fn(),
    increment: jest.fn(),
    serverTimestamp: jest.fn(),
    Timestamp: {},
    onSnapshot: jest.fn(),
    or: jest.fn(),
    orderBy: jest.fn(),
  };
});

const { getSingleContact } = require('../../db');
const { __store } = require('@react-native-firebase/firestore');

const profile = (uid, name) =>
  __store.set(`blitzWalletUsers/${uid}`, {
    uuid: uid,
    contacts: { myProfile: { uuid: uid, uniqueNameLower: name } },
  });

beforeEach(() => __store.clear());

test('reserved name resolves to its owner despite an impostor', async () => {
  profile('owner', 'alice');
  profile('impostor', 'alice');
  __store.set('usernames/alice', { uid: 'owner' });
  const res = await getSingleContact('Alice');
  expect(res.map(u => u.uuid)).toEqual(['owner']);
});

test('reservation owner renamed away → nobody', async () => {
  profile('owner', 'alicerenamed');
  profile('impostor', 'alice');
  __store.set('usernames/alice', { uid: 'owner' });
  expect(await getSingleContact('alice')).toEqual([]);
});

test('unreserved single holder resolves', async () => {
  profile('bob', 'bob');
  const res = await getSingleContact('bob');
  expect(res.map(u => u.uuid)).toEqual(['bob']);
});

test('unreserved duplicate still throws DUPLICATE_USERNAME', async () => {
  profile('b1', 'bob');
  profile('b2', 'bob');
  await expect(getSingleContact('bob')).rejects.toMatchObject({
    code: 'DUPLICATE_USERNAME',
  });
});
