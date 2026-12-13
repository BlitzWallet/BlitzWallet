// Memory-audit fixes (ANDROID_MEMORY_AUDIT.md F7, F9):
// 1. A borrow of an unowned wallet re-arms its TTL, so a wallet in use is not
//    closed 60 s after creation.
// 2. Closing a wallet destroys the Rust-side signers and SDK handle.
import {
  connect,
  defaultExternalSigners,
} from '@breeztech/breez-sdk-spark-react-native';
import { acquire } from '../../../app/functions/spark/walletRuntime';
import { deriveSparkIdentityKey } from '../../../app/functions/gift/deriveGiftWallet';

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  deleteAsync: jest.fn(async () => {}),
}));
jest.mock('../../../app/functions/unilateralExit/exitStore', () => ({
  hasActiveExit: jest.fn(async () => false),
}));

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('borrow re-arms the TTL, and close destroys signers + SDK', async () => {
  const { publicKeyHex: id } = await deriveSparkIdentityKey(MNEMONIC, 1);
  const sdk = {
    getInfo: jest.fn(async () => ({ identityPubkey: id })),
    addEventListener: jest.fn(async () => 'listener'),
    removeEventListener: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    uniffiDestroy: jest.fn(),
  };
  const signers = {
    breezSigner: { uniffiDestroy: jest.fn() },
    sparkSigner: { uniffiDestroy: jest.fn() },
  };
  connect.mockResolvedValue(sdk);
  defaultExternalSigners.mockReturnValueOnce(signers);

  jest.useFakeTimers();
  try {
    await acquire(MNEMONIC, { mode: 'client', borrow: true });
    await jest.advanceTimersByTimeAsync(50000);
    await acquire(MNEMONIC, { mode: 'client', borrow: true }); // re-arms
    await jest.advanceTimersByTimeAsync(50000); // 100 s since open, 50 s since borrow
    expect(sdk.disconnect).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(10000);
    await jest.runAllTimersAsync();
    expect(sdk.disconnect).toHaveBeenCalled();
    expect(sdk.uniffiDestroy).toHaveBeenCalled();
    expect(signers.breezSigner.uniffiDestroy).toHaveBeenCalled();
    expect(signers.sparkSigner.uniffiDestroy).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
