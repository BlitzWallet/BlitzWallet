// Bitcoin only mode: the payment wrapper refuses dollar and token sends even if
// a screen forgot to force BTC.
jest.mock('../../../app/functions/spark', () => ({
  sendSparkLightningPayment: jest.fn(),
  sendSparkTokens: jest.fn(),
}));
jest.mock('../../../app/functions/spark/flashnet', () => ({
  payLightningWithToken: jest.fn(),
  executeSwap: jest.fn(),
  USD_ASSET_ADDRESS: 'usd',
}));
jest.mock('../../../app/functions/spark/waitForSwapCompletion', () => ({}));
jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({}));
jest.mock('../../../app/functions/spark/transactions', () => ({}));
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async () => null),
}));
jest.mock('../../../context-store/sparkContext', () => ({
  isSendingPayingEventEmiiter: { emit: jest.fn() },
  SENDING_PAYMENT_EVENT_NAME: 'x',
}));

const { sparkPaymenWrapper } = require('../../../app/functions/spark/payments');
const { payLightningWithToken } = require('../../../app/functions/spark/flashnet');
const { sendSparkTokens } = require('../../../app/functions/spark');

const btcOnly = { bitcoinOnlyMode: true };

it('blocks a dollar-funded send in bitcoin-only mode', async () => {
  const result = await sparkPaymenWrapper({
    paymentType: 'lightning',
    amountSats: 100,
    masterInfoObject: btcOnly,
    usablePaymentMethod: 'USD',
    sparkInformation: {},
  });
  expect(result).toMatchObject({ didWork: false, outcome: 'failed' });
  expect(payLightningWithToken).not.toHaveBeenCalled();
});

it('blocks a token send in bitcoin-only mode', async () => {
  const result = await sparkPaymenWrapper({
    paymentType: 'lrc20',
    amountSats: 100,
    masterInfoObject: btcOnly,
    sparkInformation: {},
  });
  expect(result).toMatchObject({ didWork: false, outcome: 'failed' });
  expect(sendSparkTokens).not.toHaveBeenCalled();
});
