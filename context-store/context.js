import {
  createContext,
  useState,
  useContext,
  useEffect,
  useMemo,
  useCallback,
} from 'react';
import { navigationRef } from '../navigation/navigationService';
import { useTranslation } from 'react-i18next';
import { sendDataToDB } from '../db/interactionManager';
import { useKeysContext } from './keys';
import { addDataToCollection, getDataFromCollection } from '../db';
import { getNWCData, splitAndStoreNWCData } from '../app/functions/nwc';
import { NWC_NATIVE_HANDLER_VERSION } from '../app/functions/nwc/sharedStorage';
import { firebaseAuth } from '../db/initializeFirebase';
import { useAppStatus } from './appStatus';
import { Platform } from 'react-native';

// Longer than the 10 s Firestore takes to fall back to its cache when offline.
const PRELOAD_TIMEOUT_MS = 12000;

// Initiate context
const GlobalContextManger = createContext(null);

function sendNWCToBackend(data, publicKey) {
  if (!data.accounts) return addDataToCollection(data, 'NWC', publicKey);
  const accounts = Object.entries(data.accounts).map(([key, value]) => ({
    [key]: {
      permissions: value.permissions,
      budgetSettings: value.budgetRenewalSettings,
    },
  }));
  return addDataToCollection({ ...data, accounts }, 'NWC', publicKey);
}

const GlobalContextProvider = ({ children }) => {
  const { publicKey } = useKeysContext();

  const [masterInfoObject, setMasterInfoObject] = useState({});

  const [preloadedUserData, setPreLoadedUserData] = useState({
    isLoading: true,
    data: null,
  });

  const { i18n } = useTranslation();
  const { appState, didGetToHomepage } = useAppStatus();

  const toggleNWCInformation = useCallback(
    async (newData, { waitForSync = false } = {}) => {
      // Always add push notification data if it doesn't exist in new Data. Local
      // NWC data may have none (reinstall, restore) while the backend still
      // holds the previous install's token, so a new connection must send it.
      if (
        masterInfoObject?.pushNotifications?.hash &&
        !newData.pushNotifications
      ) {
        newData.pushNotifications = {
          hash: masterInfoObject.pushNotifications.hash,
          platform: masterInfoObject.pushNotifications.platform,
          key: masterInfoObject.pushNotifications.key,
          isEnabled: !!(
            masterInfoObject.pushNotifications.isEnabled &&
            masterInfoObject.pushNotifications.enabledServices?.NWC
          ),
        };
      }

      // Tells the backend this app handles NWC pushes natively (iOS NSE),
      // so it can switch this device to the native push format.
      if (newData.pushNotifications && Platform.OS !== 'web') {
        newData.pushNotifications = {
          ...newData.pushNotifications,
          nativeHandler: NWC_NATIVE_HANDLER_VERSION,
        };
      }

      // Save before showing or syncing: the native handler reads what is on
      // the device, so an unsaved change must not look applied.
      try {
        await splitAndStoreNWCData({ ...masterInfoObject?.NWC, ...newData });
      } catch (err) {
        console.log('NWC save error', err);
        navigationRef.current?.navigate('ErrorScreen', {
          errorMessage: 'errormessages.genericError',
          useTranslationString: true,
        });
        return false;
      }

      setMasterInfoObject(prev => ({
        ...prev,
        NWC: {
          ...prev.NWC,
          ...newData,
        },
      }));

      // Resolves only on server ack, so callers opt in: awaiting it offline
      // would hang their screen on a change already saved on the device.
      const sync = sendNWCToBackend(newData, publicKey);
      if (waitForSync) await sync;
      return true;
    },
    [publicKey, masterInfoObject?.NWC, masterInfoObject?.pushNotifications],
  );

  const resendNWCRegistration = useCallback(async () => {
    const { accounts, pushNotifications } = await getNWCData();
    if (!pushNotifications || !Object.keys(accounts || {}).length) return;
    await sendNWCToBackend({ accounts, pushNotifications }, publicKey);
  }, [publicKey]);

  const toggleMasterInfoObject = useCallback(
    async (newData, shouldSendToDb = true) => {
      if (newData.userSelectedLanguage) {
        await i18n.changeLanguage(newData.userSelectedLanguage);
      }

      setMasterInfoObject(prev => ({ ...prev, ...newData }));
      if (!shouldSendToDb) return;
      return await sendDataToDB(newData, publicKey);
    },
    [i18n, publicKey],
  );

  // Single-entry accountsLnurl update. Unlike toggleMasterInfoObject (whose
  // callers build the registry from a render-time snapshot), this merges into
  // local state functionally and sends ONLY the one map entry to Firestore —
  // setDoc merge touches just that entry's leaves, so entries added, edited or
  // pruned by another device (or by the additive LNURL sync) in the meantime
  // are never resurrected or reverted by a stale whole-registry write.
  const updateAccountsLnurlEntry = useCallback(
    async (id, updates) => {
      setMasterInfoObject(prev => ({
        ...prev,
        accountsLnurl: {
          ...prev.accountsLnurl,
          [id]: { ...prev.accountsLnurl?.[id], ...updates },
        },
      }));
      // Spread the known entry so a pruned/never-synced entry is recreated
      // whole instead of as a partial { receiveCurrency } shell. uuid and
      // identityPubKey are immutable per entry, so snapshot staleness is safe.
      const entry = { ...masterInfoObject.accountsLnurl?.[id], ...updates };
      return await sendDataToDB({ accountsLnurl: { [id]: entry } }, publicKey);
    },
    [masterInfoObject.accountsLnurl, publicKey],
  );

  // NWC connections that could not be read at login: read them again after 1, 2,
  // 4, 8, 16 and 32 seconds, then give up until the app is next opened.
  const isNWCUnreadable = !!masterInfoObject.NWC?.unreadable;
  useEffect(() => {
    if (!isNWCUnreadable || appState !== 'active') return;
    let timer;
    let cancelled = false;
    const retry = attempt => {
      if (attempt === 6) return;
      timer = setTimeout(async () => {
        const data = await getNWCData().catch(() => ({ unreadable: true }));
        if (cancelled) return;
        if (data.unreadable) return retry(attempt + 1);
        setMasterInfoObject(prev =>
          prev.NWC?.unreadable ? { ...prev, NWC: data } : prev,
        );
      }, 1000 * 2 ** attempt);
    };
    retry(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isNWCUnreadable, appState]);

  // Native NWC handlers: on every foreground, refresh their config snapshot
  // (strings follow the current language), advertise support to the backend
  // once, and run any request they handed off to JS.
  useEffect(() => {
    if (Platform.OS === 'web' || !didGetToHomepage || appState !== 'active')
      return;
    const nwc = masterInfoObject.NWC;
    if (!nwc?.accounts || !Object.keys(nwc.accounts).length) return;

    const {
      prepareNativeNWCHandler,
      drainNativeNWCHandoffs,
    } = require('../app/functions/nwc/backgroundNofifications');
    prepareNativeNWCHandler(nwc).then(ready => {
      if (
        ready &&
        nwc.pushNotifications &&
        nwc.pushNotifications.nativeHandler !== NWC_NATIVE_HANDLER_VERSION
      ) {
        toggleNWCInformation({ pushNotifications: nwc.pushNotifications });
      }
      drainNativeNWCHandoffs();
    });
  }, [didGetToHomepage, appState]);

  useEffect(() => {
    async function preloadUserData() {
      let timer;
      try {
        if (firebaseAuth.currentUser) {
          // The loading screen starts nothing until this settles.
          const collectionData = await Promise.race([
            getDataFromCollection(
              'blitzWalletUsers',
              firebaseAuth.currentUser.uid,
            ),
            new Promise(resolve => {
              timer = setTimeout(resolve, PRELOAD_TIMEOUT_MS);
            }),
          ]);
          if (!collectionData) throw new Error('No data returened');
          setPreLoadedUserData({ isLoading: true, data: collectionData });
        } else throw new Error('No user logged in');
      } catch (err) {
        console.log('Error preloading user data');
        setPreLoadedUserData({ isLoading: false, data: null });
      } finally {
        clearTimeout(timer);
      }
    }
    preloadUserData();
  }, []);

  const contextValue = useMemo(
    () => ({
      toggleMasterInfoObject,
      updateAccountsLnurlEntry,
      setMasterInfoObject,
      masterInfoObject,
      toggleNWCInformation,
      resendNWCRegistration,
      preloadedUserData,
      setPreLoadedUserData,
    }),
    [
      toggleMasterInfoObject,
      updateAccountsLnurlEntry,
      masterInfoObject,
      setMasterInfoObject,
      toggleNWCInformation,
      resendNWCRegistration,
      preloadedUserData,
      setPreLoadedUserData,
    ],
  );

  return (
    <GlobalContextManger.Provider value={contextValue}>
      {children}
    </GlobalContextManger.Provider>
  );
};

function useGlobalContextProvider() {
  const context = useContext(GlobalContextManger);
  if (!context) {
    throw new Error(
      'useGlobalContextProvider must be used within a GlobalContextProvider',
    );
  }
  return context;
}

export { GlobalContextManger, GlobalContextProvider, useGlobalContextProvider };
