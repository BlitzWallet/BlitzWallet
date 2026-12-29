import {
  NOSTR_RELAY_URL,
  NWC_LOACAL_STORE_KEY,
  NWC_SECURE_STORE_KEY,
} from '../../constants';
import { readLocalStorageItem, setLocalStorageItem } from '../localStorage';
import { retrieveData, storeData } from '../secureStore';
import { finalizeEvent, getPublicKey } from 'nostr-tools';
import { randomBytes } from 'react-native-quick-crypto';
import sha256Hash from '../hash';
import { createAccountMnemonic } from '../seed';
import { privateKeyFromSeedWords } from '../nostrCompatability';
import { publishToSingleRelay } from './publishResponse';
import { writeNativeNWCConfig } from './sharedStorage';
import { nwcEventLedger } from './eventLedger';

export async function getNWCAccountInformation() {
  try {
    const localNWCInformation = await retrieveData(NWC_SECURE_STORE_KEY);

    // Writing the empty default below after a failed read would destroy keys.
    if (!localNWCInformation.didWork) throw new Error('Unable to read NWC data');

    if (localNWCInformation.value !== null) {
      return { didWork: true, data: JSON.parse(localNWCInformation.value) };
    } else {
      await storeData(NWC_SECURE_STORE_KEY, JSON.stringify({}));
      return { didWork: true, data: {} };
    }
  } catch (error) {
    console.error('Error retrieving NWC account information:', error);
    return { didWork: false, error };
  }
}

export function getSupportedMethods(accountPermissions) {
  const supportedCommands = [];
  if (accountPermissions.receivePayments) {
    supportedCommands.push('make_invoice');
  }
  if (accountPermissions.sendPayments) {
    supportedCommands.push('pay_invoice');
  }
  if (accountPermissions.getBalance) {
    supportedCommands.push('get_balance');
  }
  if (accountPermissions.transactionHistory) {
    supportedCommands.push('list_transactions');
  }
  if (accountPermissions.lookupInvoice) {
    supportedCommands.push('lookup_invoice');
  }
  supportedCommands.push('get_info');

  return supportedCommands;
}

// NWC-02 notification types this connection can receive.
export function getSupportedNotifications(accountPermissions) {
  const notifications = [];
  if (accountPermissions.sendPayments) notifications.push('payment_sent');
  return notifications;
}

const SENSITIVE_KEYS = ['privateKey', 'secret'];

// Writes of the stored NWC data run one at a time, so a write-back can never
// land over a connection deleted or edited after it was read. Reads never wait
// on them: login and request handling must not depend on an NWC write.
let storageLock = Promise.resolve();
function withStorageLock(task) {
  const run = storageLock.then(task);
  storageLock = run.catch(() => {});
  return run;
}

export function splitAndStoreNWCData(obj) {
  return withStorageLock(() => storeNWCData(obj));
}

async function storeNWCData(obj) {
  // Saving over connections that could not be read would destroy their keys.
  if (obj.unreadable) throw new Error('Unable to read NWC data');

  let sensitiveData = {};
  const nonSensitiveData = JSON.parse(JSON.stringify(obj));

  for (const [accountId, account] of Object.entries(
    nonSensitiveData.accounts || {},
  )) {
    sensitiveData[accountId] = {};
    for (const key of SENSITIVE_KEYS) {
      if (key in account) {
        sensitiveData[accountId][key] = account[key];
        delete nonSensitiveData.accounts[accountId][key];
      }
    }
  }

  // Accounts loaded while secure storage was unreadable carry no secrets: keep
  // the stored ones, and write nothing if they cannot be read.
  // (NWC-08 connections have no `secret`, so only `privateKey` marks it.)
  const incomplete = Object.entries(sensitiveData).filter(
    ([, fields]) => !('privateKey' in fields),
  );
  if (incomplete.length) {
    const stored = await retrieveData(NWC_SECURE_STORE_KEY);
    if (!stored.didWork) throw new Error('Unable to read NWC secrets');
    const previous = JSON.parse(stored.value || '{}');
    for (const [accountId, fields] of incomplete) {
      sensitiveData[accountId] = { ...previous[accountId], ...fields };
    }
  }

  const didStore = await storeData(
    NWC_SECURE_STORE_KEY,
    JSON.stringify(sensitiveData),
  );
  if (didStore === false) throw new Error('Unable to save NWC secrets');

  const didStoreLocal = await setLocalStorageItem(
    NWC_LOACAL_STORE_KEY,
    JSON.stringify(nonSensitiveData),
  );
  if (didStoreLocal === false) throw new Error('Unable to save NWC data');

  writeNativeNWCConfig(nonSensitiveData);
}

export async function getNWCData() {
  const { data, didUpdate } = await readNWCData();
  // Re-read under the lock, so the write-back reflects every write before it.
  if (didUpdate) {
    withStorageLock(async () => {
      const fresh = await readNWCData();
      if (fresh.didUpdate) await storeNWCData(fresh.data);
    }).catch(err => console.error('Error storing NWC data', err));
  }
  return data;
}

async function readNWCData() {
  let sensitiveJson, nonSensitiveJson;
  try {
    [sensitiveJson, nonSensitiveJson] = await Promise.all([
      retrieveData(NWC_SECURE_STORE_KEY).then(data => data.value),
      readLocalStorageItem(NWC_LOACAL_STORE_KEY),
    ]);
  } catch (err) {
    // Not the same as having no connections. Login must go on without them.
    console.error('Error reading NWC data', err);
    return { data: { unreadable: true }, didUpdate: false };
  }

  if (!nonSensitiveJson) return { data: {}, didUpdate: false };

  const nonSensitiveData = JSON.parse(nonSensitiveJson);
  const sensitiveData = sensitiveJson ? JSON.parse(sensitiveJson) : {};
  let didUpdate = false;

  for (const [accountId, sensFields] of Object.entries(sensitiveData)) {
    if (nonSensitiveData.accounts?.[accountId]) {
      const mergedAccount = {
        ...nonSensitiveData.accounts[accountId],
        ...sensFields,
      };

      if (!mergedAccount.hasOwnProperty('lastRotated')) {
        mergedAccount.lastRotated = new Date().getTime();
        didUpdate = true;
      }
      if (!mergedAccount.hasOwnProperty('totalSent')) {
        mergedAccount.totalSent = 0;
        didUpdate = true;
      }
      // The native handlers only record spend in the ledger, so it wins over
      // the stored display value whenever they differ.
      try {
        const spend = await nwcEventLedger.getSpendState(accountId);
        if (spend) {
          const totalSent =
            (spend.budgetSentMsat - (spend.budgetSentMsat % 1000)) / 1000;
          if (
            mergedAccount.totalSent !== totalSent ||
            mergedAccount.lastRotated !== spend.windowStart
          ) {
            mergedAccount.totalSent = totalSent;
            mergedAccount.lastRotated = spend.windowStart;
            didUpdate = true;
          }
        }
      } catch (err) {
        console.error('Error reading NWC spend state', err);
      }
      if (
        !mergedAccount.hasOwnProperty('clientPubkey') &&
        mergedAccount.secret
      ) {
        try {
          mergedAccount.clientPubkey = getPublicKey(mergedAccount.secret);
          didUpdate = true;
        } catch (err) {
          console.error('Error deriving NWC client public key', err);
        }
      }

      nonSensitiveData.accounts[accountId] = mergedAccount;
    }
  }

  return { data: nonSensitiveData, didUpdate };
}

export async function saveNWCAccount({
  savedData = {},
  accountName,
  permissions,
  budgetRenewalSettings,
  existingAccounts = {},
  // NWC-08: the app's own public key and its { state, relays }. No secret is
  // generated for these connections; it never exists outside the app.
  clientPubkey: requestedClientPubkey,
  authRequest,
}) {
  let privateKey, publicKey, secret;
  if (!savedData?.publicKey) {
    const mnemonic = await createAccountMnemonic();
    privateKey = await privateKeyFromSeedWords(mnemonic);
    publicKey = getPublicKey(privateKey);
    if (!requestedClientPubkey) secret = sha256Hash(randomBytes(32));
  } else {
    privateKey = savedData.privateKey;
    publicKey = savedData.publicKey;
    secret = savedData.secret;
  }
  const clientPubkey =
    requestedClientPubkey || savedData?.clientPubkey || getPublicKey(secret);

  const tags = [
    ['encryption', 'nip44_v2 nip04'],
    ['notifications', getSupportedNotifications(permissions).join(' ')],
  ];
  // NWC-08: the client finds this event by its `p` tag, trusts it by `state`,
  // and must switch to the relay Blitz actually listens on.
  if (authRequest) {
    tags.push(
      ['p', clientPubkey],
      ['state', authRequest.state],
      ['relay', NOSTR_RELAY_URL],
    );
  }

  const signedEvent = finalizeEvent(
    {
      kind: 13194,
      created_at: Math.floor(Date.now() / 1000),
      content: getSupportedMethods(permissions).join(' '),
      tags,
    },
    Buffer.from(privateKey, 'hex'),
  );

  // A new connection nobody can discover must not be saved. Edits still are:
  // permissions and limits are enforced here, so revoking has to work offline.
  const isNew = !savedData?.publicKey;
  const published = await publishToSingleRelay([signedEvent], NOSTR_RELAY_URL);
  if (isNew && !published.successful) {
    throw new Error('NWC info event was not published');
  }

  // Told only after the Blitz relay has it, so an app never pairs with a
  // connection that was refused above. It listens on any one of its relays.
  const clientRelays = authRequest?.relays || [];
  const otherRelays = [...new Set(clientRelays)].filter(
    relay => relay !== NOSTR_RELAY_URL,
  );
  const results = await Promise.all(
    otherRelays.map(relay => publishToSingleRelay([signedEvent], relay)),
  );
  if (
    otherRelays.length &&
    !clientRelays.includes(NOSTR_RELAY_URL) &&
    !results.some(result => result.successful)
  ) {
    throw new Error('NWC info event did not reach the app');
  }

  return {
    accounts: {
      ...existingAccounts,
      [publicKey]: {
        accountName,
        permissions,
        budgetRenewalSettings,
        privateKey,
        publicKey,
        ...(secret ? { secret } : {}),
        clientPubkey,
      },
    },
  };
}

export function isWithinNWCBalanceTimeFrame(duration, lastRotated) {
  if (!duration) return true;
  const now = new Date();
  const last = new Date(lastRotated);

  let diffInMs = now - last;

  switch (duration.toLowerCase()) {
    case 'daily':
      return diffInMs < 24 * 60 * 60 * 1000; // 24 hours
    case 'weekly':
      return diffInMs < 7 * 24 * 60 * 60 * 1000; // 7 days
    case 'monthly':
      return diffInMs < 30 * 24 * 60 * 60 * 1000; // ~30 days
    case 'yearly':
      return diffInMs < 365 * 24 * 60 * 60 * 1000; // ~1 year
    default:
      return true;
  }
}
