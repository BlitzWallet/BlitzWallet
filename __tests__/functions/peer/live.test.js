// Read-only checks against live Base, the bundler and Peer. No funds, no
// signatures that could move any: a new random key every run.
//   PEER_LIVE=1 npx jest __tests__/functions/peer/live
import { erc20Abi } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  attributionSuffix,
  getStepOutcome,
  previewFee,
  stepNonceKey,
  submitStep,
} from '../../../app/functions/peer/baseClient';
import {
  estimatePayout,
  getOrder,
  getPlatforms,
  prepareSale,
} from '../../../app/functions/peer/peerClient';
import { MAX_GAS_FEE_MICROS } from '../../../app/functions/peer/constants';

// Not `process.env.X`: the dotenv plugin would bake that in at transform time.
const { env } = process;
const live = env.PEER_LIVE ? describe : describe.skip;
const signer = privateKeyToAccount(generatePrivateKey());
const AMOUNT = 5_000_000n;

live('live services', () => {
  jest.setTimeout(90_000);

  it('estimates the gas fee for a real Peer plan in USDC', async () => {
    const steps = await prepareSale({
      amount: AMOUNT,
      platform: 'zelle',
      currency: 'USD',
      payee: 'blitz-integration-test@example.com',
      singleBuyer: true,
      premiumBps: 100,
    });
    expect(steps.map(s => s.kind)).toEqual(['approve', 'createDeposit']);
    // A premium sale is only recognized by its tag.
    expect(attributionSuffix(steps[1].call.data)).not.toBe('');
    const fee = await previewFee(
      signer,
      steps.map(s => s.call),
      { previewFunds: AMOUNT + MAX_GAS_FEE_MICROS },
    );
    console.log(`network fee ceiling: ${Number(fee) / 1e6} USDC`);
    expect(fee).toBeGreaterThan(0n);
    expect(fee).toBeLessThan(MAX_GAS_FEE_MICROS);
  });

  it('refuses to submit without USDC instead of asking for ETH', async () => {
    const onSigned = jest.fn();
    const { encodeFunctionData } = require('viem');
    const call = {
      to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'transfer',
        args: [signer.address, 0n],
      }),
    };
    await expect(
      submitStep(signer, () => [call], stepNonceKey('live', 'x', 0), onSigned),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_USDC' });
    expect(onSigned).not.toHaveBeenCalled();
  });

  it('reads an unused step as absent', async () => {
    expect(
      await getStepOutcome({
        sender: signer.address,
        nonceKey: stepNonceKey('live', 'x', 0),
        userOpHash: `0x${'ab'.repeat(32)}`,
        startBlock: '1',
      }),
    ).toEqual({ status: 'absent' });
  });

  it('estimates a payout on every supported platform', async () => {
    for (const { platform, currencies } of getPlatforms()) {
      const e = await estimatePayout({
        amount: AMOUNT,
        platform,
        currency: currencies[0],
      });
      expect(e.receiveAmount).toBeGreaterThan(0);
    }
  });

  it('reports a missing order as ORDER_NOT_FOUND', async () => {
    await expect(
      getOrder('0x777777779d229cdf3110e9de47943791c26300ef_999999999'),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  });
});
