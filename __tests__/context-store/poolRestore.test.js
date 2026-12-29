/* eslint-env jest */
// Only a pool restore that finished may stop the next visit from trying
// (same bug as APPS-F40, for pools).
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

let mockFlag, mockLocal;
const mockGetPoolsByCreator = jest.fn();
const mockSavePoolLocal = jest.fn();
const mockToggle = jest.fn();

jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ didGetToHomepage: true }),
}));
const mockMasterInfo = { uuid: 'me', currentDerivedPoolIndex: 0 };
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    masterInfoObject: mockMasterInfo,
    toggleMasterInfoObject: mockToggle,
  }),
}));
jest.mock('../../app/functions', () => ({
  getLocalStorageItem: async () => mockFlag,
  setLocalStorageItem: async (_, value) => {
    mockFlag = value;
  },
}));
jest.mock('../../app/functions/pools/poolsStorage', () => ({
  getAllLocalPools: async () => [...mockLocal],
  savePoolLocal: (...a) => mockSavePoolLocal(...a),
}));
jest.mock('../../app/functions/pools/poolContributions', () => ({
  poolContributionEmitter: { on: () => {}, off: () => {} },
}));
jest.mock('../../db', () => ({
  getPoolsByCreator: (...a) => mockGetPoolsByCreator(...a),
}));
jest.mock('../../app/constants', () => ({
  STARTING_INDEX_FOR_POOLS_DERIVE: 100,
  MAX_INDEX_FOR_POOLS_DERIVE: 200,
}));

const { PoolProvider } = require('../../context-store/poolContext');
const pool = (poolId, derivationIndex) => ({
  poolId,
  derivationIndex,
  creatorUUID: 'me',
  status: 'active',
});
const visit = () =>
  act(async () => {
    ReactTestRenderer.create(React.createElement(PoolProvider));
    await new Promise(r => setImmediate(r));
  });
const ids = () => mockLocal.map(p => p.poolId).sort();

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag = null;
  mockLocal = [];
  mockSavePoolLocal.mockImplementation(async p => {
    mockLocal = [...mockLocal.filter(x => x.poolId !== p.poolId), p];
    return true;
  });
});

test('a failed fetch is retried on the next visit, then never again', async () => {
  mockGetPoolsByCreator.mockResolvedValueOnce(null);
  await visit();
  mockGetPoolsByCreator.mockResolvedValue([pool('a', 104)]);
  await visit();
  expect(ids()).toEqual(['a']);
  expect(mockToggle).toHaveBeenCalledWith({ currentDerivedPoolIndex: 5 });
  await visit();
  expect(mockGetPoolsByCreator).toHaveBeenCalledTimes(2);
});

test('still retried after a new pool is made', async () => {
  mockGetPoolsByCreator.mockResolvedValueOnce(null);
  await visit();
  mockLocal.push(pool('new', 105));
  mockGetPoolsByCreator.mockResolvedValue([pool('new', 105), pool('old', 104)]);
  await visit();
  expect(ids()).toEqual(['new', 'old']);
});

test('a restore that saved only some pools is finished on the next visit', async () => {
  const save = mockSavePoolLocal.getMockImplementation();
  mockSavePoolLocal.mockImplementation(async p => {
    if (p.poolId === 'b') throw new Error('disk');
    return save(p);
  });
  mockGetPoolsByCreator.mockResolvedValue([pool('a', 104), pool('b', 105)]);
  await visit();
  expect(ids()).toEqual(['a']);
  mockSavePoolLocal.mockImplementation(save);
  await visit();
  expect(ids()).toEqual(['a', 'b']);
});

test('an empty account is only checked once', async () => {
  mockGetPoolsByCreator.mockResolvedValue([]);
  await visit();
  await visit();
  expect(mockGetPoolsByCreator).toHaveBeenCalledTimes(1);
});

test('a device that already has pools and no flag is left alone', async () => {
  mockLocal.push(pool('mine', 104));
  await visit();
  expect(mockGetPoolsByCreator).not.toHaveBeenCalled();
  expect(mockFlag).toBe(null);
});
