import en from '../../../locales/en/translation.json';
import {
  describeFill,
  describeOperation,
  describeProgress,
  errorKey,
  etaText,
  receivedFiat,
  splitExample,
} from '../../../app/functions/peer/peerText';
import { recentPayees } from '../../../app/functions/peer/peerEngine';
import { validCheckoutUrl } from '../../../app/functions/peer/peerPay';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove() {} }) },
}));
jest.mock('../../../db/handleBackend', () => ({ default: jest.fn() }));
jest.mock('../../../app/functions/spark', () => ({}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({}));
jest.mock('../../../app/functions/spark/paymentMapper', () => ({}));
jest.mock('../../../app/functions/peer/baseAccount', () => ({}));
jest.mock('../../../app/functions/peer/funding', () => ({}));
jest.mock('../../../app/functions/peer/peerStore', () => ({}));

const text = key => key.split('.').reduce((o, k) => o?.[k], en);
const live = (state, extra) => ({
  kind: 'send',
  phase: 'live',
  order: { state, nextActions: ['wait', 'withdraw'], explanation: 'Raw.' },
  ...extra,
});

const OPERATIONS = [
  { phase: 'checkout', kind: 'buy' },
  { phase: 'funding', kind: 'send' },
  { phase: 'depositing', kind: 'send' },
  { phase: 'live', kind: 'send', order: null },
  live('awaiting-buyer'),
  live('matched'),
  live('delivering'),
  live('returned'),
  live('awaiting-buyer', { cancelRequested: true }),
  { phase: 'withdrawing', kind: 'send' },
  { phase: 'returning', kind: 'sweep' },
  ...['send', 'cashout', 'buy'].map(kind => ({ phase: 'delivered', kind })),
  { phase: 'delivered', kind: 'send', order: { returnedAmount: '5' } },
  { phase: 'returned', kind: 'send' },
  { phase: 'returned', kind: 'sweep', reason: 'LEFT_ON_BASE' },
  ...['NOT_SENT', 'FUNDING_RETURNED', 'BUY_CANCELLED'].map(reason => ({
    phase: 'failed',
    kind: 'send',
    reason,
  })),
  { phase: 'depositing', kind: 'send', blocked: 'STEP_REVERTED' },
];

it('has words for every state an operation can be in', () => {
  for (const op of OPERATIONS) {
    const view = describeOperation(op);
    expect(typeof text(view.titleKey)).toBe('string');
    expect(typeof text(view.bodyKey)).toBe('string');
  }
});

it('only reads as sent once the order was delivered', () => {
  const sent = OPERATIONS.filter(op => describeOperation(op).state === 'sent');
  expect(sent).toEqual([{ phase: 'delivered', kind: 'send' }]);
});

it('shows the SDK sentence for a state this build does not know', () => {
  const view = describeOperation(live('under-review'));
  expect(view).toMatchObject({ kind: 'pending', bodyText: 'Raw.' });
});

it('offers the money back only when it can be taken back', () => {
  const can = op => describeOperation(op).canTakeBack;
  expect(can(live('awaiting-buyer'))).toBe(true);
  expect(can({ phase: 'live', order: null })).toBe(true);
  expect(can({ phase: 'depositing', kind: 'send', blocked: 'X' })).toBe(true);
  expect(can(live('matched', { order: { nextActions: ['wait'] } }))).toBe(
    false,
  );
  expect(can(live('awaiting-buyer', { cancelRequested: true }))).toBe(false);
  expect(can({ phase: 'funding' })).toBe(false);
  expect(can({ phase: 'delivered' })).toBe(false);
});

it('has a message for every error, and a generic one for the rest', () => {
  expect(text(errorKey('PAYEE_NOT_FOUND'))).toMatch(/couldn’t be found/);
  expect(errorKey(new Error('x'))).toBe('paymentApps.errors.generic');
  expect(typeof text(errorKey({ code: 'FEE_TOO_HIGH' }))).toBe('string');
});

it('words the estimate in minutes or hours, or not at all', () => {
  const t = (key, values) => `${key}:${Object.values(values)}`;
  expect(etaText(3300, t)).toBe('paymentApps.etaMinutes:55');
  expect(etaText(50_400, t)).toBe('paymentApps.etaHours:14');
  expect(etaText(null, t)).toBeNull();
});

it('lists each paid payee once, newest first', () => {
  const op = (createdAt, label, extra) => ({
    createdAt,
    label,
    kind: 'send',
    platform: 'venmo',
    payee: label,
    depositId: 'd',
    ...extra,
  });
  expect(
    recentPayees([
      op(1, '@a'),
      op(3, '@b'),
      op(2, '@a'),
      op(4, '@c', { depositId: null }),
      { createdAt: 5, depositId: 'd', platform: 'venmo' },
    ]).map(o => o.createdAt),
  ).toEqual([3, 2]);
});

it('opens only the hosted checkout of this order', () => {
  const ok = 'https://pay.peer.xyz/checkout/ord_1?method=venmo';
  expect(validCheckoutUrl(ok, 'ord_1')).toBe(ok);
  for (const url of [
    'https://pay.peer.xyz/checkout/ord_2',
    'http://pay.peer.xyz/checkout/ord_1',
    'https://pay.peer.xyz.evil.com/checkout/ord_1',
    'https://pay.peer.xyz@evil.com/checkout/ord_1',
    'javascript:alert(1)//ord_1',
    null,
  ])
    expect(validCheckoutUrl(url, 'ord_1')).toBeNull();
});

it('says where the rest of a part-paid payment went', () => {
  const partly = {
    kind: 'send',
    phase: 'delivered',
    order: { returnedAmount: '900000' },
  };
  expect(describeOperation(partly).state).toBe('partly');
  const left = describeOperation({ ...partly, reason: 'LEFT_ON_BASE' });
  expect(left.state).toBe('partlyLeft');
  expect(text(left.titleKey)).toBeTruthy();
  expect(text(left.bodyKey)).toBeTruthy();
});

it('shows a split that adds up, each part a buyer could take', () => {
  for (let cents = 200; cents <= 5_000; cents++) {
    const parts = splitExample(cents / 100);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(cents / 100, 6);
    expect(Math.min(...parts)).toBeGreaterThan(0.994);
  }
});

describe('payment progress', () => {
  const order = (state, extra) => ({
    state,
    nextActions: ['wait'],
    totalAmount: '100',
    filledAmount: '0',
    pendingAmount: '0',
    fills: [],
    ...extra,
  });
  const op = (extra, kind = 'send') => ({ kind, phase: 'live', ...extra });
  const progress = (state, extra, kind) =>
    describeProgress(op({ order: order(state, extra) }, kind));

  it('is not shown once there is nothing to wait for', () => {
    for (const value of [
      op({}, 'buy'),
      op({}, 'sweep'),
      op({ blocked: 'X' }),
      op({ cancelRequested: true }),
      op({ phase: 'delivered' }),
      op({ phase: 'withdrawing' }),
      op({ order: order('returned') }),
      op({ order: order('some-future-state') }),
    ])
      expect(describeProgress(value)).toBeNull();
  });

  it('counts the steps until there is a sale', () => {
    for (const [value, step, labelKey, canClose] of [
      [op({ phase: 'funding' }), 1, 'progress.converting', false],
      [op({ phase: 'depositing' }), 2, 'states.starting', false],
      [op({ order: null }), 3, 'progress.waiting', true],
    ]) {
      expect(describeProgress(value)).toMatchObject({
        mode: 'steps',
        step,
        total: 4,
        labelKey: `paymentApps.${labelKey}`,
        canClose,
      });
      expect(typeof text(`paymentApps.${labelKey}`)).toBe('string');
    }
  });

  it('fills up once the sale is known', () => {
    expect(progress('awaiting-buyer')).toMatchObject({
      mode: 'fill',
      labelKey: 'paymentApps.progress.waiting',
    });
    expect(progress('matched', { pendingAmount: '100' })).toMatchObject({
      mode: 'fill',
      labelKey: 'paymentApps.states.matched',
    });
  });

  it('goes back to waiting when a buyer backs out', () => {
    const again = { step: 3, labelKey: 'paymentApps.progress.again' };
    expect(
      progress('awaiting-buyer', { fills: [{ status: 'PRUNED' }] }),
    ).toMatchObject(again);
    expect(
      progress('matched', { nextActions: ['wait', 'withdraw'] }),
    ).toMatchObject(again);
    expect(
      progress('awaiting-buyer', { fills: [{ status: 'PRUNED' }] }, 'cashout'),
    ).toMatchObject({ mode: 'fill', ...again });
  });

  it('shows how much of a cash-out or a part-paid order is filled', () => {
    expect(progress('awaiting-buyer', {}, 'cashout')).toMatchObject({
      mode: 'fill',
      fraction: 0,
      labelKey: 'paymentApps.progress.waiting',
    });
    const part = { filledAmount: '25', pendingAmount: '10' };
    expect(progress('delivering', part)).toMatchObject({
      mode: 'fill',
      fraction: 0.25,
      labelKey: 'paymentApps.states.matched',
    });
    expect(
      progress('delivering', { ...part, nextActions: ['wait', 'withdraw'] }),
    ).toMatchObject({ labelKey: 'paymentApps.progress.waiting' });
    expect(
      progress('awaiting-buyer', { totalAmount: '0' }, 'cashout').fraction,
    ).toBe(0);
  });

  it('says when a payout takes longer than usual', () => {
    const waiting = op({
      order: order('awaiting-buyer'),
      etaSeconds: 60,
      liveAt: 1000,
    });
    expect(describeProgress(waiting, 61_000).slow).toBe(false);
    expect(describeProgress(waiting, 61_001).slow).toBe(true);
    for (const extra of [
      { etaSeconds: null },
      { liveAt: undefined },
      { order: order('matched', { pendingAmount: '100' }) },
    ])
      expect(describeProgress({ ...waiting, ...extra }, 1e9).slow).toBe(false);
  });

  it('adds up what arrived, only when every paid fill says so', () => {
    const paid = (fiatPaid, extra) => ({
      status: 'FULFILLED',
      fiatPaid,
      currency: 'USD',
      ...extra,
    });
    const received = fills => receivedFiat({ order: { fills } });
    expect(
      received([
        paid(10),
        paid(5, { status: 'MANUALLY_RELEASED' }),
        { status: 'PRUNED' },
      ]),
    ).toEqual({ amount: 15, currency: 'USD' });
    expect(
      received([paid(10, { paidCurrency: 'EUR', currency: 'USD' })]),
    ).toEqual({ amount: 10, currency: 'EUR' });
    expect(received([paid(10), paid(5, { paidCurrency: 'EUR' })])).toBeNull();
    expect(received([paid(10), paid(null)])).toBeNull();
    expect(received([{ status: 'SIGNALED', fiatPaid: 1 }])).toBeNull();
    // Saved before fills carried these.
    expect(received([{ status: 'FULFILLED', amount: '5' }])).toBeNull();
    expect(receivedFiat({ order: null })).toBeNull();
  });

  it('words each payout', () => {
    for (const [status, key] of [
      ['FULFILLED', 'paid'],
      ['MANUALLY_RELEASED', 'paid'],
      ['SIGNALED', 'pending'],
      ['PRUNED', 'cancelled'],
    ]) {
      expect(describeFill({ status })).toBe(`paymentApps.payouts.${key}`);
      expect(typeof text(describeFill({ status }))).toBe('string');
    }
    expect(describeFill({ status: 'NEW' })).toBeNull();
  });
});
