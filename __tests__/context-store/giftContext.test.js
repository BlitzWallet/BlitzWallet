/* eslint-env jest */
// ---------------------------------------------------------------------------
// giftContext — restore-on-Domesday must never persist the derived gift seed.
//
// M1: the expired-gift path used to write `restoreKey: derivedMnemonic` (a raw
// BIP39 seed) into the plaintext SQLite gift DB. We mount GiftProvider, drive
// the homepage restore flow, and assert:
//   - Expired gifts are saved WITHOUT any restoreKey / plaintext mnemonic.
//   - Active gifts are still saved encrypted (encryptedText present, no
//     plaintext seed), so the existing claim flow keeps working.
// ---------------------------------------------------------------------------

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockAppStatus = { didGetToHomepage: false };
const mockGlobalCtx = { masterInfoObject: { uuid: 'me-uuid' } };
const mockKeys = {
  accountMnemoinc:
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
};
const mockLocal = {
  get: jest.fn(async () => 'false'),
  set: jest.fn(async () => {}),
};
const mockStorage = {
  bulkDeleteGiftsLocal: jest.fn(async () => true),
  bulkSaveGiftsLocal: jest.fn(async () => true),
  deleteGiftLocal: jest.fn(async () => true),
  getAllLocalGifts: jest.fn(async () => []),
  saveGiftLocal: jest.fn(async () => true),
  updateGiftLocal: jest.fn(async () => ({})),
};
const mockDb = {
  addGiftToDatabase: jest.fn(async () => true),
  bulkAddGiftsToDatabase: jest.fn(async () => true),
  bulkDeleteGiftsFromDatabase: jest.fn(async () => true),
  deleteGift: jest.fn(async () => true),
  handleGiftCheck: jest.fn(async () => ({ didWork: true, wasClaimed: false })),
  reloadGiftsOnDomesday: jest.fn(async () => []),
  updateGiftInDatabase: jest.fn(async () => true),
};
const mockMnemonic =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CUTOFF = 1763650239108;

jest.mock('../../context-store/appStatus', () => ({
  __esModule: true,
  useAppStatus: () => ({
    didGetToHomepage: mockAppStatus.didGetToHomepage,
  }),
}));

jest.mock('../../context-store/context', () => ({
  __esModule: true,
  useGlobalContextProvider: () => ({
    masterInfoObject: mockGlobalCtx.masterInfoObject,
  }),
}));

jest.mock('../../context-store/keys', () => ({
  __esModule: true,
  useKeysContext: () => ({
    accountMnemoinc: mockKeys.accountMnemoinc,
  }),
}));

jest.mock('../../app/functions', () => ({
  __esModule: true,
  getLocalStorageItem: (...a) => mockLocal.get(...a),
  setLocalStorageItem: (...a) => mockLocal.set(...a),
}));

jest.mock('../../app/functions/gift/giftsStorage', () => ({
  __esModule: true,
  bulkDeleteGiftsLocal: (...a) => mockStorage.bulkDeleteGiftsLocal(...a),
  bulkSaveGiftsLocal: (...a) => mockStorage.bulkSaveGiftsLocal(...a),
  deleteGiftLocal: (...a) => mockStorage.deleteGiftLocal(...a),
  getAllLocalGifts: (...a) => mockStorage.getAllLocalGifts(...a).catch(() => []),
  readAllLocalGifts: (...a) => mockStorage.getAllLocalGifts(...a),
  saveGiftLocal: (...a) => mockStorage.saveGiftLocal(...a),
  updateGiftLocal: (...a) => mockStorage.updateGiftLocal(...a),
}));

jest.mock('../../db', () => ({
  __esModule: true,
  addGiftToDatabase: (...a) => mockDb.addGiftToDatabase(...a),
  bulkAddGiftsToDatabase: (...a) => mockDb.bulkAddGiftsToDatabase(...a),
  bulkDeleteGiftsFromDatabase: (...a) => mockDb.bulkDeleteGiftsFromDatabase(...a),
  deleteGift: (...a) => mockDb.deleteGift(...a),
  handleGiftCheck: (...a) => mockDb.handleGiftCheck(...a),
  reloadGiftsOnDomesday: (...a) => mockDb.reloadGiftsOnDomesday(...a),
  updateGiftInDatabase: (...a) => mockDb.updateGiftInDatabase(...a),
}));

jest.mock('../../app/functions/gift/deriveGiftWallet', () => ({
  __esModule: true,
  deriveSparkGiftMnemonic: jest.fn(async () => ({
    success: true,
    derivedMnemonic: mockMnemonic,
  })),
}));

jest.mock('../../app/functions/seed', () => ({
  __esModule: true,
  deriveKeyFromMnemonic: jest.fn(async () => ({
    success: true,
    derivedMnemonic: mockMnemonic,
  })),
}));

jest.mock('../../app/constants', () => ({
  __esModule: true,
  GIFT_DERIVE_PATH_CUTOFF: CUTOFF,
}));

jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  __esModule: true,
  encriptMessage: jest.fn(() => 'ENCRYPTED_CIPHERTEXT'),
}));

const { GiftProvider, useGifts } = require('../../context-store/giftContext');

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount() {
  await act(async () => {
    ReactTestRenderer.create(React.createElement(GiftProvider, null, null));
  });
  await flush();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAppStatus.didGetToHomepage = false;
  mockLocal.get.mockResolvedValue('false');
  mockLocal.set.mockResolvedValue(undefined);
  mockStorage.getAllLocalGifts.mockResolvedValue([]);
  mockStorage.saveGiftLocal.mockResolvedValue(true);
  mockStorage.updateGiftLocal.mockResolvedValue({});
  mockDb.reloadGiftsOnDomesday.mockResolvedValue([]);
  mockDb.handleGiftCheck.mockResolvedValue({ didWork: true, wasClaimed: false });
  mockDb.updateGiftInDatabase.mockResolvedValue(true);
});

describe('giftContext — expired gift restore', () => {
  test('persists the gift WITHOUT a restoreKey or plaintext seed', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      {
        uuid: 'gift-expired-1',
        createdBy: 'me-uuid',
        createdTime: CUTOFF + 1,
        expireTime: Date.now() - 1000,
        giftNum: 1001,
        state: 'Unclaimed',
      },
    ]);
    mockAppStatus.didGetToHomepage = true;

    await mount();

    expect(mockDb.reloadGiftsOnDomesday).toHaveBeenCalledWith('me-uuid');
    expect(mockStorage.saveGiftLocal).toHaveBeenCalledTimes(1);

    const persisted = mockStorage.saveGiftLocal.mock.calls[0][0];
    expect('restoreKey' in persisted).toBe(false);
    expect(JSON.stringify(persisted)).not.toContain(mockMnemonic);
    // The expired path is local-only; nothing is written back to Firestore.
    expect(mockDb.updateGiftInDatabase).not.toHaveBeenCalled();
  });
});

describe('giftContext — active gift restore', () => {
  test('persists the seed only as encryptedText, never in plaintext', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      {
        uuid: 'gift-active-1',
        createdBy: 'me-uuid',
        createdTime: CUTOFF + 1,
        expireTime: Date.now() + 100000,
        giftNum: 1002,
        state: 'Unclaimed',
      },
    ]);
    mockAppStatus.didGetToHomepage = true;

    await mount();

    expect(mockDb.updateGiftInDatabase).toHaveBeenCalledTimes(1);
    expect(mockStorage.saveGiftLocal).toHaveBeenCalledTimes(1);

    const persisted = mockStorage.saveGiftLocal.mock.calls[0][0];
    expect(persisted.encryptedText).toBe('ENCRYPTED_CIPHERTEXT');
    expect('restoreKey' in persisted).toBe(false);
    expect(JSON.stringify(persisted)).not.toContain(mockMnemonic);
  });
});

// APPS-F40: only a restore that finished may stop the next visit from trying.
describe('giftContext — restore is retried until it finishes', () => {
  const FLAG = 'checkForOutstandingGifts';
  let flag, local;
  const cloudGift = uuid => ({
    uuid,
    createdBy: 'me-uuid',
    createdTime: CUTOFF + 1,
    expireTime: Date.now() + 100000,
    giftNum: 1002,
    state: 'Unclaimed',
  });
  const savedIds = () =>
    mockStorage.saveGiftLocal.mock.calls.map(([gift]) => gift.uuid);

  beforeEach(() => {
    flag = null;
    local = [];
    mockAppStatus.didGetToHomepage = true;
    mockLocal.get.mockImplementation(async () => flag);
    mockLocal.set.mockImplementation(async (key, value) => {
      if (key === FLAG) flag = value;
    });
    mockStorage.getAllLocalGifts.mockImplementation(async () => [...local]);
    mockStorage.saveGiftLocal.mockImplementation(async gift => {
      local.push(gift);
      return true;
    });
  });

  test('a failed fetch is retried on the next visit, then never again', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValueOnce(null);
    await mount();
    expect(flag).not.toBe('true');

    mockDb.reloadGiftsOnDomesday.mockResolvedValue([cloudGift('a')]);
    await mount();
    expect(savedIds()).toEqual(['a']);
    expect(flag).toBe('true');

    await mount();
    expect(mockDb.reloadGiftsOnDomesday).toHaveBeenCalledTimes(2);
  });

  test('still retried after a new gift is made, without touching that gift', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValueOnce(null);
    await mount();
    local.push(cloudGift('new'));

    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      cloudGift('new'),
      cloudGift('old'),
    ]);
    await mount();
    expect(savedIds()).toEqual(['old']);
    expect(mockDb.updateGiftInDatabase).toHaveBeenCalledTimes(1);
    expect(flag).toBe('true');
  });

  test('a restore closed midway is finished on the next visit', async () => {
    mockDb.reloadGiftsOnDomesday.mockReturnValueOnce(new Promise(() => {}));
    await mount();
    local.push(cloudGift('a'));

    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      cloudGift('a'),
      cloudGift('b'),
    ]);
    await mount();
    expect(savedIds()).toEqual(['b']);
  });

  test('a gift whose new link did not reach the cloud is restored again', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      cloudGift('a'),
      cloudGift('b'),
    ]);
    mockDb.updateGiftInDatabase.mockImplementationOnce(async () => false);
    await mount();
    expect(savedIds()).toEqual(['b']);
    expect(flag).toBe('false');

    await mount();
    expect(savedIds()).toEqual(['b', 'a']);
    expect(local.every(gift => gift.claimURL)).toBe(true);
    expect(flag).toBe('true');
  });

  test('connection lost while the new link uploads: restored again', async () => {
    mockDb.reloadGiftsOnDomesday.mockResolvedValue([cloudGift('a')]);
    mockDb.updateGiftInDatabase.mockReturnValueOnce(new Promise(() => {}));
    await mount();
    expect(savedIds()).toEqual([]);

    await mount();
    expect(savedIds()).toEqual(['a']);
    expect(flag).toBe('true');
  });

  test('gifts on the device that cannot be read keep their link', async () => {
    flag = 'false';
    local.push(cloudGift('shared'));
    mockDb.reloadGiftsOnDomesday.mockResolvedValue([
      cloudGift('shared'),
      cloudGift('old'),
    ]);
    const read = mockStorage.getAllLocalGifts.getMockImplementation();
    mockStorage.getAllLocalGifts.mockRejectedValue(new Error('disk'));
    await mount();
    expect(mockDb.updateGiftInDatabase).not.toHaveBeenCalled();
    expect(flag).toBe('false');

    mockStorage.getAllLocalGifts.mockImplementation(read);
    await mount();
    expect(savedIds()).toEqual(['old']);
    expect(flag).toBe('true');
  });

  test('an empty account is only checked once', async () => {
    await mount();
    expect(flag).toBe('true');
    await mount();
    expect(mockDb.reloadGiftsOnDomesday).toHaveBeenCalledTimes(1);
  });

  test('a device that already has gifts and no flag is left alone', async () => {
    local.push(cloudGift('mine'));
    await mount();
    expect(mockDb.reloadGiftsOnDomesday).not.toHaveBeenCalled();
    expect(flag).toBe(null);
  });
});

// APPS-F10: money is only sent after a save returns true, so a save that did not
// return true must not leave an (unfunded) gift behind.
describe.each([
  ['single', 1],
  ['bulk', 3],
])('giftContext — saving a new gift (%s)', (_, count) => {
  let local, cloud, ctx;
  const newGifts = () =>
    Array.from({ length: count }, (__, i) => ({
      uuid: `new-${i}`,
      giftNum: 1001 + i,
      claimURL: 'https://secret',
      expireTime: Date.now() + 100000,
    }));
  const save = () =>
    count === 1
      ? ctx.saveGiftToCloud(newGifts()[0])
      : ctx.bulkSaveGiftsToCloud(newGifts());
  const cloudWrite = count === 1 ? 'addGiftToDatabase' : 'bulkAddGiftsToDatabase';
  const localWrite = count === 1 ? 'saveGiftLocal' : 'bulkSaveGiftsLocal';

  beforeEach(async () => {
    local = {};
    cloud = {};
    const put = store => async gifts => {
      [].concat(gifts).forEach(g => (store[g.uuid] = g));
      return true;
    };
    const remove = store => async uuids => {
      [].concat(uuids).forEach(id => delete store[id]);
      return true;
    };
    mockStorage[localWrite].mockImplementation(put(local));
    mockStorage.deleteGiftLocal.mockImplementation(remove(local));
    mockStorage.bulkDeleteGiftsLocal.mockImplementation(remove(local));
    mockDb[cloudWrite].mockImplementation(put(cloud));
    mockDb.deleteGift.mockImplementation(remove(cloud));
    mockDb.bulkDeleteGiftsFromDatabase.mockImplementation(remove(cloud));
    const Probe = () => {
      ctx = useGifts();
      return null;
    };
    await act(async () => {
      ReactTestRenderer.create(
        React.createElement(GiftProvider, null, React.createElement(Probe)),
      );
    });
  });

  const run = async () => {
    let result;
    await act(async () => {
      result = await save();
    });
    await flush();
    return result;
  };
  const expectNothingLeft = () => {
    expect(Object.keys(local)).toEqual([]);
    expect(Object.keys(cloud)).toEqual([]);
    expect(ctx.giftsArray).toEqual([]);
  };

  test('success: saved in both places and listed, the link stays on the device', async () => {
    expect(await run()).toBe(true);
    expect(Object.keys(local)).toHaveLength(count);
    expect(Object.keys(cloud)).toHaveLength(count);
    expect(ctx.giftsArray).toHaveLength(count);
    expect(local['new-0'].claimURL).toBe('https://secret');
  });

  test('cloud write refused: nothing is left', async () => {
    mockDb[cloudWrite].mockImplementation(async () => false);
    expect(await run()).toBe(false);
    expectNothingLeft();
  });

  test('cloud write landed but its reply was lost: nothing is left', async () => {
    const write = mockDb[cloudWrite].getMockImplementation();
    mockDb[cloudWrite].mockImplementation(async g => {
      await write(g);
      return false;
    });
    expect(await run()).toBe(false);
    expectNothingLeft();
  });

  test('local write fails: nothing is left', async () => {
    mockStorage[localWrite].mockImplementation(async () => {
      if (count === 1) throw new Error('disk');
      return false;
    });
    expect(await run()).toBe(false);
    expectNothingLeft();
  });

  test('app closed while the cloud write hangs: no local gift', async () => {
    mockDb[cloudWrite].mockImplementation(() => new Promise(() => {}));
    save();
    await flush();
    expect(Object.keys(local)).toEqual([]);
  });

  test('cleanup that hangs offline does not hold back the error', async () => {
    mockDb[cloudWrite].mockImplementation(async () => false);
    mockDb.deleteGift.mockImplementation(() => new Promise(() => {}));
    mockDb.bulkDeleteGiftsFromDatabase.mockImplementation(
      () => new Promise(() => {}),
    );
    expect(await run()).toBe(false);
    expect(Object.keys(local)).toEqual([]);
  });
});
