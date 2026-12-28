// A send funded by a USD -> BTC swap stores that swap's ids on the payment row,
// so the details sheet and support email can show the Flashnet quote.
jest.mock('../../../app/functions/spark', () => ({
  sendSparkPayment: jest.fn(async () => ({
    didWork: true,
    response: { id: 'pay-1', updatedTime: 1_700_000_000_000 },
    payment: { fees: 0 },
  })),
  sendSparkTokens: jest.fn(async () => ({ didWork: true, response: 'tx-1' })),
}));
jest.mock('../../../app/functions/spark/flashnet', () => ({
  ...jest.requireActual('../../../app/functions/spark/swapAmountUtils'),
  executeSwap: jest.fn(async () => ({
    didWork: true,
    swap: {
      swapId: 'q_1',
      inboundTransferId: 'deposit-1',
      outboundTransferId: 'payout-1',
      amountOut: '2238',
      feeAmount: '0',
    },
  })),
  microsToSats: jest.fn(() => 0),
  USD_ASSET_ADDRESS: 'usd',
}));
jest.mock('../../../app/functions/spark/swapAmountUtils', () => ({
  usdToBtcSwapAmountIn: jest.fn(() => ({ amountIn: 1_019_568 })),
}));
jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({
  linkTxs: jest.fn(),
  unlinkTxs: jest.fn(),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(async () => true),
}));
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async () => null),
}));
jest.mock('../../../context-store/sparkContext', () => ({
  isSendingPayingEventEmiiter: { emit: jest.fn() },
  SENDING_PAYMENT_EVENT_NAME: 'x',
}));

const { sparkPaymenWrapper } = require('../../../app/functions/spark/payments');
const {
  bulkUpdateSparkTransactions,
} = require('../../../app/functions/spark/transactions');

it('stores the funding swap ids on a USD-funded spark send', async () => {
  const result = await sparkPaymenWrapper({
    paymentType: 'spark',
    address: 'spark1recipient',
    amountSats: 2200,
    masterInfoObject: {},
    usablePaymentMethod: 'USD',
    swapPaymentQuote: { amountIn: 1_000_000 },
    paymentInfo: { data: { expectedReceive: 'sats' } },
    poolInfoRef: { currentPriceAInB: 447 },
    sparkInformation: { identityPubKey: 'acc' },
    mnemonic: 'm',
  });

  expect(result.didWork).toBe(true);
  expect(result.response.details).toMatchObject({
    quoteId: 'q_1',
    swapDepositTxId: 'deposit-1',
    swapPayoutTxId: 'payout-1',
  });
  expect(result.response.details.swapId).toBeUndefined();
  expect(bulkUpdateSparkTransactions.mock.calls[0][0][0].details.quoteId).toBe(
    'q_1',
  );
});

it('reports the sats delivered as a number when the swap falls short', async () => {
  const result = await sparkPaymenWrapper({
    paymentType: 'spark',
    address: 'spark1recipient',
    amountSats: 2300, // the swap pays out '2238'
    masterInfoObject: {},
    usablePaymentMethod: 'USD',
    swapPaymentQuote: { amountIn: 1_000_000 },
    paymentInfo: { data: { expectedReceive: 'sats' } },
    poolInfoRef: { currentPriceAInB: 447 },
    sparkInformation: { identityPubKey: 'acc' },
    mnemonic: 'm',
  });

  // Pools add this to their total: a string would be glued onto it.
  expect(result.amountOutSats).toBe(2238);
});

describe('dollars paid from bitcoin', () => {
  const { sendSparkTokens } = require('../../../app/functions/spark');
  const { executeSwap } = require('../../../app/functions/spark/flashnet');
  // $5 at $100,000 when Pay was tapped; bitcoin is $99,000 by the slide.
  const send = extra => {
    sendSparkTokens.mockClear();
    executeSwap.mockClear();
    executeSwap.mockResolvedValueOnce({
      didWork: true,
      swap: { swapId: 'q', amountOut: '5010000', feeAmount: '0' },
    });
    return sparkPaymenWrapper({
      paymentType: 'spark',
      address: 'spark1recipient',
      amountSats: 5000,
      masterInfoObject: {},
      usablePaymentMethod: 'BTC',
      swapPaymentQuote: { amountIn: 5000, satFee: 28, bitcoinBalance: 1e6 },
      paymentInfo: { data: { expectedReceive: 'tokens' } },
      poolInfoRef: { currentPriceAInB: 990 },
      sparkInformation: { identityPubKey: 'acc' },
      mnemonic: 'm',
      ...extra,
    });
  };

  it('delivers exactly the dollars a contact requested', async () => {
    await send({ requestedUsdbMicros: 5_000_000 });
    expect(executeSwap.mock.calls[0][1].requiredOut).toBe(5_000_000);
    expect(sendSparkTokens.mock.calls[0][0].tokenAmount).toBe(5_000_000);
  });

  it('other sends still deliver their sats at the current price', async () => {
    await send();
    expect(executeSwap.mock.calls[0][1].requiredOut).toBe(4_950_000);
    expect(sendSparkTokens.mock.calls[0][0].tokenAmount).toBe(4_950_000);
  });
});
