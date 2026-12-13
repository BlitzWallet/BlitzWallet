jest.mock('../../../app/constants', () => ({ USDB_TOKEN_ID: 'usdb' }));

const { mapBreezPayment } = require('../../../app/functions/spark/paymentMapper');

// A USD bulk send (gifts, contact bulk pay) is one token tx with an output per
// recipient. Breez reports each output; the second is keyed `${hash}:1`.
const output = id => ({
  id,
  method: 'token',
  paymentType: 'send',
  status: 'completed',
  amount: 1000000n,
  fees: 0n,
  timestamp: 1796943210,
  details: { type: 'token', txHash: 'tx-hash' },
});

describe('mapBreezPayment bulk-send hiding', () => {
  it('drops every output of a token tx whose hash is hidden', () => {
    const ctx = {
      accountId: 'acct',
      mode: 'INSERT_FULL',
      isHidden: id => id === 'tx-hash',
    };
    expect(mapBreezPayment(output('tx-hash:0'), ctx)).toBeNull();
    expect(mapBreezPayment(output('tx-hash:1'), ctx)).toBeNull();
  });

  it('keeps the output when the hash is not hidden', () => {
    const ctx = { accountId: 'acct', mode: 'INSERT_FULL', isHidden: () => false };
    expect(mapBreezPayment(output('tx-hash:1'), ctx)).not.toBeNull();
  });
});
