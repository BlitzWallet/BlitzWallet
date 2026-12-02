import formatDollarBalance, {
  isDollarDust,
} from '../../app/functions/dollarBalance';

const masterInfoObject = {
  fiatCurrency: 'USD',
  userBalanceDenomination: 'fiat',
  satDisplay: 'symbol',
};

describe('isDollarDust', () => {
  it('is true only for a positive balance under one cent', () => {
    expect(isDollarDust(0.000001)).toBe(true);
    expect(isDollarDust(0.009999)).toBe(true);
    expect(isDollarDust(0)).toBe(false);
    expect(isDollarDust(0.01)).toBe(false);
    expect(isDollarDust(-0.01)).toBe(false);
    expect(isDollarDust(NaN)).toBe(false);
    expect(isDollarDust(undefined)).toBe(false);
  });
});

describe('formatDollarBalance', () => {
  const format = amount =>
    formatDollarBalance({ amount, masterInfoObject, fiatStats: undefined });

  it('shows sub-cent dollars as 0.01 instead of 0.00', () => {
    expect(format(0.000001)).toBe('$0.01');
    expect(format(0.009999)).toBe('$0.01');
  });

  it('leaves cent-and-above balances and zero alone', () => {
    expect(format(0.01)).toBe('$0.01');
    expect(format(1.234)).toBe('$1.23');
    expect(format(0)).toBe('$0.00');
  });

  it('can keep the raw 0.00 when a caller opts out of dust rounding', () => {
    expect(
      formatDollarBalance({
        amount: 0.005,
        masterInfoObject,
        fiatStats: undefined,
        roundUpDust: false,
      }),
    ).toBe('$0.00');
    expect(
      formatDollarBalance({
        amount: 1e-7,
        masterInfoObject,
        fiatStats: undefined,
        roundUpDust: false,
      }),
    ).toBe('$0.00');
  });

  it('handles non-finite values safely as 0.00', () => {
    expect(format(Infinity)).toBe('$0.00');
    expect(format(-Infinity)).toBe('$0.00');
    expect(format(NaN)).toBe('$0.00');
  });
});

describe('savings micros feed dust detection', () => {
  const {
    fromMicros,
    microsToDollars,
  } = require('../../app/components/admin/homeComponents/savings/utils');

  it('fromMicros rounds dust away, microsToDollars keeps it', () => {
    expect(isDollarDust(fromMicros(4000))).toBe(false);
    expect(isDollarDust(microsToDollars(4000))).toBe(true);
    expect(
      formatDollarBalance({
        amount: microsToDollars(4000),
        masterInfoObject,
        fiatStats: undefined,
      }),
    ).toBe('$0.01');
  });
});

describe('DustText renders the amount with a "<" prefix in one string', () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');

  jest.doMock('../../context-store/theme', () => ({
    useTheme: () => ({
      tokens: {
        muted: '#888',
        ink: '#111',
        accent: '#00f',
        danger: '#f00',
        warn: '#fa0',
        warnBg: '#fee',
        disc: '#eee',
      },
    }),
    useGlobalThemeContext: () => ({ theme: false, darkModeType: false }),
  }));
  jest.doMock('../../app/functions/CustomElements/textTheme', () => ({
    __esModule: true,
    default: ({ content, styles, CustomNumberOfLines }) =>
      require('react').createElement(
        'Text',
        { styles, numberOfLines: CustomNumberOfLines },
        content,
      ),
  }));
  jest.doMock('../../app/functions/CustomElements/themeIcon', () => ({
    __esModule: true,
    default: ({ iconName }) =>
      require('react').createElement('Icon', { iconName }),
  }));

  const renderDustText = el => {
    let tree;
    const {
      DustText,
    } = require('../../app/functions/CustomElements/redesign/DustChevron');
    act(() => {
      tree = create(React.createElement(DustText, el));
    });
    return tree;
  };

  const texts = el =>
    renderDustText(el)
      .root.findAllByType('Text')
      .map(n => n.props.children);

  it('no prefix when not dust', () => {
    expect(
      texts({ text: '$1.00 available', amount: '$1.00', isDust: false }),
    ).toEqual(['$1.00 available']);
  });

  it('amount first (en)', () => {
    expect(
      texts({ text: '$0.01 available', amount: '$0.01', isDust: true }),
    ).toEqual(['<$0.01 available']);
  });

  it('amount mid-sentence (ru / Available: hints)', () => {
    expect(
      texts({ text: 'Доступно $0.01', amount: '$0.01', isDust: true }),
    ).toEqual(['Доступно <$0.01']);
  });

  it('prefixes the start when the amount is not found', () => {
    expect(
      texts({ text: 'Send $0.01', amount: '€0.01', isDust: true }),
    ).toEqual(['<Send $0.01']);
  });

  it('renders no icon or wrapper View', () => {
    const tree = renderDustText({
      text: '$0.01 available',
      amount: '$0.01',
      isDust: true,
      numberOfLines: 1,
    });
    expect(tree.root.findAllByType('Icon')).toEqual([]);
    expect(tree.toJSON().type).toBe('Text');
    expect(tree.toJSON().props.numberOfLines).toBe(1);
  });

  it('merges the outer `style` under the text `styles`', () => {
    const tree = renderDustText({
      text: '$0.01 available',
      amount: '$0.01',
      isDust: true,
      style: { alignSelf: 'center', marginTop: 4 },
      styles: [{ marginTop: 8 }, { color: '#111' }],
    });
    expect(tree.toJSON().props.styles).toEqual({
      alignSelf: 'center',
      marginTop: 8,
      color: '#111',
    });
  });
});

describe('redesign dust props (ListRow, KeyValueRow, Note)', () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');

  jest.doMock('../../app/functions/CustomElements/switch', () => ({
    __esModule: true,
    default: () => null,
  }));
  jest.doMock('../../context-store/toastManager', () => ({
    useToast: () => ({ showToast: jest.fn() }),
  }));
  jest.doMock('react-i18next', () => ({
    useTranslation: () => ({ t: k => k }),
  }));

  const textParts = tree =>
    tree.root.findAllByType('Text').map(n => n.props.children);

  it('ListRow prefixes titleDust, titleDustAmount, subDustAmount and valueDust', () => {
    const ListRow =
      require('../../app/functions/CustomElements/redesign/ListRow').default;
    let tree;
    act(() => {
      tree = create(
        React.createElement(ListRow, {
          title: '$0.01',
          titleDust: true,
          sub: 'Can send $0.01 daily',
          subDustAmount: '$0.01',
        }),
      );
    });
    expect(textParts(tree)).toEqual(['<$0.01', 'Can send <$0.01 daily']);

    act(() => {
      tree = create(
        React.createElement(ListRow, {
          title: 'Alex requested $0.01',
          titleDustAmount: '$0.01',
        }),
      );
    });
    expect(textParts(tree)).toEqual(['Alex requested <$0.01']);

    act(() => {
      tree = create(
        React.createElement(ListRow, {
          title: 'Fee',
          trailing: 'value',
          value: '$0.01',
          valueDust: true,
        }),
      );
    });
    expect(textParts(tree)).toEqual(['Fee', '<$0.01']);
  });

  it('ListRow subDust puts "<" after subPrefix', () => {
    const ListRow =
      require('../../app/functions/CustomElements/redesign/ListRow').default;
    let tree;
    act(() => {
      tree = create(
        React.createElement(ListRow, {
          title: 'Dollars',
          sub: '$0.01',
          subDust: true,
          subPrefix: 'Dollars · ',
        }),
      );
    });
    expect(textParts(tree)).toEqual(['Dollars', 'Dollars · <$0.01']);
  });

  it('KeyValueRow prefixes dust values', () => {
    const KeyValueRow =
      require('../../app/functions/CustomElements/redesign/KeyValueRow').default;
    let tree;
    act(() => {
      tree = create(
        React.createElement(KeyValueRow, {
          mono: false,
          label: 'Network fees',
          value: '$0.01',
          valueDust: true,
        }),
      );
    });
    expect(textParts(tree)).toEqual(['Network fees', '<$0.01']);
  });

  it('Note puts "<" right before dustAmount in warning copy', () => {
    const Note =
      require('../../app/functions/CustomElements/redesign/Note').default;
    let tree;
    act(() => {
      tree = create(
        React.createElement(Note, {
          tone: 'warn',
          text: 'Send $0.01 more to continue.',
          dustAmount: '$0.01',
        }),
      );
    });
    expect(textParts(tree)).toEqual(['Send <$0.01 more to continue.']);
  });
});

describe('withDustPrefix', () => {
  const {
    withDustPrefix,
  } = require('../../app/functions/CustomElements/redesign/DustChevron');
  const { DUST_PREFIX } = require('../../app/constants/index');

  it('is a plain "<"', () => {
    expect(DUST_PREFIX).toBe('<');
  });

  it('leaves text alone when not dust', () => {
    expect(withDustPrefix('$1.00 available', '$1.00', false)).toBe(
      '$1.00 available',
    );
  });

  it('puts "<" right before the amount wherever it is', () => {
    expect(withDustPrefix('$0.01 available', '$0.01', true)).toBe(
      '<$0.01 available',
    );
    expect(
      withDustPrefix('Available: $0.01 · from Savings', '$0.01', true),
    ).toBe('Available: <$0.01 · from Savings');
    expect(withDustPrefix('Доступно $0.01', '$0.01', true)).toBe(
      'Доступно <$0.01',
    );
    expect(withDustPrefix('0.01 USD', '0.01 USD', true)).toBe('<0.01 USD');
  });

  it('only prefixes the first occurrence', () => {
    expect(withDustPrefix('$0.01 of $0.01', '$0.01', true)).toBe(
      '<$0.01 of $0.01',
    );
  });

  it('prepends when amount is missing or not found', () => {
    expect(withDustPrefix('$0.01', undefined, true)).toBe('<$0.01');
    expect(withDustPrefix('$0.01', '', true)).toBe('<$0.01');
    expect(withDustPrefix('Send $0.01', '€0.01', true)).toBe('<Send $0.01');
  });

  it('prefixes numbers and returns other non-strings as-is', () => {
    expect(withDustPrefix(0.01, null, true)).toBe('<0.01');
    expect(withDustPrefix(undefined, '$0.01', true)).toBe(undefined);
    expect(withDustPrefix(null, '$0.01', true)).toBe(null);
  });
});

describe('formatGiftAmountWithDust', () => {
  const {
    formatGiftAmountWithDust,
  } = require('../../app/components/admin/homeComponents/gifts/giftDisplay');
  const fiatStats = { coin: 'USD', value: 100000, fetchedAt: Date.now() };

  it('flags sub-cent USD gifts as dust and leaves cent-and-above and BTC gifts clear', () => {
    expect(
      formatGiftAmountWithDust({
        gift: { denomination: 'USD', dollarAmount: 0.004, amount: 4 },
        masterInfoObject,
        fiatStats,
      }),
    ).toEqual({ text: '$0.01', isDust: true });

    expect(
      formatGiftAmountWithDust({
        gift: { denomination: 'USD', dollarAmount: '1.50', amount: 1500 },
        masterInfoObject,
        fiatStats,
      }),
    ).toEqual({ text: '$1.50', isDust: false });

    expect(
      formatGiftAmountWithDust({
        gift: { denomination: 'BTC', dollarAmount: 0.001, amount: 1 },
        masterInfoObject,
        fiatStats,
      }).isDust,
    ).toBe(false);
  });
});

describe('displayDenominationWithDust (sats shown in fiat)', () => {
  const {
    displayDenominationWithDust,
  } = require('../../app/functions/displayCorrectDenomination');
  const fiatStats = { coin: 'USD', value: 100000, fetchedAt: Date.now() };

  it('1 sat in fiat mode reads 0.01 with a dust flag, not 0.00', () => {
    expect(
      displayDenominationWithDust({ amount: 1, masterInfoObject, fiatStats }),
    ).toEqual({ text: '$0.01', isDust: true });
  });

  it('a cent or more, and sats mode, are unchanged and not dust', () => {
    expect(
      displayDenominationWithDust({
        amount: 2000,
        masterInfoObject,
        fiatStats,
      }),
    ).toEqual({ text: '$2.00', isDust: false });
    expect(
      displayDenominationWithDust({
        amount: 1,
        masterInfoObject: {
          ...masterInfoObject,
          userBalanceDenomination: 'sats',
        },
        fiatStats,
      }).isDust,
    ).toBe(false);
  });

  it('no usable rate falls back to sats with no dust flag', () => {
    expect(
      displayDenominationWithDust({
        amount: 1,
        masterInfoObject,
        fiatStats: undefined,
      }).isDust,
    ).toBe(false);
  });
});
