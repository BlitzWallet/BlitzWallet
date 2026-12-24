import { bulkUpdateMessages, getPublicUser, updateMessage } from '../../../db';
import { crashlyticsLogReport } from '../crashlyticsLogs';
import { retryWithBackoff } from '../retryWithBackoff';

/**
 * Maps message data to the `notification` object the proxy turns into a push
 * for the recipient (the server stamps the sender name and picks the token).
 */
export function buildContactNotification(data) {
  if (data.isUpdate) {
    return {
      type: 'updateMessage',
      option: data.option === 'paid' ? 'paidLower' : 'declinedLower',
    };
  }
  if (data.isRequest) {
    return {
      type: 'request',
      amountSat: data.amountMsat / 1000,
      paymentDenomination: data.paymentDenomination || 'BTC',
      amountDollars: data.amountDollars,
    };
  }
  if (data.giftCardInfo) {
    return { type: 'giftCard', giftCardName: data.giftCardInfo.name };
  }
  return {
    type: 'payment',
    amountSat: data.amountMsat / 1000,
    paymentDenomination: data.paymentDenomination || 'BTC',
    amountDollars: data.amountDollars,
  };
}

export async function publishMessage({
  toPubKey,
  fromPubKey,
  data,
  isLNURLPayment,
  privateKey,
  retrivedContact,
  currentTime,
}) {
  try {
    crashlyticsLogReport('Begining to publish contact message');
    return await updateMessage({
      newMessage: data,
      fromPubKey,
      toPubKey,
      onlySaveToLocal: isLNURLPayment,
      retrivedContact,
      privateKey,
      currentTime,
      notification: isLNURLPayment ? undefined : buildContactNotification(data),
    });
  } catch (err) {
    console.log(err), 'pubishing message to server error';
    return false;
  }
}

export async function publishBulkMessages(messagePayloads) {
  try {
    crashlyticsLogReport('Beginning to publish bulk contact messages');

    const dbMessages = messagePayloads.map(p => ({
      fromPubKey: p.fromPubKey,
      toPubKey: p.toPubKey,
      newMessage: p.data,
      retrivedContact: p.retrivedContact,
      privateKey: p.privateKey,
      currentTime: p.currentTime,
      notification: buildContactNotification(p.data),
    }));

    return !!(await bulkUpdateMessages(dbMessages));
  } catch (err) {
    console.log(err, 'publishing bulk messages to server error');
    return false;
  }
}

/**
 * Tells a contact that I paid or declined their request. Resolves false when
 * the server refused it; throws when the contact can't be looked up.
 */
export async function sendRequestUpdate({
  request,
  didPay,
  txid,
  myProfile,
  publicKey,
  privateKey,
}) {
  const { didSend, wasSeen, ...message } = request.message;
  const newMessage = {
    ...message,
    isRedeemed: didPay,
    txid,
    name: myProfile.name || myProfile.uniqueName,
    ...(message.senderProfileSnapshot && {
      senderProfileSnapshot: {
        ...message.senderProfileSnapshot,
        uniqueName: myProfile.uniqueName,
      },
    }),
  };

  const retrivedContact = await getPublicUser(request.fromPubKey);
  if (!retrivedContact) throw new Error('contact lookup failed');

  return !!(await updateMessage({
    newMessage,
    ...(retrivedContact.isUsingEncriptedMessaging
      ? { fromPubKey: publicKey, toPubKey: request.fromPubKey }
      : { fromPubKey: request.fromPubKey, toPubKey: request.toPubKey }),
    retrivedContact,
    privateKey,
    notification: buildContactNotification({
      isUpdate: true,
      option: didPay ? 'paid' : 'declined',
    }),
  }));
}

const PAID_POST_TIMEOUT_MS = 30000;
// Request uuid -> its post, while running or once delivered, so the send screen
// and the retry never post the same update side by side.
const paidPosts = new Map();

/** Posts the "paid" update once. Never throws; false means try again later. */
export function sendRequestPaid(params) {
  const { uuid } = params.request.message;
  if (paidPosts.has(uuid)) return paidPosts.get(uuid);

  let timer;
  const post = Promise.race([
    sendRequestUpdate({ ...params, didPay: true }),
    // A request that never answers must not block the retries.
    new Promise(resolve => {
      timer = setTimeout(() => resolve(false), PAID_POST_TIMEOUT_MS);
    }),
  ])
    .catch(err => {
      console.log('error sending paid update', err);
      return false;
    })
    .then(sent => {
      clearTimeout(timer);
      if (!sent) paidPosts.delete(uuid);
      return sent;
    });
  paidPosts.set(uuid, post);
  return post;
}

/** Retries unsent "paid" updates. Returns a cancel function. */
export const retryPaidUpdates = (requests, sender) =>
  retryWithBackoff(requests, request =>
    sendRequestPaid({ ...sender, request, txid: request.message.txid }),
  );
