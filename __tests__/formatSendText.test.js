import {
  formatAmountText,
  formatFeeText,
  formatSecondaryText,
} from '../app/components/admin/homeComponents/sendBitcoin/functions/formatSendText';
import { DUST_PREFIX } from '../app/constants';

// 1 sat = $0.001, so 1 sat is under a cent and 100 sats is not.
const fiat = { denomination: 'fiat', forceCurrency: 'USD' };
const details = {
  masterInfoObject: { fiatCurrency: 'USD', satDisplay: 'word' },
  primaryDisplay: fiat,
  secondaryDisplay: fiat,
  fiatStats: { coin: 'USD', value: 100000 },
};

describe.each([
  ['formatSecondaryText', formatSecondaryText],
  ['formatFeeText', formatFeeText],
])('%s', (_, format) => {
  it('marks sub-cent fiat instead of showing 0.00', () => {
    expect(format(1, details)).toBe(`${DUST_PREFIX}0.01 USD`);
  });

  it('leaves zero and whole cents unmarked', () => {
    expect(format(0, details)).not.toContain(DUST_PREFIX);
    expect(format(100, details)).not.toContain(DUST_PREFIX);
  });
});

describe('formatAmountText', () => {
  const stats = { ...fiat, forceFiatStats: details.fiatStats };
  const large = { ...details, primaryDisplay: stats };

  it('marks an amount that was rounded to 0.00 from sub-cent sats', () => {
    expect(formatAmountText('0.00', large, 1)).toBe(`${DUST_PREFIX}0.01 USD`);
  });

  it('keeps the typed string otherwise', () => {
    expect(formatAmountText('0.', large, 0)).not.toContain(DUST_PREFIX);
    expect(formatAmountText('0.10', large, 100)).toBe('0.10 USD');
    expect(formatAmountText('0.00', large)).toBe('0.00 USD');
  });

  it('shows a typed token amount as typed, with its ticker', () => {
    const token = {
      ...details,
      isUsingLRC20: true,
      tokenDecimals: 6,
      displayTokenTicker: 'USDB',
    };
    expect(formatAmountText('5.', token)).toBe('5. USDB');
    expect(formatAmountText('5', { ...token, displayTokenTicker: 'abc' })).toBe(
      '5 ABC',
    );
    expect(formatAmountText('5.5', token)).toBe('5.5 USDB');
    expect(formatAmountText('0.123456', token)).toBe('0.123456 USDB');
  });
});
