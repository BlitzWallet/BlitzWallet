import {
  classifyStandingDeposit,
  formatDepositAmount,
  formatMinimumUsd,
  isStandingAddress,
  isValidRefundAddressFormat,
} from '../../app/constants/accumulationAddresses';
import {
  mergeLegacyAddresses,
  upsertAddress,
} from '../../app/functions/accumulationAddresses/addressStore';

jest.mock('../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(),
}));

describe('classifyStandingDeposit', () => {
  it.each([
    [{ status: 'completed' }, 'converted'],
    [{ status: 'fallback_delivered' }, 'converted'],
    [{ status: 'refunded' }, 'refunded'],
    [{ status: 'x', batchState: 'refunded' }, 'refunded'],
    [{ status: 'refund_requested' }, 'refund_requested'],
    [{ status: 'refunding' }, 'refund_requested'],
    [{ status: 'x', batchState: 'refund_requested' }, 'refund_requested'],
    [{ code: 'standing_tron_refund_requires_operator' }, 'needs_support'],
    [{ status: 'failed' }, 'needs_support'],
    [{ status: 'unfulfilled' }, 'needs_support'],
    [{ status: 'recovery_required' }, 'needs_support'],
    [{ status: 'held' }, 'held'],
    [{ status: 'review_required' }, 'held'],
    [{ status: 'x', batchState: 'held' }, 'held'],
    [{ status: 'pending' }, 'processing'],
    [{}, 'processing'],
  ])('%j -> %s', (d, expected) => {
    expect(classifyStandingDeposit(d)).toBe(expected);
  });

  it('order-linked completed beats batchState', () => {
    expect(
      classifyStandingDeposit({
        status: 'completed',
        orderId: 'o',
        batchState: 'refunded',
      }),
    ).toBe('converted');
  });

  it('held with an order is processing', () => {
    expect(classifyStandingDeposit({ status: 'held', orderId: 'o' })).toBe(
      'processing',
    );
  });

  it('refund_requested is never refunded', () => {
    expect(
      classifyStandingDeposit({
        status: 'refund_requested',
        batchState: 'refund_requested',
      }),
    ).not.toBe('refunded');
  });
});

describe('formatDepositAmount', () => {
  it('formats 6 and 18 decimals exactly', () => {
    expect(formatDepositAmount('1500000', 6)).toBe('1.5');
    expect(formatDepositAmount('1', 6)).toBe('0.000001');
    expect(formatDepositAmount('123456789012345678', 18)).toBe(
      '0.123456789012345678',
    );
    expect(formatDepositAmount('1000000000000000001', 18)).toBe(
      '1.000000000000000001',
    );
  });
  it('handles zero and trailing zeros', () => {
    expect(formatDepositAmount('0', 6)).toBe('0');
    expect(formatDepositAmount('5000000', 6)).toBe('5');
    expect(formatDepositAmount('42', 0)).toBe('42');
  });
  it('null decimals or bad amount -> null', () => {
    expect(formatDepositAmount('100', null)).toBeNull();
    expect(formatDepositAmount('1.5', 6)).toBeNull();
  });
});

describe('isValidRefundAddressFormat', () => {
  const evm = `0x${'a'.repeat(40)}`;
  it('evm', () => {
    expect(isValidRefundAddressFormat('base', evm)).toBe(true);
    expect(isValidRefundAddressFormat('ethereum', evm.slice(0, -1))).toBe(false);
  });
  it('evm EIP-55 checksum', () => {
    const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // EIP-55 vector
    expect(isValidRefundAddressFormat('base', good)).toBe(true);
    expect(isValidRefundAddressFormat('base', good.toLowerCase())).toBe(true);
    // one case flipped → bad checksum (typo)
    expect(isValidRefundAddressFormat('base', good.replace('aA', 'aa'))).toBe(false);
  });
  it('solana', () => {
    expect(isValidRefundAddressFormat('solana', 'A'.repeat(44))).toBe(true);
    expect(isValidRefundAddressFormat('solana', '0'.repeat(44))).toBe(false);
  });
  it('tron', () => {
    expect(isValidRefundAddressFormat('tron', `T${'a'.repeat(33)}`)).toBe(true);
    expect(isValidRefundAddressFormat('tron', evm)).toBe(false);
  });
  it('bitcoin', () => {
    expect(
      isValidRefundAddressFormat('bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59'),
    ).toBe(true);
    expect(
      isValidRefundAddressFormat('bitcoin', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'),
    ).toBe(true);
  });
  it('unknown chain / non-string', () => {
    expect(isValidRefundAddressFormat('dogecoin', 'x')).toBe(false);
    expect(isValidRefundAddressFormat('base', null)).toBe(false);
  });
});

describe('formatMinimumUsd', () => {
  it('formats cents', () => {
    expect(formatMinimumUsd({ usdCents: '500' })).toBe('$5.00');
    expect(formatMinimumUsd({ usdCents: '5' })).toBe('$0.05');
    expect(formatMinimumUsd({ usdCents: '123456' })).toBe('$1,234.56');
  });
  it('null when missing or zero', () => {
    expect(formatMinimumUsd(null)).toBeNull();
    expect(formatMinimumUsd({ usdCents: null })).toBeNull();
    expect(formatMinimumUsd({ usdCents: '0' })).toBeNull();
  });
});

describe('isStandingAddress', () => {
  it('detects kind', () => {
    expect(isStandingAddress({ kind: 'standing' })).toBe(true);
    expect(isStandingAddress({})).toBe(false);
    expect(isStandingAddress(undefined)).toBe(false);
  });
});

describe('mergeLegacyAddresses', () => {
  const legacy = { accumulationAddressId: 'a1', depositAddress: '0xabc' };
  it('adds legacy entries tagged kind legacy', () => {
    expect(mergeLegacyAddresses([], [legacy])).toEqual([
      { ...legacy, kind: 'legacy' },
    ]);
  });
  it('dedupes by accumulationAddressId and keeps the reference', () => {
    const local = [{ ...legacy, kind: 'legacy' }];
    expect(mergeLegacyAddresses(local, [legacy])).toBe(local);
  });
  it('skips malformed entries and non-arrays', () => {
    const local = [];
    expect(
      mergeLegacyAddresses(local, [
        null,
        { depositAddress: 'x' },
        { accumulationAddressId: 'b' },
      ]),
    ).toBe(local);
    expect(mergeLegacyAddresses(local, 'nope')).toBe(local);
  });
});

describe('upsertAddress', () => {
  it('appends new and replaces existing', () => {
    const a = { accumulationAddressId: 'a', v: 1 };
    const b = { accumulationAddressId: 'b' };
    expect(upsertAddress([a], b)).toEqual([a, b]);
    expect(upsertAddress([a, b], { ...a, v: 2 })).toEqual([{ ...a, v: 2 }, b]);
  });
});
