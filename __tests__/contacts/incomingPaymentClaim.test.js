import {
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
});
