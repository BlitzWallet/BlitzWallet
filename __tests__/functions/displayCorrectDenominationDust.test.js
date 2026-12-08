import displayCorrectDenomination from '../../app/functions/displayCorrectDenomination';
import { DUST_PREFIX } from '../../app/constants';

// 1 sat = $0.001.
const args = {
  amount: 1,
  masterInfoObject: {
    fiatCurrency: 'USD',
    satDisplay: 'word',
    userBalanceDenomination: 'fiat',
  },
  fiatStats: { coin: 'USD', value: 100000 },
};

describe('displayCorrectDenomination dust', () => {
  it('marks a converted sub-cent amount by default', () => {
    expect(displayCorrectDenomination(args)).toBe(`${DUST_PREFIX}0.01 USD`);
  });

  it('leaves the "<" to callers that place it themselves', () => {
    const onDust = jest.fn();
    expect(
      displayCorrectDenomination({ ...args, roundUpDust: true, onDust }),
    ).toBe('0.01 USD');
    expect(onDust).toHaveBeenCalledWith(true);
    expect(displayCorrectDenomination({ ...args, roundUpDust: true })).toBe(
      '0.01 USD',
    );
  });

  it('marks a USDB token balance under a cent', () => {
    const token = {
      ...args,
      amount: '0.001',
      useCustomLabel: true,
      customLabel: 'USDB',
    };
    expect(displayCorrectDenomination(token)).toBe(`${DUST_PREFIX}0.01 USD`);
  });

  it('does not mark sats, zero or preformatted amounts', () => {
    const sats = {
      ...args,
      masterInfoObject: {
        ...args.masterInfoObject,
        userBalanceDenomination: 'sats',
      },
    };
    expect(displayCorrectDenomination(sats)).toBe('1 SAT');
    expect(displayCorrectDenomination({ ...args, amount: 0 })).toBe('0.00 USD');
    expect(
      displayCorrectDenomination({
        ...args,
        amount: '0.00',
        convertAmount: false,
      }),
    ).toBe('0.00 USD');
  });
});
