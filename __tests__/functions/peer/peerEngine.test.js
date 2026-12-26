import { getSnapshot } from '../../../app/functions/accumulationAddresses/addressStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as engine from '../../../app/functions/peer/peerEngine';

// A small world: a chain with real nonce semantics, a Peer escrow, Flashnet and
// the Spark wallet. Scenarios break one of them and restart the app.
const mockWorld = {};
const resetWorld = () =>
  Object.assign(mockWorld, {
    balance: 0n,
    allowance: 0n,
    used: new Map(), // nonceKey -> outcome
    submitted: [], // every operation handed to the bundler
    orders: new Map(),
    nextDeposit: 1,
    sparkSends: [],
    sendResult: 'ok',
    intent: { status: 'unknown' },
    funding: { status: 'pending' },
    returnAddress: true,
    returnMinimum: '100',
    returnRequests: [],
    submitError: null, // thrown before landing
    responseLost: false, // lands, but the submitter gets an error
    dropped: null, // kind that is accepted but never lands
    revert: false,
    saleError: null,
    buy: null,
  });

const mockFee = 1_000n;
const mockLand = (key, call) => {
  if (mockWorld.used.has(key)) return; // one nonce, one execution
  if (mockWorld.revert) {
    mockWorld.used.set(key, { status: 'reverted' });
    return;
  }
  mockWorld.balance -= mockFee;
  const outcome = { status: 'success', logs: [] };
  if (call.kind === 'approve') mockWorld.allowance = call.amount;
  if (call.kind === 'createDeposit') {
    if (mockWorld.balance < call.amount || mockWorld.allowance < call.amount) {
      mockWorld.used.set(key, { status: 'reverted' });
      return;
    }
    mockWorld.balance -= call.amount;
    mockWorld.allowance -= call.amount;
    const depositId = `0xescrow_${mockWorld.nextDeposit++}`;
    outcome.logs = [{ depositId }];
    mockWorld.orders.set(depositId, {
      depositId,
      state: 'awaiting-buyer',
      nextActions: ['wait', 'withdraw'],
      withdrawn: false,
      totalAmount: String(call.amount),
      filledAmount: '0',
      pendingAmount: '0',
      returnedAmount: '0',
      payouts: [{ platform: 'venmo', currency: 'USD' }],
    });
  }
  if (call.kind === 'withdrawDeposit') {
    const o = mockWorld.orders.get(call.depositId);
    const free =
      BigInt(o.totalAmount) -
      BigInt(o.filledAmount) -
      BigInt(o.pendingAmount) -
      BigInt(o.returnedAmount);
    mockWorld.balance += free;
    o.returnedAmount = String(BigInt(o.returnedAmount) + free);
    if (o.pendingAmount === '0')
      Object.assign(o, { withdrawn: true, state: 'returned', nextActions: [] });
  }
  if (call.kind === 'sweep') mockWorld.balance -= call.amount;
  mockWorld.used.set(key, outcome);
};

const mockCode = code => Object.assign(new Error(code), { code });

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove() {} }),
  },
}));
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: () => {},
}));
let mockEnabled = true;
jest.mock('../../../app/functions/peer/constants', () =>
  // Not an object spread: that would read the flag once, at load.
  Object.defineProperty(
    { ...jest.requireActual('../../../app/functions/peer/constants') },
    'PAYMENT_APPS_ENABLED',
    { get: () => mockEnabled },
  ),
);
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: async (method, data) => {
    if (method !== 'getStandingDepositAddress' || !mockWorld.returnAddress)
      return false;
    mockWorld.returnRequests.push(data);
    return {
      standingAddressId: 'st1',
      depositAddress: `0x${'ab'.repeat(20)}`,
      enabled: true,
      effectiveMinimum: { usdCents: mockWorld.returnMinimum },
    };
  },
}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  deriveSparkIdentityKey: async () => ({ publicKey: 'pk' }),
  deriveSparkAddress: async () => ({ address: 'spark1main' }),
}));
jest.mock('../../../app/functions/spark/paymentMapper', () => ({
  sparkIdFor: p => p.id,
}));
jest.mock('../../../app/functions/spark', () => ({
  checkSendIntentStatus: async () => mockWorld.intent,
}));
jest.mock('../../../app/functions/peer/baseAccount', () => ({
  getBaseAddress: async () => '0xMe',
  withBaseSigner: async (_, task) => task({ address: '0xMe' }),
}));
jest.mock('../../../app/functions/peer/baseClient', () => ({
  baseError: (code, message) =>
    Object.assign(new Error(message || code), { code }),
  stepNonceKey: (id, step, attempt) => `${id}:${step}:${attempt}`,
  getUsdcBalance: async () => mockWorld.balance,
  previewFee: async () => 1_000n,
  getUsdcAllowance: async () => mockWorld.allowance,
  usdcTransferCall: (to, amount) => ({
    kind: to === '0xMe' ? 'noop' : 'sweep',
    amount,
  }),
  submitStep: async (signer, getCalls, key, onSigned) => {
    const [call] = getCalls(mockFee);
    await onSigned({ userOpHash: `h${key}`, startBlock: '1', maxFee: '1000' });
    if (mockWorld.submitError) throw mockCode(mockWorld.submitError);
    mockWorld.submitted.push({ key, kind: call.kind || call.data.kind });
    if (mockWorld.dropped !== (call.kind || call.data.kind))
      mockLand(key, call.data || call);
    if (mockWorld.responseLost) throw mockCode('BUNDLER_UNAVAILABLE');
  },
  getStepOutcome: async ({ nonceKey }) => {
    const o = mockWorld.used.get(nonceKey);
    return o
      ? { transactionHash: '0xt', logs: [], feeMicros: 1000n, ...o }
      : { status: 'absent' };
  },
}));
jest.mock('../../../app/functions/peer/funding', () => ({
  quoteFunding: async ({ need }) => ({ need }),
  sendFunding: async ({ funding }) => {
    mockWorld.sparkSends.push(funding.intentId);
    if (mockWorld.sendResult === 'failed')
      return { didWork: false, outcome: 'failed', error: 'no' };
    if (mockWorld.sendResult === 'unknown')
      return { didWork: false, outcome: 'unknown' };
    return { didWork: true, payment: { id: 'sparkTx' } };
  },
  writeFundingRow: jest.fn(async () => {}),
  submitFundingOrder: async () => ({}),
  getFundingStatus: async () => mockWorld.funding,
}));
jest.mock('../../../app/functions/peer/peerClient', () => ({
  getMinimumMicros: () => 1_000_000n,
  saleAmountFor: (amount, bps) =>
    (amount * 10_000n) / (10_000n - BigInt(bps || 0)),
  prepareSale: jest.fn(async ({ amount }) => {
    if (mockWorld.saleError) throw mockWorld.saleError;
    return ['approve', 'createDeposit'].map(kind => ({
      kind,
      call: { kind, amount, to: '0xescrow' },
    }));
  }),
  prepareWithdrawal: async depositId => {
    const o = mockWorld.orders.get(depositId);
    if (!o.nextActions.includes('withdraw'))
      throw mockCode('ACTIVE_INTENT_BLOCKS_WITHDRAWAL');
    return [
      {
        kind: 'withdrawDeposit',
        call: { to: '0xescrow', data: { kind: 'withdrawDeposit', depositId } },
      },
    ];
  },
  resolveDeposit: ({ logs }) => {
    if (!logs[0]) throw mockCode('DEPOSIT_RESOLUTION_FAILED');
    return logs[0].depositId;
  },
  getOrder: async id => {
    const o = mockWorld.orders.get(id);
    if (!o || o.hidden) throw mockCode('ORDER_NOT_FOUND');
    return { ...o };
  },
  listOrders: async () =>
    [...mockWorld.orders.values()].filter(o => !o.withdrawn),
}));
jest.mock('../../../app/functions/peer/peerPay', () => ({
  getBuyOrder: async () => mockWorld.buy,
}));

const KEYS = { mnemonic: 'm', contactsPrivateKey: 'k', publicKey: 'p' };
const AMOUNT = 25_000_000n;

const start = () => engine.startPeerEngine(KEYS);
const restart = async () => {
  engine.stopPeerEngine();
  await start();
  await engine.requestPass();
};
const settle = async (ms = 0) => {
  jest.setSystemTime(Date.now() + ms);
  await engine.requestPass();
  await engine.requestPass();
};
const pay = over =>
  engine.startPayment({
    kind: 'send',
    platform: 'venmo',
    currency: 'USD',
    payee: 'maria-lopez',
    label: '@maria-lopez',
    title: 'Venmo · @maria-lopez',
    amount: AMOUNT,
    payAmount: AMOUNT,
    gasBudget: 100_000n,
    premiumBps: 0,
    quote: {
      quoteId: 'q',
      depositAddress: 'spark1d',
      amountIn: '25500000',
      method: 'USD',
      expiresAt: Date.now() + 60_000,
    },
    walletMnemonic: 'm',
    accountId: 'a',
    sparkAddress: 's',
    ...over,
  });
const fund = (amount = 25_150_000n) => {
  mockWorld.balance += amount;
  mockWorld.funding = { status: 'completed', txHash: '0xf' };
};
const deposits = () =>
  mockWorld.submitted.filter(s => s.kind === 'createDeposit').length;
const op = id => engine.getOperation(id);

beforeEach(async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  resetWorld();
  await AsyncStorage.clear();
  await start();
});
afterEach(() => engine.stopPeerEngine());

const goLive = async over => {
  const id = await pay(over);
  fund();
  await settle();
  await settle();
  await settle();
  expect(op(id).phase).toBe('live');
  return id;
};

it('runs a send from Spark to a delivered payout', async () => {
  const id = await goLive();
  expect(op(id).depositId).toBe('0xescrow_1');
  expect(op(id).steps.createDeposit.fee).toBe('1000');
  const order = mockWorld.orders.get('0xescrow_1');
  Object.assign(order, {
    state: 'delivered',
    filledAmount: order.totalAmount,
    nextActions: [],
  });
  await settle();
  expect(op(id).phase).toBe('delivered');
  expect(deposits()).toBe(1);
  expect(mockWorld.sparkSends).toHaveLength(1);
});

it('sells and funds enough to cover the speed fee', async () => {
  const { quote, gasBudget, amount } = await engine.quotePayment({
    amount: 99_000_000n,
    kind: 'send',
    premiumBps: 100,
  });
  expect(amount).toBe(100_000_000n);
  expect(quote.need).toBe(amount + gasBudget);
  const { prepareSale } = require('../../../app/functions/peer/peerClient');
  expect(prepareSale).toHaveBeenLastCalledWith(
    expect.objectContaining({ amount, premiumBps: 100 }),
  );
  const id = await pay({ amount, payAmount: 99_000_000n, premiumBps: 100 });
  expect(op(id)).toMatchObject({ amount: '100000000', payAmount: '99000000' });
});

it('refuses a sale too small to find a buyer', async () => {
  const quote = amount =>
    engine.quotePayment({ amount, kind: 'send', premiumBps: 100 });
  await expect(quote(9_999_999n)).rejects.toMatchObject({
    code: 'AMOUNT_TOO_SMALL',
  });
  await expect(quote(10_000_000n)).resolves.toBeTruthy();
});

it('offers a payment to several buyers only when the user split it', async () => {
  const { prepareSale } = require('../../../app/functions/peer/peerClient');
  for (const [kind, split, singleBuyer] of [
    ['send', false, true],
    ['send', true, false],
    ['cashout', false, false],
  ]) {
    await engine.quotePayment({ amount: AMOUNT, kind, split });
    expect(prepareSale.mock.lastCall[0].singleBuyer).toBe(singleBuyer);
  }
  await goLive({ split: true });
  expect(prepareSale.mock.lastCall[0].singleBuyer).toBe(false);
});

it('switched off: starts nothing new but finishes what is running', async () => {
  const id = await pay();
  mockEnabled = false;
  try {
    await expect(pay()).rejects.toMatchObject({ code: 'NOT_READY' });
    await expect(
      engine.quotePayment({ amount: AMOUNT, kind: 'send' }),
    ).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(mockWorld.sparkSends).toHaveLength(1);
    fund();
    await settle();
    await settle();
    await settle();
    expect(op(id).phase).toBe('live');
    expect(deposits()).toBe(1);
  } finally {
    mockEnabled = true;
  }
});

describe('funding', () => {
  it('leaves no record when the send provably failed', async () => {
    mockWorld.sendResult = 'failed';
    await expect(pay()).rejects.toMatchObject({ code: 'NOT_SENT' });
    await restart();
    expect(engine.getOperation).toBeDefined();
    expect(mockWorld.sparkSends).toHaveLength(1);
    expect(await AsyncStorage.getItem('PEER_OPERATIONS_p')).not.toMatch(
      /maria/,
    );
  });

  it('sends nothing when the payment cannot be saved', async () => {
    const real = AsyncStorage.setItem;
    AsyncStorage.setItem = jest.fn(async () => {
      throw new Error('disk full');
    });
    await expect(pay()).rejects.toThrow();
    AsyncStorage.setItem = real;
    expect(mockWorld.sparkSends).toHaveLength(0);
  });

  it('refuses an expired quote', async () => {
    await expect(
      pay({ quote: { expiresAt: Date.now() - 1 } }),
    ).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
    expect(mockWorld.sparkSends).toHaveLength(0);
  });

  it('adopts an unknown send after a restart, never sending again', async () => {
    mockWorld.sendResult = 'unknown';
    const id = await pay();
    await restart();
    expect(op(id).phase).toBe('funding');
    mockWorld.intent = { status: 'completed', payment: { id: 'late' } };
    await settle();
    expect(op(id).funding.sparkTxId).toBe('late');
    expect(mockWorld.sparkSends).toHaveLength(1);
  });

  it('ends when the intent never left the wallet', async () => {
    mockWorld.sendResult = 'unknown';
    const id = await pay();
    mockWorld.intent = { status: 'failed' };
    await settle();
    expect(op(id)).toMatchObject({ phase: 'failed', reason: 'NOT_SENT' });
  });

  it('reports a returned conversion and deposits nothing', async () => {
    const id = await pay();
    mockWorld.funding = { status: 'refunded' };
    await settle();
    expect(op(id)).toMatchObject({
      phase: 'failed',
      reason: 'FUNDING_RETURNED',
    });
    expect(deposits()).toBe(0);
  });

  it('keeps waiting through a Flashnet outage', async () => {
    const id = await pay();
    mockWorld.funding = false;
    await settle(60_000);
    expect(op(id).phase).toBe('funding');
    expect(op(id).error.code).toBe('FLASHNET_UNAVAILABLE');
    fund();
    await settle(600_000);
    expect(op(id).phase).not.toBe('funding');
  });

  it('waits for the balance even when Flashnet says completed', async () => {
    const id = await pay();
    mockWorld.funding = { status: 'completed' };
    await settle();
    expect(op(id).phase).toBe('depositing');
    expect(mockWorld.submitted).toHaveLength(0);
    await settle(16 * 60_000);
    expect(op(id).blocked).toBe('INSUFFICIENT_USDC');
  });
});

describe('deposit', () => {
  it('survives a restart after every single pass without a second deposit', async () => {
    const id = await pay();
    fund();
    for (let i = 0; i < 6; i++) await restart();
    expect(op(id).phase).toBe('live');
    expect(deposits()).toBe(1);
  });

  it('finds an operation that landed although the response was lost', async () => {
    mockWorld.responseLost = true;
    const id = await pay();
    fund();
    for (let i = 0; i < 6; i++) await settle(600_000);
    expect(op(id).phase).toBe('live');
    expect(deposits()).toBe(1);
  });

  it('re-signs a dropped operation under the same nonce', async () => {
    mockWorld.dropped = 'createDeposit';
    const id = await pay();
    fund();
    await settle();
    await settle();
    expect(deposits()).toBe(1);
    await settle(30_000);
    expect(deposits()).toBe(1); // still waiting
    mockWorld.dropped = null;
    await settle(180_000);
    await settle(180_000);
    const keys = mockWorld.submitted
      .filter(s => s.kind === 'createDeposit')
      .map(s => s.key);
    expect(keys.length).toBeGreaterThan(1);
    expect(new Set(keys).size).toBe(1);
    expect(mockWorld.orders.size).toBe(1);
    expect(op(id).phase).toBe('live');
  });

  it('retries a bundler outage', async () => {
    mockWorld.submitError = 'BUNDLER_UNAVAILABLE';
    const id = await pay();
    fund();
    await settle();
    expect(op(id).blocked).toBeFalsy();
    mockWorld.submitError = null;
    for (let i = 0; i < 5; i++) await settle(600_000);
    expect(op(id).phase).toBe('live');
  });

  it('stops after a revert until the user retries', async () => {
    const id = await pay();
    fund();
    mockWorld.revert = true;
    await settle();
    await settle(600_000);
    const tries = mockWorld.submitted.length;
    expect(op(id).blocked).toBe('STEP_REVERTED');
    await settle(600_000);
    expect(mockWorld.submitted).toHaveLength(tries);
    mockWorld.revert = false;
    await engine.retry(id);
    await settle(600_000);
    await settle(600_000);
    await settle(600_000);
    expect(op(id).phase).toBe('live');
    expect(mockWorld.orders.size).toBe(1);
  });

  it('gives the money back when the payee cannot be paid', async () => {
    const id = await pay();
    fund();
    mockWorld.saleError = Object.assign(mockCode('PAYEE_NOT_FOUND'), {
      retryable: false,
    });
    await settle();
    expect(op(id).blocked).toBe('PAYEE_NOT_FOUND');
    await engine.takeBack(id);
    await settle();
    await settle();
    expect(op(id).phase).toBe('returned');
    expect(deposits()).toBe(0);
    expect(mockWorld.balance).toBe(0n);
  });

  it('spends the nonce before giving back money behind a lost deposit', async () => {
    mockWorld.dropped = 'createDeposit';
    const id = await pay();
    fund();
    await settle();
    await settle();
    expect(op(id).steps.createDeposit.status).toBe('submitted');
    await engine.takeBack(id);
    mockWorld.dropped = null;
    for (let i = 0; i < 5; i++) await settle(180_000);
    expect(op(id).phase).toBe('returned');
    // The original copy arriving now finds its nonce used.
    mockLand(`${id}:createDeposit:0`, {
      kind: 'createDeposit',
      amount: AMOUNT,
    });
    expect(mockWorld.orders.size).toBe(0);
  });

  it('withdraws when the lost deposit lands before the cancellation', async () => {
    mockWorld.dropped = 'createDeposit';
    const id = await pay();
    fund();
    await settle();
    await settle();
    await engine.takeBack(id);
    mockLand(`${id}:createDeposit:0`, {
      kind: 'createDeposit',
      amount: AMOUNT,
    });
    mockWorld.dropped = null;
    for (let i = 0; i < 6; i++) await settle(180_000);
    expect(op(id).phase).toBe('returned');
    expect(mockWorld.orders.get('0xescrow_1').withdrawn).toBe(true);
  });

  it('runs two payments one after the other from the shared balance', async () => {
    const a = await pay();
    const b = await pay();
    fund(50_300_000n);
    for (let i = 0; i < 8; i++) await settle();
    expect(op(a).phase).toBe('live');
    expect(op(b).phase).toBe('live');
    expect(mockWorld.orders.size).toBe(2);
  });
});

describe('order', () => {
  it('treats ORDER_NOT_FOUND as lag and never deposits again', async () => {
    const id = await pay();
    fund();
    const real = Map.prototype.set.bind(mockWorld.orders);
    mockWorld.orders.set = (k, v) => real(k, { ...v, hidden: true });
    for (let i = 0; i < 6; i++) await settle(120_000);
    expect(op(id)).toMatchObject({ phase: 'live', order: null });
    expect(op(id).blocked).toBeFalsy();
    expect(deposits()).toBe(1);
    mockWorld.orders.get('0xescrow_1').hidden = false;
    await settle(120_000);
    expect(op(id).order.state).toBe('awaiting-buyer');
  });

  it('keeps tracking a state it does not know', async () => {
    const id = await goLive();
    mockWorld.orders.get('0xescrow_1').state = 'under-review';
    await settle();
    expect(op(id)).toMatchObject({ phase: 'live' });
    expect(op(id).order.state).toBe('under-review');
  });

  it('takes the money back and sweeps it to Dollars', async () => {
    const id = await goLive();
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(id).phase).toBe('returned');
    expect(mockWorld.balance).toBe(0n);
  });

  it('saves the return address with the accumulation addresses', async () => {
    const id = await goLive();
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle();
    const saved = getSnapshot().addresses;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      kind: 'standing',
      accumulationAddressId: 'standing:USDB:base:USDC',
      depositAddress: `0x${'ab'.repeat(20)}`,
      enabled: true,
    });
  });

  it('never asks for a route back to Bitcoin that does not exist', async () => {
    const id = await goLive();
    await engine.takeBack(id, 'BTC');
    for (let i = 0; i < 6; i++) await settle();
    expect(op(id).phase).toBe('returned');
    expect(
      new Set(mockWorld.returnRequests.map(d => d.destinationAsset)),
    ).toEqual(new Set(['USDB']));
  });

  // $25 sale with `left` unpaid.
  const payPart = left =>
    Object.assign(mockWorld.orders.get('0xescrow_1'), {
      state: 'delivering',
      filledAmount: String(AMOUNT - left),
    });

  it('closes a split payment whose rest no buyer can take', async () => {
    mockWorld.returnMinimum = '200';
    const id = await goLive({ split: true });
    payPart(900_000n);
    for (let i = 0; i < 6; i++) await settle(180_000);
    expect(op(id)).toMatchObject({
      phase: 'delivered',
      reason: 'LEFT_ON_BASE',
      split: true,
    });
    expect(mockWorld.orders.get('0xescrow_1').returnedAmount).toBe('900000');
    const kinds = mockWorld.submitted.map(s => s.kind);
    expect(kinds.filter(k => k === 'withdrawDeposit')).toHaveLength(1);
    expect(kinds).not.toContain('sweep');
  });

  it('waits while a buyer can still take the rest, or is paying', async () => {
    const id = await goLive({ split: true });
    payPart(1_000_000n);
    for (let i = 0; i < 3; i++) await settle(180_000);
    expect(op(id).phase).toBe('live');
    Object.assign(payPart(900_000n), {
      pendingAmount: '900000',
      nextActions: ['wait'],
    });
    for (let i = 0; i < 3; i++) await settle(180_000);
    expect(op(id).phase).toBe('live');
  });

  it('lets a part-paid payment be taken back however little is left', async () => {
    mockWorld.returnMinimum = '200';
    const id = await goLive({ split: true });
    payPart(1_500_000n);
    await settle();
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle(180_000);
    expect(op(id)).toMatchObject({
      phase: 'delivered',
      reason: 'LEFT_ON_BASE',
    });
  });

  it('refuses to take back less than can be returned, leaving it live', async () => {
    mockWorld.returnMinimum = '10000';
    const id = await goLive();
    await expect(engine.takeBack(id)).rejects.toMatchObject({
      code: 'RETURN_TOO_SMALL',
    });
    for (let i = 0; i < 3; i++) await settle();
    expect(op(id).phase).toBe('live');
    expect(op(id).cancelRequested).toBeFalsy();
    expect(mockWorld.submitted.map(s => s.kind)).not.toContain(
      'withdrawDeposit',
    );
  });

  it('explains a withdrawal a buyer is blocking', async () => {
    const id = await goLive();
    Object.assign(mockWorld.orders.get('0xescrow_1'), {
      state: 'matched',
      pendingAmount: String(AMOUNT),
      nextActions: ['wait'],
    });
    await engine.takeBack(id);
    await settle();
    expect(op(id).phase).toBe('live');
    expect(op(id).error.code).toBe('ACTIVE_INTENT_BLOCKS_WITHDRAWAL');
    expect(op(id).cancelRequested).toBe(false);
  });

  it('returns only the free part and keeps following the held part', async () => {
    const id = await goLive();
    const order = mockWorld.orders.get('0xescrow_1');
    Object.assign(order, { state: 'matched', pendingAmount: '10000000' });
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(id).phase).toBe('live');
    expect(op(id).swept).toBe('15000000');
    Object.assign(order, {
      state: 'delivered',
      filledAmount: '10000000',
      pendingAmount: '0',
      nextActions: [],
    });
    await settle();
    expect(op(id).phase).toBe('delivered');
  });

  it('holds a return until the destination address is available', async () => {
    mockWorld.returnAddress = false;
    const id = await goLive();
    await engine.takeBack(id);
    for (let i = 0; i < 4; i++) await settle(600_000);
    expect(op(id).phase).toBe('returning');
    expect(op(id).error.code).toBe('RETURN_UNAVAILABLE');
    mockWorld.returnAddress = true;
    for (let i = 0; i < 4; i++) await settle(600_000);
    expect(op(id).phase).toBe('returned');
  });

  it('leaves an open sale the gas to be taken back', async () => {
    const first = await goLive();
    mockWorld.funding = { status: 'pending' };
    const second = await goLive();
    await engine.takeBack(second);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(second).phase).toBe('returned');
    expect(mockWorld.balance).toBe(100_000n);
    expect(await engine.getFreeBalance()).toBe(0n);
    await engine.takeBack(first);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(first).phase).toBe('returned');
    expect(mockWorld.balance).toBe(0n);
  });

  it('keeps gas for the part a buyer still holds', async () => {
    const id = await goLive();
    Object.assign(mockWorld.orders.get('0xescrow_1'), {
      state: 'matched',
      pendingAmount: '10000000',
    });
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(id).phase).toBe('live');
    expect(op(id).swept).toBe('15000000');
    expect(mockWorld.balance).toBe(100_000n);
  });

  it('never sweeps money that belongs to another payment', async () => {
    const id = await goLive();
    mockWorld.funding = { status: 'pending' };
    const other = await pay();
    mockWorld.balance += 25_150_000n; // landed, not reported yet
    await engine.takeBack(id);
    for (let i = 0; i < 5; i++) await settle();
    expect(op(id).phase).toBe('returning');
    mockWorld.funding = { status: 'completed' };
    for (let i = 0; i < 10; i++) await settle(10_000);
    expect(op(other).phase).toBe('live');
    expect(op(id).phase).toBe('returned');
  });
});

describe('new device', () => {
  it('finds open sales and can take them back', async () => {
    await goLive();
    engine.stopPeerEngine();
    await AsyncStorage.clear();
    await start();
    await engine.discover();
    await engine.discover(); // scanning twice adds nothing
    const id = 'recovered:0xescrow_1';
    expect(op(id)).toMatchObject({ phase: 'live', platform: 'venmo' });
    await engine.takeBack(id);
    for (let i = 0; i < 6; i++) await settle();
    expect(op(id).phase).toBe('returned');
  });

  it('brings loose USDC back once, however often it is asked', async () => {
    mockWorld.balance = 5_000_000n;
    const [a, b] = [
      await engine.returnFreeBalance(),
      await engine.returnFreeBalance(),
    ];
    expect(a).toBe(b);
    await settle();
    await settle();
    expect(op(a).phase).toBe('returned');
    expect(mockWorld.submitted.filter(s => s.kind === 'sweep')).toHaveLength(1);
  });
});

describe('buy', () => {
  const buy = () =>
    engine.startBuy({
      platform: 'venmo',
      amount: '50000000',
      createOrder: async ({ destinationAddress }) => ({
        orderId: 'o1',
        checkoutUrl: `https://pay.peer.xyz/c/o1?d=${destinationAddress}`,
      }),
    });

  it('needs both the verified order and the USDC on Base', async () => {
    mockWorld.buy = { status: 'FULFILLED', settledAmount: '50000000' };
    const { id } = await buy();
    await settle();
    expect(op(id).phase).toBe('checkout');
    mockWorld.balance = 50_000_000n;
    for (let i = 0; i < 4; i++) await settle();
    expect(op(id).phase).toBe('delivered');
    expect(mockWorld.balance).toBe(0n);
  });

  it('ends a cancelled order and credits nothing', async () => {
    mockWorld.buy = { status: 'CANCELLED' };
    const { id } = await buy();
    await settle();
    expect(op(id)).toMatchObject({ phase: 'failed', reason: 'BUY_CANCELLED' });
  });
});

it('keeps accounts apart', async () => {
  const id = await pay();
  engine.stopPeerEngine();
  await engine.startPeerEngine({ ...KEYS, mnemonic: 'n', publicKey: 'other' });
  expect(op(id)).toBeUndefined();
  engine.stopPeerEngine();
  await start();
  expect(op(id)).toBeDefined();
});
