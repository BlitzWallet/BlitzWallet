jest.mock('i18next', () => ({ t: k => k }));
jest.mock('../app/constants', () => ({
  IS_BLITZ_URL_REGEX: /x^/,
  PAYLINK_DEEPLINK_REGEX: /x^/,
  WEBSITE_REGEX: /^https?:/,
}));
jest.mock('../app/functions/testURLForInvoice', () => () => null);
jest.mock('../app/functions/sendBitcoin/getMerchantAddress', () => ({
  convertMerchantQRToLightningAddress: () => null,
}));
jest.mock('../app/functions/nwc/walletAuth', () => ({
  isNWCAuthRequestURL: () => false,
}));

import parse from '../app/functions/sendBitcoin/handlePreSendPageParsing';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BSC_USDT = '0x55d398326f99059fF775485246999027B3197955';
const RECIPIENT = '0x3259f5d20ef97268b1334ea3ca17bc7a052bd4b2';

describe('EIP-681 token transfer URIs', () => {
  test('USDC on Base: recipient comes from ?address=, not the contract', () => {
    const res = parse(
      `ethereum:${BASE_USDC}@8453/transfer?address=${RECIPIENT}&uint256=10000000`,
    );
    expect(res.address).toBe(RECIPIENT);
    expect(res.resolvedToken).toEqual({
      asset: 'USDC',
      chain: 'base',
      chainLabel: 'Base',
    });
    expect(res.prefillAmount).toBe('10');
    expect(res.unsupportedTokenAddress).toBeNull();
  });

  test('fractional amount keeps precision', () => {
    const res = parse(
      `ethereum:${BASE_USDC}@8453/transfer?address=${RECIPIENT}&uint256=1500001`,
    );
    expect(res.prefillAmount).toBe('1.500001');
  });

  test('BSC tokens are 18 decimals', () => {
    const res = parse(
      `ethereum:${BSC_USDT}@56/transfer?address=${RECIPIENT}&uint256=2500000000000000000`,
    );
    expect(res.resolvedToken.chain).toBe('bsc');
    expect(res.prefillAmount).toBe('2.5');
  });

  test('unknown token contract is flagged unsupported, never used as recipient', () => {
    const res = parse(
      `ethereum:0x1111111111111111111111111111111111111111@1/transfer?address=${RECIPIENT}&uint256=1000000`,
    );
    expect(res.address).toBe(RECIPIENT);
    expect(res.resolvedToken).toBeNull();
    expect(res.unsupportedTokenAddress).toBe(
      '0x1111111111111111111111111111111111111111',
    );
  });

  test('transfer without a valid ?address= is rejected', () => {
    const res = parse(`ethereum:${BASE_USDC}@8453/transfer?uint256=10000000`);
    expect(res.didWork).toBe(false);
  });

  test('non-transfer contract call is rejected', () => {
    const res = parse(
      `ethereum:${BASE_USDC}@8453/approve?address=${RECIPIENT}&uint256=1`,
    );
    expect(res.didWork).toBe(false);
  });
});

describe('EIP-681 / EIP-831 / EIP-55 edge cases', () => {
  const uri = (amt, target = BASE_USDC, to = RECIPIENT) =>
    `ethereum:${target}@8453/transfer?address=${to}&uint256=${amt}`;
  // Same address with one letter's case flipped -> mixed case, bad checksum.
  const BAD_SUM = BASE_USDC.replace('fCD6', 'FCD6');

  test('pay- prefix is accepted', () => {
    const res = parse(
      `ethereum:pay-${BASE_USDC}@8453/transfer?address=${RECIPIENT}&uint256=10000000`,
    );
    expect(res.address).toBe(RECIPIENT);
    expect(res.prefillAmount).toBe('10');
  });

  test.each([
    ['1e7', '10'],
    ['1.5e6', '1.5'],
    ['2.5e7', '25'],
    ['1E7', '10'],
  ])('scientific notation uint256=%s', (raw, expected) => {
    expect(parse(uri(raw)).prefillAmount).toBe(expected);
  });

  test.each(['1.5', '1.5e0', '1e-3', '-5', 'abc', '1e'])(
    'non-integer / malformed uint256=%s is rejected',
    raw => {
      expect(parse(uri(raw)).didWork).toBe(false);
    },
  );

  test('bad checksum is rejected: bare address, URI target, ?address=', () => {
    expect(parse(BAD_SUM).didWork).toBe(false);
    expect(parse(uri('1000000', BAD_SUM)).didWork).toBe(false);
    expect(
      parse(uri('1000000', BASE_USDC, RECIPIENT.replace('3259f5', '3259F5')))
        .didWork,
    ).toBe(false);
  });

  test('valid checksum, all-lower and all-upper are accepted', () => {
    expect(parse(BASE_USDC).didWork).toBe(true);
    expect(parse(BASE_USDC.toLowerCase()).didWork).toBe(true);
    expect(parse('0x' + BASE_USDC.slice(2).toUpperCase()).didWork).toBe(true);
  });
});

describe('Solana (Solana Pay) validation', () => {
  const SOL = '7S3P4HxJpyyigGzodYwHtCxZyUQe9JiBMHyRWXArAaKv';
  const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  test('valid transfer request resolves token and amount', () => {
    const res = parse(`solana:${SOL}?amount=1.5&spl-token=${SOL_USDC}`);
    expect(res.address).toBe(SOL);
    expect(res.resolvedToken.asset).toBe('USDC');
    expect(res.prefillAmount).toBe('1.5');
  });

  test('bare valid address is accepted', () => {
    expect(parse(SOL).chainFamily).toBe('Solana');
  });

  test.each(['z'.repeat(44), 'z'.repeat(32)])(
    'URI recipient not decoding to 32 bytes is rejected (%s)',
    bad => {
      expect(parse(`solana:${bad}`).didWork).toBe(false);
    },
  );

  test('bare 44-char string not decoding to 32 bytes is not a Solana address', () => {
    expect(parse('z'.repeat(44)).chainFamily).toBeUndefined();
  });

  test.each(['1e2', '.5', '5.', '-1', '0x10'])(
    'non-decimal amount=%s is not prefilled',
    amt => {
      const res = parse(`solana:${SOL}?amount=${amt}&spl-token=${SOL_USDC}`);
      expect(res.prefillAmount).toBeNull();
    },
  );
});

describe('Tron validation (Base58Check)', () => {
  const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const TRON_BAD = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u';

  test('valid bare address and URI are accepted', () => {
    expect(parse(TRON).chainFamily).toBe('Tron');
    expect(parse(`tron:${TRON}`).address).toBe(TRON);
  });

  test('bad checksum is rejected: bare and URI', () => {
    expect(parse(TRON_BAD).didWork).toBe(false);
    expect(parse(`tron:${TRON_BAD}`).didWork).toBe(false);
  });
});

describe('EIP-55 checksum matches ethers', () => {
  const { getAddress, isAddress } = require('ethers');
  // Deterministic pseudo-random so failures are reproducible.
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  const randomAddress = () =>
    '0x' +
    Array.from({ length: 40 }, () => Math.floor(rnd() / 256) % 16)
      .map(n => n.toString(16))
      .join('');

  test('agrees with ethers on 300 valid and 600 case-mutated addresses', () => {
    for (let n = 0; n < 300; n++) {
      const good = getAddress(randomAddress());
      expect(parse(good).didWork).toBe(true);
      const letters = [...good.slice(2)]
        .map((c, i) => (/[a-fA-F]/.test(c) ? i + 2 : -1))
        .filter(i => i >= 0);
      for (let k = 0; k < 2; k++) {
        const at = letters[rnd() % letters.length];
        const c = good[at];
        const bad =
          good.slice(0, at) +
          (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) +
          good.slice(at + 1);
        expect(parse(bad).didWork).toBe(isAddress(bad));
      }
    }
  });
});

describe('Solana amount canonical form', () => {
  const S = '7S3P4HxJpyyigGzodYwHtCxZyUQe9JiBMHyRWXArAaKv';
  const M = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  test.each([
    ['12.50', '12.5'],
    ['1.0', '1'],
    ['10', '10'],
    ['007', '7'],
    ['00.5', '0.5'],
    ['0.5', '0.5'],
    ['0.0000001', '0.0000001'],
    ['123456789012345678', '123456789012345678'],
  ])('amount=%s -> %s', (raw, expected) => {
    expect(
      parse(`solana:${S}?amount=${raw}&spl-token=${M}`).prefillAmount,
    ).toBe(expected);
  });
});

describe('existing EVM URI behaviour is unchanged', () => {
  test('plain address URI', () => {
    const res = parse(`ethereum:${RECIPIENT}@1`);
    expect(res.address).toBe(RECIPIENT);
    expect(res.chainFamily).toBe('EVM');
    expect(res.resolvedToken).toBeUndefined();
  });

  test('?token=&amount= style URI', () => {
    const res = parse(`base:${RECIPIENT}?token=${BASE_USDC}&amount=5`);
    expect(res.address).toBe(RECIPIENT);
    expect(res.resolvedToken.asset).toBe('USDC');
    expect(res.prefillAmount).toBe('5');
  });
});
