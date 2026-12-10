import { USDB_TOKEN_ID } from '../../constants';

// Decides who/what a payment toast is about. Pure: no hooks, no formatting.
// Local contact list wins over the payload's remoteContactPayment; with
// neither, the icon falls back to the asset (bitcoin / dollars / token).
export function resolvePaymentToast(toast, { contacts = [], tokens = {} }) {
  const contact = toast.sendingUUID
    ? contacts.find(c => c.uuid === toast.sendingUUID) ||
      (toast.remoteContactPayment?.uuid === toast.sendingUUID
        ? toast.remoteContactPayment
        : null)
    : null;

  if (contact) {
    return {
      iconKind: 'contact',
      label: contact.name || contact.uniqueName,
      contact,
    };
  }
  if (toast.isSARPayment) {
    return {
      iconKind: 'bitcoin',
      labelKey: 'screens.inAccount.sendAndReplace.toastMessageTitle',
    };
  }
  if (toast.isLRC20Payment) {
    if (toast.LRC20Token === USDB_TOKEN_ID) {
      return { iconKind: 'dollar', labelKey: 'constants.dollars_upper' };
    }
    const token = tokens[toast.LRC20Token];
    return {
      iconKind: 'token',
      label: token?.tokenMetadata?.tokenTicker,
      token,
      tokenId: toast.LRC20Token,
    };
  }
  return { iconKind: 'bitcoin', labelKey: 'constants.bitcoin_upper' };
}
