// Thin boundary around @zkp2p/sdk. Nothing here moves money: it discovers,
// validates, prepares and reads. The SDK is large, so it is only parsed once a
// payment-app flow (or an unfinished payment) needs it.
import {
  BASE_CHAIN_ID,
  BASE_USDC_ADDRESS,
  PEER_ENVIRONMENT,
} from './constants';
import { baseError, baseTransport } from './baseClient';
import fetchBackend from '../../../db/handleBackend';
import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';

const sdk = () => require('@zkp2p/sdk');

let peer = null;
export function getPeer() {
  if (!peer) {
    const { createPeer, setLogLevel } = sdk();
    // SDK logs can carry payee handles.
    setLogLevel('error');
    peer = createPeer({
      environment: PEER_ENVIRONMENT,
      transport: baseTransport(),
      referrer: 'blitz-wallet',
    });
  }
  return peer;
}

export const isPeerError = err => sdk().isPeerError(err);

// ── Capabilities and handles ─────────────────────────────────────────────────

/** Platforms the installed SDK can pay out to. */
export const getPlatforms = () => getPeer().sell.capabilities().platforms;

/** Full name of a payout currency, e.g. "United States Dollar". */
export const currencyName = code => sdk().currencyInfo[code]?.currencyName;

const DAY_MS = 86_400_000;
const VOLUME_KEY = 'PEER_PLATFORM_VOLUME';
const VOLUME_TIMEOUT_MS = 12_000;

async function fetchVolumes(auth, oldSpeeds) {
  const result = await fetchBackend(
    'getPeerPlatformVolume',
    {},
    auth.contactsPrivateKey,
    auth.publicKey,
  );
  if (!result?.volumes) throw new Error('No platform volume');
  // Saved here so an answer that misses the timeout still counts next time.
  const { volumes, speeds = oldSpeeds } = result;
  await setLocalStorageItem(
    VOLUME_KEY,
    JSON.stringify({ at: Date.now(), volumes, speeds }),
  );
  return { volumes, speeds };
}

/**
 * Platforms by what Peer paid out through each lately, highest first, each
 * with its currencies by usual payout time, fastest first and unknown last.
 * Looked up at most daily once both are known. When it can't be, the last
 * known order is used, or the SDK's own if there is none: ordering never keeps
 * the list from opening.
 */
export async function getPlatformsByVolume(auth) {
  const platforms = getPlatforms();
  let saved = null;
  try {
    saved = JSON.parse(await getLocalStorageItem(VOLUME_KEY));
  } catch {
    // Unreadable: look it up again.
  }

  let known = saved;
  // The backend leaves speeds out until it has them: ask again next time.
  if (!saved?.volumes || Math.abs(Date.now() - saved.at) > DAY_MS) {
    let timer;
    known = await Promise.race([
      fetchVolumes(auth, saved?.speeds).catch(() => saved),
      new Promise(resolve => {
        timer = setTimeout(resolve, VOLUME_TIMEOUT_MS, saved);
      }),
    ]);
    clearTimeout(timer);
  }

  const volume = p => known?.volumes?.[p.platform] || 0;
  return platforms
    .map(p => {
      const seconds = code =>
        known?.speeds?.[`${p.platform}:${code}`] ?? Infinity;
      return {
        ...p,
        currencies: [...p.currencies].sort((a, b) =>
          seconds(a) === seconds(b) ? 0 : seconds(a) - seconds(b),
        ),
      };
    })
    .sort((a, b) => volume(b) - volume(a));
}

/**
 * Splits platforms into the ones paying out in the user's own currencies and
 * the rest. Matches lead with the user's currencies, `localCount` of them; ties
 * keep the order given. When no platform pays out in the user's main currency,
 * it is returned as `unsupported` and every platform is listed, ungrouped.
 * @param {string} fiatCurrency what the user displays amounts in
 * @param {string} regionCurrency currency of the device's region
 */
export function personalizePlatforms(platforms, fiatCurrency, regionCurrency) {
  // Every account starts on USD, so away from a USD region it says nothing
  // about the user. Any other currency was chosen.
  const wanted = [
    fiatCurrency !== 'USD' && fiatCurrency,
    regionCurrency,
  ].filter(Boolean);
  const rank = code => {
    const index = wanted.indexOf(code);
    return index === -1 ? wanted.length : index;
  };
  const best = p => Math.min(...p.currencies.map(rank));
  if (!platforms.some(p => p.currencies.includes(wanted[0]))) {
    return { suggested: platforms, others: [], unsupported: wanted[0] };
  }
  const suggested = platforms
    .filter(p => best(p) < wanted.length)
    .sort((a, b) => best(a) - best(b))
    .map(p => ({
      ...p,
      currencies: [...p.currencies].sort((a, b) => rank(a) - rank(b)),
      localCount: p.currencies.filter(code => rank(code) < wanted.length)
        .length,
    }));
  return {
    suggested,
    others: platforms.filter(p => best(p) === wanted.length),
  };
}

export const getMinimumMicros = () =>
  getPeer().sell.capabilities().amount.recommendedMin;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// `checked`: Peer looks the username up before any money moves. For the rest
// only the format is known to be right, so the user has to confirm it.
// X Money's lookup proves the X account exists, not that it can be paid.
const HANDLES = {
  venmo: { prefix: '@', strip: /^@/, test: USERNAME, checked: true },
  cashapp: { prefix: '$', strip: /^\$/, test: USERNAME, checked: true },
  paypal: {
    prefix: '',
    strip: /^(https?:\/\/)?(www\.)?paypal\.me\/|^@/i,
    test: USERNAME,
    checked: true,
  },
  wise: { prefix: '@', strip: /^@/, test: USERNAME, checked: true },
  revolut: { prefix: '@', strip: /^@/, test: USERNAME, checked: true },
  monzo: {
    prefix: '',
    strip: /^(https?:\/\/)?(www\.)?monzo\.me\/|^@/i,
    test: USERNAME,
    checked: true,
  },
  xmoney: { prefix: '@', strip: /^@/, test: USERNAME, checked: false },
  chime: { prefix: '$', strip: /^\$/, test: USERNAME, checked: false },
  zelle: { prefix: '', strip: /^$/, test: EMAIL, checked: false },
  upi: {
    prefix: '',
    strip: /^$/,
    test: /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/,
    checked: false,
  },
  alipay: { prefix: '', strip: /^$/, test: /^2088\d{12}$/, checked: false },
};
// A platform this build has never heard of: accept text, never claim a check.
const UNKNOWN_HANDLE = {
  prefix: '',
  strip: /^$/,
  test: /^\S.{0,127}$/,
  checked: false,
};

export const isHandleChecked = platform =>
  (HANDLES[platform] || UNKNOWN_HANDLE).checked;

/**
 * Cleans and format-checks what the user typed.
 * @returns {{handle: string, label: string, payee: string|object} | null}
 */
export function parseHandle(platform, input, firstName) {
  const rule = HANDLES[platform] || UNKNOWN_HANDLE;
  const handle = String(input || '')
    .trim()
    .replace(rule.strip, '')
    .replace(/\/$/, '');
  if (!rule.test.test(handle)) return null;
  if (platform !== 'alipay')
    return { handle, label: `${rule.prefix}${handle}`, payee: handle };

  const alipayFirstName = [...String(firstName || '').trim()][0];
  if (!alipayFirstName) return null;
  return {
    handle,
    label: handle,
    payee: { offchainId: handle, metadata: { alipayFirstName } },
  };
}

// ── Preparing ────────────────────────────────────────────────────────────────

/**
 * Registers the payee, which is where an unknown username is rejected. No
 * money moves. Throws the SDK's typed error.
 */
export async function registerPayee({ platform, currency, payee }) {
  await getPeer().sell.prepare({
    amount: getMinimumMicros(),
    receive: { platform, currency, payee },
  });
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const bad = detail =>
  baseError('PLAN_REJECTED', `Unexpected transaction from Peer: ${detail}`);

const WITHDRAW_FUNCTIONS = {
  pruneExpiredIntents: 'pruneExpiredIntents',
  withdrawDeposit: 'withdrawDeposit',
  removeFunds: 'removeFunds',
};

/**
 * Checks every prepared transaction against the step it claims to be before
 * anything is signed: Base only, no ETH, the known USDC and escrow contracts,
 * and exactly the approved amount (never an unlimited approval).
 * @returns {{kind: string, call: {to, data, value}}[]}
 */
export function validatePlan(plan, { amount, depositId } = {}) {
  const { decodeFunctionData, erc20Abi } = require('viem');
  const { addresses, abis } = sdk().getContracts(
    BASE_CHAIN_ID,
    PEER_ENVIRONMENT,
  );
  const escrow = addresses.escrowV2 ?? addresses.escrow;
  const escrowAbi = abis.escrowV2 ?? abis.escrow;

  if (!plan?.txs?.length || plan.txs.length !== plan.steps?.length) {
    throw bad('steps do not match transactions');
  }
  return plan.txs.map((tx, i) => {
    const { kind } = plan.steps[i];
    if (tx.chainId !== BASE_CHAIN_ID) throw bad('wrong chain');
    if (BigInt(tx.value ?? 0) !== 0n) throw bad('carries ETH');

    if (kind === 'approve') {
      if (!same(tx.to, BASE_USDC_ADDRESS)) throw bad('approve target');
      const { functionName, args } = decodeFunctionData({
        abi: erc20Abi,
        data: tx.data,
      });
      if (
        functionName !== 'approve' ||
        !same(args[0], escrow) ||
        amount == null ||
        args[1] !== amount
      )
        throw bad('approve arguments');
    } else {
      if (!same(tx.to, escrow)) throw bad(`${kind} target`);
      const { functionName, args } = decodeFunctionData({
        abi: escrowAbi,
        data: tx.data,
      });
      if (kind === 'createDeposit') {
        const params = args?.[0];
        if (
          functionName !== 'createDeposit' ||
          amount == null ||
          !same(params?.token, BASE_USDC_ADDRESS) ||
          params?.amount !== amount
        )
          throw bad('createDeposit arguments');
      } else if (WITHDRAW_FUNCTIONS[kind]) {
        if (
          functionName !== WITHDRAW_FUNCTIONS[kind] ||
          depositId == null ||
          args[0] !== onchainId(depositId)
        )
          throw bad(`${kind} arguments`);
      } else {
        throw bad(`unknown step ${kind}`);
      }
    }
    return { kind, call: { to: tx.to, data: tx.data, value: 0n } };
  });
}

// Composite ids are `<escrow>_<number>`.
const onchainId = depositId => BigInt(String(depositId).split('_').pop());

// A sale with under a cent left is finished: Peer closes it and keeps the rest.
const DUST_MICROS = 10_000n;

/**
 * USDC to sell so the payee still gets what `amount` pays at the market rate:
 * the sender covers the discount that draws a buyer sooner.
 */
export const saleAmountFor = (amount, premiumBps) =>
  premiumBps ? sdk().sellAmountForPremium(amount, premiumBps) : amount;

export async function prepareSale({
  amount,
  platform,
  currency,
  payee,
  premiumBps,
}) {
  const plan = await getPeer().sell.prepare({
    amount,
    receive: { platform, currency, payee },
    // No intentAmountRange: the SDK then lets several buyers each take a part,
    // from 1 USDC up. A sale one buyer must take whole can wait a long time.
    ...(premiumBps ? { premiumBps } : {}),
  });
  return validatePlan(plan, { amount });
}

/** The sale a successful createDeposit step made, from that step's own logs. */
export function resolveDeposit({ sender, transactionHash, logs }) {
  const { pad, parseEventLogs } = require('viem');
  const { abis } = sdk().getContracts(BASE_CHAIN_ID, PEER_ENVIRONMENT);
  const depositor = pad(sender).toLowerCase();
  const own = parseEventLogs({
    abi: abis.escrowV2 ?? abis.escrow,
    eventName: 'DepositReceived',
    logs,
  }).filter(log => log.topics[2]?.toLowerCase() === depositor);
  return getPeer().sell.finalizePrepared({
    transactionHash,
    status: 'success',
    logs: own,
  }).depositId;
}

const SALE_FIELDS = `
  id remainingDeposits outstandingIntentAmount totalAmountTaken
  totalWithdrawn txHash
  intents(where: { status: { _eq: "SIGNALED" } }) { expiryTime }`;

async function querySales(where, variables) {
  const { IndexerClient, defaultIndexerEndpoint } = sdk();
  const { Deposit } = await new IndexerClient(
    defaultIndexerEndpoint(PEER_ENVIRONMENT.toUpperCase()),
  ).query({
    query: `query ($value: String!) {
      Deposit(where: { ${where} }) { ${SALE_FIELDS} }
    }`,
    variables,
  });
  return (Deposit ?? []).map(toUntaggedOrder);
}

// The SDK hides a sale it does not recognize as its own: one paying a premium
// whose attribution tag the indexer missed. The money is still the user's, so
// read it unfiltered rather than wait for it forever.
function toUntaggedOrder(row) {
  const remaining = BigInt(row.remainingDeposits ?? 0);
  const pendingAmount = BigInt(row.outstandingIntentAmount ?? 0);
  const filledAmount = BigInt(row.totalAmountTaken ?? 0);
  const returnedAmount = BigInt(row.totalWithdrawn ?? 0);
  const isInFlight = remaining >= DUST_MICROS || pendingAmount > 0n;
  // A buyer who never paid stops holding the money once their time is up.
  const now = Date.now() / 1000;
  const abandoned =
    pendingAmount > 0n &&
    row.intents?.length > 0 &&
    row.intents.every(i => Number(i.expiryTime) > 0 && i.expiryTime <= now);
  const state = isInFlight
    ? filledAmount > 0n
      ? 'delivering'
      : pendingAmount > 0n
      ? 'matched'
      : 'awaiting-buyer'
    : returnedAmount > 0n
    ? 'returned'
    : 'delivered';
  return {
    depositId: row.id,
    untagged: true,
    abandoned,
    state,
    nextActions: !isInFlight
      ? []
      : pendingAmount > 0n && !abandoned
      ? ['wait']
      : ['wait', 'withdraw'],
    explain: () => '',
    isInFlight,
    withdrawn: state === 'returned',
    totalAmount: remaining + pendingAmount + filledAmount + returnedAmount,
    filledAmount,
    pendingAmount,
    returnedAmount,
    createdTxHash: row.txHash,
    fills: [],
  };
}

// Peer's escrow closes a sale on the payment that leaves this much or less
// (its `dustThreshold`) and keeps the rest.
const CLOSED_MICROS = 100_000n;

// The SDK calls such a sale open until under a cent is left, though it can
// neither be bought nor withdrawn any more.
function settleDust(order) {
  const left =
    order.totalAmount -
    order.filledAmount -
    order.pendingAmount -
    order.returnedAmount;
  const closed =
    order.isInFlight &&
    order.filledAmount > 0n &&
    order.pendingAmount === 0n &&
    left <= CLOSED_MICROS;
  return closed
    ? { ...order, state: 'delivered', isInFlight: false, nextActions: [] }
    : order;
}

async function readOrder(depositId) {
  try {
    return settleDust(await getPeer().sell.order(depositId));
  } catch (err) {
    if (err?.code !== 'ORDER_NOT_FOUND') throw err;
    const [order] = await querySales('id: { _eq: $value }', {
      value: String(depositId).toLowerCase(),
    });
    if (!order) throw err;
    return settleDust(order);
  }
}

// The SDK refuses to prepare anything for a sale it does not recognize.
function untaggedWithdrawal({ depositId, abandoned }) {
  const { encodeFunctionData } = require('viem');
  const { addresses, abis } = sdk().getContracts(
    BASE_CHAIN_ID,
    PEER_ENVIRONMENT,
  );
  const kinds = [
    ...(abandoned ? ['pruneExpiredIntents'] : []),
    'withdrawDeposit',
  ];
  return {
    steps: kinds.map(kind => ({ kind })),
    txs: kinds.map(kind => ({
      to: addresses.escrowV2 ?? addresses.escrow,
      value: 0n,
      chainId: BASE_CHAIN_ID,
      data: encodeFunctionData({
        abi: abis.escrowV2 ?? abis.escrow,
        functionName: WITHDRAW_FUNCTIONS[kind],
        args: [onchainId(depositId)],
      }),
    })),
  };
}

/** Withdraws everything not held by a live buyer. */
export async function prepareWithdrawal(depositId) {
  const order = await readOrder(depositId);
  if (!order.nextActions.includes('withdraw')) {
    throw baseError(
      order.pendingAmount > 0n
        ? 'ACTIVE_INTENT_BLOCKS_WITHDRAWAL'
        : 'NOTHING_TO_WITHDRAW',
    );
  }
  if (order.untagged)
    return validatePlan(untaggedWithdrawal(order), { depositId });
  // A held part stays with its buyer: take back only what is free.
  const free =
    order.totalAmount -
    order.filledAmount -
    order.pendingAmount -
    order.returnedAmount;
  if (order.pendingAmount > 0n && free <= 0n) {
    throw baseError('ACTIVE_INTENT_BLOCKS_WITHDRAWAL');
  }
  const plan = await getPeer().sell.prepareWithdraw(
    depositId,
    order.pendingAmount > 0n ? { amount: free } : undefined,
  );
  return validatePlan(plan, { depositId });
}

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * An order as plain JSON: bigints become decimal strings and `explain()` its
 * sentence, so it can be stored and compared.
 */
export function snapshotOrder(order) {
  const s = value => (value == null ? null : value.toString());
  return {
    depositId: order.depositId,
    state: order.state,
    nextActions: [...order.nextActions],
    explanation: order.explain(),
    isInFlight: !!order.isInFlight,
    withdrawn: !!order.withdrawn,
    totalAmount: s(order.totalAmount),
    filledAmount: s(order.filledAmount),
    pendingAmount: s(order.pendingAmount),
    returnedAmount: s(order.returnedAmount),
    matchedAt: order.matchedAt ?? null,
    deliveredAt: order.deliveredAt ?? null,
    createdTxHash: order.createdTxHash ?? null,
    fills: order.fills.map(f => ({
      intentHash: f.intentHash ?? null,
      status: f.status,
      amount: s(f.amount),
      currency: f.currency ?? null,
      fiatPaid: f.fiatPaid ?? null,
      paidCurrency: f.paidCurrency ?? null,
      fiatOwed: f.fiatOwed ?? null,
      expiresAt: f.expiresAt ?? null,
      signaledAt: f.signaledAt ?? null,
      fulfilledAt: f.fulfilledAt ?? null,
    })),
    payouts: (order.payouts || []).map(p => ({
      platform: p.platform ?? null,
      currency: p.currency ?? null,
    })),
  };
}

export const getOrder = async depositId =>
  snapshotOrder(await readOrder(depositId));

/** Open sales of an address, including any the SDK does not recognize. */
export async function listOrders(owner) {
  const orders = await getPeer().sell.orders(owner, { inFlight: true });
  const known = new Set(orders.map(o => o.depositId.toLowerCase()));
  const others = await querySales('depositor: { _ilike: $value }', {
    value: owner,
  });
  return [...orders, ...others.filter(o => !known.has(o.depositId))]
    .map(settleDust)
    .filter(o => o.isInFlight)
    .map(snapshotOrder);
}

/**
 * What the payee would get right now. An estimate: the rate is only fixed when
 * a buyer takes the order.
 */
export async function estimatePayout({ amount, platform, currency }) {
  const e = await getPeer().sell.estimate({ amount, platform, currency });
  return {
    receiveAmount: e.receiveAmount,
    rate: e.rate,
    currency: e.currency,
    stale: !!e.stale,
    // Median seconds until a buyer pays, from recent sales; null if unknown.
    etaSeconds: e.eta?.seconds ?? null,
  };
}
