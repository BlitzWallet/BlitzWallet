// Base reads and gasless execution. The account is the seed's own EOA
// upgraded in place with EIP-7702, so its address never changes, and Circle's
// Paymaster takes the gas in USDC through a permit bounded to that one fee.
// There is no ETH fallback: without the Paymaster nothing is submitted.
import {
  BASE_BUNDLER_URL,
  BASE_CHAIN_ID,
  BASE_RPC_URLS,
  BASE_USDC_ADDRESS,
  ENTRY_POINT_ADDRESS,
  MAX_GAS_FEE_MICROS,
  PAYMASTER_ADDRESS,
} from './constants';

// Circle's documented limits for the permit check and the refund transfer.
const PAYMASTER_VERIFICATION_GAS = 200_000n;
const PAYMASTER_POST_OP_GAS = 35_000n;
// Circle adds a 10% surcharge and the ETH price moves between signing and
// inclusion. Whatever is not used is refunded in the same transaction.
const FEE_HEADROOM_PCT = 125n;
// Coinbase's Base RPC serves at most 1,000 blocks per log query. An operation
// normally lands seconds after its start block, so the first query finds it.
const LOG_RANGE = 999n;
// FiatToken's balanceAndBlacklistStates mapping, used for fee previews only.
const USDC_BALANCE_SLOT = 9n;

const PAYMASTER_ABI = [
  {
    type: 'function',
    name: 'fetchPrice',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'additionalGasCharge',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
];
const PERMIT_NONCES_ABI = [
  {
    type: 'function',
    name: 'nonces',
    stateMutability: 'view',
    inputs: [{ type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
];
const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export const baseError = (code, message, cause) =>
  Object.assign(new Error(message || code), { code, cause });

export function baseTransport() {
  const { fallback, http } = require('viem');
  return fallback(BASE_RPC_URLS.map(url => http(url)));
}

let clients = null;
function getClients() {
  if (!clients) {
    const { createClient, createPublicClient, http } = require('viem');
    const { base } = require('viem/chains');
    clients = {
      chain: createPublicClient({ chain: base, transport: baseTransport() }),
      bundler: createClient({ chain: base, transport: http(BASE_BUNDLER_URL) }),
    };
  }
  return clients;
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export function getUsdcBalance(address) {
  const { erc20Abi } = require('viem');
  return getClients().chain.readContract({
    address: BASE_USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [address],
  });
}

export function getUsdcAllowance(owner, spender) {
  const { erc20Abi } = require('viem');
  return getClients().chain.readContract({
    address: BASE_USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, spender],
  });
}

export function usdcTransferCall(to, amount) {
  const { encodeFunctionData, erc20Abi } = require('viem');
  return {
    to: BASE_USDC_ADDRESS,
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [to, amount],
    }),
  };
}

/**
 * EntryPoint nonce key for one attempt of one step. A key's sequence starts at
 * 0 and can be consumed once, so however often a step is signed again (after a
 * crash, a timeout, a lost response) at most one of the copies can execute.
 */
export function stepNonceKey(opId, step, attempt) {
  const { keccak256, toBytes } = require('viem');
  return BigInt(keccak256(toBytes(`${opId}:${step}:${attempt}`))) >> 72n;
}

const gasTotal = gas =>
  gas.callGasLimit +
  gas.verificationGasLimit +
  gas.preVerificationGas +
  gas.paymasterVerificationGasLimit +
  gas.paymasterPostOpGasLimit;

/** Most USDC (micros) the Paymaster can charge for `gas` at `maxFeePerGas`. */
export function maxFeeMicros({ gas, maxFeePerGas, price, extraGas }) {
  const wei = (gasTotal(gas) + extraGas) * maxFeePerGas;
  const micros = (wei * price) / 10n ** 18n + 1n;
  return (micros * FEE_HEADROOM_PCT) / 100n + 1n;
}

// JSON-RPC error text the bundler returns, mapped to what the user can do.
function toBaseError(err) {
  const text = `${err?.details || ''} ${err?.message || ''} ${
    err?.cause?.message || ''
  }`;
  if (/exceeds balance/i.test(text)) {
    return baseError('INSUFFICIENT_USDC', 'Not enough USDC on Base', err);
  }
  if (/AA3\d|paymaster/i.test(text)) {
    return baseError('PAYMASTER_UNAVAILABLE', 'Paymaster rejected', err);
  }
  if (/replacement|already known|AA25/i.test(text)) {
    return baseError('ALREADY_SUBMITTED', 'Already submitted', err);
  }
  if (/AA\d\d|revert|-325\d\d/i.test(text)) {
    return baseError('OPERATION_REJECTED', 'Operation rejected', err);
  }
  return baseError('BUNDLER_UNAVAILABLE', 'Bundler unreachable', err);
}

async function signPermit(signer, value) {
  const { erc20Abi, maxUint256 } = require('viem');
  const { chain } = getClients();
  const token = { address: BASE_USDC_ADDRESS };
  const [name, nonce] = await Promise.all([
    chain.readContract({ ...token, abi: erc20Abi, functionName: 'name' }),
    chain.readContract({
      ...token,
      abi: PERMIT_NONCES_ABI,
      functionName: 'nonces',
      args: [signer.address],
    }),
  ]);
  return signer.signTypedData({
    domain: {
      name,
      version: '2',
      chainId: BASE_CHAIN_ID,
      verifyingContract: BASE_USDC_ADDRESS,
    },
    types: PERMIT_TYPES,
    primaryType: 'Permit',
    message: {
      owner: signer.address,
      spender: PAYMASTER_ADDRESS,
      value,
      nonce,
      // ERC-4337 forbids reading the clock during validation, so Circle needs
      // no expiry here. The exact `value` and single-use nonce are the bound.
      deadline: maxUint256,
    },
  });
}

async function paymasterFields(signer, value) {
  const { encodePacked } = require('viem');
  const signature = await signPermit(signer, value);
  return {
    paymaster: PAYMASTER_ADDRESS,
    paymasterVerificationGasLimit: PAYMASTER_VERIFICATION_GAS,
    paymasterPostOpGasLimit: PAYMASTER_POST_OP_GAS,
    paymasterData: encodePacked(
      ['uint8', 'address', 'uint256', 'bytes'],
      [0, BASE_USDC_ADDRESS, value, signature],
    ),
  };
}

async function gasPrice() {
  const { chain, bundler } = getClients();
  try {
    const { standard } = await bundler.request({
      method: 'pimlico_getUserOperationGasPrice',
      params: [],
    });
    return {
      maxFeePerGas: BigInt(standard.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(standard.maxPriorityFeePerGas),
    };
  } catch {
    // Bundlers other than Pimlico do not have the method.
    const { maxFeePerGas, maxPriorityFeePerGas } =
      await chain.estimateFeesPerGas();
    return { maxFeePerGas, maxPriorityFeePerGas };
  }
}

// ERC-8021: `<codes><1-byte length><schema 0><marker>` at the end of calldata.
const ATTRIBUTION_MARKER = '80218021802180218021802180218021';

/**
 * Peer tags its transactions at the end of the calldata, and only reads the tag
 * at the end of a user operation. Wrapping a call in the account's `execute`
 * buries it, so it is repeated after the wrapped call, where the ABI ignores it.
 */
export function attributionSuffix(data = '0x') {
  const footer = ATTRIBUTION_MARKER.length + 4;
  if (!data.toLowerCase().endsWith(`00${ATTRIBUTION_MARKER}`)) return '';
  const length = parseInt(data.slice(-footer, -footer + 2), 16) * 2;
  return data.length - 2 >= footer + length
    ? data.slice(-(footer + length))
    : '';
}

const encodeOperation = async (account, calls) =>
  (await account.encodeCalls(calls)) +
  attributionSuffix(calls[calls.length - 1].data);

// Builds the operation with real gas limits and the fee they imply, unsigned.
async function buildOperation(signer, calls, nonceKey, { previewFunds } = {}) {
  const {
    formatUserOperationRequest,
    toSimple7702SmartAccount,
  } = require('viem/account-abstraction');
  const { chain, bundler } = getClients();

  const account = await toSimple7702SmartAccount({
    client: chain,
    owner: signer,
  });
  if (
    !same(account.address, signer.address) ||
    !same(account.entryPoint.address, ENTRY_POINT_ADDRESS)
  ) {
    throw baseError('OPERATION_REJECTED', 'Unexpected Base account setup');
  }

  const [code, txCount, fees, price, extraGas, callData] = await Promise.all([
    chain.getCode({ address: signer.address }),
    chain.getTransactionCount({ address: signer.address }),
    gasPrice(),
    chain.readContract({
      address: PAYMASTER_ADDRESS,
      abi: PAYMASTER_ABI,
      functionName: 'fetchPrice',
    }),
    chain.readContract({
      address: PAYMASTER_ADDRESS,
      abi: PAYMASTER_ABI,
      functionName: 'additionalGasCharge',
    }),
    encodeOperation(account, calls),
  ]);

  const implementation = account.authorization.address;
  const delegated = same(code || '0x', `0xef0100${implementation.slice(2)}`);
  const draft = {
    sender: signer.address,
    nonce: nonceKey << 64n,
    callData,
    ...fees,
    ...(delegated
      ? {}
      : {
          authorization: await signer.signAuthorization({
            address: implementation,
            chainId: BASE_CHAIN_ID,
            nonce: txCount,
          }),
        }),
  };

  let gas;
  try {
    const estimate = await bundler.request({
      method: 'eth_estimateUserOperationGas',
      params: [
        formatUserOperationRequest({
          ...draft,
          ...(await paymasterFields(signer, MAX_GAS_FEE_MICROS)),
          signature: await account.getStubSignature(),
        }),
        ENTRY_POINT_ADDRESS,
        ...(previewFunds
          ? [balanceOverride(signer.address, previewFunds)]
          : []),
      ],
    });
    gas = {
      callGasLimit: BigInt(estimate.callGasLimit),
      verificationGasLimit: BigInt(estimate.verificationGasLimit),
      preVerificationGas: BigInt(estimate.preVerificationGas),
      paymasterVerificationGasLimit: maxOf(
        BigInt(estimate.paymasterVerificationGasLimit ?? 0),
        PAYMASTER_VERIFICATION_GAS,
      ),
      paymasterPostOpGasLimit: maxOf(
        BigInt(estimate.paymasterPostOpGasLimit ?? 0),
        PAYMASTER_POST_OP_GAS,
      ),
    };
  } catch (err) {
    throw toBaseError(err);
  }

  const feeMicros = maxFeeMicros({
    gas,
    maxFeePerGas: fees.maxFeePerGas,
    price,
    extraGas,
  });
  if (feeMicros > MAX_GAS_FEE_MICROS) {
    throw baseError('FEE_TOO_HIGH', `Network fee ${feeMicros} above the cap`);
  }
  return { account, draft: { ...draft, ...gas }, gas, feeMicros };
}

const maxOf = (a, b) => (a > b ? a : b);

function balanceOverride(address, micros) {
  const { encodeAbiParameters, keccak256, numberToHex } = require('viem');
  const slot = keccak256(
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }],
      [address, USDC_BALANCE_SLOT],
    ),
  );
  return {
    [BASE_USDC_ADDRESS]: {
      stateDiff: { [slot]: numberToHex(micros, { size: 32 }) },
    },
  };
}

/**
 * Most USDC (micros) the Paymaster could take to run `calls` right now.
 * `previewFunds` simulates a balance, so the fee can be shown before any USDC
 * has reached Base.
 */
export async function previewFee(signer, calls, { previewFunds } = {}) {
  const { feeMicros } = await buildOperation(
    signer,
    calls,
    stepNonceKey('preview', 'fee', 0),
    { previewFunds },
  );
  return feeMicros;
}

/**
 * Signs one step and hands it to the bundler. `onSigned` receives the hash and
 * must durably save it: it runs before anything is submitted, and if it throws
 * nothing is.
 * @param {(feeMicros: bigint | null) => object[]} getCalls - the calls, given
 *   the most this operation's fee can be (null while that is being estimated)
 */
export async function submitStep(signer, getCalls, nonceKey, onSigned) {
  const {
    formatUserOperationRequest,
    getUserOperationHash,
  } = require('viem/account-abstraction');
  const { chain, bundler } = getClients();

  const built = await buildOperation(signer, getCalls(null), nonceKey);
  // Same calls, only an amount that depends on the fee may differ, so the
  // estimated gas limits still apply.
  const callData = await encodeOperation(
    built.account,
    getCalls(built.feeMicros),
  );
  const operation = {
    ...built.draft,
    callData,
    ...(await paymasterFields(signer, built.feeMicros)),
    ...built.gas,
  };
  operation.signature = await built.account.signUserOperation(operation);

  const userOpHash = getUserOperationHash({
    chainId: BASE_CHAIN_ID,
    entryPointAddress: ENTRY_POINT_ADDRESS,
    entryPointVersion: '0.8',
    userOperation: operation,
  });
  const startBlock = await chain.getBlockNumber();
  await onSigned({
    userOpHash,
    startBlock: startBlock.toString(),
    maxFee: built.feeMicros.toString(),
  });

  try {
    await bundler.request({
      method: 'eth_sendUserOperation',
      params: [formatUserOperationRequest(operation), ENTRY_POINT_ADDRESS],
    });
  } catch (err) {
    throw toBaseError(err);
  }
  return userOpHash;
}

// The operation's own logs: everything between the previous operation's
// closing event (or the start of execution) and its own. Other senders share
// the transaction, so the outer receipt's logs are never used directly.
function ownLogs(receipt, sender, nonce) {
  const { parseEventLogs } = require('viem');
  const { entryPoint08Abi } = require('viem/account-abstraction');
  const events = parseEventLogs({
    abi: entryPoint08Abi,
    eventName: ['UserOperationEvent', 'BeforeExecution'],
    logs: receipt.logs.filter(l => same(l.address, ENTRY_POINT_ADDRESS)),
  });
  const index = events.findIndex(
    e =>
      e.eventName === 'UserOperationEvent' &&
      same(e.args.sender, sender) &&
      e.args.nonce === nonce,
  );
  if (index === -1) return null;
  const from = index > 0 ? events[index - 1].logIndex : -1;
  const to = events[index].logIndex;
  return {
    success: events[index].args.success && receipt.status === 'success',
    logs: receipt.logs.filter(l => l.logIndex > from && l.logIndex < to),
  };
}

// USDC the Paymaster kept: what it pulled minus what it gave back.
function paidFee(receipt, sender) {
  const { erc20Abi, parseEventLogs } = require('viem');
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: 'Transfer',
    logs: receipt.logs.filter(l => same(l.address, BASE_USDC_ADDRESS)),
  });
  return transfers.reduce((sum, { args }) => {
    if (same(args.from, sender) && same(args.to, PAYMASTER_ADDRESS))
      return sum + args.value;
    if (same(args.from, PAYMASTER_ADDRESS) && same(args.to, sender))
      return sum - args.value;
    return sum;
  }, 0n);
}

async function findOperationTx(sender, nonce, startBlock) {
  const { getAbiItem } = require('viem');
  const { entryPoint08Abi } = require('viem/account-abstraction');
  const { chain } = getClients();
  const event = getAbiItem({
    abi: entryPoint08Abi,
    name: 'UserOperationEvent',
  });
  const latest = await chain.getBlockNumber();
  for (let from = BigInt(startBlock); from <= latest; from += LOG_RANGE + 1n) {
    const to = from + LOG_RANGE < latest ? from + LOG_RANGE : latest;
    const logs = await chain.getLogs({
      address: ENTRY_POINT_ADDRESS,
      event,
      args: { sender },
      fromBlock: from,
      toBlock: to,
    });
    const match = logs.find(l => l.args.nonce === nonce);
    if (match) return match.transactionHash;
  }
  return null;
}

/**
 * What happened to a step, decided by the chain. The bundler is only asked
 * for a hint; the nonce says whether any signed copy executed.
 * @returns {Promise<{status: 'absent'} | {status: 'unindexed'} |
 *   {status: 'success'|'reverted', transactionHash: string, blockHash: string,
 *    logs: object[], feeMicros: bigint}>}
 */
export async function getStepOutcome({
  sender,
  nonceKey,
  userOpHash,
  startBlock,
}) {
  const { chain, bundler } = getClients();
  const nonce = nonceKey << 64n;
  const { entryPoint08Abi } = require('viem/account-abstraction');

  let txHash = null;
  if (userOpHash) {
    try {
      const found = await bundler.request({
        method: 'eth_getUserOperationReceipt',
        params: [userOpHash],
      });
      txHash = found?.receipt?.transactionHash ?? null;
    } catch {
      // The chain read below answers without the bundler.
    }
  }
  if (!txHash) {
    const next = await chain.readContract({
      address: ENTRY_POINT_ADDRESS,
      abi: entryPoint08Abi,
      functionName: 'getNonce',
      args: [sender, nonceKey],
    });
    if (next === nonce) return { status: 'absent' };
    txHash = await findOperationTx(sender, nonce, startBlock);
    if (!txHash) return { status: 'unindexed' };
  }

  let receipt;
  try {
    receipt = await chain.getTransactionReceipt({ hash: txHash });
  } catch {
    return { status: 'unindexed' };
  }
  const own = ownLogs(receipt, sender, nonce);
  if (!own) return { status: 'unindexed' };
  return {
    status: own.success ? 'success' : 'reverted',
    transactionHash: receipt.transactionHash,
    blockHash: receipt.blockHash,
    logs: own.logs,
    feeMicros: paidFee(receipt, sender),
  };
}
