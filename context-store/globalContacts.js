import React, {
  createContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from 'react';
import {
  addDataToCollection,
  getPublicUser,
  getPublicUsers,
  getSingleContact,
} from '../db';
import { decryptMessage } from '../app/functions/messaging/encodingAndDecodingMessages';
import {
  createBlitzContact,
  decodeContacts,
  needsCompaction,
  updateStoredContacts,
} from '../app/functions/contacts/contactStorage';
import {
  getLocalStorageItem,
  removeLocalStorageItem,
} from '../app/functions/localStorage';
import { PENDING_PARENT_CONTACT_KEY } from '../app/constants';
import {
  clearContactRaceRetryTimers,
  CONTACTS_TRANSACTION_UPDATE_NAME,
  contactsSQLEventEmitter,
  deleteCachedMessages,
  getCachedMessages,
  getOpenPayAttempts,
  getUnsentPaidRequests,
  queueSetCashedMessages,
  startContactPaymentMatchRetrySequance,
} from '../app/functions/messaging/cachedMessages';
import { retryPaidUpdates } from '../app/functions/messaging/publishMessage';
import { retryWithBackoff } from '../app/functions/retryWithBackoff';
import { settlePayAttempt } from '../app/functions/messaging/payContactRequest';
import { db } from '../db/initializeFirebase';
import { useKeysContext } from './keys';
import {
  and,
  collection,
  onSnapshot,
  or,
  orderBy,
  query,
  where,
} from '@react-native-firebase/firestore';
import { getCachedProfileImage } from '../app/functions/cachedImage';
import { useAuthContext } from './authContext';
import { useAppStatus } from './appStatus';
import {
  isParentAccountTransferSender,
  PARENT_ACCOUNT_TRANSFER_MARKER,
} from '../app/functions/messaging/parentAccountTransferMessage';

// ─── Split contexts ────────────────────────────────────────────────────────────
// Consumers that only need profile/contacts info won't re-render when messages
// change, and vice-versa.
const GlobalContactsInfoContext = createContext(null);
const GlobalContactsMessagesContext = createContext(null);

const normalizeContactReceiveOption = receiveOption =>
  receiveOption?.toString()?.toLowerCase() === 'usd' ? 'USD' : 'BTC';

export const GlobalContactsList = ({ children }) => {
  const { authResetkey } = useAuthContext();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const [globalContactsInformation, setGlobalContactsInformation] = useState(
    {},
  );
  const { didGetToHomepage, appState, isConnectedToTheInternet } =
    useAppStatus();
  const [contactsMessags, setContactsMessagses] = useState({});
  const unsubscribeMessagesRef = useRef(null);
  const isInitialLoad = useRef(true);
  const addedParentContactRef = useRef(false);

  const globalContactsInformationRef = useRef(globalContactsInformation);
  useEffect(() => {
    globalContactsInformationRef.current = globalContactsInformation;
  });

  const addedContacts = globalContactsInformation.addedContacts;
  const needsDBWriteRef = useRef(false);

  const toggleGlobalContactsInformation = useCallback((newData, writeToDB) => {
    setGlobalContactsInformation(prev => {
      const resolved = typeof newData === 'function' ? newData(prev) : newData;
      // A functional payload may return null/undefined to abort (e.g. a
      // failed encryption) — never merge that over live state.
      if (!resolved) return prev;
      if (!writeToDB) return { ...prev, ...resolved }; // login load only
      // The contact list is owned by updateContacts; writers can't replace it.
      const { addedContacts: _ignored, ...rest } = resolved;
      needsDBWriteRef.current = true;
      return { ...prev, ...rest };
    });
  }, []);

  // Every addedContacts write goes through here: read-modify-write the latest
  // blob inside the state updater so racing writes can't clobber each other.
  // `updater(contacts)` returns the new list, or null for no change.
  const updateContacts = useCallback(
    (updater, myProfilePatch) => {
      setGlobalContactsInformation(prev => {
        const newBlob = updateStoredContacts(
          contactsPrivateKey,
          publicKey,
          prev.addedContacts,
          updater,
        );
        if (!newBlob) return prev;
        needsDBWriteRef.current = true;
        return {
          ...prev,
          myProfile: { ...prev.myProfile, ...myProfilePatch },
          addedContacts: newBlob,
        };
      });
    },
    [contactsPrivateKey, publicKey],
  );

  // State updaters must stay pure (React may run them twice), so they only flag
  // a write; the committed state is persisted here, once per commit.
  useEffect(() => {
    if (!needsDBWriteRef.current || !publicKey) return;
    needsDBWriteRef.current = false;
    addDataToCollection(
      { contacts: globalContactsInformation },
      'blitzWalletUsers',
      publicKey,
    ).catch(err => console.error('Failed to save contacts:', err));
  }, [globalContactsInformation, publicKey]);

  const getContactReceiveOption = useCallback(async contactUUID => {
    if (!contactUUID) return { receiveOption: null, contactDoc: null };

    const contactDoc = await getPublicUser(contactUUID);

    if (!contactDoc) return { receiveOption: null, contactDoc: null };

    return {
      receiveOption: normalizeContactReceiveOption(
        contactDoc.lnurlReceiveCurrency,
      ),
      contactDoc,
    };
  }, []);

  const decodedAddedContacts = useMemo(() => {
    if (!publicKey || !contactsPrivateKey) return [];
    const decoded = decodeContacts(
      contactsPrivateKey,
      publicKey,
      addedContacts,
    );
    if (!decoded) console.warn('Failed to parse addedContacts.');
    return decoded ?? [];
  }, [addedContacts, publicKey, contactsPrivateKey]);

  const decodedAddedContactsRef = useRef(decodedAddedContacts);
  useEffect(() => {
    decodedAddedContactsRef.current = decodedAddedContacts;
  });

  const updatedCachedMessagesStateFunction = useCallback(async () => {
    const currentInfo = globalContactsInformationRef.current;
    if (!Object.keys(currentInfo).length || !contactsPrivateKey) return;

    try {
      const savedMessages = await getCachedMessages();
      setContactsMessagses(savedMessages);

      const currentDecoded = decodedAddedContactsRef.current;

      const unknownIds = Object.keys(savedMessages)
        .filter(key => key !== 'lastMessageTimestamp')
        .filter(
          contact =>
            !currentDecoded.find(
              contactElement => contactElement.uuid === contact,
            ) && contact !== currentInfo.myProfile.uuid,
        )
        // Parent↔child account transfers are description-only: the sender is
        // not a real contact and must never be auto-added.
        .filter(
          contact => !isParentAccountTransferSender(savedMessages, contact),
        );
      const byId = await getPublicUsers(unknownIds);
      const unknownContacts = unknownIds.map(id => byId[id]);

      const newContats = unknownContacts
        .filter(
          retrivedContact =>
            retrivedContact &&
            retrivedContact.uuid !== currentInfo.myProfile.uuid,
        )
        .map(retrivedContact =>
          createBlitzContact(retrivedContact.contacts.myProfile, {
            isAdded: false,
          }),
        );

      if (newContats.length > 0) {
        await Promise.allSettled(
          newContats.map(contact => getCachedProfileImage(contact.uuid)),
        );

        if (!globalContactsInformationRef.current?.myProfile) return;

        updateContacts(list => {
          const trulyNew = newContats.filter(
            c => !list.some(existing => existing.uuid === c.uuid),
          );
          return trulyNew.length ? list.concat(trulyNew) : null;
        });
      }
    } catch (err) {
      console.log('error updating dached messages', err);
    }
  }, [contactsPrivateKey, updateContacts]);

  useEffect(() => {
    async function handleUpdate(updateType) {
      try {
        console.log('Received contact transaction update type', updateType);
        if (updateType === 'hanleContactRace') {
          // If the update type is "handle race", we have not yet received the payment
          // event from Spark. A race condition can occur where a Firebase DB event
          // fires at the same time the corresponding Spark transaction is saved to
          // Spark’s SQL database. In this case, the description and contact information
          // from Firebase may not be attached to the Spark transaction.
          //
          // To mitigate this, we use an exponential backoff that repeatedly checks
          // saved transactions (specifically incoming transactions that do not yet
          // have a corresponding Spark transaction). This reduces the chance that
          // the transaction is saved without the associated metadata.
          startContactPaymentMatchRetrySequance();
          return;
        }
        updatedCachedMessagesStateFunction();
      } catch (err) {
        console.log('error in contact messages update function', err);
      }
    }
    contactsSQLEventEmitter.removeAllListeners(
      CONTACTS_TRANSACTION_UPDATE_NAME,
    );
    contactsSQLEventEmitter.on(CONTACTS_TRANSACTION_UPDATE_NAME, handleUpdate);

    return () => {
      contactsSQLEventEmitter.removeAllListeners(
        CONTACTS_TRANSACTION_UPDATE_NAME,
      );
      clearContactRaceRetryTimers();
    };
  }, [updatedCachedMessagesStateFunction]);

  const updateContactUniqueName = useCallback(
    newUniqueNames => {
      if (newUniqueNames.size === 0) return;
      updateContacts(list => {
        let hasChanges = false;
        const updated = list.map(contact => {
          const newUniqueName = newUniqueNames.get(contact.uuid);
          if (
            typeof newUniqueName === 'string' &&
            newUniqueName.trim() !== '' &&
            newUniqueName !== contact.uniqueName
          ) {
            hasChanges = true;
            return { ...contact, uniqueName: newUniqueName };
          }
          return contact;
        });
        return hasChanges ? updated : null;
      });
    },
    [updateContacts],
  );

  const myProfileUUID = globalContactsInformation?.myProfile?.uuid;

  useEffect(() => {
    // Set timestamp to last conversation to retrive historical messages
    if (!myProfileUUID || !contactsPrivateKey) return;

    let cancelled = false;

    async function handleListener() {
      const cachedConversations = await getCachedMessages();
      if (cancelled) return;
      const savedMillis = cachedConversations.lastMessageTimestamp;

      // Unsubscribe from previous listeners before setting new ones
      if (unsubscribeMessagesRef.current) {
        unsubscribeMessagesRef.current();
      }

      const combinedMessageQuery = query(
        collection(db, 'contactMessages'),
        and(
          where('timestamp', '>', savedMillis),
          or(
            where('toPubKey', '==', myProfileUUID),
            where('fromPubKey', '==', myProfileUUID),
          ),
        ),
        orderBy('timestamp'),
      );

      unsubscribeMessagesRef.current = onSnapshot(
        combinedMessageQuery,
        snapshot => {
          if (!snapshot?.docChanges()?.length) return;

          const newMessages = [];
          const newUniqueIds = new Map();

          snapshot.docChanges().forEach(change => {
            if (change.type !== 'added') return;

            const newMessage = change.doc.data();
            const isReceived = newMessage.toPubKey === myProfileUUID;
            console.log(
              `${isReceived ? 'received' : 'sent'} a new message`,
              newMessage,
            );

            if (typeof newMessage.message === 'string') {
              const sendersPubkey = isReceived
                ? newMessage.fromPubKey
                : newMessage.toPubKey;

              const decoded = decryptMessage(
                contactsPrivateKey,
                sendersPubkey,
                newMessage.message,
              );

              if (!decoded) return;

              let parsedMessage;
              try {
                parsedMessage = JSON.parse(decoded);
              } catch (err) {
                console.log('error parsing decoded message', err);
                return;
              }

              if (parsedMessage?.senderProfileSnapshot && isReceived) {
                newUniqueIds.set(
                  sendersPubkey,
                  parsedMessage.senderProfileSnapshot?.uniqueName,
                );
              }

              newMessages.push({
                ...newMessage,
                message: parsedMessage,
                sendersPubkey,
                isReceived,
              });
            } else {
              newMessages.push(newMessage);
            }
          });

          updateContactUniqueName(newUniqueIds);
          if (newMessages.length > 0) {
            queueSetCashedMessages({
              newMessagesList: newMessages,
              myPubKey: myProfileUUID,
            });
          }
        },
      );
    }

    handleListener();

    return () => {
      cancelled = true;
      if (unsubscribeMessagesRef.current) {
        unsubscribeMessagesRef.current();
      }
    };
  }, [myProfileUUID, contactsPrivateKey, updateContactUniqueName]);

  useEffect(() => {
    if (!Object.keys(globalContactsInformation).length) return;
    if (!contactsPrivateKey) return;
    updatedCachedMessagesStateFunction();
  }, [
    Boolean(Object.keys(globalContactsInformation).length),
    contactsPrivateKey,
    updatedCachedMessagesStateFunction,
  ]);

  // Paid requests the contact hasn't been told about (the post failed). A new
  // one, coming back to the app or reconnecting restarts the backoff.
  const unsentPaidRequests = useMemo(
    () => getUnsentPaidRequests(contactsMessags),
    [contactsMessags],
  );
  const unsentPaidKey = unsentPaidRequests.map(r => r.message.uuid).join(',');
  useEffect(() => {
    const myProfile = globalContactsInformationRef.current?.myProfile;
    if (!unsentPaidKey || appState !== 'active') return;
    if (!contactsPrivateKey || !publicKey || !myProfile) return;
    return retryPaidUpdates(unsentPaidRequests, {
      myProfile,
      publicKey,
      privateKey: contactsPrivateKey,
    });
  }, [
    unsentPaidKey,
    appState,
    isConnectedToTheInternet,
    contactsPrivateKey,
    publicKey,
  ]);

  // Requests whose payment has an unknown result (lost reply, app closed): ask
  // the wallet what became of it, until each is paid or free to pay again.
  const openPayAttempts = useMemo(
    () => getOpenPayAttempts(contactsMessags),
    [contactsMessags],
  );
  const openPayAttemptsKey = openPayAttempts.map(r => r.payIntentId).join(',');
  useEffect(() => {
    if (!openPayAttemptsKey || appState !== 'active' || !publicKey) return;
    return retryWithBackoff(openPayAttempts, request =>
      settlePayAttempt(request, publicKey),
    );
  }, [openPayAttemptsKey, appState, isConnectedToTheInternet, publicKey]);

  useEffect(() => {
    if (isInitialLoad.current) {
      isInitialLoad.current = false;
      return;
    }

    if (unsubscribeMessagesRef.current) {
      unsubscribeMessagesRef.current();
      unsubscribeMessagesRef.current = null;
    }
    setContactsMessagses({});
  }, [authResetkey]);

  const addContact = useCallback(
    contact => {
      updateContacts(
        list => {
          const exists = list.some(c => c.uuid === contact.uuid);
          if (!exists) return [...list, { ...contact, isAdded: true }];
          return list.map(c =>
            c.uuid === contact.uuid
              ? {
                  ...c,
                  name: contact.name,
                  isAdded: true,
                  isParentContact: contact.isParentContact || c.isParentContact,
                }
              : c,
          );
        },
        { didEditProfile: true },
      );
    },
    [updateContacts],
  );

  const deleteContact = useCallback(
    async contact => {
      try {
        if (contact?.isParentContact) return;
        await deleteCachedMessages(contact.uuid);
        updateContacts(list => list.filter(c => c.uuid !== contact.uuid));
      } catch (err) {
        console.log('Error deleting contact', err);
      }
    },
    [updateContacts],
  );

  // Child-claim handoff: the pairing flow persisted the parent's username in
  // PENDING_PARENT_CONTACT_KEY; on first arrival home, resolve the parent's
  // profile and add them as a non-deletable contact. Idempotent by design —
  // addContact stamps an already-present parent as non-deletable instead of
  // duplicating. The key + ref resolve together: cleared only on a definitive
  // outcome (added / not-a-child / self), so a failed lookup retries on the
  // next didGetToHomepage flip (long-background return).
  useEffect(() => {
    if (!didGetToHomepage || addedParentContactRef.current) return;
    if (!publicKey || !globalContactsInformationRef.current?.myProfile) return;

    (async () => {
      const rid = await getLocalStorageItem(PENDING_PARENT_CONTACT_KEY);
      if (!rid) {
        addedParentContactRef.current = true;
        return;
      }

      let docs;
      try {
        docs = await getSingleContact(rid);
      } catch (err) {
        console.log('Parent contact lookup blocked:', err.code);
        return;
      }
      const parent = docs?.[0]?.contacts?.myProfile;
      if (!parent?.uuid) return;
      if (parent.uuid === publicKey) {
        await removeLocalStorageItem(PENDING_PARENT_CONTACT_KEY);
        addedParentContactRef.current = true;
        return;
      }

      addContact(createBlitzContact(parent, { isParentContact: true }));
      await removeLocalStorageItem(PENDING_PARENT_CONTACT_KEY);
      addedParentContactRef.current = true;
    })();
  }, [didGetToHomepage, publicKey, addContact]);

  // One-time slim-down of blobs written before contactStorage existed; a no-op
  // once every entry is in its stored shape.
  useEffect(() => {
    if (!decodedAddedContacts.length) return;
    if (!needsCompaction(decodedAddedContacts)) return;
    updateContacts(list => (needsCompaction(list) ? list : null));
  }, [decodedAddedContacts, updateContacts]);

  // ─── Derived values (messages context) ─────────────────────────────────────
  const giftCardsList = useMemo(() => {
    if (!contactsMessags) return [];
    const actualContacts = Object.keys(contactsMessags).filter(
      k => k !== 'lastMessageTimestamp',
    );
    if (actualContacts.length === 0) return [];

    const giftCards = [];
    for (const contact of actualContacts) {
      const messages = contactsMessags[contact]?.messages;
      if (!messages?.length) continue;
      for (let i = 0; i < messages.length; i++) {
        const message = messages[i];
        if (message.message?.giftCardInfo && !message.message.didSend) {
          giftCards.push(message);
        }
      }
    }

    // Sort in-place for memory efficiency
    giftCards.sort((a, b) => {
      const timeA = a.serverTimestamp || a.timestamp;
      const timeB = b.serverTimestamp || b.timestamp;
      return timeB - timeA;
    });

    return giftCards;
  }, [contactsMessags]);

  const hasUnlookedTransactions = useMemo(() => {
    try {
      return Object.keys(contactsMessags).some(contactUUID => {
        if (
          contactUUID === 'lastMessageTimestamp' ||
          contactUUID === myProfileUUID
        ) {
          return false;
        }
        const messages = contactsMessags[contactUUID]?.messages;
        return (
          messages?.some(
            message =>
              !message.message.wasSeen &&
              !message.message?.[PARENT_ACCOUNT_TRANSFER_MARKER],
          ) ?? false
        );
      });
    } catch (err) {
      return false;
    }
  }, [contactsMessags, myProfileUUID]);

  // ─── Split context values ───────────────────────────────────────────────────
  // Info context: changes when contacts/profile change
  const infoContextValue = useMemo(
    () => ({
      decodedAddedContacts,
      globalContactsInformation,
      toggleGlobalContactsInformation,
      getContactReceiveOption,
      deleteContact,
      addContact,
      updateContacts,
    }),
    [
      decodedAddedContacts,
      globalContactsInformation,
      toggleGlobalContactsInformation,
      getContactReceiveOption,
      deleteContact,
      addContact,
      updateContacts,
    ],
  );

  // Messages context: changes when messages change
  const messagesContextValue = useMemo(
    () => ({
      contactsMessags,
      updatedCachedMessagesStateFunction,
      giftCardsList,
      hasUnlookedTransactions,
    }),
    [
      contactsMessags,
      updatedCachedMessagesStateFunction,
      giftCardsList,
      hasUnlookedTransactions,
    ],
  );

  return (
    <GlobalContactsInfoContext.Provider value={infoContextValue}>
      <GlobalContactsMessagesContext.Provider value={messagesContextValue}>
        {children}
      </GlobalContactsMessagesContext.Provider>
    </GlobalContactsInfoContext.Provider>
  );
};

// ─── Consumer hooks ─────────────────────────────────────────────────────────
export const useGlobalContactsInfo = () => {
  return React.useContext(GlobalContactsInfoContext);
};

export const useGlobalContactsMessages = () => {
  return React.useContext(GlobalContactsMessagesContext);
};

/**
 * @deprecated Use useGlobalContactsInfo() + useGlobalContactsMessages() separately.
 * This combined hook preserves backwards compatibility but causes the same
 * re-render behaviour as before the split — prefer the granular hooks.
 */
export const useGlobalContacts = () => {
  const info = React.useContext(GlobalContactsInfoContext);
  const messages = React.useContext(GlobalContactsMessagesContext);
  return { ...info, ...messages };
};
