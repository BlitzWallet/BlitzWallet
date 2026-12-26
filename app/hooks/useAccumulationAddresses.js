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
  getSnapshot,
  loadAccumulationAddresses,
  mergeLegacyAddresses,
  subscribe,
  updateAccumulationAddresses,
} from '../functions/accumulationAddresses/addressStore';
import { createStandingAddress } from '../functions/accumulationAddresses/createStandingAddress';
import { isStandingAddress } from '../constants/accumulationAddresses';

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
      return createStandingAddress({
        sourceChain,
        sourceAsset,
        destinationAsset,
        mnemonic: accountMnemoinc,
        contactsPrivateKey,
        publicKey,
      });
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
