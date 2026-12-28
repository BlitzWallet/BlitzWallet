/* eslint-env jest */
// A request whose payment has an unknown result must not be payable again until
// the payment itself has been looked up (CONT-F02).
let mockRow = null;
const mockDb = {
  getAllAsync: jest.fn(async () => (mockRow ? [mockRow] : [])),
  getFirstAsync: jest.fn(async () => mockRow),
  runAsync: jest.fn(async (sql, [message]) => {
    mockRow = { ...mockRow, message };
  }),
  execAsync: jest.fn(async () => {}),
};
jest.mock('../../../app/functions/database/createSelfHealingDatabase', () => ({
  createSelfHealingDatabase: () => ({
    db: mockDb,
    isOpen: () => true,
    ensureReady: async () => {},
  }),
}));
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async () => null),
  setLocalStorageItem: jest.fn(),
}));
jest.mock('../../../app/functions/rotateAddressDateChecker', () => ({
  getTwoWeeksAgoDate: () => 1000,
}));
jest.mock('../../../app/functions/handleEventEmitters', () => ({
  handleEventEmitterPost: jest.fn(),
}));
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  getBulkSparkTransactions: jest.fn(async () => new Map()),
}));
jest.mock('../../../app/functions/spark', () => ({
  checkSendIntentStatus: jest.fn(),
}));
jest.mock('i18next', () => ({ t: k => k }));
jest.mock('../../../db', () => ({}));

const { checkSendIntentStatus } = require('../../../app/functions/spark');
const {
  getCachedMessages,
  getOpenPayAttempts,
  getUnsentPaidRequests,
  markRequestPaid,
  queueSetCashedMessages,
} = require('../../../app/functions/messaging/cachedMessages');
const {
  declineContactRequest,
  isDeclining,
  payContactRequest,
  settlePayAttempt,
} = require('../../../app/functions/messaging/payContactRequest');

const request = {
  fromPubKey: 'peer',
  toPubKey: 'me',
  isReceived: true,
  timestamp: 5000,
  message: { uuid: 'r1', isRequest: true, isRedeemed: null, didSend: false },
};
const saved = () => JSON.parse(mockRow.message);
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r));
};
const open = async () => getOpenPayAttempts(await getCachedMessages());
const LOST = { didWork: false, outcome: 'unknown', error: 'lost' };

beforeEach(() => {
  jest.clearAllMocks();
  mockRow = {
    contactPubKey: 'peer',
    messageUUID: 'r1',
    timestamp: 5000,
    message: JSON.stringify(request),
  };
});

describe('payContactRequest', () => {
  it('records the attempt before any money can move', async () => {
    const send = jest.fn(async intentId => {
      expect(saved().payIntentId).toBe(intentId);
      return LOST;
    });
    expect(await payContactRequest(request, send)).toBe(LOST);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses a second payment while the first is unknown', async () => {
    await payContactRequest(request, async () => LOST);
    const send = jest.fn();
    await expect(payContactRequest(request, send)).rejects.toThrow(
      'statusUnknownMessage',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('lets only one of two payments at once through', async () => {
    const send = jest.fn(async () => LOST);
    await Promise.allSettled([
      payContactRequest(request, send),
      payContactRequest(request, send),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses a request that was already paid', async () => {
    markRequestPaid({ request, txid: 'tx', myPubKey: 'me' });
    const send = jest.fn();
    await expect(payContactRequest(request, send)).rejects.toThrow(
      'alreadyPaidInvoiceError',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('allows paying again after a definite failure', async () => {
    await payContactRequest(request, async () => ({
      didWork: false,
      outcome: 'failed',
    }));
    expect(await open()).toEqual([]);
    const send = jest.fn(async () => LOST);
    await payContactRequest(request, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the attempt cannot be saved', async () => {
    mockDb.runAsync.mockRejectedValueOnce(new Error('disk full'));
    const send = jest.fn();
    await expect(payContactRequest(request, send)).rejects.toThrow('disk full');
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the attempt when a send throws', async () => {
    const send = async () => {
      throw new Error('boom');
    };
    await expect(payContactRequest(request, send)).rejects.toThrow('boom');
    expect(await open()).toHaveLength(1);
  });

  it('is closed by the paid mark, not by a mark-seen write', async () => {
    await payContactRequest(request, async () => ({ didWork: true }));
    queueSetCashedMessages({
      newMessagesList: [
        { ...request, message: { ...request.message, wasSeen: true } },
      ],
      myPubKey: 'me',
    });
    await settle();
    expect(await open()).toHaveLength(1);
    markRequestPaid({ request, txid: 'tx', myPubKey: 'me' });
    await settle();
    expect(await open()).toEqual([]);
  });
});

describe('settlePayAttempt', () => {
  const attempt = async () => {
    await payContactRequest(request, async () => LOST);
    return (await open())[0];
  };

  it.each([
    ['spark', { id: 'pay-1', details: {} }, 'pay-1'],
    ['token', { id: 'h:0', details: { txHash: 'h' } }, 'h'],
  ])('marks a completed %s payment paid', async (_, payment, txid) => {
    const row = await attempt();
    checkSendIntentStatus.mockResolvedValueOnce({
      status: 'completed',
      payment,
    });
    expect(await settlePayAttempt(row, 'me')).toBe(true);
    await settle();
    expect(checkSendIntentStatus).toHaveBeenCalledWith({
      intentId: row.payIntentId,
    });
    expect(saved().message).toMatchObject({ isRedeemed: true, txid });
    // The contact is told by the paid-update retry.
    expect(getUnsentPaidRequests(await getCachedMessages())).toHaveLength(1);
  });

  it('gives Pay back when the payment provably never left', async () => {
    const row = await attempt();
    checkSendIntentStatus.mockResolvedValueOnce({ status: 'failed' });
    expect(await settlePayAttempt(row, 'me')).toBe(true);
    expect(await open()).toEqual([]);
    expect(saved().message.isRedeemed).toBe(null);
  });

  it.each(['unknown', 'pending'])('keeps waiting on %s', async status => {
    const row = await attempt();
    checkSendIntentStatus.mockResolvedValueOnce({ status, payment: {} });
    expect(await settlePayAttempt(row, 'me')).toBe(false);
    expect(await open()).toHaveLength(1);
  });

  it('does not judge a payment this app is still sending', async () => {
    let finish;
    const paying = payContactRequest(
      request,
      () => new Promise(r => (finish = r)),
    );
    await settle();
    const [row] = await open();
    expect(await settlePayAttempt(row, 'me')).toBe(false);
    expect(checkSendIntentStatus).not.toHaveBeenCalled();
    finish(LOST);
    await paying;
  });

  it('does not reopen a newer attempt', async () => {
    const old = await attempt();
    checkSendIntentStatus.mockResolvedValue({ status: 'failed' });
    await settlePayAttempt(old, 'me');
    const newer = await attempt();
    await settlePayAttempt(old, 'me');
    expect((await open())[0].payIntentId).toBe(newer.payIntentId);
  });
});

// Decline and Pay must never both go through (CONT-F08).
describe('declineContactRequest', () => {
  const slowDecline = () => {
    let finish;
    const done = declineContactRequest(
      request,
      () => new Promise(r => (finish = r)),
    );
    return { done, finish: value => finish(value) };
  };

  it('pays nothing while the decline is on its way', async () => {
    const decline = slowDecline();
    const send = jest.fn();
    await expect(payContactRequest(request, send)).rejects.toThrow(
      'requestDeclined',
    );
    expect(send).not.toHaveBeenCalled();
    decline.finish(true);
    await decline.done;
  });

  it('shows declined, and pays nothing, before the server copy', async () => {
    expect(await declineContactRequest(request, async () => true)).toBe(true);
    expect(saved().message.isRedeemed).toBe(false);
    expect(isDeclining('r1')).toBe(false);
    const send = jest.fn();
    await expect(payContactRequest(request, send)).rejects.toThrow(
      'requestDeclined',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['is refused', async () => false],
    [
      'throws',
      async () => {
        throw new Error('offline');
      },
    ],
  ])('gives Pay back when the decline %s', async (_, decline) => {
    await declineContactRequest(request, decline).catch(() => {});
    expect(saved().message.isRedeemed).toBe(null);
    const send = jest.fn(async () => LOST);
    await payContactRequest(request, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  // A decline that timed out here can still reach the server, after I paid.
  it('keeps a paid request paid when a lost decline lands late', async () => {
    markRequestPaid({ request, txid: 'tx', myPubKey: 'me' });
    queueSetCashedMessages({
      newMessagesList: [
        {
          fromPubKey: 'me',
          toPubKey: 'peer',
          timestamp: 6000,
          message: { uuid: 'r1', isRedeemed: false },
        },
      ],
      myPubKey: 'me',
    });
    await settle();
    expect(saved().message).toMatchObject({ isRedeemed: true, txid: 'tx' });
    // The contact still has to be told it was paid.
    expect(getUnsentPaidRequests(await getCachedMessages())).toHaveLength(1);
  });
});
