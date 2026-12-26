import { HDKey } from '@scure/bip32';
import { mnemonicToSeedAsync } from '../nostrCompatability';

// Second standard EVM address of the main seed. Index 0 is the address the
// retired Rootstock swaps used (ethers' default path); index 1 is Base only.
// Never change this: the address is only recoverable from the seed + path.
export const BASE_DERIVATION_PATH = "m/44'/60'/0'/0/1";

/**
 * Runs `task(signer)` with the seed's Base account (a viem local account). The
 * key exists only for the duration of the call and never leaves the device.
 * @param {string} mnemonic - the MAIN account mnemonic, never a sub-account's
 */
export async function withBaseSigner(mnemonic, task) {
  if (typeof mnemonic !== 'string' || !mnemonic.trim()) {
    throw new Error('Base account needs the main seed');
  }
  // Lazy: viem is only parsed once a payment-app flow is opened.
  const { privateKeyToAccount } = require('viem/accounts');
  const seed = await mnemonicToSeedAsync(mnemonic);
  let node;
  try {
    node = HDKey.fromMasterSeed(seed).derive(BASE_DERIVATION_PATH);
    if (!node.privateKey) throw new Error('could not derive Base key');
    const hex = `0x${Buffer.from(node.privateKey).toString('hex')}`;
    return await task(privateKeyToAccount(hex));
  } finally {
    seed.fill(0);
    node?.wipePrivateData();
  }
}

export const getBaseAddress = mnemonic =>
  withBaseSigner(mnemonic, async signer => signer.address);
