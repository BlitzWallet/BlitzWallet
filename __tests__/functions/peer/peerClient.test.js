import { encodeFunctionData, erc20Abi, maxUint256 } from 'viem';
import { getContracts } from '@zkp2p/sdk';
import fetchBackend from '../../../db/handleBackend';
import * as storage from '../../../app/functions/localStorage';
import {
  getOrder,
  getPeer,
  getPlatforms,
  getPlatformsByVolume,
  listOrders,
  isHandleChecked,
  parseHandle,
  personalizePlatforms,
  prepareSale,
  prepareWithdrawal,
  saleAmountFor,
  snapshotOrder,
  validatePlan,
} from '../../../app/functions/peer/peerClient';
import {
  BASE_CHAIN_ID,
  BASE_USDC_ADDRESS,
  PEER_ENVIRONMENT,
} from '../../../app/functions/peer/constants';

jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const { addresses, abis } = getContracts(BASE_CHAIN_ID, PEER_ENVIRONMENT);
const ESCROW = addresses.escrowV2;
const STRANGER = '0x000000000000000000000000000000000000dEaD';
const ZERO32 = `0x${'0'.repeat(64)}`;
const AMOUNT = 25_000_000n;

const approve = (over = {}, spender = ESCROW, value = AMOUNT) => ({
  to: BASE_USDC_ADDRESS,
  value: 0n,
  chainId: BASE_CHAIN_ID,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender, value],
  }),
  ...over,
});
const escrowCall = (functionName, args) => ({
  to: ESCROW,
  value: 0n,
  chainId: BASE_CHAIN_ID,
  data: encodeFunctionData({ abi: abis.escrowV2, functionName, args }),
});
const deposit = (params = {}) =>
  escrowCall('createDeposit', [
    {
      token: BASE_USDC_ADDRESS,
      amount: AMOUNT,
      intentAmountRange: { min: AMOUNT, max: AMOUNT },
      paymentMethods: [ZERO32],
      paymentMethodData: [],
      currencies: [],
      delegate: STRANGER,
      intentGuardian: STRANGER,
      retainOnEmpty: false,
      ...params,
    },
  ]);
const plan = (...pairs) => ({
  steps: pairs.map(([kind]) => ({ kind })),
  txs: pairs.map(([, tx]) => tx),
});

describe('a sale', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is always left open to several buyers', async () => {
    const prepare = jest
      .spyOn(getPeer().sell, 'prepare')
      .mockRejectedValue(new Error('stop'));
    await prepareSale({ amount: AMOUNT, premiumBps: 50 }).catch(() => {});
    // The SDK's own range: from 1 USDC up to all of it.
    expect(prepare.mock.lastCall[0]).toMatchObject({ amount: AMOUNT });
    expect(prepare.mock.lastCall[0]).not.toHaveProperty('intentAmountRange');
  });

  it('charges the sender for speed, not the payee', () => {
    expect(saleAmountFor(3_000_000n, 0)).toBe(3_000_000n);
    expect(saleAmountFor(3_000_000n, 100)).toBe(3_030_304n);
    expect((saleAmountFor(3_000_000n, 100) * 99n) / 100n).toBe(3_000_000n);
  });
});

describe('validatePlan', () => {
  const check = p => () => validatePlan(p, { amount: AMOUNT });

  it('accepts the documented approve + createDeposit plan', () => {
    const steps = check(
      plan(['approve', approve()], ['createDeposit', deposit()]),
    )();
    expect(steps.map(s => s.kind)).toEqual(['approve', 'createDeposit']);
    expect(steps.every(s => s.call.value === 0n)).toBe(true);
  });

  it.each([
    ['another chain', approve({ chainId: 1 })],
    ['ETH attached', approve({ value: 1n })],
    ['another token', approve({ to: STRANGER })],
    ['another spender', approve({}, STRANGER)],
    ['an unlimited approval', approve({}, ESCROW, maxUint256)],
  ])('rejects an approval with %s', (_, tx) => {
    expect(check(plan(['approve', tx]))).toThrow(/Unexpected transaction/);
  });

  it.each([
    ['another amount', deposit({ amount: AMOUNT + 1n })],
    ['another token', deposit({ token: STRANGER })],
    ['another contract', { ...deposit(), to: STRANGER }],
    ['another function', escrowCall('withdrawDeposit', [1n])],
  ])('rejects a deposit with %s', (_, tx) => {
    expect(check(plan(['createDeposit', tx]))).toThrow(/Unexpected/);
  });

  it('rejects unknown steps and mismatched plans', () => {
    expect(check(plan(['addFunds', deposit()]))).toThrow(/unknown step/);
    expect(check({ steps: [], txs: [approve()] })).toThrow(/do not match/);
    expect(check({ steps: [], txs: [] })).toThrow();
  });

  it('only withdraws the deposit it was asked to', () => {
    const p = plan(['withdrawDeposit', escrowCall('withdrawDeposit', [7n])]);
    expect(validatePlan(p, { depositId: `${ESCROW}_7` })).toHaveLength(1);
    expect(() => validatePlan(p, { depositId: `${ESCROW}_8` })).toThrow();
    expect(() => validatePlan(p, {})).toThrow();
  });
});

describe('parseHandle', () => {
  it.each([
    ['venmo', '@maria-lopez', 'maria-lopez', '@maria-lopez'],
    ['cashapp', ' $maria ', 'maria', '$maria'],
    ['paypal', 'https://paypal.me/maria/', 'maria', 'maria'],
    ['monzo', 'monzo.me/maria', 'maria', 'maria'],
    ['zelle', 'maria@example.com', 'maria@example.com', 'maria@example.com'],
    ['upi', 'maria@okaxis', 'maria@okaxis', 'maria@okaxis'],
    ['chime', '$maria', 'maria', '$maria'],
    ['xmoney', '@maria', 'maria', '@maria'],
    ['revolut', 'maria12', 'maria12', '@maria12'],
  ])('%s accepts %s', (platform, input, payee, label) => {
    expect(parseHandle(platform, input)).toMatchObject({ payee, label });
  });

  it.each([
    ['venmo', ''],
    ['venmo', 'maria lopez'],
    ['paypal', 'maria@example.com'],
    ['zelle', '+15555550100'],
    ['zelle', 'maria'],
    ['upi', 'maria'],
    ['alipay', 'maria@example.com'],
  ])('%s rejects "%s"', (platform, input) => {
    expect(parseHandle(platform, input, '张')).toBeNull();
  });

  it('needs the name character for Alipay', () => {
    expect(parseHandle('alipay', '2088012345678901')).toBeNull();
    expect(parseHandle('alipay', '2088012345678901', '张三').payee).toEqual({
      offchainId: '2088012345678901',
      metadata: { alipayFirstName: '张' },
    });
  });

  it('never claims a check Peer does not do', () => {
    ['zelle', 'chime', 'upi', 'alipay', 'xmoney', 'new-app'].forEach(p =>
      expect(isHandleChecked(p)).toBe(false),
    );
    expect(isHandleChecked('venmo')).toBe(true);
  });
});

describe('platforms by volume', () => {
  const KEY = 'PEER_PLATFORM_VOLUME';
  const ids = async () => (await getPlatformsByVolume({})).map(p => p.platform);
  const sdkOrder = getPlatforms().map(p => p.platform);
  let stored;
  beforeEach(() => {
    // restoreAllMocks strips the shared storage and crashlytics mocks.
    stored = {};
    jest
      .spyOn(storage, 'getLocalStorageItem')
      .mockImplementation(async key => stored[key] ?? null);
    jest
      .spyOn(storage, 'setLocalStorageItem')
      .mockImplementation(async (key, value) => {
        stored[key] = value;
        return true;
      });
    fetchBackend.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('puts the highest first, keeps every platform and asks once a day', async () => {
    fetchBackend.mockResolvedValue({
      volumes: { zelle: 900, alipay: 1200, 'not-in-the-sdk': 9999 },
      speeds: { 'zelle:USD': 60 },
    });
    const listed = await ids();
    expect(listed.slice(0, 2)).toEqual(['alipay', 'zelle']);
    expect([...listed].sort()).toEqual([...sdkOrder].sort());
    expect(await ids()).toEqual(listed);
    expect(fetchBackend).toHaveBeenCalledTimes(1);
  });

  it('puts the fastest currencies first and unknown ones last', async () => {
    const wise = async () =>
      (await getPlatformsByVolume({})).find(p => p.platform === 'wise')
        .currencies;
    const usual = getPlatforms().find(p => p.platform === 'wise').currencies;
    const rest = usual.filter(code => !['GBP', 'EUR'].includes(code));
    const volumes = { wise: 1 };

    // The backend has no speeds yet: the usual order, and asked again.
    fetchBackend.mockResolvedValue({ volumes });
    expect(await wise()).toEqual(usual);
    fetchBackend.mockResolvedValue({
      volumes,
      speeds: { 'wise:EUR': 200, 'wise:GBP': 100, 'venmo:USD': 1 },
    });
    expect(await wise()).toEqual(['GBP', 'EUR', ...rest]);
    expect(await wise()).toEqual(['GBP', 'EUR', ...rest]);
    expect(fetchBackend).toHaveBeenCalledTimes(2);

    // A later answer without speeds keeps the known ones.
    stored[KEY] = JSON.stringify({ ...JSON.parse(stored[KEY]), at: 0 });
    fetchBackend.mockResolvedValue({ volumes });
    expect(await wise()).toEqual(['GBP', 'EUR', ...rest]);
  });

  it('uses the last known order when a refresh fails', async () => {
    stored[KEY] = JSON.stringify({ at: 0, volumes: { upi: 5 } });
    fetchBackend.mockResolvedValue(false);
    expect((await ids())[0]).toBe('upi');
    expect(fetchBackend).toHaveBeenCalledTimes(1);
  });

  it('still lists everything with no volume at all', async () => {
    fetchBackend.mockResolvedValue(false);
    expect(await ids()).toEqual(sdkOrder);
    expect(stored).toEqual({});
  });

  it('does not wait on a hanging backend', async () => {
    jest.useFakeTimers();
    fetchBackend.mockReturnValue(new Promise(() => {}));
    const listed = ids();
    await jest.advanceTimersByTimeAsync(3_000);
    expect(await listed).toEqual(sdkOrder);
  });
});

describe('personalized platforms', () => {
  // As given: already highest volume first.
  const all = [
    { platform: 'wise', currencies: ['EUR', 'INR', 'USD'] },
    { platform: 'venmo', currencies: ['USD'] },
    { platform: 'upi', currencies: ['INR'] },
    { platform: 'monzo', currencies: ['GBP'] },
  ];
  const split = (fiat, region) => {
    const { suggested, others } = personalizePlatforms(all, fiat, region);
    return [suggested, others].map(list => list.map(p => p.platform));
  };

  it('keeps to what pays out in the local currency, local first', () => {
    expect(split('USD', 'USD')).toEqual([
      ['wise', 'venmo'],
      ['upi', 'monzo'],
    ]);
    const [wise] = personalizePlatforms(all, 'USD', 'USD').suggested;
    expect(wise.currencies).toEqual(['USD', 'EUR', 'INR']);
    expect(wise.localCount).toBe(1);
  });

  it('puts a chosen currency ahead of the region', () => {
    expect(split('GBP', 'USD')).toEqual([['monzo', 'wise', 'venmo'], ['upi']]);
  });

  it('counts both the chosen and the region currency as local', () => {
    const [wise] = personalizePlatforms(all, 'EUR', 'USD').suggested;
    expect(wise.currencies).toEqual(['EUR', 'USD', 'INR']);
    expect(wise.localCount).toBe(2);
  });

  it('ignores the default USD outside a USD region', () => {
    expect(split('USD', 'INR')).toEqual([
      ['wise', 'upi'],
      ['venmo', 'monzo'],
    ]);
  });

  it('reports the main currency when no app pays out in it', () => {
    const unsupported = (fiat, region) =>
      personalizePlatforms(all, fiat, region).unsupported;
    expect(unsupported('BRL', 'BRL')).toBe('BRL');
    expect(unsupported('USD', 'BRL')).toBe('BRL');
    // Chosen, so it counts even where the region's own currency works.
    expect(unsupported('BRL', 'USD')).toBe('BRL');
    expect(unsupported('EUR', 'BRL')).toBeUndefined();
    expect(unsupported('USD', 'USD')).toBeUndefined();
    expect(unsupported('USD', undefined)).toBeUndefined();
  });

  it('does not group by region when the chosen currency is unsupported', () => {
    expect(personalizePlatforms(all, 'BRL', 'USD')).toEqual({
      suggested: all,
      others: [],
      unsupported: 'BRL',
    });
  });

  it('shows everything when nothing fits', () => {
    const everything = [all.map(p => p.platform), []];
    expect(split('USD', 'NGN')).toEqual(everything);
    expect(split(undefined, undefined)).toEqual(everything);
  });
});

it('snapshots an order as JSON without losing precision', () => {
  const huge = 9_007_199_254_740_993n; // above Number.MAX_SAFE_INTEGER
  const snapshot = snapshotOrder({
    depositId: `${ESCROW}_7`,
    state: 'some-future-state',
    nextActions: ['wait'],
    isInFlight: true,
    totalAmount: huge,
    filledAmount: 0n,
    pendingAmount: 0n,
    returnedAmount: 0n,
    fills: [{ status: 'SIGNALED', amount: huge }],
    explain: () => 'Waiting.',
  });
  const restored = JSON.parse(JSON.stringify(snapshot));
  expect(restored).toEqual(snapshot);
  expect(BigInt(restored.totalAmount)).toBe(huge);
  expect(restored.explanation).toBe('Waiting.');
});

it('keeps when and which intent each fill was', () => {
  const fills = fill =>
    snapshotOrder({ nextActions: [], fills: [fill], explain: () => '' })
      .fills[0];
  const known = { intentHash: '0xabc', signaledAt: 1, fulfilledAt: 2 };
  expect(fills({ status: 'FULFILLED', ...known })).toMatchObject(known);
  expect(fills({ status: 'SIGNALED' })).toMatchObject({
    intentHash: null,
    signaledAt: null,
    fulfilledAt: null,
  });
});

describe('a sale the SDK does not recognize', () => {
  const ID = `${ESCROW.toLowerCase()}_11680`;
  const row = over => ({
    id: ID,
    remainingDeposits: '1000000',
    outstandingIntentAmount: '0',
    totalAmountTaken: '0',
    totalWithdrawn: '0',
    txHash: ZERO32,
    ...over,
  });
  const index = rows =>
    jest.spyOn(global, 'fetch').mockImplementation(
      async () =>
        new global.Response(JSON.stringify({ data: { Deposit: rows } }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
  beforeEach(() => {
    jest
      .spyOn(getPeer().sell, 'order')
      .mockRejectedValue(
        Object.assign(new Error('nope'), { code: 'ORDER_NOT_FOUND' }),
      );
  });
  afterEach(() => jest.restoreAllMocks());

  it('is still tracked and can be withdrawn in full', async () => {
    index([row()]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'awaiting-buyer',
      nextActions: ['wait', 'withdraw'],
      totalAmount: '1000000',
    });
    const steps = await prepareWithdrawal(ID);
    expect(steps).toEqual([
      {
        kind: 'withdrawDeposit',
        call: {
          to: ESCROW,
          value: 0n,
          data: escrowCall('withdrawDeposit', [11680n]).data,
        },
      },
    ]);
  });

  it('is not withdrawn from under a buyer', async () => {
    index([
      row({ remainingDeposits: '0', outstandingIntentAmount: '1000000' }),
    ]);
    expect((await getOrder(ID)).state).toBe('matched');
    await expect(prepareWithdrawal(ID)).rejects.toMatchObject({
      code: 'ACTIVE_INTENT_BLOCKS_WITHDRAWAL',
    });
  });

  it('is freed from a buyer whose time ran out, but not a moment before', async () => {
    const now = Math.floor(Date.now() / 1000);
    const held = expiries =>
      index([
        row({
          remainingDeposits: '0',
          outstandingIntentAmount: '1000000',
          intents: expiries.map(e => ({ expiryTime: String(e) })),
        }),
      ]);
    held([now - 60]);
    expect((await prepareWithdrawal(ID)).map(s => s.kind)).toEqual([
      'pruneExpiredIntents',
      'withdrawDeposit',
    ]);
    held([now - 60, now + 600]);
    await expect(prepareWithdrawal(ID)).rejects.toMatchObject({
      code: 'ACTIVE_INTENT_BLOCKS_WITHDRAWAL',
    });
  });

  it('is listed for recovery once, and only while open', async () => {
    const sell = jest.spyOn(getPeer().sell, 'orders').mockResolvedValue([]);
    index([row(), row({ id: `${ID}9`, remainingDeposits: '0' })]);
    const [order, ...rest] = await listOrders(STRANGER);
    expect(order.depositId).toBe(ID);
    expect(rest).toEqual([]);
    sell.mockResolvedValue([{ ...order, depositId: ID, explain: () => '' }]);
    expect(await listOrders(STRANGER)).toHaveLength(1);
  });

  it('reports an unreachable index as an error, not as a missing sale', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    await expect(getOrder(ID)).rejects.not.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
  });

  it('is delivered with rounding dust left, not in progress forever', async () => {
    index([row({ remainingDeposits: '9999', totalAmountTaken: '1000000' })]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'delivered',
      isInFlight: false,
    });
  });

  it('is delivered once Peer closed it with cents left', async () => {
    const part = { totalAmountTaken: '3000000' };
    index([row({ ...part, remainingDeposits: '100000' })]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'delivered',
      isInFlight: false,
      nextActions: [],
    });
    await expect(prepareWithdrawal(ID)).rejects.toMatchObject({
      code: 'NOTHING_TO_WITHDRAW',
    });
    index([row({ ...part, remainingDeposits: '100001' })]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'delivering',
      isInFlight: true,
    });
    // Nothing paid yet, or a buyer still paying: not closed.
    index([row({ remainingDeposits: '50000' })]);
    expect((await getOrder(ID)).isInFlight).toBe(true);
    index([
      row({
        ...part,
        remainingDeposits: '50000',
        outstandingIntentAmount: '1000000',
      }),
    ]);
    expect((await getOrder(ID)).isInFlight).toBe(true);
  });

  it('settles as delivered or returned', async () => {
    index([row({ remainingDeposits: '0', totalAmountTaken: '1000000' })]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'delivered',
      withdrawn: false,
      isInFlight: false,
    });
    index([row({ remainingDeposits: '0', totalWithdrawn: '1000000' })]);
    expect(await getOrder(ID)).toMatchObject({
      state: 'returned',
      withdrawn: true,
    });
  });

  it('stays "not found" when the index has no such sale', async () => {
    index([]);
    await expect(getOrder(ID)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
  });
});
