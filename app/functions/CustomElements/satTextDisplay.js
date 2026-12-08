import { StyleSheet, View } from 'react-native';
import { useGlobalContextProvider } from '../../../context-store/context';
import {
  CUSTOM_TOKEN_CURRENCY_OPTIONS,
  HIDDEN_BALANCE_CLOSE,
} from '../../constants';
import ThemeText from './textTheme';
import { useNodeContext } from '../../../context-store/nodeContext';
import formatTokensLabel from '../lrc20/formatTokensLabel';
import { isUsableRate } from '../money';
import { formatSats, formatToken } from '../displayAmount';

// An amount as one or more Texts: optional front/back text around the
// displayAmount text. A non-currency token's label is its own Text so a long
// ticker can shrink without squeezing the number.
export default function FormattedSatText({
  balance = 0,
  styles,
  reversed,
  frontText,
  containerStyles,
  neverHideBalance,
  globalBalanceDenomination,
  backText,
  useCustomLabel = false,
  customLabel = '',
  useMillionDenomination = false,
  forceCurrency = null,
  forceFiatStats = null,
  autoAdjustFontSize = false,
}) {
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const ctx = { masterInfoObject, fiatStats };
  const compact = useMillionDenomination;

  const denomination =
    globalBalanceDenomination || masterInfoObject.userBalanceDenomination;
  const isMasked =
    !neverHideBalance && denomination !== 'sats' && denomination !== 'fiat';
  const isCurrencyToken = CUSTOM_TOKEN_CURRENCY_OPTIONS.some(
    item => item.token === customLabel,
  );
  // Without forceCurrency, a forced rate (a tx's stored rate) is used only
  // when it is in the shown currency; otherwise the live rate.
  const shownCurrency = forceCurrency || masterInfoObject.fiatCurrency || 'USD';
  const rate =
    forceFiatStats &&
    (forceCurrency || isUsableRate(forceFiatStats, shownCurrency))
      ? forceFiatStats
      : undefined;

  const renderText = (content, extra = {}) => (
    <ThemeText
      CustomNumberOfLines={autoAdjustFontSize ? 1 : undefined}
      adjustsFontSizeToFit={autoAdjustFontSize}
      key={content}
      reversed={reversed}
      styles={{
        includeFontPadding: false,
        ...StyleSheet.flatten(styles),
        ...extra,
      }}
      content={content}
    />
  );

  // [text, extra style] per Text.
  let parts;
  if (isMasked) {
    parts = [[frontText], [HIDDEN_BALANCE_CLOSE], [backText]];
  } else if (useCustomLabel && !isCurrencyToken) {
    parts = [
      [frontText, { marginLeft: 'auto' }],
      [
        formatToken(balance, false, ctx, { compact }),
        { marginLeft: frontText ? 0 : 'auto' },
      ],
      [` ${formatTokensLabel(customLabel)}`, { flexShrink: 1 }],
      [backText],
    ];
  } else {
    parts = [
      [frontText],
      [
        useCustomLabel
          ? formatToken(balance, customLabel, ctx, { compact })
          : formatSats(balance, ctx, {
              as: denomination,
              currency: forceCurrency || undefined,
              rate,
              compact,
            }),
      ],
      [backText],
    ];
  }
  parts = parts.filter(([content]) => content);
  // autoAdjustFontSize: one line that fills the row and shrinks to fit, so a
  // long exact amount never wraps or splits its ticker. Filling the row (not
  // sizing to content) keeps Android from shrinking amounts that already fit.
  // Give the container `alignSelf: 'stretch'` and the text `textAlign`.
  const children = autoAdjustFontSize
    ? renderText(parts.map(([content]) => content).join(''), localStyles.fill)
    : parts.map(([content, extra]) => renderText(content, extra));

  return (
    <View
      style={{
        ...localStyles.textContainer,
        ...containerStyles,
      }}
    >
      {children}
    </View>
  );
}

const localStyles = StyleSheet.create({
  textContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    paddingHorizontal: 5,
  },
  fill: { flexGrow: 1, flexShrink: 1 },
});
