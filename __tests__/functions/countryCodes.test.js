import { CountryCodeList, getCountryInfoAsync } from '../../app/functions/countryCodes';

describe('countryCodes', () => {
  it('lists 250 unique codes in the original order', () => {
    expect(CountryCodeList).toHaveLength(250);
    expect(new Set(CountryCodeList).size).toBe(250);
    expect(CountryCodeList[0]).toBe('AF');
    expect(CountryCodeList.at(-1)).toBe('AX');
  });

  it('resolves country info', async () => {
    await expect(getCountryInfoAsync({ countryCode: 'US' })).resolves.toEqual({
      countryName: 'United States',
      currency: 'USD',
      callingCode: '1',
    });
  });

  it('rejects unknown codes', async () => {
    await expect(getCountryInfoAsync({ countryCode: 'ZZ' })).rejects.toThrow();
  });
});
