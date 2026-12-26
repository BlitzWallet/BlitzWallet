// Peer escrow deployment. 'production' and 'staging' are both real Base
// mainnet contracts; staging only swaps the escrow, curator and indexer.
export const PEER_ENVIRONMENT = 'production';

// Sending and cashing out to payment apps. Off until a real payment and a
// take-back have both completed on Base. Turning it off stops new payments
// only: ones already started still finish, and stay reachable from Send.
export const PAYMENT_APPS_ENABLED = true;

// Buying USDC through Peer Pay needs merchant endpoints that hold the API key
// and verify webhooks (docs/peer-pay-backend-contract.md). Every buy entry
// point stays hidden until they are deployed and this is flipped.
export const PEER_PAY_ENABLED = false;

// Rails Peer's hosted checkout accepts for buying (no UPI or Alipay).
export const BUY_PLATFORMS = [
  'venmo',
  'cashapp',
  'xmoney',
  'revolut',
  'wise',
  'zelle',
  'paypal',
  'monzo',
  'chime',
];

export const BASE_CHAIN_ID = 8453;
export const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const USDC_DECIMALS = 6;

// Circle Paymaster v0.8 on Base and the matching EntryPoint. Both are checked
// against the values the account and paymaster themselves report in tests.
export const PAYMASTER_ADDRESS = '0x0578cFB241215b77442a541325d6A4E6dFE700Ec';
export const ENTRY_POINT_ADDRESS = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';

// The public endpoints are rate limited: set both variables for a production
// build. Reads fall through the list when an endpoint throttles or is down.
// Coinbase works for BASE_RPC_URL only: its bundler takes EntryPoint v0.6, and
// Circle's Paymaster and this account need v0.8, which Pimlico serves.
export const BASE_RPC_URLS = [
  process.env.BASE_RPC_URL,
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
].filter(Boolean);
export const BASE_BUNDLER_URL =
  process.env.BASE_BUNDLER_URL || 'https://public.pimlico.io/v2/8453/rpc';

// Small sales rarely find a buyer: about half of those of 5-10 USDC are paid
// within a day, against three quarters from 10 (Peer history, 2026-12-26).
// Under 5 USD, Peer also hides them from buyers by default.
export const MIN_SALE_MICROS = 10_000_000n;

// Below this a buyer usually takes longer; the amount screen says so.
export const SMALL_SALE_MICROS = 25_000_000;

// Hard ceiling on the USDC a single permit lets the Paymaster take for gas.
export const MAX_GAS_FEE_MICROS = 2_000_000n;

// Flashnet quotes are created with slippageBps: 50 by the backend.
export const FLASHNET_SLIPPAGE_BPS = 50n;

export const PLATFORM_NAMES = {
  venmo: 'Venmo',
  cashapp: 'Cash App',
  zelle: 'Zelle',
  paypal: 'PayPal',
  revolut: 'Revolut',
  wise: 'Wise',
  chime: 'Chime',
  xmoney: 'X Money',
  monzo: 'Monzo',
  upi: 'UPI',
  alipay: 'Alipay',
};

export const platformName = platform => PLATFORM_NAMES[platform] || platform;
