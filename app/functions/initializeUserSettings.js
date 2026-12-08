import { getDataFromCollection } from '../../db';
import { generateRandomContact } from './contacts';
import {
  getCurrentDateFormatted,
  getDateXDaysAgo,
} from './rotateAddressDateChecker';
import {
  MIN_CHANNEL_OPEN_FEE,
  NWC_IDENTITY_PUB_KEY,
  QUICK_PAY_STORAGE_KEY,
  SPEND_AND_REPLACE_STORAGE_KEY,
} from '../constants';
import { sendDataToDB } from '../../db/interactionManager';
import { firebaseAuth, initializeFirebase } from '../../db/initializeFirebase';
import { fetchLocalStorageItems } from './initializeUserSettingsHelpers';
import { crashlyticsLogReport } from './crashlyticsLogs';
import { setLocalStorageItem } from './localStorage';
import { getNWCData } from './nwc';
import { Platform } from 'react-native';
import { ensureNWCSeed } from './nwc/ensureNWCSeed';
import { claimUniqueName } from '../../db';
import { normalizePairingName } from './accounts/childPairing';
import {
  backfillUsernameReservation,
  setUsernameReservationRecord,
} from './accounts/usernameReservationRecord';

export default async function initializeUserSettingsFromHistory({
  setMasterInfoObject,
  toggleGlobalContactsInformation,
  toggleGlobalAppDataInformation,
  accountMnemoinc,
  preloadedData,
  setPreLoadedUserData,
  privateKey,
  publicKey,
}) {
  try {
    crashlyticsLogReport('Begining process of getting user settings');
    let needsToUpdate = false;
    let tempObject = {};

    crashlyticsLogReport('Authenticating with firebase');
    const [
      _,
      // pastExploreData,
      savedNWCData,
    ] = await Promise.all([
      initializeFirebase(publicKey, privateKey),
      // getLocalStorageItem('savedExploreData').then(data => JSON.parse(data)),
      getNWCData().then(data => data || {}),
    ]);

    // const shouldLoadExporeDataResp = shouldLoadExploreData(pastExploreData);

    crashlyticsLogReport('Firebase authenticated, reading user document');

    // Wrap both of thses in promise.all to fetch together.
    let [
      blitzStoredData,
      localStoredData,
      //  freshExploreData
    ] = await Promise.all([
      preloadedData &&
      firebaseAuth.currentUser.uid === publicKey &&
      preloadedData.uuid === publicKey
        ? Promise.resolve(preloadedData)
        : getDataFromCollection('blitzWalletUsers', publicKey),
      fetchLocalStorageItems(),
      // shouldLoadExporeDataResp
      //   ? fetchBackend(
      //       'getTotalUserCount',
      //       {data: publicKey},
      //       privateKey,
      //       publicKey,
      //     )
      //   : Promise.resolve(null),
    ]);

    crashlyticsLogReport('Read user document and local storage items');

    if (preloadedData) {
      // clear refrenace to remove uneeded object
      setPreLoadedUserData({});
    }

    let {
      storedUserTxPereferance,
      enabledSlidingCamera,
      userFaceIDPereferance,
      fiatCurrenciesList,
      failedTransactions,
      satDisplay,
      enabledEcash,
      hideUnknownContacts,
      useTrampoline,
      fastPaySettings,
      crashReportingSettings,
      enabledDeveloperSupport,
      didViewNWCMessage,
      userSelectedLanguage,
      nwc_identity_pub_key,
      userBalanceDenomination,
      didViewSeedPhrase,
      enabledBTKNTokens,
      defaultSpendToken,
      thousandsSeperator,
      enabledLiquidAutoSwap,
      pinnedAccounts,
      monthlyBudget,
      bitrefillEmail,
      spendAndReplace,
      hideSmallPaymentsHomepage,
    } = localStoredData;

    if (blitzStoredData === null) throw Error('Failed to retrive');
    blitzStoredData = blitzStoredData || {};

    let generatedUniqueName = blitzStoredData?.contacts?.myProfile?.uniqueName
      ? ''
      : generateRandomContact();

    // New user (no contacts doc yet): reserve the generated username BEFORE it
    // fans out into contacts.myProfile + posSettings, regenerating on collision.
    // Best-effort and non-fatal — a transient claim failure must never fail login
    // (the outer catch would turn a throw into {didWork:false}), so the backfill
    // will retry on a later launch.
    if (!blitzStoredData.contacts && generatedUniqueName) {
      try {
        for (let i = 0; i < 5; i++) {
          const id = normalizePairingName(generatedUniqueName.uniqueName);
          const res = await claimUniqueName(publicKey, null, id);
          if (res.status === 'ok') {
            await setUsernameReservationRecord({ lower: id, at: Date.now() });
            break;
          }
          if (res.status !== 'NAME_TAKEN') break; // transient — backfill retries
          generatedUniqueName = generateRandomContact();
        }
      } catch (err) {
        console.log('onboarding username reservation error', err);
      }
    }

    let contacts = blitzStoredData.contacts || {
      myProfile: {
        uniqueName: generatedUniqueName.uniqueName,
        uniqueNameLower: generatedUniqueName.uniqueName.toLowerCase(),
        bio: '',
        name: '',
        nameLower: '',
        uuid: publicKey,
        didEditProfile: false,
        receiveAddress: null,
        lastRotated: getCurrentDateFormatted(),
        lastRotatedAddedContact: getCurrentDateFormatted(),
      },
      addedContacts: [],
    };

    const fiatCurrency = blitzStoredData.fiatCurrency || 'USD';

    let enabledLNURL = blitzStoredData.enabledLNURL;
    let enabledGiftCards = blitzStoredData.enabledGiftCards;
    let isUsingEncriptedMessaging = blitzStoredData.isUsingEncriptedMessaging;
    let isUsingNewNotifications = blitzStoredData.isUsingNewNotifications;

    const dbUserBalanceDenomination =
      blitzStoredData.userBalanceDenomination || 'sats';

    const selectedLanguage = userSelectedLanguage;
    const currentDerivedGiftIndex =
      blitzStoredData.currentDerivedGiftIndex || 1;

    const nextAccountDerivationIndex =
      blitzStoredData.nextAccountDerivationIndex || 3;

    const currentDerivedPoolIndex =
      blitzStoredData.currentDerivedPoolIndex || 1;

    let pushNotifications = blitzStoredData.pushNotifications || {
      isEnabled: false,
      pushNotifications: {
        hash: '',
        key: {},
      },
      enabledServices: {
        contactPayments: true,
        lnurlPayments: true,
        nostrPayments: true,
        NWC: true,
        pointOfSale: true,
      },
    };

    const liquidSwaps = blitzStoredData.liquidSwaps || [];

    // Pre-appData accounts kept chatGPT at the top level; passed through so its
    // conversation still gets imported into local storage.
    const chatGPT = blitzStoredData.chatGPT || { credits: 0 };
    const liquidWalletSettings = blitzStoredData.liquidWalletSettings || {
      autoChannelRebalance: true,
      autoChannelRebalancePercantage: 90,
      regulateChannelOpen: true,
      regulatedChannelOpenSize: MIN_CHANNEL_OPEN_FEE, //sats
      maxChannelOpenFee: 5000, //sats
      isLightningEnabled: false, //dissabled by deafult
      minAutoSwapAmount: 10000, //sats
    };
    let ecashWalletSettings = blitzStoredData.ecashWalletSettings;
    // let lrc20Settings = blitzStoredData.lrc20Settings;

    // const eCashInformation =
    //   blitzStoredData.eCashInformation ||
    //   [
    //     // {
    //     //   proofs: [],
    //     //   transactions: [],
    //     //   mintURL: '',
    //     //   isCurrentMint: null,
    //     // },
    //   ];

    const posSettings = blitzStoredData.posSettings || {
      storeName: contacts.myProfile.uniqueName,
      storeNameLower: contacts.myProfile.uniqueName.toLowerCase(),
      storeCurrency: fiatCurrency,
      lastRotated: getCurrentDateFormatted(),
      receiveAddress: null,
    };

    // Only chatGPT.credits lives remotely now; the rest of appData is
    // device-local SQLite (see context-store/appData.js).
    const appData = blitzStoredData.appData || { chatGPT };

    const offlineReceiveAddresses = blitzStoredData.offlineReceiveAddresses || {
      lastUpdated: new Date().getTime(),
      addresses: [],
    };
    const accumulationAddresses = blitzStoredData.accumulationAddresses || '';
    const nip5Settings = blitzStoredData.nip5Settings || {
      name: '',
      pubkey: '',
    };
    const lnurlReceiveCurrency = blitzStoredData.lnurlReceiveCurrency || 'btc';

    // let lnurlPubKey = blitzStoredData.lnurlPubKey;

    //added here for legecy people
    liquidWalletSettings.regulatedChannelOpenSize =
      liquidWalletSettings.regulatedChannelOpenSize < MIN_CHANNEL_OPEN_FEE
        ? MIN_CHANNEL_OPEN_FEE
        : liquidWalletSettings.regulatedChannelOpenSize;

    if (isNaN(liquidWalletSettings?.maxChannelOpenFee)) {
      liquidWalletSettings.maxChannelOpenFee = 5000;
      needsToUpdate = true;
    }

    if (!contacts.myProfile?.uniqueNameLower) {
      contacts.myProfile.uniqueNameLower =
        contacts.myProfile.uniqueName.toLowerCase();
      needsToUpdate = true;
    }
    if (!contacts.myProfile.lastRotated) {
      contacts.myProfile.lastRotated = getCurrentDateFormatted();
      needsToUpdate = true;
    }
    if (!contacts.myProfile.lastRotatedAddedContact) {
      contacts.myProfile.lastRotatedAddedContact = getDateXDaysAgo(22); // set to 22 days ago to force contacts adderess update for legacy users
      needsToUpdate = true;
    }
    if (!posSettings.storeNameLower) {
      posSettings.storeNameLower = posSettings.storeName.toLowerCase();
      needsToUpdate = true;
    }
    if (!posSettings.lastRotated) {
      posSettings.lastRotated = getCurrentDateFormatted();
      needsToUpdate = true;
    }

    if (liquidWalletSettings.isLightningEnabled === undefined) {
      liquidWalletSettings.isLightningEnabled = true;
      needsToUpdate = true;
    }
    if (liquidWalletSettings.minAutoSwapAmount === undefined) {
      liquidWalletSettings.minAutoSwapAmount = 10000;
      needsToUpdate = true;
    }
    if (contacts.myProfile.didEditProfile === undefined) {
      contacts.myProfile.didEditProfile = true;
      needsToUpdate = true;
    }
    if (contacts.myProfile.nameLower === undefined) {
      contacts.myProfile.nameLower = contacts.myProfile.name.toLowerCase();
      needsToUpdate = true;
    }
    if (enabledLNURL === undefined) {
      enabledLNURL = true;
      needsToUpdate = true;
    }
    if (enabledGiftCards === undefined) {
      enabledGiftCards = true;
      needsToUpdate = true;
    }
    if (!ecashWalletSettings) {
      ecashWalletSettings = {
        maxReceiveAmountSat: 10_000,
        maxEcashBalance: 25_000,
      };
      needsToUpdate = true;
    }
    if (pushNotifications.isEnabled === undefined) {
      const hasNotificationsStored = Object.keys(pushNotifications).length > 0;

      pushNotifications = {
        isEnabled: hasNotificationsStored,
        hash: pushNotifications?.hash || '',
        key: pushNotifications?.key || {},
        platform: pushNotifications?.platform || '',
        enabledServices: {
          contactPayments: hasNotificationsStored,
          lnurlPayments: hasNotificationsStored,
          nostrPayments: hasNotificationsStored,
          NWC: hasNotificationsStored,
          pointOfSale: hasNotificationsStored,
        },
      };

      needsToUpdate = true;
    }
    if (isUsingEncriptedMessaging === undefined) {
      isUsingEncriptedMessaging = true;
      needsToUpdate = true;
    }

    if (isUsingNewNotifications === undefined || !isUsingNewNotifications) {
      isUsingNewNotifications = true;
      needsToUpdate = true;
    }

    if (
      contacts.myProfile.uniqueName &&
      contacts.myProfile.uniqueNameLower &&
      (contacts.myProfile.uniqueName.trim() !== contacts.myProfile.uniqueName ||
        contacts.myProfile.uniqueNameLower.trim() !==
          contacts.myProfile.uniqueNameLower)
    ) {
      contacts.myProfile.uniqueName = contacts.myProfile.uniqueName.trim();
      contacts.myProfile.uniqueNameLower =
        contacts.myProfile.uniqueNameLower.trim();
      needsToUpdate = true;
    }

    // if (!lrc20Settings || !lrc20Settings?.isEnabled) {
    //   //force enable for legacy users
    //   lrc20Settings = {
    //     isEnabled: true, //enabled by default, but only shows token UI if a token is receivd
    //   };
    // }

    // Local derivation only (no wallet init), so it's fast enough to await —
    // activeAccount needs the seed stored before it reads it.
    try {
      const nwcPubKey = await ensureNWCSeed(
        accountMnemoinc,
        nwc_identity_pub_key,
      );
      if (nwcPubKey) {
        nwc_identity_pub_key = nwcPubKey;
        await setLocalStorageItem(
          NWC_IDENTITY_PUB_KEY,
          JSON.stringify(nwcPubKey),
        );
      }
    } catch (err) {
      // Never block login on NWC; the next cold start retries.
      console.log('NWC seed setup error', err.message);
    }

    if (!userBalanceDenomination) {
      userBalanceDenomination = dbUserBalanceDenomination;
      await setLocalStorageItem(
        'userBalanceDenomination',
        JSON.stringify(dbUserBalanceDenomination),
      );
    }

    if (didViewSeedPhrase === null) {
      didViewSeedPhrase = Platform.OS !== 'web';
      setLocalStorageItem(
        'didViewSeedPhrase',
        JSON.stringify(didViewSeedPhrase),
      );
    }

    // if (!lnurlPubKey) {
    //   lnurlPubKey = getBitcoinKeyPair(mnemonic).publicKey;
    //   needsToUpdate = true;
    // }

    // if (shouldLoadExporeDataResp && freshExploreData) {
    //   if (freshExploreData) {
    //     tempObject['exploreData'] = freshExploreData;
    //     setLocalStorageItem(
    //       'savedExploreData',
    //       JSON.stringify({
    //         lastUpdated: new Date().getTime(),
    //         data: freshExploreData,
    //       }),
    //     );
    //   } else tempObject['exploreData'] = null;
    // } else {
    //   tempObject['exploreData'] = pastExploreData.data;
    // }

    tempObject['homepageTxPreferance'] = storedUserTxPereferance;
    tempObject['userBalanceDenomination'] = userBalanceDenomination;
    tempObject['userSelectedLanguage'] = selectedLanguage;
    tempObject['fiatCurrenciesList'] = fiatCurrenciesList;
    tempObject['fiatCurrency'] = fiatCurrency;
    tempObject['userFaceIDPereferance'] = userFaceIDPereferance;
    tempObject['liquidSwaps'] = liquidSwaps;
    tempObject['failedTransactions'] = failedTransactions;
    tempObject['satDisplay'] = satDisplay;
    tempObject['uuid'] = publicKey;
    tempObject['liquidWalletSettings'] = liquidWalletSettings;
    tempObject['ecashWalletSettings'] = ecashWalletSettings;
    tempObject['enabledSlidingCamera'] = enabledSlidingCamera;
    tempObject['posSettings'] = posSettings;
    tempObject['enabledEcash'] = enabledEcash;
    tempObject['pushNotifications'] = pushNotifications;
    tempObject['hideUnknownContacts'] = hideUnknownContacts;
    tempObject['enabledLNURL'] = enabledLNURL;
    tempObject['enabledGiftCards'] = enabledGiftCards;
    tempObject['useTrampoline'] = useTrampoline;
    tempObject['offlineReceiveAddresses'] = offlineReceiveAddresses;
    tempObject['accumulationAddresses'] = accumulationAddresses;
    // tempObject['lnurlPubKey'] = lnurlPubKey;
    tempObject['isUsingEncriptedMessaging'] = isUsingEncriptedMessaging;
    tempObject['isUsingNewNotifications'] = isUsingNewNotifications;
    // tempObject['lrc20Settings'] = lrc20Settings;
    tempObject['didViewSeedPhrase'] = didViewSeedPhrase;
    tempObject['enabledBTKNTokens'] = enabledBTKNTokens;
    tempObject['defaultSpendToken'] = defaultSpendToken;
    tempObject['currentDerivedGiftIndex'] = currentDerivedGiftIndex;
    tempObject['thousandsSeperator'] = thousandsSeperator;
    tempObject['enabledLiquidAutoSwap'] = enabledLiquidAutoSwap;
    tempObject['pinnedAccounts'] = pinnedAccounts;
    tempObject['nextAccountDerivationIndex'] = nextAccountDerivationIndex;
    tempObject['currentDerivedPoolIndex'] = currentDerivedPoolIndex;
    tempObject['monthlyBudget'] = monthlyBudget;
    // Child accounts: keep the parent's registry + the child wallet's flags in
    // LOCAL state (the accounts list and the spending-limit gate read them from
    // masterInfoObject). They must never be re-sent to Firestore from this
    // login snapshot — see the payload copy below.
    tempObject['childAccounts'] = blitzStoredData.childAccounts || [];
    tempObject['nextChildDerivationIndex'] =
      blitzStoredData.nextChildDerivationIndex || 0;
    tempObject['isChildAccount'] = blitzStoredData.isChildAccount || false;
    tempObject['spendingLimit'] = blitzStoredData.spendingLimit ?? null;
    tempObject['lnurlReceiveCurrency'] = lnurlReceiveCurrency;
    tempObject['bitrefillEmail'] = bitrefillEmail;
    tempObject[SPEND_AND_REPLACE_STORAGE_KEY] = spendAndReplace;
    tempObject['hideSmallPaymentsHomepage'] = hideSmallPaymentsHomepage;

    // store in contacts context
    tempObject['contacts'] = contacts;
    tempObject['nip5Settings'] = nip5Settings;

    // Store in ecash context
    // tempObject['eCashInformation'] = eCashInformation;

    // store in app context
    // Echo only credits: echoing the snapshot would re-add the legacy appData
    // fields the provider deletes after moving them to local storage.
    tempObject['appData'] = {
      chatGPT: { credits: appData.chatGPT?.credits || 0 },
    };
    tempObject[QUICK_PAY_STORAGE_KEY] = fastPaySettings;
    tempObject['crashReportingSettings'] = crashReportingSettings;
    tempObject['enabledDeveloperSupport'] = enabledDeveloperSupport;
    tempObject['didViewNWCMessage'] = didViewNWCMessage;
    tempObject[NWC_IDENTITY_PUB_KEY] = nwc_identity_pub_key;
    tempObject['accountsLnurl'] = blitzStoredData.accountsLnurl || {};

    if (needsToUpdate || Object.keys(blitzStoredData).length === 0) {
      // Child fields stay out of the deferred write: a login-time snapshot of
      // childAccounts/nextChildDerivationIndex is stale the moment another
      // device creates a child, and echoing it would clobber the registry and
      // regress the counter (sendDataToDB merges, so Firestore's current values
      // are preserved by simply omitting them). isChildAccount/spendingLimit
      // are backend-only and must also never travel on the user doc.
      const dbPayload = { ...tempObject };
      [
        'childAccounts',
        'nextChildDerivationIndex',
        'isChildAccount',
        'spendingLimit',
      ].forEach(key => delete dbPayload[key]);
      // Deliberately not awaited. tempObject is already fully built in memory, so
      // this is pure persistence — and a firestore write promise only settles on
      // server ack, meaning offline it stays pending forever without rejecting.
      // Firestore queues the write durably and flushes on reconnect either way.
      sendDataToDB(dbPayload, publicKey).catch(err =>
        console.log('Deferred settings write error', err),
      );
    }
    delete tempObject['contacts'];
    // delete tempObject['eCashInformation'];
    delete tempObject['appData'];
    // only add to local data, dont push to global storage
    tempObject['NWC'] = savedNWCData;

    toggleGlobalAppDataInformation(appData);
    // toggleGLobalEcashInformation(eCashInformation);
    toggleGlobalContactsInformation(contacts);
    setMasterInfoObject(tempObject);

    // Lazy backfill of the username reservation for existing users (A6). Not
    // awaited — the reservation is off the login critical path; a no-op after the
    // first successful claim, and never renames the user.
    backfillUsernameReservation(publicKey, contacts?.myProfile?.uniqueName);

    return { didWork: true, response: tempObject };
  } catch (err) {
    console.log(err, 'INITIALIZE USER SETTINGS');
    return { didWork: false };
  }
}
