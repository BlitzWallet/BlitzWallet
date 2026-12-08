import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../context-store/theme';
import {
  GlobalContextManger,
  useGlobalContextProvider,
} from '../../../context-store/context';
import {
  NodeContextManager,
  useNodeContext,
} from '../../../context-store/nodeContext';
import { useGlobalInsets } from '../../../context-store/insetsProvider';
import GlobalThemeView from '../../functions/CustomElements/globalThemeView';
import ThemeText from '../../functions/CustomElements/textTheme';
import FormattedSatText from '../../functions/CustomElements/satTextDisplay';
import AmountHero from '../../functions/CustomElements/redesign/AmountHero';
import TopBar from '../../functions/CustomElements/redesign/TopBar';
import Segmented from '../../functions/CustomElements/redesign/Segmented';
import { TYPE } from '../../constants';
import {
  CURRENCIES,
  DENOMINATIONS,
  SAT_DISPLAYS,
  SEPARATORS,
  SETTINGS,
  SAT_CASES,
  TOKEN_CASES,
  rateFor,
  expectedSatText,
  expectedTokenText,
  withDustSatText,
  withDustTokenText,
  priceText,
  totalText,
  findStringMismatches,
  helperRows,
  helperMismatches,
  apiMismatches,
} from './balanceStates';

// Dev-only: every balance display setting on one screen, at fixed rates, so
// each state can be screenshotted and compared. Columns per row:
// reference string (displayCorrectDenomination) · FormattedSatText ·
// AmountHero · with-dust string (ListRow / DustText). The row turns red when
// the two string paths disagree. __tests__/balanceDisplayConsistency.test.js
// asserts the rendered components match too, for every combination.

const opts = list => list.map(value => ({ label: value, value }));
const PAGES = [
  { label: 'Bitcoin', value: 'bitcoin' },
  { label: 'Tokens', value: 'tokens' },
  { label: 'Dollars', value: 'dollars' },
  { label: 'Send', value: 'send' },
];
// Helper rows (gifts, chart, keypad, send pages) split
// over two pages so each fits one screenshot.
const isDollarRow = id => /^(dollarBalance|gift|chartUsd)-/.test(id);
// "Capture all": every setting x page in English, plus German for the
// local separator (the only setting the language changes).
const CAPTURE_PLAN = [
  ...SETTINGS.map(mi => ({ ...mi, language: 'en' })),
  ...SETTINGS.filter(
    mi =>
      mi.thousandsSeperator === 'local' &&
      mi.userBalanceDenomination !== 'hidden',
  ).map(mi => ({ ...mi, language: 'de-DE' })),
].flatMap(state => PAGES.map(({ value }) => ({ ...state, page: value })));

const nextFrame = () =>
  new Promise(resolve =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => setTimeout(resolve, 60)),
    ),
  );

const LANGUAGES = [
  { label: 'en', value: 'en' },
  { label: 'de', value: 'de-DE' },
];

// One line: label, the helper's text; the reference only when they differ.
function HelperRow({ row, tokens }) {
  const ok = row.expected === row.actual;
  return (
    <View
      style={[
        styles.helperRow,
        { borderColor: ok ? tokens.grab : tokens.danger },
      ]}
    >
      <ThemeText
        variant="hint"
        content={`${ok ? '✓' : '✗'} ${row.label}`}
        styles={styles.flex}
      />
      <ThemeText
        variant="hint"
        content={ok ? row.actual : `${row.actual} ≠ ${row.expected}`}
      />
    </View>
  );
}

function Row({ label, reference, other, children, tokens }) {
  const ok = other === undefined || reference === other;
  return (
    <View
      style={[styles.row, { borderColor: ok ? tokens.grab : tokens.danger }]}
    >
      <ThemeText variant="hint" content={`${ok ? '✓' : '✗'} ${label}`} />
      <View style={styles.cells}>
        <ThemeText content={reference} styles={styles.ref} />
        {children}
        {other !== undefined && (
          <ThemeText content={other} styles={styles.ref} />
        )}
      </View>
    </View>
  );
}

export default function BalanceStatesGallery() {
  const { i18n } = useTranslation();
  const { tokens } = useTheme();
  const { bottomPadding } = useGlobalInsets();
  const globalContext = useGlobalContextProvider();
  const nodeContext = useNodeContext();

  const [fiatCurrency, setCurrency] = useState('USD');
  const [userBalanceDenomination, setDenomination] = useState('fiat');
  const [satDisplay, setSatDisplay] = useState('symbol');
  const [thousandsSeperator, setSeparator] = useState('space');
  const [language, setLanguage] = useState(i18n.language || 'en');
  // Two pages so each fits one screenshot without scrolling.
  const [page, setPage] = useState('bitcoin');

  // One tap walks CAPTURE_PLAN and saves a jpg of each state to the app's
  // tmp dir (ReactNative/<index>-<state>.jpg); pull them with simctl.
  const shotRef = useRef(null);
  const capturing = useRef(false);
  const [progress, setProgress] = useState('');
  const captureAll = async () => {
    if (capturing.current) return;
    capturing.current = true;
    const uris = [];
    for (let i = 0; i < CAPTURE_PLAN.length; i++) {
      const state = CAPTURE_PLAN[i];
      setCurrency(state.fiatCurrency);
      setDenomination(state.userBalanceDenomination);
      setSatDisplay(state.satDisplay);
      setSeparator(state.thousandsSeperator);
      setPage(state.page);
      if (i18n.language !== state.language) {
        await i18n.changeLanguage(state.language);
      }
      setLanguage(state.language);
      setProgress(`${i + 1}/${CAPTURE_PLAN.length}`);
      await nextFrame();
      const name = [
        String(i + 1).padStart(3, '0'),
        state.language,
        state.fiatCurrency,
        state.userBalanceDenomination,
        state.satDisplay,
        state.thousandsSeperator,
        state.page,
      ].join('-');
      uris.push(
        await captureRef(shotRef, {
          format: 'jpg',
          quality: 0.9,
          result: 'tmpfile',
          fileName: name,
        }),
      );
    }
    await i18n.changeLanguage(initialLanguage.current);
    setLanguage(initialLanguage.current);
    console.log('[BalanceStates] captured', uris.length, uris[0]);
    setProgress(`done ${uris.length}`);
    capturing.current = false;
  };

  // Put the app language back on leave.
  const initialLanguage = useRef(i18n.language);
  useEffect(
    () => () => {
      if (i18n.language !== initialLanguage.current) {
        i18n.changeLanguage(initialLanguage.current);
      }
    },
    [i18n],
  );

  const mi = useMemo(
    () => ({
      ...globalContext.masterInfoObject,
      fiatCurrency,
      userBalanceDenomination,
      satDisplay,
      thousandsSeperator,
    }),
    [
      globalContext.masterInfoObject,
      fiatCurrency,
      userBalanceDenomination,
      satDisplay,
      thousandsSeperator,
    ],
  );
  const fiatStats = useMemo(() => rateFor(fiatCurrency), [fiatCurrency]);
  const globalValue = useMemo(
    () => ({ ...globalContext, masterInfoObject: mi }),
    [globalContext, mi],
  );
  const nodeValue = useMemo(
    () => ({ ...nodeContext, fiatStats }),
    [nodeContext, fiatStats],
  );

  // Whole matrix, current language.
  const mismatches = useMemo(
    () => [
      ...findStringMismatches(),
      ...helperMismatches(),
      ...apiMismatches(),
    ],
    [language],
  );
  const hidden = userBalanceDenomination === 'hidden';

  return (
    <GlobalThemeView edgeToEdge styles={styles.page}>
      <View
        ref={shotRef}
        collapsable={false}
        style={[styles.flex, { backgroundColor: tokens.ground }]}
      >
        <View style={styles.topBarWrap}>
          <TopBar
            title="Balance states"
            right={
              <TouchableOpacity onPress={captureAll} accessibilityRole="button">
                <ThemeText content={progress || 'Capture all'} />
              </TouchableOpacity>
            }
          />
        </View>
        <View style={styles.controls}>
          <Segmented
            minHeight={36}
            capitalizeLabels={false}
            options={opts(CURRENCIES)}
            value={fiatCurrency}
            onChange={setCurrency}
          />
          <View style={styles.pair}>
            <View style={styles.flex3}>
              <Segmented
                minHeight={36}
                options={opts(DENOMINATIONS)}
                value={userBalanceDenomination}
                onChange={setDenomination}
              />
            </View>
            <View style={styles.flex2}>
              <Segmented
                minHeight={36}
                capitalizeLabels={false}
                options={LANGUAGES}
                value={language}
                onChange={value => {
                  setLanguage(value);
                  i18n.changeLanguage(value);
                }}
              />
            </View>
          </View>
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Segmented
                minHeight={36}
                options={opts(SAT_DISPLAYS)}
                value={satDisplay}
                onChange={setSatDisplay}
              />
            </View>
            <View style={styles.flex}>
              <Segmented
                minHeight={36}
                options={opts(SEPARATORS)}
                value={thousandsSeperator}
                onChange={setSeparator}
              />
            </View>
          </View>
          <Segmented
            minHeight={36}
            options={PAGES}
            value={page}
            onChange={setPage}
          />
          <ThemeText
            variant="hint"
            content={`${fiatCurrency} · ${userBalanceDenomination} · ${satDisplay} · ${thousandsSeperator} · ${language} · ${
              mismatches.length === 0
                ? 'matrix OK'
                : `${mismatches.length} MISMATCHES`
            }`}
          />
        </View>

        <GlobalContextManger.Provider value={globalValue}>
          <NodeContextManager.Provider value={nodeValue}>
            <ScrollView
              style={styles.flex}
              contentContainerStyle={[
                styles.body,
                { paddingBottom: bottomPadding },
              ]}
            >
              <ThemeText
                variant="hint"
                content={
                  page === 'dollars' || page === 'send'
                    ? 'helper text, checked against the core'
                    : 'reference · FormattedSatText · AmountHero · with-dust'
                }
              />
              {(page === 'dollars' || page === 'send') &&
                helperRows(mi)
                  .filter(r => isDollarRow(r.id) === (page === 'dollars'))
                  .map(r => <HelperRow key={r.id} row={r} tokens={tokens} />)}
              {page === 'bitcoin' &&
                SAT_CASES.map(c => (
                  <Row
                    key={c.id}
                    tokens={tokens}
                    label={c.label}
                    reference={expectedSatText(c, mi)}
                    other={withDustSatText(c, mi)}
                  >
                    <FormattedSatText
                      balance={c.sats}
                      useMillionDenomination={!!c.m}
                      styles={styles.cell}
                    />
                    {!c.m && (
                      <AmountHero
                        amount={c.sats}
                        fiatStats={fiatStats}
                        isHidden={hidden}
                        amountSize={15}
                      />
                    )}
                  </Row>
                ))}
              {page === 'tokens' &&
                TOKEN_CASES.map(c => (
                  <Row
                    key={c.id}
                    tokens={tokens}
                    label={c.label}
                    reference={expectedTokenText(c, mi)}
                    other={withDustTokenText(c, mi)}
                  >
                    <FormattedSatText
                      balance={c.amount}
                      useCustomLabel
                      customLabel={c.token}
                      useMillionDenomination={!!c.m}
                      styles={styles.cell}
                    />
                  </Row>
                ))}
              {page === 'tokens' && (
                <>
                  <Row
                    tokens={tokens}
                    label="Price 47 790.8213 (formatFiatAmount)"
                    reference={priceText(mi)}
                  />
                  <Row
                    tokens={tokens}
                    label="Home total 3.8999 (floored)"
                    reference={totalText(mi)}
                  />
                </>
              )}
            </ScrollView>
          </NodeContextManager.Provider>
        </GlobalContextManger.Provider>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, width: '100%' },
  flex: { flex: 1 },
  flex2: { flex: 2 },
  flex3: { flex: 4 },
  helperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  topBarWrap: { paddingHorizontal: 16, paddingTop: 8 },
  controls: { paddingHorizontal: 12, paddingTop: 4, gap: 6 },
  pair: { flexDirection: 'row', gap: 6 },
  body: { paddingHorizontal: 12, paddingTop: 6, gap: 3 },
  row: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  cells: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  ref: { ...TYPE.hint, includeFontPadding: false },
  cell: { ...TYPE.hint, includeFontPadding: false },
});
