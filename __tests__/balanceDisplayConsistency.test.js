// Every balance setting x amount: FormattedSatText, AmountHero and the
// with-dust string path must read exactly like displayCorrectDenomination.
// The same matrix drives the dev BalanceStatesGallery screen.
import React from 'react';
import { Text } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import i18next from 'i18next';

let mockMasterInfo = {};
let mockFiatStats = null;

jest.mock('../context-store/context', () => ({
  useGlobalContextProvider: () => ({ masterInfoObject: mockMasterInfo }),
}));
jest.mock('../context-store/nodeContext', () => ({
  useNodeContext: () => ({ fiatStats: mockFiatStats }),
}));
jest.mock('../context-store/theme', () => ({
  useTheme: () => ({ tokens: {} }),
}));
jest.mock('../app/functions/CustomElements/textTheme', () => {
  const { Text: RNText } = require('react-native');
  return function ThemeText({ content }) {
    return <RNText>{content}</RNText>;
  };
});

const { formatSats } = require('../app/functions/displayAmount');
const { HIDDEN_BALANCE_CLOSE } = require('../app/constants');
const FormattedSatText =
  require('../app/functions/CustomElements/satTextDisplay').default;
const AmountHero =
  require('../app/functions/CustomElements/redesign/AmountHero').default;
const {
  SETTINGS,
  SAT_CASES,
  TOKEN_CASES,
  rateFor,
  expectedSatText,
  expectedTokenText,
  findStringMismatches,
  helperMismatches,
  helperRows,
  apiRows,
  apiMismatches,
} = require('../app/screens/dev/balanceStates');

// All rendered text, nested Text flattened, in order.
function textOf(element) {
  let renderer;
  act(() => {
    renderer = TestRenderer.create(element);
  });
  const flat = node =>
    typeof node === 'string' || typeof node === 'number'
      ? String(node)
      : Array.isArray(node)
      ? node.map(flat).join('')
      : node?.children
      ? node.children.map(flat).join('')
      : '';
  const tops = renderer.root
    .findAllByType(Text)
    .filter(t => !t.parent || t.parent.type !== Text);
  const out = tops
    .filter(t => !tops.some(o => o !== t && o.findAll(n => n === t).length))
    .map(t => flat(t))
    .join('');
  act(() => renderer.unmount());
  return out;
}

const key = mi =>
  `${mi.fiatCurrency}/${mi.userBalanceDenomination}/${mi.satDisplay}/${mi.thousandsSeperator}`;

describe('balance display consistency', () => {
  it('covers every settings combination', () => {
    expect(SETTINGS).toHaveLength(5 * 3 * 2 * 2);
  });

  // Literal anchors so the matrix can't pass by everything being wrong alike.
  it.each([
    ['USD', 'fiat', 'symbol', 'space', 4, '<$0.01'],
    ['USD', 'fiat', 'symbol', 'space', 5, '$0.01'],
    ['USD', 'fiat', 'symbol', 'space', 1234567, '$1 234.57'],
    ['USD', 'fiat', 'symbol', 'local', 1234567, '$1,234.57'],
    ['USD', 'fiat', 'word', 'space', 1234567, '1 234.57 USD'],
    ['JPY', 'fiat', 'symbol', 'space', 1, '<¥1'],
    ['JPY', 'fiat', 'symbol', 'space', 1234567, '¥185 185'],
    ['BHD', 'fiat', 'symbol', 'space', 1234567, 'BD465.432'],
    ['PLN', 'fiat', 'symbol', 'space', 1234567, '4 938,27zł'],
    ['EUR', 'fiat', 'symbol', 'local', 1234567, '€1.111,11'],
    ['USD', 'sats', 'symbol', 'space', 1234567, '₿1 234 567'],
    ['USD', 'sats', 'word', 'local', 1234567, '1,234,567 SAT'],
  ])('%s/%s/%s/%s %i sats reads %s', (cur, den, disp, sep, sats, want) => {
    mockMasterInfo = {
      fiatCurrency: cur,
      userBalanceDenomination: den,
      satDisplay: disp,
      thousandsSeperator: sep,
    };
    mockFiatStats = rateFor(cur);
    expect(textOf(<FormattedSatText balance={sats} />)).toBe(want);
  });

  // M/B abbreviations follow the app language in local mode, like full
  // amounts do ("$12,3M" beside "$1.234,57" in German).
  it.each([
    ['en', 'USD', 'fiat', 12345678900, null, '$12.3M'],
    ['de-DE', 'USD', 'fiat', 1234567, null, '$1.234,57'],
    ['de-DE', 'USD', 'fiat', 12345678900, null, '$12,3M'],
    ['de-DE', 'EUR', 'fiat', 12345678900, null, '€11,1M'],
    ['de-DE', 'USD', 'sats', 2500000, null, '₿2,5M'],
    ['de-DE', 'USD', 'fiat', 2500000, 'USDB', '$2,5M'],
  ])('%s local %s/%s %i %s reads %s', async (lng, cur, den, n, token, want) => {
    await i18next.init({ lng });
    mockMasterInfo = {
      fiatCurrency: cur,
      userBalanceDenomination: den,
      satDisplay: 'symbol',
      thousandsSeperator: 'local',
    };
    mockFiatStats = rateFor(cur);
    expect(
      textOf(
        <FormattedSatText
          balance={n}
          useMillionDenomination
          useCustomLabel={!!token}
          customLabel={token || ''}
        />,
      ),
    ).toBe(want);
    await i18next.changeLanguage('en');
  });

  // Only 'user' masks: a display passed through as `as` reads as sats
  // (send-screen errors in hidden mode).
  it('formatSats masks only for the user denomination', () => {
    const mi = {
      fiatCurrency: 'USD',
      userBalanceDenomination: 'hidden',
      satDisplay: 'symbol',
      thousandsSeperator: 'space',
    };
    const ctx = { masterInfoObject: mi, fiatStats: rateFor('USD') };
    expect(formatSats(1000, ctx)).toBe(HIDDEN_BALANCE_CLOSE);
    expect(formatSats(1000, ctx, { as: 'hidden' })).toBe('₿1 000');
    expect(formatSats(1000, ctx, { reveal: true })).toBe('₿1 000');
    expect(formatSats(1000, ctx, { as: 'fiat' })).toBe('$1.00');
  });

  // Helper anchors: a sub-cent dollar amount reads "<$0.01" on every path.
  it.each([
    ['gift-0.004', '<$0.01'],
    ['chartUsd-0.004', '<$0.01'],
    ['chartUsd-1234.56', '$1 234.56'],
    ['typedFiat', '€1 234,57'],
    ['sendHeroDust', '<€0,01'],
  ])('EUR/fiat/symbol/space helper %s reads %s', (id, want) => {
    const mi = {
      fiatCurrency: 'EUR',
      userBalanceDenomination: 'fiat',
      satDisplay: 'symbol',
      thousandsSeperator: 'space',
    };
    expect(helperRows(mi).find(r => r.id === id).actual).toBe(want);
  });

  describe.each(['en', 'de-DE'])('language %s', lng => {
    beforeAll(() => i18next.init({ lng }));
    afterAll(() => i18next.changeLanguage('en'));

    it('string paths agree everywhere', () => {
      expect(findStringMismatches()).toEqual([]);
    });

    // displayAmount (the API screens call) reads like the paths it replaces.
    it('displayAmount matches the old paths everywhere', () => {
      expect(apiRows(SETTINGS[0]).length).toBeGreaterThan(20);
      expect(apiMismatches()).toEqual([]);
    });

    // formatDollarBalance, gifts, spending chart, keypad text, send pages.
    it('screen helpers read like the core everywhere', () => {
      expect(helperMismatches()).toEqual([]);
    });

    describe.each(SETTINGS.map(mi => [key(mi), mi]))('%s', (_, mi) => {
      beforeEach(() => {
        mockMasterInfo = mi;
        mockFiatStats = rateFor(mi.fiatCurrency);
      });

      it.each(SAT_CASES.map(c => [c.id, c]))(
        'FormattedSatText %s',
        (_id, c) => {
          expect(
            textOf(
              <FormattedSatText
                balance={c.sats}
                useMillionDenomination={!!c.m}
              />,
            ),
          ).toBe(expectedSatText(c, mi));
        },
      );

      it.each(SAT_CASES.filter(c => !c.m).map(c => [c.id, c]))(
        'AmountHero %s',
        (_id, c) => {
          expect(
            textOf(
              <AmountHero
                amount={c.sats}
                fiatStats={mockFiatStats}
                isHidden={mi.userBalanceDenomination === 'hidden'}
              />,
            ),
          ).toBe(expectedSatText(c, mi));
        },
      );

      it.each(TOKEN_CASES.map(c => [c.id, c]))(
        'FormattedSatText token %s',
        (_id, c) => {
          expect(
            textOf(
              <FormattedSatText
                balance={c.amount}
                useCustomLabel
                customLabel={c.token}
                useMillionDenomination={!!c.m}
              />,
            ),
          ).toBe(expectedTokenText(c, mi));
        },
      );
    });
  });
});
