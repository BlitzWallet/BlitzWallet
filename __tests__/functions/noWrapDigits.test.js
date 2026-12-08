import noWrapDigits from '../../app/functions/noWrapDigits';
import i18n from 'i18next';
import '../../i18n';

const NBSP = ' ';

describe('noWrapDigits', () => {
  it('joins digit groups and leaves words alone', () => {
    expect(noWrapDigits('₿2 099 999 SAT')).toBe(`₿2${NBSP}099${NBSP}999 SAT`);
    expect(noWrapDigits('Blake Kaufman')).toBe('Blake Kaufman');
    expect(noWrapDigits(5)).toBe(5);
  });

  it('applies to every translated sentence value', () => {
    expect(
      i18n.t(
        'contacts.internalComponents.contactsTransactions.requestedAmount',
        {
          name: 'Blake Kaufman',
          amount: '$1 234 567.89',
        },
      ),
    ).toBe(`Blake Kaufman requested $1${NBSP}234${NBSP}567.89`);
  });
});
