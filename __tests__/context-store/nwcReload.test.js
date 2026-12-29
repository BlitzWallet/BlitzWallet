import React from 'react';
import renderer, { act } from 'react-test-renderer';

let mockAppState = 'active';
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({ publicKey: 'pub' }),
}));
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({ appState: mockAppState, didGetToHomepage: false }),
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
jest.mock('../../db/initializeFirebase', () => ({ firebaseAuth: {} }));
jest.mock('../../app/functions/nwc/sharedStorage', () => ({
  NWC_NATIVE_HANDLER_VERSION: 1,
}));
jest.mock('../../app/functions/nwc', () => ({
  getNWCData: jest.fn(),
  splitAndStoreNWCData: jest.fn(),
}));

const { getNWCData } = require('../../app/functions/nwc');
const {
  GlobalContextProvider,
  useGlobalContextProvider,
} = require('../../context-store/context');

const stored = { accounts: { abc: { accountName: 'Main', privateKey: 'pk' } } };
let context;
let tree;
const Probe = () => {
  context = useGlobalContextProvider();
  return null;
};
const open = async NWC => {
  await act(async () => {
    tree = renderer.create(
      <GlobalContextProvider>
        <Probe />
      </GlobalContextProvider>,
    );
  });
  await act(async () => context.setMasterInfoObject({ NWC, other: 1 }));
};
const wait = ms => act(async () => jest.advanceTimersByTimeAsync(ms));

describe('NWC connections that could not be read at login', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockAppState = 'active';
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
  });

  test('are read again until they load, then left alone', async () => {
    getNWCData
      .mockResolvedValueOnce({ unreadable: true })
      .mockRejectedValueOnce(new Error('storage unavailable'))
      .mockResolvedValue(stored);
    await open({ unreadable: true });

    await wait(3000); // tries at 1 s and 3 s
    expect(context.masterInfoObject.NWC).toEqual({ unreadable: true });
    await wait(4000); // 7 s
    expect(context.masterInfoObject).toEqual({ NWC: stored, other: 1 });

    await wait(200000);
    expect(getNWCData).toHaveBeenCalledTimes(3);
  });

  test('back off between tries and stop after six', async () => {
    getNWCData.mockResolvedValue({ unreadable: true });
    await open({ unreadable: true });

    let elapsed = 0;
    for (const [tries, at] of [1, 3, 7, 15, 31, 63].entries()) {
      await wait(at * 1000 - elapsed - 1);
      expect(getNWCData).toHaveBeenCalledTimes(tries);
      await wait(1);
      expect(getNWCData).toHaveBeenCalledTimes(tries + 1);
      elapsed = at * 1000;
    }
    await wait(600000);
    expect(getNWCData).toHaveBeenCalledTimes(6);
  });

  test('get a fresh round of tries on returning to the app', async () => {
    getNWCData.mockResolvedValue({ unreadable: true });
    await open({ unreadable: true });
    await wait(600000);
    getNWCData.mockResolvedValue(stored);

    for (mockAppState of ['background', 'active'])
      await act(async () => context.setMasterInfoObject(prev => ({ ...prev })));
    await wait(1000);
    expect(context.masterInfoObject.NWC).toEqual(stored);
  });

  test('are not read again when they loaded normally', async () => {
    await open(stored);
    await wait(20000);
    expect(getNWCData).not.toHaveBeenCalled();
  });

  test('are not read again in the background', async () => {
    mockAppState = 'background';
    await open({ unreadable: true });
    await wait(200000);
    expect(getNWCData).not.toHaveBeenCalled();
  });
});
