import { HDNodeWallet } from 'ethers';
import {
  BASE_DERIVATION_PATH,
  getBaseAddress,
  withBaseSigner,
} from '../../../app/functions/peer/baseAccount';

jest.mock('react-native-quick-crypto', () => ({
  pbkdf2: (p, s, i, l, d, cb) =>
    require('node:crypto').pbkdf2(p, s, i, l, d, cb),
}));

// Published by Hardhat/Anvil for this public test seed, so it does not depend
// on any code here or on the libraries under test.
const PUBLIC_SEED =
  'test test test test test test test test test test test junk';
const PUBLISHED = {
  index0: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  index1: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
};

// BIP39 specification test vectors (public, never funded by us).
const FIXTURES = [
  PUBLIC_SEED,
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
  'void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold',
];

describe('Base account derivation', () => {
  it('matches the published address at index 1', async () => {
    expect(BASE_DERIVATION_PATH).toBe("m/44'/60'/0'/0/1");
    expect(await getBaseAddress(PUBLIC_SEED)).toBe(PUBLISHED.index1);
  });

  it.each(FIXTURES)('agrees with ethers for "%s"', async mnemonic => {
    const at = path => HDNodeWallet.fromPhrase(mnemonic, '', path).address;
    const address = await getBaseAddress(mnemonic);
    expect(address).toBe(at("m/44'/60'/0'/0/1"));
    // Index 0 is the retired Rootstock swap address and must stay separate.
    expect(address).not.toBe(at("m/44'/60'/0'/0/0"));
    // Same seed, same address: restoring recovers the account.
    expect(await getBaseAddress(mnemonic)).toBe(address);
  });

  it('refuses to derive without a seed', async () => {
    await expect(getBaseAddress('')).rejects.toThrow();
    await expect(getBaseAddress(undefined)).rejects.toThrow();
  });

  it('gives the task a signer whose signatures recover to the address', async () => {
    const { recoverMessageAddress } = require('viem');
    const signature = await withBaseSigner(PUBLIC_SEED, signer =>
      signer.signMessage({ message: 'blitz' }),
    );
    expect(await recoverMessageAddress({ message: 'blitz', signature })).toBe(
      PUBLISHED.index1,
    );
  });
});
