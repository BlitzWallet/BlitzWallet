// The one place that decides what an added contact looks like on disk.
//
// `contacts.addedContacts` on blitzWalletUsers/{pubkey} is a single encrypted
// JSON *array*. Never wrap it in an object (e.g. { v: 2, contacts }): older app
// versions fall back to [] on a non-array and their next add would wipe every
// contact.
//
// To store a new field: add it to the list for that contact type below.
// To stop storing one: delete it from the list. Every write goes through
// toStoredContact, so existing blobs shed removed fields on their next write.
import customUUID from '../customUUID';
import {
  decryptMessage,
  encriptMessage,
} from '../messaging/encodingAndDecodingMessages';

// Blitz contacts: payments always re-resolve the live profile (sparkAddress),
// so only identity + the user's own choices are stored. `name` is kept because
// users can rename a contact.
const BLITZ_CONTACT_FIELDS = [
  'uuid',
  'name',
  'isAdded',
  'isFavorite',
  'isParentContact',
  // ponytail: older app versions read uniqueName off the blob for display and
  // @username send matching. Remove once the minimum supported version
  // hydrates names from public profiles instead.
  'uniqueName',
];

// LNURL / phone contacts have no public profile, so the address is the contact.
const LNURL_CONTACT_FIELDS = [
  'uuid',
  'name',
  'receiveAddress',
  'isLNURL',
  'isAdded',
  'isFavorite',
];

/** Strip a contact down to its stored shape. Falsy values are omitted. */
export function toStoredContact(contact) {
  const fields = contact?.isLNURL ? LNURL_CONTACT_FIELDS : BLITZ_CONTACT_FIELDS;
  const stored = {};
  for (const key of fields) {
    if (contact[key]) stored[key] = contact[key];
  }
  return stored;
}

/** True when any entry still carries fields that are no longer stored. */
export function needsCompaction(contacts) {
  return contacts.some(
    c => Object.keys(c).length !== Object.keys(toStoredContact(c)).length,
  );
}

/**
 * Decrypt the stored blob. Returns [] when nothing has been saved yet (new
 * accounts start with addedContacts: []) and null when a saved blob can't be
 * read — callers must not write over a blob they couldn't read.
 */
export function decodeContacts(privateKey, publicKey, blob) {
  if (typeof blob !== 'string') return [];
  try {
    const parsed = JSON.parse(decryptMessage(privateKey, publicKey, blob));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Encrypt contacts in their stored shape. Undefined if encryption fails. */
export function encodeContacts(privateKey, publicKey, contacts) {
  return encriptMessage(
    privateKey,
    publicKey,
    JSON.stringify(contacts.map(toStoredContact)),
  );
}

/**
 * Read-modify-write the blob. `updater(contacts)` returns the new list, or
 * null/undefined for "no change". Returns the new blob, or null when there is
 * nothing to write (no change, unreadable blob, failed encryption).
 */
export function updateStoredContacts(privateKey, publicKey, blob, updater) {
  const current = decodeContacts(privateKey, publicKey, blob);
  if (!current) return null;
  const next = updater(current);
  if (!next) return null;
  return encodeContacts(privateKey, publicKey, next) || null;
}

/** A Blitz user as a contact, from their public `contacts.myProfile`. */
export function createBlitzContact(profile, overrides = {}) {
  return {
    uuid: profile.uuid,
    name: profile.name || '',
    uniqueName: profile.uniqueName || '',
    bio: profile.bio || '', // shown before adding; never stored
    isAdded: true,
    isFavorite: false,
    ...overrides,
  };
}

/** A lightning address / phone payment contact. */
export function createLNURLContact({ name, receiveAddress }) {
  return {
    uuid: customUUID(),
    name: name || '',
    uniqueName: '',
    bio: '',
    receiveAddress,
    isLNURL: true,
    isAdded: true,
    isFavorite: false,
  };
}
