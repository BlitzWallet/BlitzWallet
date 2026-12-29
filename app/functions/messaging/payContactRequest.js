import i18next from 'i18next';
import { v4 as uuidv4 } from 'uuid';
import { checkSendIntentStatus } from '../spark';
import {
  closePayAttempt,
  markRequestDeclined,
  markRequestPaid,
  openPayAttempt,
} from './cachedMessages';

// Intent ids this app is sending right now: too early to judge them.
const sending = new Set();

// Request uuids whose decline is on its way. Kept here rather than on the card,
// which is remounted when you leave the page or a new message arrives.
const declining = new Set();
const declineListeners = new Set();
const notifyDeclines = () => declineListeners.forEach(listener => listener());

export const isDeclining = uuid => declining.has(uuid);
export const subscribeToDeclines = listener => {
  declineListeners.add(listener);
  return () => declineListeners.delete(listener);
};

/**
 * Sends a decline with `send()`, which resolves whether the contact was told.
 * The request can't be paid while it runs, or after it succeeds.
 */
export async function declineContactRequest(request, send) {
  const { uuid } = request.message;
  declining.add(uuid);
  notifyDeclines();
  try {
    const sent = await send();
    // The server's copy can lag; don't offer Pay again while waiting for it.
    if (sent) {
      await markRequestDeclined(uuid).catch(err =>
        console.log('error saving declined request', err),
      );
    }
    return sent;
  } finally {
    declining.delete(uuid);
    notifyDeclines();
  }
}

/**
 * Pays a contact's request at most once. The attempt is saved with the request
 * before `send(intentId)` runs and only a definite failure takes it back, so a
 * lost reply or an app kill leaves the request blocked, not payable again.
 * Throws, without sending, when it is already paid or declined, a decline is
 * running, or an attempt is open.
 */
export async function payContactRequest(request, send) {
  const { uuid } = request.message;
  const intentId = uuidv4();
  const refused = declining.has(uuid)
    ? 'declined'
    : await openPayAttempt(uuid, intentId);
  if (refused) {
    throw new Error(
      i18next.t(
        {
          paid: 'wallet.sendPages.sendPaymentScreen.alreadyPaidInvoiceError',
          declined: 'transactionLabelText.requestDeclined',
          open: 'screens.inAccount.confirmTxPage.statusUnknownMessage',
        }[refused],
      ),
    );
  }

  sending.add(intentId);
  try {
    const result = await send(intentId);
    if (!result.didWork && result.outcome !== 'unknown') {
      await closePayAttempt(uuid, intentId);
    }
    return result;
  } finally {
    sending.delete(intentId);
  }
}

/**
 * Looks up what became of an open attempt; never sends. Resolves true once it
 * is settled: paid (the contact is then told) or free to be paid again.
 */
export async function settlePayAttempt(request, myPubKey) {
  const { payIntentId: intentId } = request;
  if (sending.has(intentId)) return false;

  const { status, payment } = await checkSendIntentStatus({ intentId });
  if (status === 'completed') {
    // Token sends are known to the receiver by their tx hash.
    const txid = payment.details?.txHash ?? payment.id;
    markRequestPaid({ request, txid, myPubKey });
    return true;
  }
  if (status === 'failed') {
    await closePayAttempt(request.message.uuid, intentId);
    return true;
  }
  return false;
}
