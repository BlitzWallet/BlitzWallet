import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { formatSats, formatUsd } from '../../app/functions/displayAmount';
import { fiatToSats, satsToFiat } from '../../app/functions/money';
import usePaymentValidation from '../../app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation';
import { DUST_PREFIX } from '../../app/constants';
import {
  dollarsToMicros,
  dollarsToSats,
  microsToDollars,
  microsToSats,
  usdbSendMicros,
} from '../../app/functions/spark/swapAmountUtils';

// Issue #1068: a balance shown in fiat must convert back to sats the user
// actually holds, or typing the shown balance fails the (strict) balance check.

const RATE = { coin: 'USD', value: 100000 }; // 1 sat = $0.001
const mio = {
  thousandsSeperator: 'space',
  satDisplay: 'word',
  fiatCurrency: 'USD',
  userBalanceDenomination: 'sats',
};
const ctx = { masterInfoObject: mio, fiatStats: RATE };
const shownBalance = (sats, rate = RATE, currency = rate.coin) =>
  formatSats(
    sats,
    { masterInfoObject: { ...mio, fiatCurrency: currency }, fiatStats: rate },
    { as: 'fiat', floor: true },
  );
// What a user types after reading the balance: the number, no symbol. Space
// mode groups with spaces, so a comma can only be a decimal (EUR "0,01").
const typed = text =>
  text
    .replace(DUST_PREFIX, '')
    .replace(/[^\d.,]/g, '')
    .replace(',', '.');

function validate(overrides) {
  const out = {};
  function Probe() {
    Object.assign(
      out,
      usePaymentValidation({
        paymentInfo: {
          paymentNetwork: 'spark',
          sendAmount: '1',
          data: {},
        },
        convertedSendAmount: 0,
        paymentFee: 0,
        determinePaymentMethod: 'BTC',
        bitcoinBalance: 0,
        dollarBalanceSat: 0,
        dollarBalanceToken: 0,
        swapLimits: {},
        canEditAmount: true,
        t: k => k,
        masterInfoObject: mio,
        fiatStats: RATE,
        primaryDisplay: { denomination: 'fiat', forceCurrency: 'USD' },
        conversionFiatStats: RATE,
        sparkInformation: { didConnect: true },
        ...overrides,
      }),
    );
    return null;
  }
  act(() => {
    ReactTestRenderer.create(<Probe />);
  });
  return out;
}

describe('issue #1068: shown balance is always sendable', () => {
  it('reproduces: a rounded $2.61 converts to more sats than held', () => {
    // 2606 sats = $2.606. Rounded (prices, estimates) it reads 2.61 ...
    expect(formatSats(2606, ctx, { as: 'fiat' }).replace(/[^\d.]/g, '')).toBe(
      '2.61',
    );
    // ... which is 2610 sats: more than the balance.
    expect(fiatToSats(2.61, RATE)).toBeGreaterThan(2606);
  });

  it('floors a held balance so it never reads above itself', () => {
    expect(shownBalance(2606)).toBe('2.60 USD');
    expect(shownBalance(2605)).toBe('2.60 USD');
    expect(fiatToSats(typed(shownBalance(2606)), RATE)).toBeLessThanOrEqual(
      2606,
    );
  });

  it('is exact at and around a rounding boundary', () => {
    expect(shownBalance(2609)).toBe('2.60 USD'); // $2.609
    expect(shownBalance(2610)).toBe('2.61 USD'); // exactly $2.61
    expect(shownBalance(2611)).toBe('2.61 USD'); // $2.611
    // Exactly 2.61 is the whole balance, and sending it is allowed.
    expect(fiatToSats(typed(shownBalance(2610)), RATE)).toBe(2610);
  });

  it('shows dust as "<" instead of a cent the user does not have', () => {
    // $0.005 rounds to 0.01 (10 sats), but only 5 sats are held.
    expect(shownBalance(5)).toBe(`${DUST_PREFIX}0.01 USD`);
    expect(shownBalance(9)).toBe(`${DUST_PREFIX}0.01 USD`);
    expect(shownBalance(10)).toBe('0.01 USD');
    expect(shownBalance(0)).toBe('0.00 USD');
  });

  it('respects each currency minor unit', () => {
    // 1 sat = 0.15 JPY; 1 sat = 0.0003 BHD.
    const jpy = { coin: 'JPY', value: 15000000 };
    const bhd = { coin: 'BHD', value: 30000 };
    expect(shownBalance(13, jpy)).toBe('1 JPY'); // 1.95 JPY
    expect(shownBalance(4335, bhd)).toBe('1.300 BHD'); // 1.3005 BHD
  });

  it('falls back to sats when the rate does not match', () => {
    expect(shownBalance(2606, { coin: 'EUR', value: 90000 }, 'USD')).toBe(
      '2 606 SAT',
    );
  });

  it('never shows a balance that converts to more sats than held (sweep)', () => {
    const rates = [
      RATE,
      { coin: 'USD', value: 97123.45 },
      { coin: 'USD', value: 63000.01 },
      { coin: 'EUR', value: 88888.88 },
      { coin: 'JPY', value: 15123456 },
      { coin: 'BHD', value: 36789.123 },
    ];
    const balances = [];
    for (let s = 0; s <= 5000; s++) balances.push(s);
    for (let s = 1; s < 1e15; s *= 7) balances.push(Math.round(s) + 1);
    for (const rate of rates) {
      for (const sats of balances) {
        const text = shownBalance(sats, rate);
        if (text.startsWith(DUST_PREFIX)) continue; // "<" claims no amount
        const shown = Number(typed(text));
        expect(shown).toBeLessThanOrEqual(satsToFiat(sats, rate) + 1e-9);
        expect(fiatToSats(shown, rate)).toBeLessThanOrEqual(sats);
      }
    }
  });
});

describe('issue #1068: validation stays strict', () => {
  const sparkBtc = (balance, typedFiat, fee = 0) =>
    validate({
      bitcoinBalance: balance,
      convertedSendAmount: fiatToSats(typedFiat, RATE),
      paymentFee: fee,
    });

  it('accepts the shown (floored) BTC balance typed in fiat', () => {
    const r = sparkBtc(2606, typed(shownBalance(2606)));
    expect(r.isValid).toBe(true);
  });

  it('still refuses more than the balance', () => {
    expect(sparkBtc(2606, '2.61').primaryError).toBe('INSUFFICIENT_BALANCE');
  });

  it('accepts the exact max in sats and refuses one more', () => {
    const at = sats =>
      validate({
        bitcoinBalance: 2606,
        convertedSendAmount: sats,
        primaryDisplay: { denomination: 'sats' },
      });
    expect(at(2606).isValid).toBe(true);
    expect(at(2607).primaryError).toBe('INSUFFICIENT_BALANCE');
  });

  it('counts the fee against the balance', () => {
    expect(sparkBtc(2606, '2.60', 6).isValid).toBe(true); // 2600 + 6
    expect(sparkBtc(2606, '2.60', 7).primaryError).toBe('INSUFFICIENT_BALANCE');
  });

  it('accepts the shown USDB balance and refuses a cent more', () => {
    // $2.605 USDB reads $2.60 (floored).
    expect(formatUsd(2.605, { masterInfoObject: mio })).toBe('2.60 USD');
    const usd = typedUsdAmount =>
      validate({
        determinePaymentMethod: 'USD',
        paymentInfo: {
          paymentNetwork: 'spark',
          sendAmount: String(typedUsdAmount),
          data: { expectedReceive: 'tokens' },
        },
        dollarBalanceToken: 2.605,
        typedUsdAmount,
      });
    expect(usd(2.6).isValid).toBe(true);
    expect(usd(2.61).primaryError).toBe('INSUFFICIENT_BALANCE');
  });
});

describe('issue #1068: dollar-funded checks compare exact dollars', () => {
  const PRICE = 1000; // micro-dollars per sat: 1 sat = $0.001

  it('reads a dollar balance as its exact micro-dollars', () => {
    // 2.01 * 1e6 is 2009999.9999999998 in floating point.
    expect(dollarsToMicros(2.01)).toBe(2010000);
    expect(dollarsToMicros('2.605')).toBe(2605000);
    expect(dollarsToMicros(0)).toBe(0);
    expect(dollarsToMicros(undefined)).toBe(0);
    for (let c = 0; c < 200000; c++) {
      expect(dollarsToMicros(parseFloat((c / 100).toFixed(2)))).toBe(c * 1e4);
    }
  });

  it('converts micro-dollars back to dollars and sats', () => {
    expect(microsToDollars(2010000)).toBe(2.01);
    expect(microsToDollars(undefined)).toBe(0);
    // A 5,000 micro-dollar ($0.005) fee is 5 sats at $0.001 per sat.
    expect(microsToSats(5000, PRICE)).toBe(5);
    expect(microsToSats(5000, 0)).toBe(0);
  });

  it('prices a USDB send exactly as the review screen sends it', () => {
    expect(usdbSendMicros({ typedUsdAmount: 2.6, sats: 0 })).toBe(2600000);
    // $2.607 of sats at the pool price goes out as $2.61.
    expect(usdbSendMicros({ sats: 2607, priceAInB: PRICE })).toBe(2610000);
    expect(usdbSendMicros({ sats: 2604, priceAInB: PRICE })).toBe(2600000);
  });

  const usdSwap = (balance, amountIn) =>
    validate({
      determinePaymentMethod: 'USD',
      paymentInfo: {
        paymentNetwork: 'spark',
        sendAmount: '1',
        data: { expectedReceive: 'sats' },
        swapPaymentQuote: { amountIn },
      },
      convertedSendAmount: 2010,
      dollarBalanceToken: balance,
      min_usd_swap_amount: 0,
      poolInfoRef: { currentPriceAInB: PRICE },
    });

  it('accepts a swap quote for exactly the whole dollar balance', () => {
    expect(usdSwap(2.01, 2010000).isValid).toBe(true);
    expect(usdSwap(2.01, 2010001).primaryError).toBe('INSUFFICIENT_BALANCE');
  });

  const usdbBySats = (balance, sats) =>
    validate({
      determinePaymentMethod: 'USD',
      paymentInfo: {
        paymentNetwork: 'spark',
        sendAmount: String(sats),
        data: { expectedReceive: 'tokens' },
      },
      convertedSendAmount: sats,
      dollarBalanceToken: balance,
      dollarBalanceSat: dollarsToSats(balance, PRICE),
      typedUsdAmount: null,
      poolInfoRef: { currentPriceAInB: PRICE },
    });

  it('refuses a USDB send that would go out above the balance', () => {
    // $2.607 fits under $2.609, but it is sent as $2.61.
    expect(usdbBySats(2.609, 2607).primaryError).toBe('INSUFFICIENT_BALANCE');
    expect(usdbBySats(2.609, 2604).isValid).toBe(true); // sent as $2.60
    expect(usdbBySats(2.61, 2610).isValid).toBe(true); // exactly the balance
  });

  it('refuses a USDB send priced in sats with no pool price', () => {
    const r = validate({
      determinePaymentMethod: 'USD',
      paymentInfo: {
        paymentNetwork: 'spark',
        sendAmount: '2600',
        data: { expectedReceive: 'tokens' },
      },
      convertedSendAmount: 2600,
      dollarBalanceToken: 5,
      typedUsdAmount: null,
      poolInfoRef: {},
    });
    expect(r.primaryError).toBe('INSUFFICIENT_BALANCE');
  });
});

describe('USD sends within a cent of the balance send the whole balance', () => {
  const {
    setDollarBalanceToken,
  } = require('../../app/functions/spark/balanceStore');
  const {
    calculateFlashnetAmountIn,
  } = require('../../app/functions/spark/swapAmountUtils');
  afterEach(() => setDollarBalanceToken(0));

  it('USDB send of the rounded balance takes the sub-cent micros too', () => {
    setDollarBalanceToken(2609999); // $2.609999 shows as $2.61
    expect(usdbSendMicros({ typedUsdAmount: 2.61, sats: 0 })).toBe(2609999);
    expect(usdbSendMicros({ typedUsdAmount: 2.6, sats: 0 })).toBe(2609999);
    expect(usdbSendMicros({ typedUsdAmount: 2.59, sats: 0 })).toBe(2590000);
  });

  it('snaps against an explicit balance (non-active account) when given', () => {
    const {
      snapToFullUsdBalance,
    } = require('../../app/functions/spark/swapAmountUtils');
    setDollarBalanceToken(9000000); // active wallet: ignored
    expect(snapToFullUsdBalance(1500000, 1504321)).toBe(1504321);
    expect(snapToFullUsdBalance(1510000, 1504321)).toBe(1504321);
    expect(snapToFullUsdBalance(1490000, 1504321)).toBe(1490000); // 1.4¢ off
    expect(snapToFullUsdBalance(1500000, 0)).toBe(1500000);
    expect(snapToFullUsdBalance(0, 4000)).toBe(0); // nothing typed
  });

  it('USD-funded swap near the balance swaps all of it', () => {
    setDollarBalanceToken(5004321);
    expect(
      calculateFlashnetAmountIn({
        baseAmountIn: 5000000,
        isUsdAssetIn: true,
        bufferMultiplier: 1,
      }),
    ).toBe(5004321);
    expect(
      calculateFlashnetAmountIn({
        baseAmountIn: 4000000,
        isUsdAssetIn: true,
        bufferMultiplier: 1,
      }),
    ).toBe(4000000);
  });
});
