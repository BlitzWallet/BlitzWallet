/* eslint-env jest */
// GlobalAppDataProvider: legacy encrypted appData is imported once into local
// SQLite, local data wins afterwards, and only credits are written remotely.

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('../../context-store/keys', () => ({
  __esModule: true,
  useKeysContext: () => ({ contactsPrivateKey: 'priv', publicKey: 'pub' }),
}));

const mockAddDataToCollection = jest.fn(() => Promise.resolve(true));
const mockDeleteUserDocFields = jest.fn(() => Promise.resolve(true));
jest.mock('../../db', () => ({
  __esModule: true,
  addDataToCollection: (...args) => mockAddDataToCollection(...args),
  deleteUserDocFields: (...args) => mockDeleteUserDocFields(...args),
}));

// "Encryption" for the test: enc:<json>.
jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  __esModule: true,
  decryptMessage: (_priv, _pub, data) => data.replace(/^enc:/, ''),
}));

let mockStore = {};
jest.mock('../../app/functions/appData/appDataStorage', () => ({
  __esModule: true,
  getAllAppData: jest.fn(async () => JSON.parse(JSON.stringify(mockStore))),
  setAppDataItem: jest.fn(async (key, value) => {
    mockStore[key] = value;
    return true;
  }),
}));

const {
  GlobalAppDataProvider,
  useGlobalAppData,
} = require('../../context-store/appData');

let ctx;
function Probe() {
  ctx = useGlobalAppData();
  return null;
}

async function mount(remoteAppData) {
  await act(async () => {
    ReactTestRenderer.create(
      <GlobalAppDataProvider>
        <Probe />
      </GlobalAppDataProvider>,
    );
  });
  await act(async () => {
    ctx.toggleGlobalAppDataInformation(remoteAppData);
  });
}

const enc = value => `enc:${JSON.stringify(value)}`;

beforeEach(() => {
  mockStore = {};
  mockAddDataToCollection.mockClear();
  mockDeleteUserDocFields.mockClear();
  require('../../app/functions/appData/appDataStorage').setAppDataItem.mockClear();
});

test('imports legacy encrypted appData into local storage', async () => {
  const chats = [{ uuid: 'c1', conversation: [] }];
  const messages = { sent: [{ orderId: 'o1' }], received: [] };
  await mount({
    chatGPT: { conversation: enc(chats), credits: 500 },
    messagesApp: enc(messages),
    giftCards: enc({ profile: { isoCode: 'US' } }),
  });

  expect(ctx.decodedChatGPT).toEqual({ conversation: chats, credits: 500 });
  expect(ctx.decodedMessages).toEqual(messages);
  expect(ctx.decodedGiftCards).toEqual({ profile: { isoCode: 'US' } });
  expect(ctx.decodedVPNS).toEqual([]);
  expect(mockStore).toEqual({
    chatGPTConversation: chats,
    messagesApp: messages,
    giftCards: { profile: { isoCode: 'US' } },
  });
  // VPNplans had no remote copy, so only the three migrated fields go.
  expect(mockDeleteUserDocFields).toHaveBeenCalledWith('pub', [
    'appData.chatGPT.conversation',
    'appData.messagesApp',
    'appData.giftCards',
  ]);
});

test('keeps remote copies that were not saved locally', async () => {
  const storage = require('../../app/functions/appData/appDataStorage');
  storage.setAppDataItem.mockResolvedValueOnce(false);
  await mount({
    messagesApp: enc({ sent: [], received: [] }),
    VPNplans: 'enc:not-json',
  });
  // messagesApp save failed, VPNplans unreadable: nothing deleted.
  expect(mockDeleteUserDocFields).toHaveBeenCalledWith('pub', []);
});

test('local data wins over a stale remote copy', async () => {
  mockStore = { messagesApp: { sent: [], received: [{ orderId: 'local' }] } };
  await mount({ messagesApp: enc({ sent: [{ orderId: 'remote' }] }) });
  expect(ctx.decodedMessages).toEqual({
    sent: [],
    received: [{ orderId: 'local' }],
  });
  expect(mockDeleteUserDocFields).toHaveBeenCalledWith('pub', [
    'appData.messagesApp',
  ]);
});

test('saves stay local; credits write only appData.chatGPT.credits', async () => {
  await mount({ chatGPT: { credits: 10 } });

  await act(async () => {
    await ctx.saveChatGPTConversation([{ uuid: 'x' }]);
    await ctx.saveMessagesApp({ sent: [], received: [] });
  });
  expect(mockAddDataToCollection).not.toHaveBeenCalled();
  expect(mockStore.chatGPTConversation).toEqual([{ uuid: 'x' }]);

  await act(async () => {
    await ctx.saveChatGPTCredits(42);
  });
  expect(ctx.decodedChatGPT.credits).toBe(42);
  expect(mockAddDataToCollection).toHaveBeenCalledWith(
    { appData: { chatGPT: { credits: 42 } } },
    'blitzWalletUsers',
    'pub',
  );
});

test('a failed local read imports, deletes and exposes nothing', async () => {
  const storage = require('../../app/functions/appData/appDataStorage');
  storage.getAllAppData.mockResolvedValueOnce(null);
  mockStore = { messagesApp: { sent: [{ orderId: 'local' }], received: [] } };
  await mount({ messagesApp: enc({ sent: [{ orderId: 'remote' }] }) });

  expect(ctx.decodedMessages).toBeNull();
  expect(storage.setAppDataItem).not.toHaveBeenCalled();
  expect(mockDeleteUserDocFields).not.toHaveBeenCalled();
  // Saves stay refused, so the real rows can't be overwritten.
  await act(async () => {
    expect(await ctx.saveMessagesApp({ sent: [], received: [] })).toBe(false);
  });
  expect(mockStore.messagesApp.sent).toEqual([{ orderId: 'local' }]);
});

test('a new login snapshot reloads from storage, not previous state', async () => {
  await mount({ messagesApp: enc({ sent: [{ orderId: 'a' }], received: [] }) });
  expect(ctx.decodedMessages.sent).toEqual([{ orderId: 'a' }]);

  // Local storage replaced (e.g. wiped for another wallet) before re-login.
  mockStore = {};
  await act(async () => {
    ctx.toggleGlobalAppDataInformation({});
  });
  expect(ctx.decodedMessages).toEqual({ received: [], sent: [] });
});
