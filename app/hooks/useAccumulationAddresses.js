import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useGlobalContextProvider } from '../../context-store/context';
import { useKeysContext } from '../../context-store/keys';
import {
  decryptMessage,
  encriptMessage,
} from '../functions/messaging/encodingAndDecodingMessages';
import fetchBackend from '../../db/handleBackend';
import { deleteUserDocFields } from '../../db';
import {
  deriveSparkAddress,
  deriveSparkIdentityKey,
} from '../functions/gift/deriveGiftWallet';
import {
  getSnapshot,
  loadAccumulationAddresses,
  mergeLegacyAddresses,
  subscribe,
  updateAccumulationAddresses,
  upsertAddress,
} from '../functions/accumulationAddresses/addressStore';
import { isStandingAddress } from '../constants/accumulationAddresses';

// Concurrent createAddress calls for the same triple share one request.
const inFlight = new Map();

export function useAccumulationAddresses() {
  const { masterInfoObject, toggleMasterInfoObject } =
    useGlobalContextProvider();
  const { contactsPrivateKey, publicKey, accountMnemoinc } = useKeysContext();
  const store = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    if (publicKey) loadAccumulationAddresses(publicKey);
  }, [publicKey]);

  const loaded = store.loaded && store.publicKey === publicKey;
  // Deleted legacy entries stay stored as tombstones so the login import of
  // the (no longer updated) Firestore blob can't bring them back.
  const addresses = useMemo(
    () => (loaded ? store.addresses.filter(a => !a?.deleted) : []),
    [loaded, store.addresses],
  );

  // One-way import of the legacy encrypted Firestore blob into local storage.
  // The blob is only written by deleteAddress (pruning deleted entries).
  const legacyRaw = masterInfoObject?.accumulationAddresses;
  useEffect(() => {
    if (
      !loaded ||
      !contactsPrivateKey ||
      !publicKey ||
      typeof legacyRaw !== 'string' ||
      !legacyRaw
    )
      return;
    try {
      const legacy = JSON.parse(
        decryptMessage(contactsPrivateKey, publicKey, legacyRaw),
      );
      if (Array.isArray(legacy))
        updateAccumulationAddresses(publicKey, list =>
          mergeLegacyAddresses(list, legacy),
        );
    } catch {
      // unreadable blob: nothing to import
    }
  }, [loaded, legacyRaw, contactsPrivateKey, publicKey]);

  const addressesForOption = useCallback(
    ({ sourceChain, sourceAsset, destinationAsset }) =>
      addresses.filter(
        addr =>
          addr?.sourceChain === sourceChain &&
          addr?.sourceAsset === sourceAsset &&
          addr?.destinationAsset === destinationAsset,
      ),
    [addresses],
  );

  const createAddress = useCallback(
    ({ sourceChain, sourceAsset, destinationAsset }) => {
      if (!contactsPrivateKey || !publicKey || !accountMnemoinc)
        return Promise.resolve({ error: 'no_keys' });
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
          const identityKey = await deriveSparkIdentityKey(accountMnemoinc, 1);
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
    },
    [contactsPrivateKey, publicKey, accountMnemoinc],
  );

  // Legacy entries only; standing addresses can't be deleted.
  const deleteAddress = useCallback(
    async accumulationAddressId => {
      if (!contactsPrivateKey || !publicKey) return false;
      const entry = addresses.find(
        a => a.accumulationAddressId === accumulationAddressId,
      );
      if (!entry || isStandingAddress(entry)) return false;
      try {
        const result = await fetchBackend(
          'deleteAccumulationAddress',
          { accumulationAddressId },
          contactsPrivateKey,
          publicKey,
        );
        // Backend failures come back in-band as { error }.
        if (!result || result.error) return false;
        await updateAccumulationAddresses(publicKey, list =>
          list.map(a =>
            a.accumulationAddressId === accumulationAddressId
              ? { ...a, deleted: true }
              : a,
          ),
        );
        // Drop it from the legacy Firestore blob too (field removed once
        // empty). Best-effort: the local tombstone already blocks re-import.
        try {
          const legacy = JSON.parse(
            decryptMessage(contactsPrivateKey, publicKey, legacyRaw),
          );
          const remaining = legacy.filter(
            a => a?.accumulationAddressId !== accumulationAddressId,
          );
          if (!remaining.length) {
            if (
              await deleteUserDocFields(publicKey, ['accumulationAddresses'])
            )
              toggleMasterInfoObject({ accumulationAddresses: null }, false);
          } else if (remaining.length !== legacy.length) {
            const encrypted = encriptMessage(
              contactsPrivateKey,
              publicKey,
              JSON.stringify(remaining),
            );
            if (encrypted)
              await toggleMasterInfoObject({ accumulationAddresses: encrypted });
          }
        } catch (err) {
          console.log('legacy accumulation prune error', err?.message);
        }
        return true;
      } catch {
        return false;
      }
    },
    [contactsPrivateKey, publicKey, addresses, legacyRaw, toggleMasterInfoObject],
  );

  const callBackend = useCallback(
    async (name, payload) => {
      try {
        const result = await fetchBackend(
          name,
          payload,
          contactsPrivateKey,
          publicKey,
        );
        return result || { error: { code: 'unavailable' } };
      } catch {
        return { error: { code: 'unavailable' } };
      }
    },
    [contactsPrivateKey, publicKey],
  );

  const listDeposits = useCallback(
    (destinationAsset, offset = 0) =>
      callBackend('listStandingDeposits', { destinationAsset, offset }),
    [callBackend],
  );

  const requestRefund = useCallback(
    ({ destinationAsset, depositId, refundAddress }) =>
      callBackend('requestStandingDepositRefund', {
        destinationAsset,
        depositId,
        refundAddress,
      }),
    [callBackend],
  );

  return {
    addresses,
    addressesForOption,
    createAddress,
    deleteAddress,
    listDeposits,
    requestRefund,
  };
}
