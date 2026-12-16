import { IS_SPARK_ID } from '../../constants';
import { acquire } from './walletRuntime';

const SWAP_WAIT_MS = 60000;
const INITIAL_DELAY_MS = 4000; // swaps rarely land before this
const POLL_MS = 1500;
const SLOW_AFTER_MS = 30000; // still pending after this: back off
const SLOW_POLL_MS = 5000;

// Waits for the swap's outbound transfer to land and returns its payment.
// Spark transfer ids resolve through getPayment; token transfers arrive as a
// bare tx hash and are matched against recent received payments by
// details.txHash (or the payment id, "{txHash}:{vout}").
// `expected` ({ amount, since, token }) is a fallback for an id in a format
// neither lookup recognizes (Orchestra documents only the BTC one): a received
// payment of exactly `amount` (smallest unit) since `since` (ms), in the
// expected asset (`token`: a token payment, else sats), counts as landed.
// ponytail: two swaps paying the identical amount at once could match each
// other's payout; each still lands, only the order of "done" can swap.
export const waitForSwapCompletion = async (
  mnemonic,
  outboundTransferId,
  expected,
) => {
  const handle = await acquire(mnemonic, { mode: 'client', borrow: true });
  const isSparkId = IS_SPARK_ID.test(outboundTransferId);
  const txHash = String(outboundTransferId).split(':')[0];
  const deadline = Date.now() + SWAP_WAIT_MS;
  const wantAmount =
    expected?.amount != null ? String(expected.amount) : undefined;
  const sinceSec = Math.floor((expected?.since || Date.now()) / 1000) - 5;

  const find = async () => {
    if (isSparkId) {
      if (wantAmount === undefined)
        return handle.getPayment(outboundTransferId);
      const direct = await handle
        .getPayment(outboundTransferId)
        .catch(() => null);
      if (direct) return direct;
    }
    const recent = await handle.listPayments({
      typeFilter: ['receive'],
      fromTimestamp: Math.floor(Date.now() / 1000) - 600,
    });
    return (
      recent.find(
        p =>
          !!txHash &&
          (p.details?.txHash === txHash ||
            String(p.id).split(':')[0] === txHash),
      ) ||
      (wantAmount !== undefined &&
        recent.find(
          p =>
            String(p.amount) === wantAmount &&
            p.timestamp >= sinceSec &&
            isExpectedAsset(p, expected?.token),
        ))
    );
  };

  const start = Date.now();
  await new Promise(res => setTimeout(res, INITIAL_DELAY_MS));

  while (Date.now() < deadline) {
    const payment = await find();

    if (payment?.status === 'completed') return payment;
    if (payment?.status === 'failed') throw new Error('Swap failed');

    const slow = Date.now() - start >= SLOW_AFTER_MS;
    await new Promise(res => setTimeout(res, slow ? SLOW_POLL_MS : POLL_MS));
  }

  throw new Error('Swap completion timeout');
};

// Amount matches only count in the swap's output asset (`token` undefined:
// legacy callers, any asset).
const isExpectedAsset = (payment, token) =>
  token === undefined || (payment.method === 'token') === !!token;

// A completed swap's payout when the order reported no id: the received
// payment of exactly `amount` (smallest unit) since `since` (ms).
export const findSwapPayout = async (mnemonic, { amount, since, token }) => {
  if (amount == null || !since) return null;
  const handle = await acquire(mnemonic, { mode: 'client', borrow: true });
  const sinceSec = Math.floor(since / 1000) - 5;
  const recent = await handle.listPayments({
    typeFilter: ['receive'],
    fromTimestamp: sinceSec,
  });
  return (
    recent.find(
      p =>
        p.status === 'completed' &&
        String(p.amount) === String(amount) &&
        p.timestamp >= sinceSec &&
        isExpectedAsset(p, token),
    ) || null
  );
};
