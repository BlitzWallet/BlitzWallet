import { bulkUpdateMessages, updateMessage } from '../../../db';
import { crashlyticsLogReport } from '../crashlyticsLogs';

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
