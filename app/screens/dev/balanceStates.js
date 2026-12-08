import displayCorrectDenomination from '../../functions/displayCorrectDenomination';
import { withDustPrefix } from '../../functions/CustomElements/redesign/DustChevron';
import formatBalanceAmount from '../../functions/formatNumber';
import { fiatDecimals, floorFiatTotal } from '../../functions/money';
import { HIDDEN_BALANCE_CLOSE } from '../../constants';
import {
  formatSats,
  formatUsd,
  formatFiat,
  formatToken,
  formatTyped,
} from '../../functions/displayAmount';
import buildSpendingChart from '../../functions/analytics/spendingChart';
import { formatGiftAmount } from '../../components/admin/homeComponents/gifts/giftDisplay';
import {
  formatAmountText,
  formatFeeText,
  formatSecondaryText,
} from '../../components/admin/homeComponents/sendBitcoin/functions/formatSendText';

// Dev-only matrix of every balance display state. Shared by the
// BalanceStatesGallery screen and __tests__/balanceDisplayConsistency.test.js
// so what is screenshotted is what is asserted.

// Fixed rates (fiat per BTC) so every screenshot is reproducible.
// USD: 1 sat = 0.001. JPY: 0 decimals. BHD: 3 decimals. PLN: symbol after.
export const RATES = {
  USD: 100000,
  EUR: 90000,
  JPY: 15000000,
  BHD: 37700,
  PLN: 400000,
};
export const CURRENCIES = Object.keys(RATES);
export const DENOMINATIONS = ['sats', 'fiat', 'hidden'];
export const SAT_DISPLAYS = ['symbol', 'word'];
export const SEPARATORS = ['space', 'local'];

export const rateFor = code => ({ coin: code, value: RATES[code] });

// Every settings combination a user can pick.
export const SETTINGS = CURRENCIES.flatMap(fiatCurrency =>
  DENOMINATIONS.flatMap(userBalanceDenomination =>
    SAT_DISPLAYS.flatMap(satDisplay =>
      SEPARATORS.map(thousandsSeperator => ({
        fiatCurrency,
        userBalanceDenomination,
        satDisplay,
        thousandsSeperator,
      })),
    ),
  ),
);

// Bitcoin amounts in sats. At the USD rate: 1 sat = $0.001, so 4 sats is
// dust (<$0.005) and 5 sats rounds up to $0.01.
export const SAT_CASES = [
  { id: 'zero', label: 'Zero', sats: 0 },
  { id: 'one', label: '1 sat (dust)', sats: 1 },
  { id: 'four', label: '4 sats (dust edge)', sats: 4 },
  { id: 'five', label: '5 sats (rounds up)', sats: 5 },
  { id: 'small', label: '1 234 sats', sats: 1234 },
  { id: 'medium', label: '1 234 567 sats', sats: 1234567 },
  { id: 'large', label: '123 456 789 sats', sats: 123456789 },
  { id: 'million', label: '123 456 789 sats (M)', sats: 123456789, m: true },
];

// Token balances (custom label). USDB floors to the cent; others keep
// full precision.
export const TOKEN_CASES = [
  { id: 'usdbZero', label: 'USDB 0', amount: 0, token: 'USDB' },
  { id: 'usdbDust', label: 'USDB 0.004', amount: 0.004, token: 'USDB' },
  { id: 'usdbFloor', label: 'USDB 0.019', amount: 0.019, token: 'USDB' },
  { id: 'usdbMid', label: 'USDB 1234.567', amount: 1234.567, token: 'USDB' },
  {
    id: 'usdbM',
    label: 'USDB 2 500 000 (M)',
    amount: 2500000,
    token: 'USDB',
    m: true,
  },
  {
    id: 'tokSmall',
    label: 'BTEST 0.00001597',
    amount: 0.00001597,
    token: 'BTEST',
  },
  {
    id: 'tokBig',
    label: 'TESTING5 23.8B (M)',
    amount: 23800000000,
    token: 'TESTING5',
    m: true,
  },
];

// Fixed fiat amounts: a price and a home total.
export const PRICE = 47790.8213;
export const TOTAL = 3.8999;

const isHidden = mi => mi.userBalanceDenomination === 'hidden';

// The one reference: displayCorrectDenomination. Hidden reads as the mask.
export function expectedSatText(c, mi) {
  if (isHidden(mi)) return HIDDEN_BALANCE_CLOSE;
  return displayCorrectDenomination({
    amount: c.sats,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
    useMillionDenomination: !!c.m,
  });
}

export function expectedTokenText(c, mi) {
  if (isHidden(mi)) return HIDDEN_BALANCE_CLOSE;
  return displayCorrectDenomination({
    amount: c.amount,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
    useCustomLabel: true,
    customLabel: c.token,
    useMillionDenomination: !!c.m,
  });
}

// The other string path (ListRow, DustText, AmountHero used it): text with
// dust rounded up, the caller adds "<".
function displayDenominationWithDust(args) {
  let isDust = false;
  const text = displayCorrectDenomination({
    ...args,
    roundUpDust: true,
    onDust: value => (isDust = value),
  });
  return { text, isDust };
}

export function withDustSatText(c, mi) {
  if (isHidden(mi)) return HIDDEN_BALANCE_CLOSE;
  const { text, isDust } = displayDenominationWithDust({
    amount: c.sats,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
    useMillionDenomination: !!c.m,
  });
  return withDustPrefix(text, null, isDust);
}

export function withDustTokenText(c, mi) {
  if (isHidden(mi)) return HIDDEN_BALANCE_CLOSE;
  const { text, isDust } = displayDenominationWithDust({
    amount: c.amount,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
    useCustomLabel: true,
    customLabel: c.token,
    useMillionDenomination: !!c.m,
  });
  return withDustPrefix(text, null, isDust);
}

// A price as the old formatFiatAmount built it (rounded, preformatted).
export const priceText = mi => {
  const decimals = fiatDecimals(mi.fiatCurrency);
  return displayCorrectDenomination({
    amount: formatBalanceAmount(
      Number(PRICE).toFixed(decimals),
      false,
      mi,
      decimals,
    ),
    masterInfoObject: { ...mi, userBalanceDenomination: 'fiat' },
    forceCurrency: mi.fiatCurrency,
    convertAmount: false,
  });
};

// Home total as homeLightning builds it (floored, preformatted).
export function totalText(mi) {
  const total = floorFiatTotal(TOTAL, mi.fiatCurrency);
  return withDustPrefix(
    displayCorrectDenomination({
      amount: formatBalanceAmount(
        total.amount,
        false,
        mi,
        fiatDecimals(mi.fiatCurrency),
      ),
      masterInfoObject: { ...mi, userBalanceDenomination: 'fiat' },
      convertAmount: false,
    }),
    null,
    total.isDust,
  );
}

// Every pure-path disagreement across the whole matrix.
export function findStringMismatches() {
  const out = [];
  SETTINGS.forEach(mi => {
    SAT_CASES.forEach(c => {
      const a = expectedSatText(c, mi);
      const b = withDustSatText(c, mi);
      if (a !== b) out.push({ mi, id: c.id, a, b });
    });
    TOKEN_CASES.forEach(c => {
      const a = expectedTokenText(c, mi);
      const b = withDustTokenText(c, mi);
      if (a !== b) out.push({ mi, id: c.id, a, b });
    });
  });
  return out;
}

// ---- Screen helpers built on top of the core ----
// Each is checked against the core reading the same money a different way:
// USD helpers against sats -> USD at the USD rate (1 sat = $0.001), typed and
// send-page text against the same amount in sats. Equal strings mean the
// helper adds no formatting of its own.

// Dollar amounts with at most 2 decimals, so USDB flooring and sat rounding
// can't differ. 0.004 is dust.
export const USD_CASES = [0, 0.004, 0.01, 1234.56, 2500000];

const usdReference = (dollars, mi) =>
  expectedSatText(
    { sats: Math.round(dollars * 1000) },
    { ...mi, fiatCurrency: 'USD', userBalanceDenomination: 'fiat' },
  );

// Typed fiat in each currency's own minor units.
const typedFiat = code =>
  (1234.567).toFixed(fiatDecimals(code)).replace(/\.?0+$/, '');

const fiatDisplay = code => ({
  denomination: 'fiat',
  forceCurrency: code,
  forceFiatStats: rateFor(code),
});
const SATS_DISPLAY = {
  denomination: 'sats',
  forceCurrency: null,
  forceFiatStats: null,
};

const chartLegend = (mi, usdTotal, btcTotal) =>
  buildSpendingChart({
    aggregated: { usdValues: [], btcValues: [], usdTotal, btcTotal },
    priceAInB: 1,
    tokens: {},
    t: k => k,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
  }).legend[0].value;

const giftText = (mi, gift) =>
  formatGiftAmount({
    gift,
    masterInfoObject: mi,
    fiatStats: rateFor(mi.fiatCurrency),
  });

// [{ id, label, expected, actual }] for one settings combination.
export function helperRows(mi) {
  const rows = [];
  const add = (id, label, expected, actual) =>
    rows.push({ id, label, expected, actual });
  const fiat = { ...mi, userBalanceDenomination: 'fiat' };
  const sats = { ...mi, userBalanceDenomination: 'sats' };
  const rate = rateFor(mi.fiatCurrency);

  USD_CASES.forEach(d => {
    const expected = usdReference(d, mi);
    add(
      `gift-${d}`,
      `gift (USD) $${d}`,
      expected,
      giftText(mi, { denomination: 'USD', dollarAmount: d }),
    );
    // The chart leaves out a series with nothing spent.
    if (d > 0) {
      add(
        `chartUsd-${d}`,
        `spending chart $${d}`,
        expected,
        chartLegend(mi, d, 0),
      );
    }
  });

  // Bitcoin gifts and the chart's bitcoin legend always read in sats.
  [4, 1234567].forEach(n => {
    const expected = expectedSatText({ sats: n }, sats);
    add(
      `giftSats-${n}`,
      `gift (BTC) ${n} sats`,
      expected,
      giftText(mi, { denomination: 'BTC', amount: n }),
    );
    add(
      `chartSats-${n}`,
      `spending chart ${n} sats`,
      expected,
      chartLegend(mi, 0, n),
    );
  });

  // Keypad text, as typed, against the core reading the same value. The
  // keypad stops at 2 decimals, so BHD's third can't be typed: skipped.
  if (fiatDecimals(mi.fiatCurrency) <= 2) {
    const typed = typedFiat(mi.fiatCurrency);
    const typedSats = Math.round(
      (Number(typed) / RATES[mi.fiatCurrency]) * 100000000,
    );
    add(
      'typedFiat',
      `typed ${typed} ${mi.fiatCurrency}`,
      expectedSatText({ sats: typedSats }, fiat),
      formatTyped(typed, fiatDisplay(mi.fiatCurrency), {
        masterInfoObject: mi,
      }),
    );
  }
  add(
    'typedSats',
    'typed 1234567 sats',
    expectedSatText({ sats: 1234567 }, sats),
    formatTyped('1234567', SATS_DISPLAY, { masterInfoObject: mi }),
  );

  // Send pages: hero (fiat dust), fee in both displays, secondary line.
  const fiatDetails = {
    masterInfoObject: mi,
    primaryDisplay: fiatDisplay(mi.fiatCurrency),
    secondaryDisplay: SATS_DISPLAY,
    fiatStats: rate,
  };
  const satsDetails = {
    masterInfoObject: mi,
    primaryDisplay: SATS_DISPLAY,
    secondaryDisplay: fiatDisplay(mi.fiatCurrency),
    fiatStats: rate,
  };
  add(
    'sendHeroDust',
    'send hero 1 sat (fiat)',
    expectedSatText({ sats: 1 }, fiat),
    formatAmountText('0', fiatDetails, 1),
  );
  [1, 1234567].forEach(n => {
    add(
      `sendFee-${n}`,
      `send fee ${n} sats (fiat)`,
      expectedSatText({ sats: n }, fiat),
      formatFeeText(n, fiatDetails),
    );
    add(
      `sendFeeSats-${n}`,
      `send fee ${n} sats (sats)`,
      expectedSatText({ sats: n }, sats),
      formatFeeText(n, satsDetails),
    );
    add(
      `sendSecondary-${n}`,
      `send secondary ${n} sats`,
      expectedSatText({ sats: n }, fiat),
      formatSecondaryText(n, satsDetails),
    );
  });
  return rows;
}

export const helperMismatches = () =>
  SETTINGS.flatMap(mi =>
    helperRows(mi)
      .filter(r => r.expected !== r.actual)
      .map(r => ({ mi, ...r })),
  );

// ---- displayAmount: the one API screens call ----
// Must read exactly like the paths it replaces, for every setting and case.
export function apiRows(mi) {
  const ctx = { masterInfoObject: mi, fiatStats: rateFor(mi.fiatCurrency) };
  const hidden = isHidden(mi);
  const rows = [];
  const add = (id, expected, actual) => rows.push({ id, expected, actual });
  SAT_CASES.forEach(c => {
    add(
      `sats-${c.id}`,
      expectedSatText(c, mi),
      formatSats(c.sats, ctx, { compact: !!c.m }),
    );
    add(
      `satsAsSats-${c.id}`,
      expectedSatText(c, { ...mi, userBalanceDenomination: 'sats' }),
      formatSats(c.sats, ctx, { as: 'sats', compact: !!c.m }),
    );
  });
  TOKEN_CASES.forEach(c => {
    if (hidden) return; // hidden is the caller's mask, not the token text
    add(
      `token-${c.id}`,
      expectedTokenText(c, mi),
      c.token === 'USDB'
        ? formatUsd(c.amount, ctx, { compact: !!c.m })
        : formatToken(c.amount, c.token, ctx, { compact: !!c.m }),
    );
  });
  USD_CASES.forEach(d =>
    add(
      `usd-${d}`,
      usdReference(d, mi),
      formatUsd(d, ctx),
    ),
  );
  add('price', priceText(mi), formatFiat(PRICE, mi.fiatCurrency, ctx));
  add(
    'total',
    totalText(mi),
    formatFiat(TOTAL, mi.fiatCurrency, ctx, { floor: true }),
  );
  return rows;
}

export const apiMismatches = () =>
  SETTINGS.flatMap(mi =>
    apiRows(mi)
      .filter(r => r.expected !== r.actual)
      .map(r => ({ mi, ...r })),
  );
