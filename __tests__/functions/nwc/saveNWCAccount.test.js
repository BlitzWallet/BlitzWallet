// saveNWCAccount for NWC-08 (client-created) connections.
//
// Ways this can fail, each covered below:
//  - a client-created connection still gets a Blitz-generated secret stored
//  - the info event lacks the `p` / `state` tags, so the client can't find or
//    trust it, or is not published to the relays the client is listening on
//  - a normal (connection string) connection starts leaking `p`/`state` tags
//  - editing a client-created connection crashes (it has no secret) or
//    changes the authorized client key
//  - a new connection is returned (and so saved) though its info event never
//    reached the relay, or an edit is refused for the same reason

jest.mock('../../../app/constants', () => ({
  NOSTR_RELAY_URL: 'wss://relay.getalbypro.com/blitz',
  NWC_LOACAL_STORE_KEY: 'NWC_LOACAL_STORE_KEY',
  NWC_SECURE_STORE_KEY: 'NWC_SECURE_STORE_KEY',
}));
jest.mock('../../../app/functions/nwc/publishResponse', () => ({
  publishToSingleRelay: jest.fn(),
}));
jest.mock('../../../app/functions/seed', () => ({
  createAccountMnemonic: jest.fn(async () => 'mnemonic'),
}));
jest.mock('../../../app/functions/nostrCompatability', () => ({
  privateKeyFromSeedWords: jest.fn(async () =>
    require('crypto').randomBytes(32).toString('hex'),
  ),
}));
jest.mock('../../../app/functions/localStorage', () => ({
  readLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(async () => true),
}));
jest.mock('../../../app/functions/secureStore', () => ({
  retrieveData: jest.fn(),
  storeData: jest.fn(async () => true),
}));
jest.mock('../../../app/functions/nwc/sharedStorage', () => ({
  writeNativeNWCConfig: jest.fn(() => true),
}));
jest.mock('../../../app/functions/nwc/eventLedger', () => ({
  nwcEventLedger: { getSpendState: jest.fn(async () => null) },
}));

const { saveNWCAccount } = require('../../../app/functions/nwc');
const {
  publishToSingleRelay,
} = require('../../../app/functions/nwc/publishResponse');
const { verifyEvent } = require('nostr-tools');

const BLITZ_RELAY = 'wss://relay.getalbypro.com/blitz';
const CLIENT =
  'b889ff5b1513b641e2a139f661a661364979c5beee91842f8f0ef42ab558e9d4';
const STATE = '9f2c4a00112233445566778899aabbcc';
const permissions = { getBalance: true, receivePayments: true };
const budget = { option: 'Daily', amount: 1000 };

const publishedEvents = () =>
  publishToSingleRelay.mock.calls.map(([events, relay]) => ({
    event: events[0],
    relay,
  }));
const tag = (event, name) => event.tags.find(t => t[0] === name);

const relaysDown = (...down) =>
  publishToSingleRelay.mockImplementation(async (events, relay) => ({
    successful: down.includes(relay) ? 0 : 1,
  }));

beforeEach(() => {
  jest.clearAllMocks();
  relaysDown();
});

test('client-created connection: no secret, tagged info event on every relay', async () => {
  const result = await saveNWCAccount({
    accountName: 'Telegram',
    permissions,
    budgetRenewalSettings: budget,
    clientPubkey: CLIENT,
    authRequest: { state: STATE, relays: ['wss://other.example', BLITZ_RELAY] },
  });
  const [account] = Object.values(result.accounts);
  expect(account.clientPubkey).toBe(CLIENT);
  expect('secret' in account).toBe(false);
  expect(account.privateKey).toMatch(/^[0-9a-f]{64}$/);

  const published = publishedEvents();
  expect(published.map(p => p.relay).sort()).toEqual(
    [BLITZ_RELAY, 'wss://other.example'].sort(),
  );
  const { event } = published[0];
  expect(verifyEvent(event)).toBe(true);
  expect(event.kind).toBe(13194);
  expect(event.pubkey).toBe(account.publicKey);
  expect(tag(event, 'p')).toEqual(['p', CLIENT]);
  expect(tag(event, 'state')).toEqual(['state', STATE]);
  expect(tag(event, 'relay')).toEqual(['relay', BLITZ_RELAY]);
  expect(event.content.split(' ').sort()).toEqual(
    ['get_balance', 'get_info', 'make_invoice'].sort(),
  );
});

test('connection-string connection is unchanged: secret, no p/state tags', async () => {
  const result = await saveNWCAccount({
    accountName: 'Alby',
    permissions,
    budgetRenewalSettings: budget,
  });
  const [account] = Object.values(result.accounts);
  expect(account.secret).toMatch(/^[0-9a-f]{64}$/);
  const [{ event, relay }] = publishedEvents();
  expect(relay).toBe(BLITZ_RELAY);
  expect(tag(event, 'p')).toBeUndefined();
  expect(tag(event, 'state')).toBeUndefined();
});

test('editing a client-created connection keeps its client key and needs no secret', async () => {
  const created = await saveNWCAccount({
    accountName: 'Telegram',
    permissions,
    budgetRenewalSettings: budget,
    clientPubkey: CLIENT,
    authRequest: { state: STATE, relays: [BLITZ_RELAY] },
  });
  const [saved] = Object.values(created.accounts);
  publishToSingleRelay.mockClear();

  const edited = await saveNWCAccount({
    savedData: saved,
    accountName: 'Renamed',
    permissions: { getBalance: true },
    budgetRenewalSettings: budget,
    existingAccounts: created.accounts,
  });
  const account = edited.accounts[saved.publicKey];
  expect(account.accountName).toBe('Renamed');
  expect(account.clientPubkey).toBe(CLIENT);
  expect('secret' in account).toBe(false);
  // The pairing is done; edits republish a plain info event.
  const [{ event }] = publishedEvents();
  expect(tag(event, 'state')).toBeUndefined();
});

describe('info event not published', () => {
  const OTHER = 'wss://other.example';
  const THIRD = 'wss://third.example';
  const connect = relays =>
    saveNWCAccount({
      accountName: 'App',
      permissions,
      budgetRenewalSettings: budget,
      ...(relays && {
        clientPubkey: CLIENT,
        authRequest: { state: STATE, relays },
      }),
    });

  test('new connections are refused when the Blitz relay is down', async () => {
    relaysDown(BLITZ_RELAY);
    await expect(connect()).rejects.toThrow();
    publishToSingleRelay.mockClear();
    await expect(connect([OTHER])).rejects.toThrow();
    // The app must not hear of a connection that is not going to be saved.
    expect(publishedEvents().map(p => p.relay)).toEqual([BLITZ_RELAY]);
  });

  test('the app must be reachable on at least one relay it listens on', async () => {
    relaysDown(OTHER);
    await expect(connect([OTHER])).rejects.toThrow();
    await expect(connect([OTHER, THIRD])).resolves.toBeTruthy();
    await expect(connect([OTHER, BLITZ_RELAY])).resolves.toBeTruthy();
  });

  test('edits still save: limits are enforced on the device', async () => {
    const created = await connect();
    const [saved] = Object.values(created.accounts);
    relaysDown(BLITZ_RELAY);
    const edited = await saveNWCAccount({
      savedData: saved,
      accountName: 'App',
      permissions: { getBalance: true },
      budgetRenewalSettings: budget,
      existingAccounts: created.accounts,
    });
    expect(edited.accounts[saved.publicKey].permissions).toEqual({
      getBalance: true,
    });
  });
});

test('publishToSingleRelay counts what the relay accepted', async () => {
  const { publishToSingleRelay: publish } = jest.requireActual(
    '../../../app/functions/nwc/publishResponse',
  );
  const realFetch = global.fetch;
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockRejectedValueOnce(new TypeError('Network request failed'));
    // Never throws: the background handler has already done the work.
    await expect(publish([{}, {}, {}], BLITZ_RELAY)).resolves.toEqual({
      successful: 1,
      total: 3,
      failed: 2,
    });
  } finally {
    global.fetch = realFetch;
    errorLog.mockRestore();
  }
});
