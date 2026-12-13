import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { onSnapshot } from '@react-native-firebase/firestore';
import { getSavedPOSTransactions } from '../app/functions/pos';
import { POSTransactionsProvider } from '../context-store/pos';

jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ publicKey: 'pub', contactsPrivateKey: 'priv' }),
}));
jest.mock('../db/initializeFirebase', () => ({ db: {} }));
jest.mock('../app/functions/rotateAddressDateChecker', () => ({
  getTwoWeeksAgoDate: () => 0,
}));
jest.mock('../app/functions/pos', () => ({
  getSavedPOSTransactions: jest.fn(),
  isSavedPOSTxsDatabaseOpen: () => true,
  pointOfSaleEventEmitter: {
    on: jest.fn(),
    removeAllListeners: jest.fn(),
    emit: jest.fn(),
  },
  POS_EVENT_UPDATE: 'update',
  queuePOSTransactions: jest.fn(),
}));
jest.mock('@react-native-firebase/firestore', () => ({
  collection: jest.fn(),
  onSnapshot: jest.fn(() => jest.fn()),
  orderBy: jest.fn(),
  query: jest.fn(),
  where: jest.fn(),
}));

test('POS listener is not attached if unmounted while the tx list is loading', async () => {
  let resolveTxs;
  getSavedPOSTransactions.mockReturnValue(
    new Promise(resolve => (resolveTxs = resolve)),
  );

  let renderer;
  act(() => {
    renderer = ReactTestRenderer.create(
      <POSTransactionsProvider>{null}</POSTransactionsProvider>,
    );
  });
  act(() => renderer.unmount());

  await act(async () => resolveTxs([]));

  expect(onSnapshot).not.toHaveBeenCalled();
});
