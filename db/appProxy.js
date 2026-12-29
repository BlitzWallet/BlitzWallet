// Cross-user reads, name-availability checks and contact-message creation all
// go through the Blitz proxy (Firestore rules are owner-only).
import { blitzProxyFetch } from '../app/functions/blitzProxyFetch';
import { normalizePairingName } from '../app/functions/accounts/childPairing';

const ID_RE = /^[0-9a-f]{64}$/;
const BATCH_SIZE = 20;

const json = body => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** id → profile | null. Never throws; failed chunks / invalid ids map to null. */
export async function getPublicUsers(ids) {
  const unique = [...new Set(Array.isArray(ids) ? ids : [])];
  const result = Object.fromEntries(unique.map(id => [id, null]));
  const valid = unique.filter(id => typeof id === 'string' && ID_RE.test(id));

  const chunks = [];
  for (let i = 0; i < valid.length; i += BATCH_SIZE) {
    chunks.push(valid.slice(i, i + BATCH_SIZE));
  }
  await Promise.all(
    chunks.map(async chunk => {
      try {
        const res = await blitzProxyFetch(
          '/app/users/batch',
          { ...json({ ids: chunk }), retry: true }, // read-only POST
        );
        if (!res.ok) return;
        const { users } = await res.json();
        chunk.forEach(id => {
          result[id] = users?.[id] || null;
        });
      } catch (err) {
        console.error('Error fetching public users:', err);
      }
    }),
  );
  return result;
}

export async function getPublicUser(id) {
  return (await getPublicUsers([id]))[id] ?? null;
}

const SEARCH_PAUSE_MS = 60000;
let searchPausedUntil = 0;
const rateLimited = () =>
  Object.assign(new Error('User search rate limited'), {
    code: 'RATE_LIMITED',
  });

export async function searchUsers(searchTerm) {
  const term = String(searchTerm || '')
    .replace(/@/g, '')
    .trim();
  if (!term) return []; // old client returned [] without querying

  if (Date.now() < searchPausedUntil) throw rateLimited();
  const res = await blitzProxyFetch(
    `/app/users/search?q=${encodeURIComponent(term)}`,
  );
  if (res.status === 400) return []; // a term no username can match
  if (res.status === 429) {
    searchPausedUntil = Date.now() + SEARCH_PAUSE_MS;
    throw rateLimited();
  }
  if (!res.ok) throw new Error(`User search failed: ${res.status}`);
  const { users } = await res.json();
  return (users || []).map(u => u?.contacts?.myProfile).filter(Boolean);
}

export async function getSingleContact(wantedName, { lnurlId } = {}) {
  const name = String(wantedName || '').toLowerCase();
  if (!name) return [];
  try {
    const qs = lnurlId ? `?lnurlId=${encodeURIComponent(lnurlId)}` : '';
    const res = await blitzProxyFetch(
      `/app/users/by-name/${encodeURIComponent(name)}${qs}`,
    );
    if (res.status === 409) {
      const err = new Error('Multiple users share this username');
      err.code = 'DUPLICATE_USERNAME';
      throw err;
    }
    if (!res.ok) return [];
    const { user, subAccount } = await res.json();
    if (!user) return [];
    return [
      lnurlId && subAccount
        ? { ...user, accountsLnurl: { [lnurlId]: subAccount } }
        : user,
    ];
  } catch (error) {
    if (error.code === 'DUPLICATE_USERNAME') throw error;
    console.error('Error fetching contact:', error);
    return [];
  }
}

async function nameAvailable(kind, name) {
  try {
    const res = await blitzProxyFetch(
      `/app/names/available?kind=${kind}&name=${encodeURIComponent(name)}`,
    );
    if (!res.ok) return false;
    return (await res.json()).available === true;
  } catch (error) {
    console.error('Error checking name availability:', error);
    return false;
  }
}

export async function isUniqueNameAvailable(uid, lower) {
  const id = normalizePairingName(lower);
  if (!id) return false;
  return nameAvailable('unique', id);
}

export async function canUsePOSName(collectionName, wantedName) {
  return nameAvailable('pos', String(wantedName || '').toLowerCase());
}

export async function isValidNip5Name(wantedName) {
  return nameAvailable('nip5', String(wantedName || '').toLowerCase());
}

/** items: [{ fromPubKey, toPubKey, message, isGiftCard?, notification? }] */
export async function postContactMessages(items) {
  try {
    const messages = items.map(({ notification, ...rest }) => {
      const item = { ...rest };
      if (notification) {
        item.notification = Object.fromEntries(
          Object.entries(notification).filter(([, v]) => v != null),
        );
      }
      return item;
    });
    const res = await blitzProxyFetch('/app/messages', json({ messages }));
    return res.ok;
  } catch (err) {
    console.error('Error posting contact messages:', err);
    return false;
  }
}
