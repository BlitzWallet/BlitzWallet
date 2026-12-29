import {
  findReceivedPayment,
  isIncomingPaymentClaim,
  receivedAmount,
} from '../../app/components/admin/homeComponents/contacts/internalComponents/contactsTransactions';
import { PARENT_ACCOUNT_TRANSFER_MARKER } from '../../app/functions/messaging/parentAccountTransferMessage';

describe('contact payment claims', () => {
  it('treats only received, non-request payments as claims', () => {
    expect(isIncomingPaymentClaim({ isRequest: false, didSend: false })).toBe(
      true,
    );
    expect(isIncomingPaymentClaim({ isRequest: false, didSend: true })).toBe(
      false,
    );
    expect(isIncomingPaymentClaim({ isRequest: true, didSend: false })).toBe(
      false,
    );
    expect(isIncomingPaymentClaim({ giftCardInfo: {} })).toBe(false);
    expect(
      isIncomingPaymentClaim({ [PARENT_ACCOUNT_TRANSFER_MARKER]: true }),
    ).toBe(false);
  });

  it('shows no amount until the wallet has the completed payment', () => {
    expect(receivedAmount(undefined)).toBe(null);
    expect(receivedAmount({ status: 'pending', amount: 5 })).toBe(null);
    expect(receivedAmount({ status: 'failed', amount: 5 })).toBe(null);
  });

  it('uses the wallet amount, not the message amount', () => {
    expect(
      receivedAmount({ status: 'completed', amount: 1000, isToken: false }),
    ).toEqual({ sats: 1000 });
    expect(
      receivedAmount({
        status: 'completed',
        amount: 5000000,
        isToken: true,
        decimals: 6,
      }),
    ).toEqual({ dollars: 5 });
  });

  it('treats my request marked paid as a claim, not an open or declined one', () => {
    const mine = { isRequest: true, didSend: true };
    expect(isIncomingPaymentClaim({ ...mine, isRedeemed: true })).toBe(true);
    expect(isIncomingPaymentClaim({ ...mine, isRedeemed: null })).toBe(false);
    expect(isIncomingPaymentClaim({ ...mine, isRedeemed: false })).toBe(false);
    expect(
      isIncomingPaymentClaim({ ...mine, didSend: false, isRedeemed: true }),
    ).toBe(false);
  });

  it('lets one payment mark one request as paid', () => {
    const payment = { status: 'completed', amount: 1000 };
    // One token payment is known by two ids.
    const received = new Map([
      ['hash', payment],
      ['hash:0', payment],
    ]);
    const paidRequest = txid => ({
      message: { isRequest: true, didSend: true, isRedeemed: true, txid },
    });
    const plain = { message: { didSend: false, txid: 'hash' } };
    const find = (messages, i) => findReceivedPayment(messages, i, received);

    expect(find([paidRequest('hash')], 0)).toBe(payment);
    expect(find([paidRequest('other')], 0)).toBeUndefined();
    expect(find([paidRequest()], 0)).toBeUndefined();
    // An older payment reused for a request, whatever order they claim.
    expect(find([paidRequest('hash:0'), plain], 0)).toBeUndefined();
    expect(find([plain, paidRequest('hash:0')], 1)).toBeUndefined();
    expect(find([paidRequest('hash:0'), plain], 1)).toBe(payment);
    // Two requests: the older one keeps it.
    const two = [paidRequest('hash:0'), paidRequest('hash')];
    expect(find(two, 0)).toBeUndefined();
    expect(find(two, 1)).toBe(payment);
    expect(findReceivedPayment(two, 1, null)).toBeUndefined();
  });
});
