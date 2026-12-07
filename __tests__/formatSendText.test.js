import {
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
