import i18next from 'i18next';
import { formatTyped } from '../../app/functions/displayAmount';
import formatBalanceAmount from '../../app/functions/formatNumber';
import { formatCurrency } from '../../app/functions/formatCurrency';

const setLanguage = language => {
  i18next.language = language;
};

afterEach(() => setLanguage('en'));

const USD = { denomination: 'fiat', forceCurrency: 'USD' };
const SATS = { denomination: 'sats', forceCurrency: null };
const symbol = { satDisplay: 'symbol', thousandsSeperator: 'space' };

describe('formatTyped', () => {
  it('shows fiat exactly as far as it has been typed', () => {
    setLanguage('en');
    expect(
      ['', '0', '0.', '0.0', '0.01'].map(v =>
        formatTyped(v, USD, {
          masterInfoObject: { ...symbol, thousandsSeperator: 'local' },
        }),
      ),
    ).toEqual(['$0', '$0', '$0.', '$0.0', '$0.01']);
  });

  it('groups typed sats', () => {
    expect(formatTyped('1000000', SATS, { masterInfoObject: symbol })).toBe(
      '₿1 000 000',
    );
  });
});

// EUR is written with a decimal comma. The input arrives already formatted by
// the app language (thousands "local") or with spaces and a dot (the default).
describe('comma-decimal currencies', () => {
  const euro = (value, language, thousandsSeperator = 'local') => {
    setLanguage(language);
    return formatCurrency({
      amount: formatBalanceAmount(value, false, { thousandsSeperator }),
      code: 'EUR',
    })[1];
  };

  it.each([
    ['1000.5', 'en', '1.000,5'],
    ['1000.', 'en', '1.000,'],
    ['1000', 'en', '1.000'],
    ['1000000', 'en', '1.000.000'],
    ['12.5', 'en', '12,5'],
    ['1000.5', 'de-DE', '1.000,5'],
    ['1000.', 'de-DE', '1.000,'],
    ['1000', 'de-DE', '1.000'],
    ['1000000', 'de-DE', '1.000.000'],
    ['12.5', 'de-DE', '12,5'],
    ['0.', 'de-DE', '0,'],
  ])('%s typed with app language %s reads %s', (value, language, expected) => {
    expect(euro(value, language)).toBe(expected);
  });

  it('keeps space grouping', () => {
    expect(euro('1000.5', 'en', 'space')).toBe('1 000,5');
    expect(formatCurrency({ amount: '1000.50', code: 'EUR' })[1]).toBe(
      '1 000,50',
    );
  });
});
