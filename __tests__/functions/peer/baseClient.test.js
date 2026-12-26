import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  numberToHex,
  pad,
} from 'viem';
import { entryPoint08Abi, entryPoint08Address } from 'viem/account-abstraction';
import {
  attributionSuffix,
  getStepOutcome,
  maxFeeMicros,
  stepNonceKey,
} from '../../../app/functions/peer/baseClient';
import {
  BASE_USDC_ADDRESS,
  ENTRY_POINT_ADDRESS,
  PAYMASTER_ADDRESS,
} from '../../../app/functions/peer/constants';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ESCROW = '0x777777779d229cdF3110e9de47943791c26300Ef';
const TX = `0x${'11'.repeat(32)}`;
const KEY = stepNonceKey('op', 'createDeposit', 0);
const NONCE = KEY << 64n;

const log = (address, topics, data, logIndex) => ({
  address,
  topics,
  data,
  logIndex: numberToHex(logIndex),
  blockNumber: '0x64',
  blockHash: `0x${'22'.repeat(32)}`,
  transactionHash: TX,
  transactionIndex: '0x0',
  removed: false,
});
const opEvent = (sender, nonce, success, index) =>
  log(
    ENTRY_POINT_ADDRESS,
    encodeEventTopics({
      abi: entryPoint08Abi,
      eventName: 'UserOperationEvent',
      args: { userOpHash: TX, sender, paymaster: PAYMASTER_ADDRESS },
    }),
    encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'bool' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [nonce, success, 1n, 1n],
    ),
    index,
  );
const beforeExecution = index =>
  log(
    ENTRY_POINT_ADDRESS,
    encodeEventTopics({ abi: entryPoint08Abi, eventName: 'BeforeExecution' }),
    '0x',
    index,
  );
const transfer = (from, to, value, index) =>
  log(
    BASE_USDC_ADDRESS,
    encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from, to },
    }),
    pad(numberToHex(value), { size: 32 }),
    index,
  );

const bundle = (success = true) => [
  transfer(ME, PAYMASTER_ADDRESS, 31_338n, 0),
  beforeExecution(1),
  // Another sender's operation in the same transaction.
  transfer(OTHER, ESCROW, 9_000_000n, 2),
  opEvent(OTHER, 5n, true, 3),
  ...(success ? [transfer(ME, ESCROW, 5_000_000n, 4)] : []),
  transfer(PAYMASTER_ADDRESS, ME, 30_611n, 5),
  opEvent(ME, NONCE, success, 6),
];

let rpc;
beforeEach(() => {
  rpc = {
    eth_getUserOperationReceipt: () => ({ receipt: { transactionHash: TX } }),
    eth_blockNumber: () => '0x64',
    eth_getLogs: () => [],
    eth_call: () => pad(numberToHex(NONCE + 1n), { size: 32 }),
    eth_getTransactionReceipt: () => ({
      status: '0x1',
      transactionHash: TX,
      blockHash: `0x${'22'.repeat(32)}`,
      blockNumber: '0x64',
      transactionIndex: '0x0',
      gasUsed: '0x1',
      cumulativeGasUsed: '0x1',
      effectiveGasPrice: '0x1',
      logs: bundle(),
    }),
  };
  global.fetch = jest.fn(async (_, { body }) => {
    const { id, method, params } = JSON.parse(body);
    return new global.Response(
      JSON.stringify({ jsonrpc: '2.0', id, result: rpc[method](params) }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
});

const outcome = () =>
  getStepOutcome({
    sender: ME,
    nonceKey: KEY,
    userOpHash: TX,
    startBlock: '90',
  });

it('pins the EntryPoint viem signs for', () => {
  expect(ENTRY_POINT_ADDRESS).toBe(entryPoint08Address);
});

it('gives every attempt of every step its own nonce key', () => {
  const keys = ['op', 'op2'].flatMap(op =>
    ['approve', 'createDeposit'].flatMap(step =>
      [0, 1].map(n => stepNonceKey(op, step, n)),
    ),
  );
  expect(new Set(keys).size).toBe(8);
  expect(stepNonceKey('op', 'createDeposit', 0)).toBe(KEY);
  expect(KEY < 2n ** 192n).toBe(true);
});

it('bounds the fee to what the Paymaster really pre-charges, plus headroom', () => {
  // Simulated against live Base state: 2,000,000 gas at 0.01 gwei and a price
  // of 1566.8981 pre-charged exactly 31,338 micros.
  const fee = maxFeeMicros({
    gas: {
      callGasLimit: 1_500_000n,
      verificationGasLimit: 150_000n,
      preVerificationGas: 80_000n,
      paymasterVerificationGasLimit: 200_000n,
      paymasterPostOpGasLimit: 35_000n,
    },
    extraGas: 35_000n,
    maxFeePerGas: 10_000_000n,
    price: 1_566_898_100n,
  });
  expect(fee).toBeGreaterThanOrEqual((31_338n * 110n) / 100n);
  expect(fee).toBeLessThan(31_338n * 2n);
});

it("returns only this operation's logs and the fee it really paid", async () => {
  const result = await outcome();
  expect(result.status).toBe('success');
  expect(result.logs.map(l => l.logIndex)).toEqual([4, 5]);
  expect(result.feeMicros).toBe(727n);
});

it('reports a failed operation inside a successful transaction', async () => {
  const base = rpc.eth_getTransactionReceipt();
  rpc.eth_getTransactionReceipt = () => ({ ...base, logs: bundle(false) });
  expect((await outcome()).status).toBe('reverted');
});

it('is absent while the nonce is unused', async () => {
  rpc.eth_getUserOperationReceipt = () => null;
  rpc.eth_call = () => pad(numberToHex(NONCE), { size: 32 });
  expect(await outcome()).toEqual({ status: 'absent' });
});

it('finds the transaction on chain when the bundler lost it', async () => {
  rpc.eth_getUserOperationReceipt = () => null;
  rpc.eth_getLogs = () => [
    opEvent(ME, 1n, true, 0),
    opEvent(ME, NONCE, true, 1),
  ];
  expect((await outcome()).status).toBe('success');
});

it('never calls a used nonce absent when logs lag', async () => {
  rpc.eth_getUserOperationReceipt = () => null;
  expect(await outcome()).toEqual({ status: 'unindexed' });
});

describe('attributionSuffix', () => {
  // The tail of the first real sale: "peer-cash,blitz-wallet,bc_nbn6qkni".
  const TAG =
    '706565722d636173682c626c69747a2d77616c6c65742c62635f6e626e36716b6e69' +
    '220080218021802180218021802180218021';

  it('returns the whole tag, so it can close the user operation too', () => {
    expect(attributionSuffix(`0xabcdef01${'00'.repeat(32)}${TAG}`)).toBe(TAG);
  });

  it('adds nothing to untagged, truncated or empty calldata', () => {
    expect(attributionSuffix('0xa9059cbb')).toBe('');
    expect(attributionSuffix(`0x${TAG.slice(20)}`)).toBe('');
    expect(attributionSuffix(undefined)).toBe('');
  });
});
