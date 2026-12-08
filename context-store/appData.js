import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { addDataToCollection, deleteUserDocFields } from '../db';
import { decryptMessage } from '../app/functions/messaging/encodingAndDecodingMessages';
import {
  getAllAppData,
  setAppDataItem,
} from '../app/functions/appData/appDataStorage';
import { useKeysContext } from './keys';

const GlobalAppData = createContext(null);

// Local key -> where its legacy encrypted copy lives on blitzWalletUsers.
const LOCAL_KEYS = {
  chatGPTConversation: { path: 'appData.chatGPT.conversation', fallback: [] },
  messagesApp: {
    path: 'appData.messagesApp',
    fallback: { received: [], sent: [] },
  },
  VPNplans: { path: 'appData.VPNplans', fallback: [] },
  giftCards: { path: 'appData.giftCards', fallback: {} },
};

// remoteAppData is the appData map, so drop the leading 'appData.'.
const readPath = (appData, path) =>
  path
    .split('.')
    .slice(1)
    .reduce((value, part) => value?.[part], appData);

function decryptLegacy(contactsPrivateKey, publicKey, data) {
  if (typeof data !== 'string') return undefined;
  try {
    const decrypted = decryptMessage(contactsPrivateKey, publicKey, data);
    if (!decrypted || typeof decrypted !== 'string' || !decrypted.trim()) {
      return undefined;
    }
    return JSON.parse(decrypted);
  } catch (error) {
    console.error('Error decrypting legacy app data', error.message);
    return undefined;
  }
}

export const GlobalAppDataProvider = ({ children }) => {
  const { contactsPrivateKey, publicKey } = useKeysContext();

  // Login snapshot of blitzWalletUsers.appData. Only chatGPT.credits stays
  // remote; the rest is imported once into local SQLite.
  const [remoteAppData, setRemoteAppData] = useState(null);
  const [credits, setCredits] = useState(0);
  const [localData, setLocalData] = useState(null);
  // Saves before the local load finishes would write a list built from the
  // empty placeholder over the real stored rows, so they are refused.
  const isLoadedRef = useRef(false);

  const toggleGlobalAppDataInformation = useCallback(appData => {
    setRemoteAppData(appData || {});
    setCredits(appData?.chatGPT?.credits || 0);
  }, []);

  useEffect(() => {
    if (!remoteAppData || !publicKey || !contactsPrivateKey) return;
    let cancelled = false;
    // Each login snapshot starts clean: no saves and no carried-over state
    // until this load finishes (a previous account's data must never merge in).
    isLoadedRef.current = false;
    setLocalData(null);
    (async () => {
      const stored = await getAllAppData();
      // Read failed: don't import (could overwrite newer local rows) or delete.
      // localData stays null, so screens keep waiting; retried on next login.
      if (!stored) return;
      // Remote copies that are safe to delete: already local, or just saved.
      const migratedPaths = [];
      for (const [key, { path, fallback }] of Object.entries(LOCAL_KEYS)) {
        const remoteValue = readPath(remoteAppData, path);
        if (key in stored) {
          if (remoteValue !== undefined) migratedPaths.push(path);
          continue;
        }
        const legacy = decryptLegacy(
          contactsPrivateKey,
          publicKey,
          remoteValue,
        );
        if (legacy === undefined) {
          // Missing or unreadable: leave any remote copy untouched.
          stored[key] = fallback;
        } else {
          stored[key] = legacy;
          if (await setAppDataItem(key, legacy)) migratedPaths.push(path);
        }
      }
      // One-time cleanup; a failed delete retries on the next login.
      deleteUserDocFields(publicKey, migratedPaths);
      if (cancelled) return;
      isLoadedRef.current = true;
      setLocalData(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, [remoteAppData, publicKey, contactsPrivateKey]);

  const saveLocal = useCallback(async (key, value) => {
    if (!isLoadedRef.current) {
      console.log('App data not loaded yet; refusing save', key);
      return false;
    }
    setLocalData(prev => ({ ...prev, [key]: value }));
    return setAppDataItem(key, value);
  }, []);

  const saveChatGPTConversation = useCallback(
    conversation => saveLocal('chatGPTConversation', conversation),
    [saveLocal],
  );

  const saveMessagesApp = useCallback(
    messages => saveLocal('messagesApp', messages),
    [saveLocal],
  );

  // Credits stay in Firestore at appData.chatGPT.credits so older app versions
  // keep reading the same balance. merge:true leaves sibling fields alone.
  const saveChatGPTCredits = useCallback(
    newCredits => {
      setCredits(newCredits);
      return addDataToCollection(
        { appData: { chatGPT: { credits: newCredits } } },
        'blitzWalletUsers',
        publicKey,
      );
    },
    [publicKey],
  );

  const decodedChatGPT = useMemo(
    () => ({
      conversation: localData?.chatGPTConversation || [],
      credits,
    }),
    [localData?.chatGPTConversation, credits],
  );

  const contextValue = useMemo(
    () => ({
      decodedChatGPT,
      decodedMessages: localData?.messagesApp ?? null,
      decodedVPNS: localData?.VPNplans ?? null,
      decodedGiftCards: localData?.giftCards ?? null,
      toggleGlobalAppDataInformation,
      saveChatGPTConversation,
      saveChatGPTCredits,
      saveMessagesApp,
    }),
    [
      decodedChatGPT,
      localData,
      toggleGlobalAppDataInformation,
      saveChatGPTConversation,
      saveChatGPTCredits,
      saveMessagesApp,
    ],
  );

  return (
    <GlobalAppData.Provider value={contextValue}>
      {children}
    </GlobalAppData.Provider>
  );
};

export const useGlobalAppData = () => {
  return React.useContext(GlobalAppData);
};
