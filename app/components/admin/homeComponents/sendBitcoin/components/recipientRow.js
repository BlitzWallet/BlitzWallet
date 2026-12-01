import { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { InputTypes } from 'bitcoin-address-parser';
import { FONT, TYPE } from '../../../../../constants';
import { useGlobalThemeContext } from '../../../../../../context-store/theme';
import ThemeText from '../../../../../functions/CustomElements/textTheme';
import ThemeIcon from '../../../../../functions/CustomElements/themeIcon';
import { RowShell } from '../../../../../functions/CustomElements/redesign/ListRow';
import normalizeLNURLAddress from '../../../../../functions/lnurl/normalizeLNURLAddress';
import formatSparkPaymentAddress from '../functions/formatSparkPaymentAddress';
import {
  paymentAssetLabel,
  RecipientAvatar,
  resolveAssetAvatar,
  resolveRecipientDisplay,
} from './recipientCard';

// Review-row data shared by the default and "line" variants. `hasTo` is true
// for people and merchants (contact, LNURL, phone, Branta), false for the
// asset labels.
export function recipientView({
  paymentInfo,
  contactInfo,
  isDollarBalance,
  isToken,
  t,
}) {
  const formatted = formatSparkPaymentAddress(paymentInfo, undefined, true);
  const isBranta = !!paymentInfo?.isUsingBranta;
  const isLNURL = paymentInfo?.type === InputTypes.LNURL_PAY;
  const resolved = resolveRecipientDisplay({
    brantaName: isBranta ? paymentInfo.brantaMerchantName : undefined,
    brantaLogo: isBranta ? paymentInfo.brantaMerchantLogo : undefined,
    contactInfo,
    lnurlAddress: isLNURL
      ? normalizeLNURLAddress(paymentInfo?.data?.address) ??
        paymentInfo?.data?.address
      : undefined,
  });
  const isOnChain = formatted.paymentType === 'bitcoin';

  let avatar = resolved;
  let name = resolved?.displayName;
  if (!resolved) {
    avatar = resolveAssetAvatar({ isDollarBalance, isToken });
    name = isOnChain
      ? t('screens.inAccount.receiveBtcPage.invoiceDescription_bitcoinAddress')
      : paymentAssetLabel({ isDollarBalance, isToken });
  }

  let sheetTitle = t(
    'screens.inAccount.receiveBtcPage.invoiceDescription_lightningInvoice',
  );
  if (resolved?.kind === 'contact') {
    const handle = contactInfo?.uniqueName;
    sheetTitle =
      handle && handle !== resolved.displayName
        ? `${resolved.displayName} · @${handle}`
        : resolved.displayName;
  } else if (isLNURL)
    sheetTitle = t(
      'screens.inAccount.receiveBtcPage.invoiceDescription_lightningAddress',
    );
  else if (isOnChain)
    sheetTitle = t(
      'screens.inAccount.receiveBtcPage.invoiceDescription_bitcoinAddress',
    );
  else if (formatted.paymentType === 'spark')
    sheetTitle = t(
      'screens.inAccount.receiveBtcPage.invoiceDescription_sparkAddress',
    );

  return {
    avatar,
    name,
    isBranta: isBranta && resolved?.kind === 'branta',
    brantaStatus: paymentInfo?.brantaVerificationStatus || null,
    hasTo: !!resolved,
    sub:
      resolved?.kind === 'contact' &&
      contactInfo?.uniqueName &&
      contactInfo.uniqueName !== resolved.displayName
        ? `@${contactInfo.uniqueName}`
        : '',
    address: formatted.address,
    sheetTitle,
  };
}

export default function RecipientRow({
  paymentInfo,
  contactInfo,
  isDollarBalance,
  isToken,
  onPress,
  variant,
}) {
  const { t } = useTranslation();
  const navigate = useNavigation();
  const { tokens } = useGlobalThemeContext();

  const view = useMemo(
    () =>
      recipientView({
        paymentInfo,
        contactInfo,
        isDollarBalance,
        isToken,
        t,
      }),
    [paymentInfo, contactInfo, isDollarBalance, isToken, t],
  );

  const { brantaStatus } = view;

  const brantaBadge = view.isBranta
    ? { icon: 'BadgeCheck', color: tokens.accent, key: 'verified' }
    : brantaStatus === 'tampered'
    ? { icon: 'TriangleAlert', color: tokens.danger, key: 'addressTampered' }
    : brantaStatus === 'incomplete'
    ? {
        icon: 'ShieldAlert',
        color: tokens.warn,
        key: 'verificationIncomplete',
      }
    : null;

  const brantaLabel = brantaBadge
    ? t(`wallet.sendPages.reviewParts.${brantaBadge.key}`)
    : '';

  // The pill is a single button, so the badge glyph alone is invisible to a
  // screen reader: fold the state into the row's label.
  const accessibilityLabel = brantaLabel
    ? `${view.name}, ${brantaLabel}`
    : view.name;

  const handlePress = () => {
    if (onPress) {
      onPress(view);
      return;
    }
    if (view.isBranta || brantaStatus) {
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'brantaVerified',
        merchantName: paymentInfo.brantaMerchantName,
        verificationStatus: view.isBranta ? 'verified' : brantaStatus,
        verificationURL: paymentInfo.verificationURL,
        address: view.address,
        addressTitle: view.sheetTitle,
        sliderHight: 0.5,
      });
      return;
    }
    if (!view.address) return;
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'sendAddress',
      address: view.address,
      title: view.sheetTitle,
      sliderHight: 0.6,
    });
  };

  if (variant === 'line') {
    return (
      <TouchableOpacity
        style={[styles.pill, { backgroundColor: tokens.surface }]}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        <RecipientAvatar
          resolved={view.avatar}
          size={30}
          backgroundColor={tokens.disc}
        />
        <ThemeText
          styles={styles.pillName}
          CustomNumberOfLines={2}
          content={view.name || ''}
        />
        {brantaBadge ? (
          <ThemeIcon
            redesign
            iconName={brantaBadge.icon}
            size={16}
            colorOverride={brantaBadge.color}
          />
        ) : null}
        <ThemeIcon
          redesign
          iconName="ChevronRight"
          size={18}
          colorOverride={tokens.muted}
        />
      </TouchableOpacity>
    );
  }

  return (
    <RowShell
      onPress={handlePress}
      minHeight={72}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      lead={
        <RecipientAvatar resolved={view.avatar} backgroundColor={tokens.disc} />
      }
      trailing={
        <ThemeIcon
          redesign
          iconName="ChevronRight"
          size={20}
          colorOverride={tokens.muted}
        />
      }
    >
      <View style={styles.texts}>
        <ThemeText
          styles={styles.name}
          CustomNumberOfLines={2}
          content={view.name || ''}
        />
        {brantaBadge ? (
          <View style={styles.verified}>
            <ThemeIcon
              redesign
              iconName={brantaBadge.icon}
              size={14}
              colorOverride={brantaBadge.color}
            />
            <ThemeText
              variant="hint"
              styles={{ color: brantaBadge.color }}
              content={brantaLabel}
            />
          </View>
        ) : view.sub ? (
          <ThemeText
            variant="hint"
            CustomNumberOfLines={1}
            content={view.sub}
          />
        ) : null}
      </View>
    </RowShell>
  );
}

const styles = StyleSheet.create({
  texts: { flexGrow: 1, flexShrink: 1 },
  name: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.body,
    includeFontPadding: false,
  },
  // Same pill as the Sent screen's recipientCard (confirmTxPage.js), plus a
  // chevron since this one always opens the address sheet.
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: '100%',
    minHeight: 54,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 14,
    borderRadius: 999,
    columnGap: 10,
  },
  pillName: {
    flexShrink: 1,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    fontSize: 15,
  },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
