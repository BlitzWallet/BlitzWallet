jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  encriptMessage: (_priv, _pub, text) => `enc:${text}`,
  decryptMessage: (_priv, _pub, blob) =>
    blob.startsWith('enc:') ? blob.slice(4) : null,
}));
jest.mock('../../app/functions/customUUID', () => () => 'lnurl-uuid');

import {
  createBlitzContact,
  createLNURLContact,
  decodeContacts,
  needsCompaction,
  toStoredContact,
  updateStoredContacts,
} from '../../app/functions/contacts/contactStorage';

const legacyBlitz = {
  name: 'Alice',
  nameLower: 'alice',
  bio: 'hi',
  unlookedTransactions: 0,
  isLNURL: false,
  uniqueName: 'alice1',
  uuid: 'a'.repeat(64),
  isAdded: true,
  isFavorite: false,
  profileImage: undefined,
  receiveAddress: null,
  transactions: [],
  isParentContact: false,
};
const legacyLNURL = {
  name: 'bob',
  bio: '',
  uniqueName: '',
  isFavorite: true,
  transactions: [],
  unlookedTransactions: 0,
  receiveAddress: 'bob@wallet.com',
  isAdded: true,
  isLNURL: true,
  profileImage: '',
  uuid: 'lnurl1',
};

describe('contactStorage', () => {
  it('strips legacy contacts to their stored shape', () => {
    expect(toStoredContact(legacyBlitz)).toEqual({
      uuid: 'a'.repeat(64),
      name: 'Alice',
      uniqueName: 'alice1',
      isAdded: true,
    });
    expect(toStoredContact(legacyLNURL)).toEqual({
      uuid: 'lnurl1',
      name: 'bob',
      receiveAddress: 'bob@wallet.com',
      isLNURL: true,
      isAdded: true,
      isFavorite: true,
    });
    expect(needsCompaction([legacyBlitz])).toBe(true);
    expect(needsCompaction([toStoredContact(legacyBlitz)])).toBe(false);
  });

  it('factories round-trip through storage', () => {
    const blitz = createBlitzContact(
      { uuid: 'b'.repeat(64), name: 'Cy', uniqueName: 'cy', bio: 'x' },
      { isAdded: false },
    );
    expect(blitz.bio).toBe('x');
    expect(toStoredContact(blitz)).toEqual({
      uuid: 'b'.repeat(64),
      name: 'Cy',
      uniqueName: 'cy',
    });
    expect(
      toStoredContact(createLNURLContact({ name: 'd', receiveAddress: 'd@x' })),
    ).toEqual({
      uuid: 'lnurl-uuid',
      name: 'd',
      receiveAddress: 'd@x',
      isLNURL: true,
      isAdded: true,
    });
  });

  it('keeps the blob a plain array and compacts on write', () => {
    const blob = `enc:${JSON.stringify([legacyBlitz])}`;
    const next = updateStoredContacts('k', 'p', blob, list => [
      ...list,
      legacyLNURL,
    ]);
    const decoded = decodeContacts('k', 'p', next);
    expect(Array.isArray(decoded)).toBe(true);
    expect(decoded).toEqual([
      toStoredContact(legacyBlitz),
      toStoredContact(legacyLNURL),
    ]);
  });

  it('never writes over a blob it could not read', () => {
    expect(decodeContacts('k', 'p', 'garbage')).toBe(null);
    expect(updateStoredContacts('k', 'p', 'garbage', () => [legacyLNURL])).toBe(
      null,
    );
    // New accounts store addedContacts: [] (not a string) → empty list.
    expect(decodeContacts('k', 'p', [])).toEqual([]);
    expect(updateStoredContacts('k', 'p', undefined, () => null)).toBe(null);
  });
});
