import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex } from '@noble/hashes/utils';

export const ACCUMULATION_CHAINS = [
  { id: 'arbitrum', label: 'Arbitrum', assets: ['USDC', 'USDT'] },
  { id: 'base', label: 'Base', assets: ['USDC'] },
  { id: 'bsc', label: 'Binance', assets: ['USDC', 'USDT'] },
  { id: 'ethereum', label: 'Ethereum', assets: ['USDC', 'USDT'] },
  { id: 'optimism', label: 'Optimism', assets: ['USDC', 'USDT'] },
  { id: 'plasma', label: 'Plasma', assets: ['USDT'] },
  { id: 'polygon', label: 'Polygon', assets: ['USDC', 'USDT'] },
  { id: 'solana', label: 'Solana', assets: ['USDC', 'USDT'] },
  { id: 'tron', label: 'Tron', assets: ['USDT'] },
];
// Flip to true to show every BTC route again: BTC as a destination, the
// BTC-vs-dollars choice, and cbBTC under Receive Bitcoin → Other networks.
// Off while Flashnet has no standing-address route to spark:BTC.
export const BTC_ACCUMULATION_TOGGLE = false;

export const ACCUMULATION_DESTINATIONS = BTC_ACCUMULATION_TOGGLE
  ? ['BTC', 'USDB']
  : ['USDB'];

// Bitcoin-backed tokens on other chains. Per FlashNet's route catalog
// (GET /v1/orchestration/routes) these are the only non-native BTC sources
// that deliver BTC on Spark.
export const ACCUMULATION_BTC_SOURCES = BTC_ACCUMULATION_TOGGLE
  ? [
      // { chain: 'ethereum', asset: 'WBTC', name: 'Wrapped Bitcoin' },
      { chain: 'solana', asset: 'cbBTC', name: 'Coinbase BTC' },
      { chain: 'base', asset: 'cbBTC', name: 'Coinbase BTC' },
    ]
  : [];

export const CHAIN_ASSET_ROW_HEIGHT = 52;
export const CHAIN_EXPAND_PADDING = 0;
export const getChainExpandHeight = chainId => {
  const chain = ACCUMULATION_CHAINS.find(c => c.id === chainId);
  if (!chain) return null;
  return chain.assets.length * CHAIN_ASSET_ROW_HEIGHT + CHAIN_EXPAND_PADDING;
};

// Stable key identifying one option.
export const getPairKey = a =>
  `${a.sourceChain}:${a.sourceAsset}:${a.destinationAsset}`;

export const isStandingAddress = a => a?.kind === 'standing';

const inList = (v, list) => list.includes(v);

// Order matters: an order-linked completed deposit beats batchState, and a
// queued refund is never reported as refunded.
export const classifyStandingDeposit = d => {
  if (inList(d?.status, ['completed', 'fallback_delivered'])) return 'converted';
  if (d?.status === 'refunded' || d?.batchState === 'refunded') return 'refunded';
  if (
    inList(d?.status, ['refund_requested', 'refunding']) ||
    d?.batchState === 'refund_requested'
  )
    return 'refund_requested';
  if (
    d?.code === 'standing_tron_refund_requires_operator' ||
    inList(d?.status, ['failed', 'unfulfilled', 'recovery_required'])
  )
    return 'needs_support';
  if (
    !d?.orderId &&
    (inList(d?.status, ['held', 'review_required']) || d?.batchState === 'held')
  )
    return 'held';
  return 'processing';
};

// Exact decimal string from a smallest-unit integer string; no floats.
export const formatDepositAmount = (amount, decimals) => {
  if (decimals == null || !/^\d+$/.test(String(amount ?? ''))) return null;
  const digits = String(amount).replace(/^0+(?=\d)/, '');
  if (!decimals) return digits;
  const padded = digits.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const frac = padded.slice(-decimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
};

const EVM_CHAINS = [
  'ethereum',
  'arbitrum',
  'optimism',
  'base',
  'polygon',
  'bsc',
  'plasma',
];

// EIP-55: a mixed-case address must match its checksum (catches typos);
// all-lower/all-upper carry no checksum and pass.
const isEip55Valid = address => {
  const hex = address.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return true;
  const hash = bytesToHex(keccak_256(hex.toLowerCase()));
  return [...hex].every((c, i) =>
    parseInt(hash[i], 16) >= 8 ? c === c.toUpperCase() : c === c.toLowerCase(),
  );
};

// Mirrors the backend's refund address format check, plus EIP-55 on EVM.
export const isValidRefundAddressFormat = (chain, address) => {
  if (typeof address !== 'string') return false;
  if (EVM_CHAINS.includes(chain))
    return /^0x[0-9a-fA-F]{40}$/.test(address) && isEip55Valid(address);
  if (chain === 'solana') return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  if (chain === 'tron') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);
  if (chain === 'bitcoin')
    return /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(
      address,
    );
  return false;
};

export const formatMinimumUsd = effectiveMinimum => {
  const cents = effectiveMinimum?.usdCents;
  if (typeof cents !== 'string' || !/^\d+$/.test(cents)) return null;
  const digits = cents.replace(/^0+/, '');
  if (!digits) return null;
  const padded = digits.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${whole}.${padded.slice(-2)}`;
};

// Reindex throttle: one rescan per address per 15 min so a user tapping the
// button repeatedly can't spam FlashNet.
export const REINDEX_WINDOW_MS = 15 * 60 * 1000;
export const REINDEX_TIMES_KEY = 'ACCUMULATION_REINDEX_TIMES';

// map: { [depositAddress]: windowStartMs }
export const getReindexThrottle = (map, address, now) => {
  const last = map?.[address];
  if (!last) return { throttled: false, remainingMs: 0 };
  const remainingMs = REINDEX_WINDOW_MS - (now - last);
  return remainingMs > 0
    ? { throttled: true, remainingMs }
    : { throttled: false, remainingMs: 0 };
};

// Robust to FlashNet's unknown `success`/`ok` shape: key off the currency
// arrays + explicit error fields rather than trusting `success` alone.
export const classifyReindexResponse = response => {
  if (
    !response ||
    response.error ||
    response.errorCode ||
    response.errorMessage
  )
    return 'error';
  if (
    Array.isArray(response.triggeredCurrencies) &&
    response.triggeredCurrencies.length
  )
    return 'funds';
  if (response.checkedCurrencies) return 'no_funds';
  return 'error'; // unknown shape → treat as error, don't burn the window
};
