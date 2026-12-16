import { getPairKey } from '../../app/constants/accumulationAddresses';

describe('getPairKey', () => {
  it('builds a stable key from sourceChain, sourceAsset, destinationAsset', () => {
    expect(
      getPairKey({ sourceChain: 'base', sourceAsset: 'USDC', destinationAsset: 'BTC' }),
    ).toBe('base:USDC:BTC');
  });

  it('produces equal keys for the same triple', () => {
    const a = getPairKey({ sourceChain: 'base', sourceAsset: 'USDC', destinationAsset: 'BTC' });
    const b = getPairKey({ sourceChain: 'base', sourceAsset: 'USDC', destinationAsset: 'BTC' });
    expect(a).toBe(b);
  });

  it('produces a different key for a different destination', () => {
    const a = getPairKey({ sourceChain: 'base', sourceAsset: 'USDC', destinationAsset: 'BTC' });
    const b = getPairKey({ sourceChain: 'base', sourceAsset: 'USDC', destinationAsset: 'USDB' });
    expect(a).not.toBe(b);
  });
});
