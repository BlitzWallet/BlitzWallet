import fetchBackend from '../../../db/handleBackend';
import { isStandingAddress } from '../../constants/accumulationAddresses';
import {
  deriveSparkAddress,
  deriveSparkIdentityKey,
} from '../gift/deriveGiftWallet';
import {
  getSnapshot,
  loadAccumulationAddresses,
  updateAccumulationAddresses,
  upsertAddress,
} from './addressStore';

// Concurrent calls for the same triple share one request.
const inFlight = new Map();

/**
 * Gets the account's standing deposit address for a route and saves it with
 * its accumulation addresses.
 * @returns {Promise<{address?: object, stale?: boolean, error?: string}>}
 *   `stale`: the backend did not answer; this is the last saved entry.
 */
export function createStandingAddress({
  sourceChain,
  sourceAsset,
  destinationAsset,
  mnemonic,
  contactsPrivateKey,
  publicKey,
}) {
  const key = `${publicKey}:${destinationAsset}:${sourceChain}:${sourceAsset}`;
  if (inFlight.has(key)) return inFlight.get(key);

  const id = `standing:${destinationAsset}:${sourceChain}:${sourceAsset}`;
  const cachedStale = () => {
    const snap = getSnapshot();
    // Never fall back to another account's address after an account switch.
    if (snap.publicKey !== publicKey) return { error: 'create_failed' };
    const cached = snap.addresses.find(
      a => isStandingAddress(a) && a.accumulationAddressId === id,
    );
    return cached?.enabled === true
      ? { address: cached, stale: true }
      : { error: 'create_failed' };
  };

  const run = (async () => {
    try {
      await loadAccumulationAddresses(publicKey);
      const identityKey = await deriveSparkIdentityKey(mnemonic, 1);
      const sparkAddress = await deriveSparkAddress(identityKey.publicKey);
      const result = await fetchBackend(
        'getStandingDepositAddress',
        {
          sourceChain,
          sourceAsset,
          destinationAsset,
          recipientSparkAddress: sparkAddress.address,
        },
        contactsPrivateKey,
        publicKey,
      );

      if (result?.error?.code === 'route_unavailable')
        return { error: 'route_unavailable' };
      if (!result || result.error || !result.depositAddress)
        return cachedStale();

      const entry = {
        kind: 'standing',
        accumulationAddressId: id,
        standingAddressId: result.standingAddressId,
        sourceChain,
        sourceAsset,
        destinationAsset,
        depositAddress: result.depositAddress,
        enabled: result.enabled,
        effectiveMinimum: result.effectiveMinimum ?? null,
        updatedAt: Date.now(),
      };
      await updateAccumulationAddresses(publicKey, list =>
        upsertAddress(list, entry),
      );
      if (entry.enabled !== true) return { error: 'paused' };
      return { address: entry };
    } catch (err) {
      console.log('createAddress error', err?.message);
      return cachedStale();
    }
  })().finally(() => inFlight.delete(key));

  inFlight.set(key, run);
  return run;
}
