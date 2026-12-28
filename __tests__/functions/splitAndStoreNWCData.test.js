jest.mock('../../app/constants', () => ({
  NWC_LOACAL_STORE_KEY: 'NWC_LOACAL_STORE_KEY',
  NWC_SECURE_STORE_KEY: 'NWC_SECURE_STORE_KEY',
}));
jest.mock('../../app/functions/localStorage', () => ({
  readLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(async () => true),
}));
jest.mock('../../app/functions/secureStore', () => ({
  retrieveData: jest.fn(),
  storeData: jest.fn(async () => true),
}));
jest.mock('../../app/functions/nwc/sharedStorage', () => ({
  writeNativeNWCConfig: jest.fn(() => true),
}));
jest.mock('../../app/functions/nwc/eventLedger', () => ({
  nwcEventLedger: { getSpendState: jest.fn(async () => null) },
}));

const { splitAndStoreNWCData, getNWCData } = require('../../app/functions/nwc');
const {
  readLocalStorageItem,
  setLocalStorageItem,
} = require('../../app/functions/localStorage');
const { retrieveData, storeData } = require('../../app/functions/secureStore');
const {
  writeNativeNWCConfig,
} = require('../../app/functions/nwc/sharedStorage');
const { getPublicKey } = require('nostr-tools');

describe('splitAndStoreNWCData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('stores flag-only NWC data when there are no accounts', async () => {
    await expect(
      splitAndStoreNWCData({ shouldEncryptNWCContent: false }),
    ).resolves.toBeUndefined();

    expect(storeData).toHaveBeenCalledWith(
      'NWC_SECURE_STORE_KEY',
      JSON.stringify({}),
    );
    expect(setLocalStorageItem).toHaveBeenCalledWith(
      'NWC_LOACAL_STORE_KEY',
      JSON.stringify({ shouldEncryptNWCContent: false }),
    );
  });

  test('splits sensitive account keys out of local storage', async () => {
    await splitAndStoreNWCData({
      shouldEncryptNWCContent: false,
      accounts: {
        abc: {
          accountName: 'Main',
          privateKey: 'pk',
          secret: 'sec',
          publicKey: 'abc',
        },
      },
    });

    expect(storeData).toHaveBeenCalledWith(
      'NWC_SECURE_STORE_KEY',
      JSON.stringify({
        abc: { privateKey: 'pk', secret: 'sec' },
      }),
    );
    expect(setLocalStorageItem).toHaveBeenCalledWith(
      'NWC_LOACAL_STORE_KEY',
      JSON.stringify({
        shouldEncryptNWCContent: false,
        accounts: { abc: { accountName: 'Main', publicKey: 'abc' } },
      }),
    );
  });

  test('backfills clientPubkey from the stored secret for existing accounts', async () => {
    const secret = '01'.repeat(32);
    readLocalStorageItem.mockResolvedValue(
      JSON.stringify({
        accounts: {
          abc: { accountName: 'Main', publicKey: 'abc' },
        },
      }),
    );
    retrieveData.mockResolvedValue({
      value: JSON.stringify({ abc: { privateKey: 'pk', secret } }),
    });

    const data = await getNWCData();

    expect(data.accounts.abc.clientPubkey).toBe(getPublicKey(secret));
    // The write-back is queued behind other writes, not awaited by the read.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(setLocalStorageItem).toHaveBeenCalledWith(
      'NWC_LOACAL_STORE_KEY',
      expect.stringContaining(getPublicKey(secret)),
    );
  });
});

describe('NWC secrets with a failing secure-store read', () => {
  const { getNWCAccountInformation } = require('../../app/functions/nwc');
  const local = JSON.stringify({ accounts: { abc: { accountName: 'Main' } } });
  const failed = { didWork: false, value: false };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    readLocalStorageItem.mockResolvedValue(local);
    retrieveData.mockResolvedValue(failed);
  });

  test('account information is not replaced with an empty value', async () => {
    expect((await getNWCAccountInformation()).didWork).toBe(false);
    expect(storeData).not.toHaveBeenCalled();
  });

  test('saving accounts loaded without secrets writes nothing', async () => {
    const data = await getNWCData();
    await expect(splitAndStoreNWCData(data)).rejects.toThrow();
    expect(storeData).not.toHaveBeenCalled();
    expect(setLocalStorageItem).not.toHaveBeenCalled();
  });

  test('a rejected secure-store write fails the save', async () => {
    storeData.mockResolvedValueOnce(false);
    await expect(
      splitAndStoreNWCData({ accounts: { abc: { privateKey: 'pk' } } }),
    ).rejects.toThrow();
    expect(setLocalStorageItem).not.toHaveBeenCalled();
  });

  test('a rejected local write fails the save', async () => {
    setLocalStorageItem.mockResolvedValueOnce(false);
    await expect(
      splitAndStoreNWCData({ accounts: { abc: { privateKey: 'pk' } } }),
    ).rejects.toThrow();
    expect(writeNativeNWCConfig).not.toHaveBeenCalled();
  });

  test('saving keeps the stored secrets the loaded data lacks', async () => {
    retrieveData.mockResolvedValue({
      didWork: true,
      value: JSON.stringify({ abc: { privateKey: 'pk', secret: 'sec' } }),
    });
    await splitAndStoreNWCData(JSON.parse(local));
    expect(storeData).toHaveBeenCalledWith(
      'NWC_SECURE_STORE_KEY',
      JSON.stringify({ abc: { privateKey: 'pk', secret: 'sec' } }),
    );
  });
});

describe('NWC connections with a failing local read', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    readLocalStorageItem.mockRejectedValue(new Error('storage unavailable'));
    retrieveData.mockResolvedValue({
      didWork: true,
      value: JSON.stringify({ abc: { privateKey: 'pk', secret: 'sec' } }),
    });
  });

  test('adding a connection does not overwrite the unread ones', async () => {
    const loaded = await getNWCData();
    await expect(
      splitAndStoreNWCData({
        ...loaded,
        accounts: { new: { privateKey: 'x' } },
      }),
    ).rejects.toThrow('Unable to read NWC data');
    expect(storeData).not.toHaveBeenCalled();
    expect(setLocalStorageItem).not.toHaveBeenCalled();
  });

  test('a user with no connections yet can still add one', async () => {
    readLocalStorageItem.mockResolvedValue(null);
    const loaded = await getNWCData();
    await splitAndStoreNWCData({
      ...loaded,
      accounts: { new: { privateKey: 'x' } },
    });
    expect(storeData).toHaveBeenCalledWith(
      'NWC_SECURE_STORE_KEY',
      JSON.stringify({ new: { privateKey: 'x' } }),
    );
  });
});
