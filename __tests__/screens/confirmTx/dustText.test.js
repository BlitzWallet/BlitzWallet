// The send dust shapes the amount with real Skia (CanvasKit here) using ONLY
// Poppins-Medium.ttf (which now includes all supported currency symbols
// directly so AmountHero and AmountDust render identical glyphs/metrics on
// iOS and Android without relying on OS font fallback).
// RN Skia's jestEnv.mjs uses top-level await, which Node 22 cannot require,
// so CanvasKit is loaded in beforeAll and Skia (its jestSetup mock, backed by
// global.CanvasKit) is required after it.
require('@shopify/react-native-skia/jestSetup.js');
const fs = require('fs');
const path = require('path');
const CanvasKitInit = require('canvaskit-wasm/bin/full/canvaskit');
let Skia, DUST_FAMILY, makeAmountParagraph, rasterInk;
const { fiatCurrencies } = require('../../../app/functions/currencyOptions');
const { formatCurrency } = require('../../../app/functions/formatCurrency');
const {
  formatAmountText,
} = require('../../../app/components/admin/homeComponents/sendBitcoin/functions/formatSendText');

const POPPINS = path.resolve(
  __dirname,
  '../../../app/assets/fonts/Poppins-Medium.ttf',
);
const typeface = file =>
  Skia.Typeface.MakeFreeTypeFaceFromData(
    Skia.Data.fromBytes(new Uint8Array(fs.readFileSync(file))),
  );

// Every currency defined in formatCurrency.js (all 116 codes).
const formatCurrencySrc = fs.readFileSync(
  path.resolve(__dirname, '../../../app/functions/formatCurrency.js'),
  'utf8',
);
const allFormatCurrencyCodes = [
  ...formatCurrencySrc.matchAll(/^\s*([A-Z]{3}):/gm),
].map(m => m[1]);

const formatCurrencyCases = [
  ...allFormatCurrencyCodes.map(code => [
    code,
    'formatCurrency',
    formatCurrency({ amount: '1234567.89', code })[0],
  ]),
  ['BTC', 'sats', '1,234,567 sats'],
  ['BTC', 'symbol', '₿1,234,567'],
];

// Every supported currency in currencyOptions.js, as the send screens format
// it, in both satDisplay modes (symbol prefix/suffix, and "<amount> <CODE>").
const sendCases = fiatCurrencies.flatMap(({ id }) =>
  ['symbol', 'word'].map(satDisplay => [
    id,
    satDisplay,
    formatAmountText('1234567.89', {
      masterInfoObject: { fiatCurrency: id, satDisplay },
      primaryDisplay: { denomination: 'fiat', forceCurrency: id },
    }),
  ]),
);

const cases = [...formatCurrencyCases, ...sendCases];

describe('dust amount text', () => {
  let provider;
  beforeAll(async () => {
    global.CanvasKit = await CanvasKitInit({});
    ({ Skia } = require('@shopify/react-native-skia'));
    ({
      DUST_FAMILY,
      makeAmountParagraph,
      rasterInk,
    } = require('../../../app/screens/inAccount/confirmTx/dustText'));
    provider = Skia.TypefaceFontProvider.Make();
    provider.registerFont(typeface(POPPINS), DUST_FAMILY);
  });
  const para = text => makeAmountParagraph(text, provider, 60, -2.1, 'black');

  it('covers every supported currency', () => {
    expect(allFormatCurrencyCodes.length).toBeGreaterThan(100);
    expect(sendCases.length).toBe(fiatCurrencies.length * 2);
    cases.forEach(([, , text]) => expect(text).toMatch(/\d/));
  });

  it.each(cases)('%s (%s) %s: no .notdef glyph', (id, mode, text) => {
    // ref: the CanvasKit paragraph behind RN Skia's web implementation.
    const glyphs = para(text)
      .ref.getShapedLines()
      .flatMap(l => l.runs.flatMap(r => Array.from(r.glyphs)));
    expect(glyphs.length).toBeGreaterThan(0);
    expect(glyphs).not.toContain(0);
  });

  it.each(cases)(
    '%s (%s) %s: every character is inked, none clipped',
    (id, mode, text) => {
      const p = para(text);
      const x = 10;
      const y = 20;
      const ink = rasterInk(p, x, y);
      expect(ink.bounds).not.toBeNull();
      // Each non-space code point has ink inside its own box.
      let i = 0;
      for (const ch of text) {
        const n = ch.length;
        if (ch.trim()) {
          const rects = p.getRectsForRange(i, i + n);
          const inked = rects.some(r => {
            for (let py = r.y; py <= r.y + r.height; py += 0.5)
              for (let px = r.x; px <= r.x + r.width; px += 0.5)
                if (ink.inked(x + px, y + py)) return true;
            return false;
          });
          expect([ch, inked]).toEqual([ch, true]);
        }
        i += n;
      }
      // The raster margin holds all of the ink: nothing touches its edge.
      expect(ink.touchesEdge).toBe(false);
    },
  );

  it('samples the same ink wherever the paragraph is painted', () => {
    const p = para('$1,234.56');
    const a = rasterInk(p, 0, 0);
    const b = rasterInk(p, 40, 30);
    expect(b.bounds.x - a.bounds.x).toBeCloseTo(40, 5);
    expect(b.bounds.y - a.bounds.y).toBeCloseTo(30, 5);
    expect(b.bounds.width).toBeCloseTo(a.bounds.width, 5);
  });
});
