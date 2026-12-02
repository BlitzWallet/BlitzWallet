import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomNumberKeyboard from '../../../../functions/CustomElements/customNumberKeyboard';
import SkeletonBar from '../../../../functions/CustomElements/redesign/SkeletonBar';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { formatBalanceAmount } from '../../../../functions';
import formatTypedAmount from '../../../../functions/formatTypedAmount';
import { FONT, TYPE } from '../../../../constants';
import { useTheme } from '../../../../../context-store/theme';
import { AssetDisc } from '../savings/savingsSheetParts';
import { SwapBackRow, SwapDisclaimer, useSwapFormatters } from './swapParts';

const USD_DISPLAY = { denomination: 'fiat', forceCurrency: 'USD' };

const PERCENT_PILLS = [
  { label: '25%', value: '25', pct: 0.25 },
  { label: '50%', value: '50', pct: 0.5 },
  { label: '75%', value: '75', pct: 0.75 },
  { label: '100%', value: '100', pct: 1 },
];

// Convert / You will receive cards, ⇅ flip, % pills and the keypad.
export default function SwapAmount({
  balanceLabel,
  balanceDust = false,
  fromAsset,
  toAsset,
  fromAmount,
  toAmount,
  lastEditedField,
  isSimulating,
  activePercentage,
  canProceed,
  isBusy,
  showBackRow = true,
  onBack,
  onFieldPress,
  onFlip,
  onPercent,
  onKeyboardInput,
  onContinue,
}) {
  const { t } = useTranslation();
  const { tokens } = useTheme();

  return (
    <>
      {showBackRow && (
        <SwapBackRow onBack={onBack} title={balanceLabel} dust={balanceDust} />
      )}

      <View style={styles.fields}>
        <AmountField
          asset={fromAsset}
          label={t('screens.inAccount.swapsPage.convertHead')}
          amount={fromAmount}
          active={lastEditedField === 'from'}
          loading={isSimulating && lastEditedField === 'to'}
          onPress={() => onFieldPress('from')}
        />
        <View style={styles.flipSlot}>
          <TouchableOpacity
            onPress={onFlip}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel={t('screens.inAccount.swapsPage.flipA11y')}
            style={[
              styles.flip,
              {
                backgroundColor: tokens.surface,
                borderColor: tokens.divider,
              },
            ]}
          >
            <ThemeIcon
              redesign
              iconName="ArrowUpDown"
              size={17}
              colorOverride={tokens.ink}
            />
          </TouchableOpacity>
        </View>
        <AmountField
          asset={toAsset}
          label={t('screens.inAccount.swapsPage.youWillReceive')}
          amount={toAmount}
          active={lastEditedField === 'to'}
          loading={isSimulating && lastEditedField === 'from'}
          onPress={() => onFieldPress('to')}
        />
      </View>

      <View style={styles.pills}>
        {PERCENT_PILLS.map(pill => {
          const selected = activePercentage === pill.value;
          return (
            <TouchableOpacity
              key={pill.value}
              disabled={isBusy}
              onPress={() => onPercent(pill)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[
                styles.pill,
                { backgroundColor: selected ? tokens.accent : tokens.ground },
              ]}
            >
              <ThemeText
                styles={[
                  styles.pillText,
                  { color: selected ? tokens.onAccent : tokens.ink },
                ]}
                content={pill.label}
              />
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.keypad}>
        <KeyboardInput
          lastEditedField={lastEditedField}
          fromAsset={fromAsset}
          toAsset={toAsset}
          fromAmount={fromAmount}
          toAmount={toAmount}
          onKeyboardInput={onKeyboardInput}
        />
        <CustomButton
          buttonStyles={[styles.button, !canProceed && styles.dim]}
          disabled={isBusy}
          useLoading={isBusy}
          textContent={fromAmount ? t('constants.review') : t('constants.back')}
          actionFunction={onContinue}
          size={'regular'}
        />
        <SwapDisclaimer />
      </View>
    </>
  );
}

function AmountField({ asset, label, amount, active, loading, onPress }) {
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const { masterInfoObject } = useSwapFormatters();
  const isBitcoin = asset === 'BTC';
  // The unit sits beside the sats field, so only the dollar field gets a symbol.
  const value = isBitcoin
    ? formatBalanceAmount(amount || 0, false, masterInfoObject)
    : formatTypedAmount(amount, USD_DISPLAY, masterInfoObject);

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[
        styles.field,
        { backgroundColor: tokens.ground },
        active && { borderColor: tokens.accent },
      ]}
    >
      <AssetDisc asset={isBitcoin ? 'bitcoin' : 'dollar'} size={40} />
      <View style={styles.fieldText}>
        <ThemeText
          styles={[styles.fieldLabel, { color: tokens.muted }]}
          content={label}
        />
        {loading ? (
          <View style={styles.fieldLoading}>
            <SkeletonBar width={110} height={24} borderRadius={12} />
          </View>
        ) : (
          <ThemeText
            CustomNumberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            styles={styles.fieldValue}
            content={value}
          />
        )}
      </View>
      <ThemeText
        styles={[styles.fieldLabel, { color: tokens.muted }]}
        content={
          isBitcoin
            ? t('screens.inAccount.swapsPage.satsUnit')
            : t('constants.dollars_upper')
        }
      />
    </TouchableOpacity>
  );
}

// Keeps the keypad's own string in step with whichever field is being edited
// (simulation results write back into the other one).
function KeyboardInput({
  lastEditedField,
  toAsset,
  fromAsset,
  onKeyboardInput,
  fromAmount,
  toAmount,
}) {
  const [amount, setAmount] = useState(
    lastEditedField === 'from' ? fromAmount : toAmount,
  );
  const amountRef = useRef(amount);

  useEffect(() => {
    amountRef.current = amount;
  }, [amount]);

  useEffect(() => {
    onKeyboardInput(amount);
  }, [amount]);

  useEffect(() => {
    if (fromAmount !== amountRef.current && lastEditedField === 'from') {
      setAmount(fromAmount);
    } else if (toAmount !== amountRef.current && lastEditedField === 'to') {
      setAmount(toAmount);
    }
  }, [fromAmount, toAmount, lastEditedField]);

  return (
    <CustomNumberKeyboard
      showDot={
        (lastEditedField === 'from' && fromAsset === 'USD') ||
        (lastEditedField === 'to' && toAsset === 'USD')
      }
      usingForBalance={true}
      setInputValue={setAmount}
      redesign={true}
    />
  );
}

const styles = StyleSheet.create({
  fields: { marginTop: 16, gap: 6 },
  field: {
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  fieldText: { flex: 1, minWidth: 0 },
  fieldLabel: {
    ...TYPE.hint,
    includeFontPadding: false,
  },
  fieldValue: {
    fontFamily: FONT.Title_Regular,
    fontSize: 26,
    lineHeight: 34,
    letterSpacing: -0.5,
    includeFontPadding: false,
  },
  fieldLoading: {
    flex: 0,
    height: 34,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  flipSlot: {
    height: 0,
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 44 button inside a 4pt white gap and a hairline ring.
  flip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pills: { marginTop: 14, flexDirection: 'row', gap: 8 },
  pill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.label,
    includeFontPadding: false,
  },
  keypad: { marginTop: 'auto' },
  button: { width: '100%', marginTop: 12 },
  dim: { opacity: 0.45 },
});
