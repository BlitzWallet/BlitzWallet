import { getSparkTransactionBySparkId } from '../spark/transactions';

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
  // Spend-and-replace incomings are labeled by the app, never a contact payment.
  !details.isSARIncoming &&
  contactCount > 0;

// sparkID is the Spark transfer id column, not the integer row id.
const readBySparkId = async (sparkID, accountId) => {
  const row = await getSparkTransactionBySparkId(sparkID, accountId);
  if (!row) return null;
  try {
    return { ...row, details: JSON.parse(row.details) };
  } catch {
    return { ...row, details: null };
  }
};

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits, then re-reads the stored tx. Pure over its inputs so a swiped card or
// any other host state can't cut the wait short.
export const awaitContactTag = async (
  sparkID,
  {
    delayMs = 1500,
    accountId,
    readTx = readBySparkId,
    sleep = defaultSleep,
  } = {},
) => {
  await sleep(delayMs);
  return (await readTx(sparkID, accountId))?.details ?? null;
};
