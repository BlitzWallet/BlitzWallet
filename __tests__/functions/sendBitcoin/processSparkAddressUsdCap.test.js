// Issue #1068: a USD-funded swap never asks for more dollars than are held.
const mockSimulateSwap = jest.fn();
jest.mock('../../../app/functions/spark/flashnet', () => {
  const math = jest.requireActual(
    '../../../app/functions/spark/swapAmountUtils',
  );
  return {
    ...math,
    simulateSwap: (...args) => mockSimulateSwap(...args),
  };
});
jest.mock('../../../app/functions/spark/payments', () => ({
  sparkPaymenWrapper: jest.fn(),
}));
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));

import processSparkAddress from '../../../app/components/admin/homeComponents/sendBitcoin/functions/processSparkAddress';
import {
  dollarsToSats,
  usdToBtcSwapAmountIn,
} from '../../../app/functions/spark/swapAmountUtils';

const PRICE = 1000; // micro-dollars per sat: 1 sat = $0.001

async function runUsdSwap({ amountSat, balanceDollars, cappedOutput }) {
  mockSimulateSwap.mockReset();
  mockSimulateSwap.mockResolvedValueOnce({
    didWork: true,
    simulation: { feePaidAssetIn: 0, priceImpact: '0' },
  });
  mockSimulateSwap.mockResolvedValueOnce({
    didWork: true,
    simulation: {
      feePaidAssetIn: 0,
      priceImpact: '0',
      expectedOutput: cappedOutput,
    },
  });
  return processSparkAddress(
    { address: { address: 'spark1receiver', expectedReceive: 'sats' } },
    {
      masterInfoObject: {},
      comingFromAccept: true,
      enteredPaymentInfo: { amount: amountSat },
      paymentInfo: {},
      seletctedToken: {},
      sparkInformation: { sparkAddress: 'spark1me' },
      t: k => k,
      usablePaymentMethod: 'USD',
      bitcoinBalance: 0,
      dollarBalanceSat: dollarsToSats(balanceDollars, PRICE),
      poolInfoRef: { currentPriceAInB: PRICE, lpPublicKey: 'pool' },
      swapLimits: { bitcoin: 0, usd: 0 },
      min_usd_swap_amount: 0,
    },
  );
}

async function swapAmountIn(args) {
  await runUsdSwap(args);
  return mockSimulateSwap.mock.calls[0][1].amountIn;
}

describe('processSparkAddress USD -> BTC swap input', () => {
  it('caps at the balance after rounding to the cent', async () => {
    // $2.606 wanted, $2.605 held: capped to 2.605, which used to round to 2.61.
    expect(await swapAmountIn({ amountSat: 2606, balanceDollars: 2.605 })).toBe(
      2605000,
    );
  });

  it('keeps the cent-rounded amount when it fits', async () => {
    expect(await swapAmountIn({ amountSat: 2600, balanceDollars: 2.605 })).toBe(
      2600000,
    );
    expect(await swapAmountIn({ amountSat: 1004, balanceDollars: 5 })).toBe(
      1000000,
    );
  });

  it('allows exactly the whole balance', async () => {
    expect(await swapAmountIn({ amountSat: 2010, balanceDollars: 2.01 })).toBe(
      2010000,
    );
  });
});

describe('USD -> BTC swap cut to the dollar balance', () => {
  it('prices the cut swap and reports the sats the receiver gets', async () => {
    // $2.60 wanted from $2.605: the send buffer needs $2.612, so the swap
    // spends the whole $2.605 and returns fewer sats than the 2,600 asked.
    const result = await runUsdSwap({
      amountSat: 2600,
      balanceDollars: 2.605,
      cappedOutput: '2592',
    });
    expect(mockSimulateSwap).toHaveBeenCalledTimes(2);
    expect(mockSimulateSwap.mock.calls[1][1].amountIn).toBe(2605000);
    expect(result.swapPaymentQuote.expectedSatsOut).toBe(2592);
  });

  it('leaves the amount alone when the cut swap still covers it', async () => {
    const result = await runUsdSwap({
      amountSat: 2600,
      balanceDollars: 2.605,
      cappedOutput: '2630',
    });
    expect(result.swapPaymentQuote.expectedSatsOut).toBeUndefined();
  });

  it('simulates once when the balance covers the buffered swap', async () => {
    const result = await runUsdSwap({ amountSat: 1000, balanceDollars: 5 });
    expect(mockSimulateSwap).toHaveBeenCalledTimes(1);
    expect(result.swapPaymentQuote.expectedSatsOut).toBeUndefined();
  });
});

describe('usdToBtcSwapAmountIn', () => {
  const quote = { amountIn: 2600000, satFee: 0, dollarBalanceSat: 2605 };

  it('buffers the quote when the balance allows', () => {
    expect(
      usdToBtcSwapAmountIn({
        swapPaymentQuote: { ...quote, dollarBalanceSat: 5000 },
        currentPriceAInB: PRICE,
      }),
    ).toEqual({ amountIn: 2611700, capped: false });
  });

  it('adds the swap fee in micro-dollars, not dollars', () => {
    // 14.3 sats at PRICE is $0.0143 = 14,300 micro-dollars (0.55% of $2.60).
    // Before the fix it was added as 0.0143, i.e. nothing.
    expect(
      usdToBtcSwapAmountIn({
        swapPaymentQuote: { ...quote, satFee: 14.3, dollarBalanceSat: 5000 },
        currentPriceAInB: PRICE,
      }),
    ).toEqual({ amountIn: 2626064, capped: false });
  });

  it('reports capped when fee plus buffer exceed the balance', () => {
    // $2.612 covers $2.60 + buffer ($2.6117) when the fee is ignored; counting
    // the fee it needs $2.626, so the swap is cut to the balance.
    expect(
      usdToBtcSwapAmountIn({
        swapPaymentQuote: { ...quote, satFee: 14.3, dollarBalanceSat: 2612 },
        currentPriceAInB: PRICE,
      }),
    ).toEqual({ amountIn: 2612000, capped: true });
  });

  it('caps at the balance and says so', () => {
    expect(
      usdToBtcSwapAmountIn({
        swapPaymentQuote: quote,
        currentPriceAInB: PRICE,
      }),
    ).toEqual({ amountIn: 2605000, capped: true });
  });
});

describe('processSparkAddress USD cap with a moved price', () => {
  const {
    setDollarBalanceToken,
  } = require('../../../app/functions/spark/balanceStore');
  afterEach(() => setDollarBalanceToken(0));

  it('caps at the exact token balance, not the sats round trip', async () => {
    // $2.605 held, but dollarBalanceSat was priced 0.1% higher: the round
    // trip reads $2.6076, more than is held, and validation rejected it.
    setDollarBalanceToken(2605000);
    mockSimulateSwap.mockReset();
    mockSimulateSwap.mockResolvedValue({
      didWork: true,
      simulation: { feePaidAssetIn: 0, priceImpact: '0', expectedOutput: 0 },
    });
    await processSparkAddress(
      { address: { address: 'spark1receiver', expectedReceive: 'sats' } },
      {
        masterInfoObject: {},
        comingFromAccept: true,
        enteredPaymentInfo: { amount: 2610 },
        paymentInfo: {},
        seletctedToken: {},
        sparkInformation: { sparkAddress: 'spark1me' },
        t: k => k,
        usablePaymentMethod: 'USD',
        bitcoinBalance: 0,
        dollarBalanceSat: dollarsToSats(2.605, PRICE / 1.001),
        poolInfoRef: { currentPriceAInB: PRICE, lpPublicKey: 'pool' },
        swapLimits: { bitcoin: 0, usd: 0 },
        min_usd_swap_amount: 0,
      },
    );
    expect(mockSimulateSwap.mock.calls[0][1].amountIn).toBe(2605000);
  });
});
