import { getSingleSparkTransaction } from '../spark/transactions';

// A contact's payment is tagged (sendingUUID / remoteContactPayment) by a
// message that can land just after the transfer. Only an untagged incoming
// Spark transfer can be a late-tagged contact payment.
export const shouldWaitForContactTag = ({
  paymentType,
  details,
  contactCount,
}) =>
  String(paymentType).toLowerCase() === 'spark' &&
  details?.direction === 'INCOMING' &&
  !details.sendingUUID &&
  !details.remoteContactPayment &&
  contactCount > 0;

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits, then re-reads the stored tx. Pure over its inputs so a swiped card or
// any other host state can't cut the wait short.
export const awaitContactTag = async (
  sparkID,
  {
    delayMs = 1500,
    readTx = getSingleSparkTransaction,
    sleep = defaultSleep,
  } = {},
) => {
  await sleep(delayMs);
  return (await readTx(sparkID))?.details ?? null;
};
