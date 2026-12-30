/* eslint-env jest */
// A finished request is worthless until its response reaches the client. Ways
// delivery can fail, each covered below:
//  1. The payment_sent notifications go out first, so the pay_invoice response
//     waits for (or is lost behind) two extra HTTP requests.
//  2. A send that already completed still waits a second to be "polled".
//  3. The publish fails, the event is marked done anyway, and the response is
//     gone for good.
//  4. Redelivering that response runs the request again: a second invoice or a
//     second payment.
//  5. The process dies between finishing the work and publishing.
//  6. The stored copy leaks the connection's private key.

jest.mock('expo-sqlite', () => {
  const { DatabaseSync: DB } = require('node:sqlite');
  const connections = new Map();
  return {
    __esModule: true,
    __connections: connections,
    openDatabaseAsync: jest.fn(async name => {
      if (!connections.has(name)) connections.set(name, new DB(':memory:'));
      const sqlite = connections.get(name);
      return {
        execAsync: async sql => sqlite.exec(sql),
        runAsync: async (sql, params = []) => {
          const r = sqlite.prepare(sql).run(...params);
          return { changes: r.changes, lastInsertRowId: r.lastInsertRowid };
        },
        getAllAsync: async (sql, params = []) =>
          sqlite.prepare(sql).all(...params),
        getFirstAsync: async (sql, params = []) =>
          sqlite.prepare(sql).get(...params) ?? null,
      };
    }),
  };
});
jest.mock('../../../app/functions/nwc', () => ({
  getNWCData: jest.fn(),
  getSupportedMethods: jest.fn(() => []),
  getSupportedNotifications: jest.fn(() => []),
  isWithinNWCBalanceTimeFrame: jest.fn(() => true),
  splitAndStoreNWCData: jest.fn(async () => {}),
}));
jest.mock('../../../app/functions/nwc/publishResponse', () => ({
  publishToSingleRelay: jest.fn(async () => {}),
}));
jest.mock('../../../app/functions/notifications', () => ({
  pushInstantNotification: jest.fn(),
}));
jest.mock('i18next', () => ({
  language: 'en',
  t: key => key,
  changeLanguage: jest.fn(async () => {}),
}));
jest.mock('../../../app/constants', () => ({
  NOSTR_RELAY_URL: 'wss://relay.example.com',
}));
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async () => '"en"'),
}));
const HASH = 'ab'.repeat(32);
jest.mock('../../../app/functions/decodeBolt11', () => ({
  __esModule: true,
  default: {
    decode: jest.fn(() => ({
      millisatoshis: '5000',
      tags: [{ tagName: 'payment_hash', data: 'ab'.repeat(32) }],
    })),
  },
}));
const mockWallet = {
  initializeNWCWallet: jest.fn(),
  getNWCSparkLightningPaymentFeeEstimate: jest.fn(),
  sendNWCSparkLightningPayment: jest.fn(),
  NWCSparkLightningPaymentStatus: jest.fn(),
  getNWCSparkTransactions: jest.fn(),
  receiveNWCSparkLightningPayment: jest.fn(),
  getNWCSendOutcome: jest.fn(),
};
jest.mock('../../../app/functions/nwc/wallet', () => ({
  __esModule: true,
  nwcWallet: null,
  initializeNWCWallet: (...a) => mockWallet.initializeNWCWallet(...a),
  getNWCSparkLightningPaymentFeeEstimate: (...a) =>
    mockWallet.getNWCSparkLightningPaymentFeeEstimate(...a),
  sendNWCSparkLightningPayment: (...a) =>
    mockWallet.sendNWCSparkLightningPayment(...a),
  NWCSparkLightningPaymentStatus: (...a) =>
    mockWallet.NWCSparkLightningPaymentStatus(...a),
  getNWCSparkTransactions: (...a) => mockWallet.getNWCSparkTransactions(...a),
  getNWCSendOutcome: (...a) => mockWallet.getNWCSendOutcome(...a),
  receiveNWCSparkLightningPayment: (...a) =>
    mockWallet.receiveNWCSparkLightningPayment(...a),
}));
jest.mock('../../../app/functions/spark', () => ({
  getSparkPaymentStatus: jest.fn(status =>
    status === 'SUCCEEDED' || status === 'completed'
      ? 'completed'
      : status === 'FAILED'
      ? 'failed'
      : 'pending',
  ),
}));

const { nwcEventLedger } = require('../../../app/functions/nwc/eventLedger');
const NWCInvoiceManager =
  require('../../../app/functions/nwc/cachedNWCTxs').default;
const {
  default: handleNWCBackgroundEvent,
  drainNativeNWCHandoffs,
} = require('../../../app/functions/nwc/backgroundNofifications');
const { getNWCData } = require('../../../app/functions/nwc');
const {
  publishToSingleRelay,
} = require('../../../app/functions/nwc/publishResponse');
const { finalizeEvent, getPublicKey, nip44 } = require('nostr-tools');

const accountPrivateKey = '02'.repeat(32);
const servicePubkey = getPublicKey(accountPrivateKey);
const clientSecret = '03'.repeat(32);
const clientPubkey = getPublicKey(clientSecret);
const ledgerDb = () =>
  require('expo-sqlite').__connections.get('nwc_event_ledger.db');
const status = id =>
  ledgerDb()
    .prepare('SELECT status FROM handled_events WHERE event_id = ?')
    .get(id)?.status;

const request = (method, params) => {
  const signed = finalizeEvent(
    {
      kind: 23194,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', servicePubkey]],
      content: nip44.encrypt(
        JSON.stringify({ method, params }),
        nip44.getConversationKey(
          Buffer.from(clientSecret, 'hex'),
          servicePubkey,
        ),
      ),
    },
    Buffer.from(clientSecret, 'hex'),
  );
  return { ...signed, pubkey: servicePubkey, clientPubKey: signed.pubkey };
};
const deliver = event =>
  handleNWCBackgroundEvent({
    data: { body: JSON.stringify({ events: [event] }) },
  });
const publishedKinds = () =>
  publishToSingleRelay.mock.calls.flatMap(([events]) =>
    events.map(e => e.kind),
  );
const ok = { successful: 1, total: 1, failed: 0 };
const lost = { successful: 0, total: 1, failed: 1 };

beforeEach(async () => {
  await nwcEventLedger.resetDatabase();
  await NWCInvoiceManager.resetDatabase();
  jest.clearAllMocks();
  publishToSingleRelay.mockReset().mockResolvedValue(ok);
  getNWCData.mockResolvedValue({
    accounts: {
      [servicePubkey]: {
        permissions: { sendPayments: true, receivePayments: true },
        privateKey: accountPrivateKey,
        publicKey: servicePubkey,
        clientPubkey,
        totalSent: 0,
        lastRotated: Date.now(),
        budgetRenewalSettings: { option: 'daily', amount: 100 },
      },
    },
  });
  mockWallet.initializeNWCWallet.mockResolvedValue({ isConnected: true });
  mockWallet.getNWCSparkLightningPaymentFeeEstimate.mockResolvedValue({
    didWork: true,
    response: 0,
  });
  mockWallet.sendNWCSparkLightningPayment.mockResolvedValue({
    didWork: true,
    paymentResponse: {
      id: 'send-1',
      status: 'completed',
      paymentPreimage: 'preimage',
      fee: { originalValue: 0 },
    },
  });
  mockWallet.receiveNWCSparkLightningPayment.mockResolvedValue({
    didWork: true,
    response: {
      id: HASH,
      invoice: {
        encodedInvoice: 'lnbc-made',
        paymentHash: HASH,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
    },
  });
});

test('the pay_invoice response goes out before payment_sent (1)', async () => {
  await deliver(request('pay_invoice', { invoice: 'lnbc-js' }));
  expect(publishedKinds()).toEqual([23195, 23196, 23197]);
});

test('a failing payment_sent does not undo a delivered response (1)', async () => {
  publishToSingleRelay.mockResolvedValueOnce(ok).mockRejectedValue(new Error());
  const event = request('pay_invoice', { invoice: 'lnbc-js' });
  await deliver(event);
  expect(status(event.id)).toBe('done');
});

test('a send that already completed is answered without polling (2)', async () => {
  await deliver(request('pay_invoice', { invoice: 'lnbc-js' }));
  expect(mockWallet.NWCSparkLightningPaymentStatus).not.toHaveBeenCalled();
});

test.each([
  ['make_invoice', { amount: 5000 }, 'receiveNWCSparkLightningPayment'],
  ['pay_invoice', { invoice: 'lnbc-js' }, 'sendNWCSparkLightningPayment'],
])(
  'an undelivered %s response is republished, not redone (3, 4)',
  async (method, params, sideEffect) => {
    publishToSingleRelay.mockResolvedValueOnce(lost);
    const event = request(method, params);
    await deliver(event);
    const [[undelivered]] = publishToSingleRelay.mock.calls[0];
    expect(status(event.id)).toBe('handoff');

    publishToSingleRelay.mockClear();
    await drainNativeNWCHandoffs();

    expect(publishToSingleRelay.mock.calls[0][0]).toEqual([
      JSON.parse(JSON.stringify(undelivered)),
    ]);
    expect(mockWallet[sideEffect]).toHaveBeenCalledTimes(1);
    expect(status(event.id)).toBe('done');
  },
);

test('a response saved before a crash is republished after the lease (5, 6)', async () => {
  let release;
  publishToSingleRelay.mockImplementationOnce(
    () => new Promise(resolve => (release = resolve)),
  );
  const event = request('make_invoice', { amount: 5000 });
  const run = deliver(event);
  while (!release) await new Promise(r => setImmediate(r));
  // What a killed process leaves behind.
  const row = ledgerDb()
    .prepare('SELECT payload FROM nwc_handoff WHERE event_id = ?')
    .get(event.id);
  expect(JSON.parse(row.payload).response.tags).toContainEqual(['e', event.id]);
  expect(row.payload).not.toContain(accountPrivateKey);
  release(ok);
  await run;
  ledgerDb()
    .prepare(
      "UPDATE handled_events SET status = 'processing', processed_at = ? WHERE event_id = ?",
    )
    .run(Date.now() - 61000, event.id);

  await drainNativeNWCHandoffs();

  expect(publishToSingleRelay).toHaveBeenCalledTimes(2);
  expect(mockWallet.receiveNWCSparkLightningPayment).toHaveBeenCalledTimes(1);
  expect(status(event.id)).toBe('done');
});

// Every zap is a new invoice, so nobody retries the one whose outcome was
// unclear. If its share of the budget is not given back, payments work until the
// budget has leaked away, then all fail until the connection is made again.
describe('budget held by payments with no clear outcome', () => {
  const bolt11 = require('../../../app/functions/decodeBolt11').default;
  const spent = () =>
    ledgerDb().prepare('SELECT budget_sent_msat FROM nwc_ledger_state').get()
      .budget_sent_msat;
  const hashOf = n => String(n).padStart(2, '0').repeat(32);
  const zap = async n => {
    bolt11.decode.mockReturnValueOnce({
      millisatoshis: '60000',
      tags: [{ tagName: 'payment_hash', data: hashOf(n) }],
    });
    publishToSingleRelay.mockClear();
    await deliver(request('pay_invoice', { invoice: `lnbc-${n}` }));
    const [[response]] = publishToSingleRelay.mock.calls[0];
    return JSON.parse(
      nip44.decrypt(
        response.content,
        nip44.getConversationKey(
          Buffer.from(clientSecret, 'hex'),
          servicePubkey,
        ),
      ),
    );
  };
  // An unclear 60 sat payment out of a 100 sat budget, `ageMs` ago.
  const unclearZap = async ageMs => {
    mockWallet.sendNWCSparkLightningPayment.mockResolvedValueOnce({
      didWork: false,
      outcome: 'unknown',
    });
    expect((await zap(1)).error.message).toBe('Payment status unknown');
    expect(spent()).toBe(60000);
    ledgerDb()
      .prepare('UPDATE nwc_budget_holds SET created_at = created_at - ?')
      .run(ageMs);
  };
  const HOUR = 60 * 60 * 1000;

  test.each(['failed', 'none'])(
    'a payment the operators call %s gives its budget back',
    async outcome => {
      await unclearZap(HOUR);
      mockWallet.getNWCSendOutcome.mockResolvedValue({ outcome });
      expect((await zap(2)).result.preimage).toBe('preimage');
      expect(spent()).toBe(60000);
    },
  );

  test.each([
    ['completed', HOUR],
    ['pending', HOUR],
    ['none', 3 * 60 * 1000], // may still be on its way to the operators
  ])('one they call %s keeps it', async (outcome, age) => {
    await unclearZap(age);
    mockWallet.getNWCSendOutcome.mockResolvedValue({ outcome });
    expect((await zap(2)).error.code).toBe('QUOTA_EXCEEDED');
    expect(spent()).toBe(60000);
  });

  test('it keeps it while the operators cannot be asked', async () => {
    await unclearZap(HOUR);
    mockWallet.getNWCSendOutcome.mockRejectedValue(new Error('offline'));
    expect((await zap(2)).error.code).toBe('QUOTA_EXCEEDED');
  });

  test('a payment that may still be running is not looked at', async () => {
    await unclearZap(0);
    expect((await zap(2)).error.code).toBe('QUOTA_EXCEEDED');
    expect(mockWallet.getNWCSendOutcome).not.toHaveBeenCalled();
  });

  test('a retry after lookup_invoice found it failed is counted once', async () => {
    const data = await getNWCData();
    data.accounts[servicePubkey].permissions.lookupInvoice = true;
    data.accounts[servicePubkey].budgetRenewalSettings.amount = 200;
    await unclearZap(0);
    mockWallet.getNWCSparkTransactions.mockResolvedValue({
      transfers: [
        {
          status: 'FAILED',
          userRequest: {
            typename: 'LightningSendRequest',
            encodedInvoice: 'lnbc-1',
          },
        },
      ],
    });
    await deliver(request('lookup_invoice', { payment_hash: hashOf(1) }));
    expect((await zap(1)).result.preimage).toBe('preimage');
    expect(spent()).toBe(60000);
  });

  test('settling twice gives the budget back once', async () => {
    await unclearZap(HOUR);
    await Promise.all([
      nwcEventLedger.settleBudget(hashOf(1), 0),
      nwcEventLedger.settleBudget(hashOf(1), 0),
    ]);
    expect(spent()).toBe(0);
    await nwcEventLedger.adjustSpend(servicePubkey, 0, 0);
    await nwcEventLedger.settleBudget(hashOf(1), 0);
    expect(spent()).toBe(0);
  });
});

describe('publishToSingleRelay', () => {
  const { publishToSingleRelay: publish } = jest.requireActual(
    '../../../app/functions/nwc/publishResponse',
  );
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
  });

  test('retries once after a transient failure', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    expect((await publish([{}], 'wss://r')).successful).toBe(1);
  });

  test('a hung gateway cannot hold the request forever', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (url, { signal } = {}) =>
        new Promise((resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    );
    let result;
    publish([{}], 'wss://r').then(r => (result = r));
    await jest.advanceTimersByTimeAsync(20000);
    expect(result).toEqual({ successful: 0, total: 1, failed: 1 });
  });
});
