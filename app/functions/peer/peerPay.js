// Buying USDC through Peer Pay. The merchant key and webhook secret live on
// the backend only: the app asks it to create an order and to report what it
// has verified. Contract: docs/peer-pay-backend-contract.md.
import fetchBackend from '../../../db/handleBackend';
import { baseError } from './baseClient';
import { BASE_CHAIN_ID, PEER_PAY_ENABLED } from './constants';

const CHECKOUT_HOST = 'pay.peer.xyz';

/** The hosted checkout for this order, or null when the URL is anything else. */
export function validCheckoutUrl(url, orderId) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' &&
      parsed.hostname === CHECKOUT_HOST &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      (parsed.searchParams.get('order') === String(orderId) ||
        parsed.pathname.split('/').includes(String(orderId)))
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

/** Idempotent per `operationId`: a retry returns the same order. */
export async function createBuyOrder({
  operationId,
  amount,
  currency,
  platform,
  destinationAddress,
  auth,
}) {
  if (!PEER_PAY_ENABLED) throw baseError('PEER_PAY_UNAVAILABLE');
  const order = await fetchBackend(
    'createPeerPayOrder',
    {
      operationId,
      amount,
      currency,
      platform,
      destinationAddress,
      destinationChainId: BASE_CHAIN_ID,
    },
    auth.contactsPrivateKey,
    auth.publicKey,
  );
  if (!order || order.error)
    throw baseError(
      order?.error?.code === 'amount_too_small'
        ? 'AMOUNT_TOO_SMALL'
        : 'PEER_PAY_UNAVAILABLE',
      order?.error?.message,
    );
  const checkoutUrl = validCheckoutUrl(order.checkoutUrl, order.orderId);
  if (
    !checkoutUrl ||
    String(order.destinationAddress).toLowerCase() !==
      destinationAddress.toLowerCase()
  )
    throw baseError('PEER_PAY_UNAVAILABLE', 'Invalid order');
  return { orderId: order.orderId, checkoutUrl };
}

/** Backend-verified order state (webhook + Peer API), never a redirect's word. */
export async function getBuyOrder({ operationId, auth }) {
  const order = await fetchBackend(
    'getPeerPayOrder',
    { operationId },
    auth.contactsPrivateKey,
    auth.publicKey,
  );
  if (!order || order.error)
    throw baseError('PEER_PAY_UNAVAILABLE', order?.error?.message);
  return order;
}
