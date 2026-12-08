import displayCorrectDenomination from '../../app/functions/displayCorrectDenomination';
import { formatFiat } from '../../app/functions/displayAmount';
import formatBalanceAmount from '../../app/functions/formatNumber';
import isFiatDustAmount from '../../app/functions/isFiatDustAmount';
import { DUST_PREFIX } from '../../app/constants';
import { formatCurrency } from '../../app/functions/formatCurrency';
import { txStoredRateStats } from '../../app/functions/txFiatValue';
import { fiatDecimals, floorFiatTotal } from '../../app/functions/money';

const space = { thousandsSeperator: 'space' };
const local = { thousandsSeperator: 'local' };

describe('rounding consistency (dust-rounding audit 2026-12-07)', () => {
  it('rounds the same in space and local mode (F-3)', () => {
    for (const [input, out] of [
      ['0.009', '0.01'],
      ['1.999', '2.00'],
      ['1.004', '1.00'],
      ['1.5', '1.5'],
    ]) {
      expect(formatBalanceAmount(input, false, space)).toBe(out);
      expect(formatBalanceAmount(input, false, local)).toBe(out);
    }
    expect(formatBalanceAmount('1234.567', false, space)).toBe('1 234.57');
  });

  it('keeps full token precision (F-1)', () => {
    const token = {
      amount: '0.00012345',
      masterInfoObject: { ...space, satDisplay: 'word' },
      useCustomLabel: true,
      customLabel: 'ABC',
    };
    expect(displayCorrectDenomination(token)).toBe('0.00012345 ABC');
  });

  it('floors USDB to the cent with two decimals in both modes (F-2)', () => {
    for (const mode of [space, local]) {
      const usdb = amount =>
        displayCorrectDenomination({
          amount,
          masterInfoObject: { ...mode, satDisplay: 'word' },
          useCustomLabel: true,
          customLabel: 'USDB',
        });
      expect(usdb('1.999')).toBe('1.99 USD');
      expect(usdb('1.5')).toBe('1.50 USD');
      expect(usdb('0.009')).toBe(`${DUST_PREFIX}0.01 USD`);
    }
  });

  it('marks converted fiat dust only when it would read 0.00 (F-4)', () => {
    const dust = fiat =>
      isFiatDustAmount({
        amount: fiat,
        denomination: 'fiat',
        convertAmount: false,
      });
    expect(dust(0.004)).toBe(true);
    expect(dust(0.005)).toBe(false);
    expect(dust(0.007)).toBe(false);
  });

  it('never groups digits after the decimal point (F-5)', () => {
    expect(formatCurrency({ amount: '0.000971', code: 'USD' })[1]).toBe(
      '0.000971',
    );
    expect(formatCurrency({ amount: '97123.45', code: 'USD' })[1]).toBe(
      '97 123.45',
    );
  });

  it('exposes a stored tx rate as fiatStats (F-7)', () => {
    const fiatValue = {
      currency: 'usd',
      rate: 90000,
      source: 'entered',
      at: 1,
    };
    expect(txStoredRateStats({ amount: 1000, fiatValue })).toEqual({
      coin: 'USD',
      value: 90000,
    });
    expect(txStoredRateStats({ amount: 1000 })).toBeNull();
    expect(
      txStoredRateStats({ amount: 1, fiatValue, isLRC20Payment: true }),
    ).toBeNull();
  });

  it('floors totals of holdings to the minor unit (S-5)', () => {
    expect(floorFiatTotal(1.999, 'USD')).toEqual({
      amount: '1.99',
      isDust: false,
    });
    expect(floorFiatTotal(1.15, 'USD').amount).toBe('1.15');
    expect(floorFiatTotal(0.009, 'USD')).toEqual({
      amount: '0.01',
      isDust: true,
    });
    expect(floorFiatTotal(15000.9, 'JPY').amount).toBe('15000');
  });

  it("uses each currency's minor unit (F-10)", () => {
    expect(fiatDecimals('JPY')).toBe(0);
    expect(fiatDecimals('bhd')).toBe(3);
    expect(fiatDecimals('EUR')).toBe(2);
    const jpy = amount =>
      displayCorrectDenomination({
        amount,
        masterInfoObject: {
          ...space,
          fiatCurrency: 'JPY',
          satDisplay: 'word',
          userBalanceDenomination: 'fiat',
        },
        // 1 sat = 0.15 JPY
        fiatStats: { coin: 'JPY', value: 15000000 },
      });
    expect(jpy(100000)).toBe('15 000 JPY');
    expect(jpy(1)).toBe(`${DUST_PREFIX}1 JPY`);
    expect(jpy(4)).toBe('1 JPY');
  });

  it('formats prices at the currency precision (F-11)', () => {
    const mio = { ...space, satDisplay: 'word' };
    expect(formatFiat(97123.456, 'USD', { masterInfoObject: mio })).toBe(
      '97 123.46 USD',
    );
    expect(formatFiat(15000000.4, 'JPY', { masterInfoObject: mio })).toBe(
      '15 000 000 JPY',
    );
  });

  it('rounded fiat under half a unit reads as dust, not 0.00', () => {
    const mio = { ...space, satDisplay: 'word' };
    const fiat = (v, c) => formatFiat(v, c, { masterInfoObject: mio });
    expect(fiat(0.001, 'USD')).toBe(`${DUST_PREFIX}0.01 USD`);
    expect(fiat(0.005, 'USD')).toBe('0.01 USD');
    expect(fiat(0, 'USD')).toBe('0.00 USD');
    expect(fiat(0.4, 'JPY')).toBe(`${DUST_PREFIX}1 JPY`);
  });
});
