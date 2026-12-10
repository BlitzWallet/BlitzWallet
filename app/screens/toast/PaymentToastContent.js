import React, { useEffect, useMemo } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../functions/CustomElements';
import ThemeIcon from '../../functions/CustomElements/themeIcon';
import CurrencyIcon from '../../functions/CustomElements/redesign/CurrencyIcon';
import ContactAvatar from '../../components/admin/homeComponents/contacts/internalComponents/contactAvatar';
import { getTokenIcon } from '../../functions/lrc20/utils';
import GetThemeColors from '../../hooks/themeColors';
import { FONT, USDB_TOKEN_ID } from '../../constants';
import { ReduceMotion } from '../../constants/motion';
import {
  formatSats,
  formatToken,
  formatUsd,
} from '../../functions/displayAmount';
import formatTokensNumber from '../../functions/lrc20/formatTokensBalance';
import { useGlobalContextProvider } from '../../../context-store/context';
import { useNodeContext } from '../../../context-store/nodeContext';
import { useSparkWallet } from '../../../context-store/sparkContext';
import { useGlobalContactsInfo } from '../../../context-store/globalContacts';
import { useImageCacheEntry } from '../../../context-store/imageCache';
import { resolvePaymentToast } from './resolvePaymentToast';

const ICON = 44;
const SAR_LABEL_KEY = 'screens.inAccount.sendAndReplace.toastMessageTitle';
const REVEAL_EASE = Easing.out(Easing.cubic);

// One staggered row: fade + 6pt rise. Reduced motion: no stagger or rise (the
// whole layer already fades).
function RevealRow({ delay, reduced, style, children }) {
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) return;
    p.value = withDelay(
      delay,
      withTiming(1, {
        duration: 200,
        easing: REVEAL_EASE,
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [delay, reduced, p]);
  const anim = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: [{ translateY: (1 - p.value) * 6 }],
  }));
  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

export default function PaymentToastContent({ toast, revealDelays, reduced }) {
  const { t } = useTranslation();
  const { tokens } = GetThemeColors();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const { sparkInformation, tokensImageCache } = useSparkWallet();
  const { decodedAddedContacts } = useGlobalContactsInfo();

  const resolved = useMemo(
    () =>
      resolvePaymentToast(toast, {
        contacts: decodedAddedContacts,
        tokens: sparkInformation?.tokens,
      }),
    [toast, decodedAddedContacts, sparkInformation?.tokens],
  );
  const imageEntry = useImageCacheEntry(resolved.contact?.uuid);

  const token = toast.isLRC20Payment
    ? sparkInformation?.tokens?.[toast.LRC20Token]
    : '';
  const ctx = { masterInfoObject, fiatStats };
  const tokenAmount = token
    ? formatTokensNumber(toast.amount, token?.tokenMetadata?.decimals)
    : 0;
  const amount =
    toast.LRC20Token === USDB_TOKEN_ID
      ? formatUsd(tokenAmount, ctx)
      : token
      ? formatToken(tokenAmount, token?.tokenMetadata?.tokenTicker, ctx)
      : formatSats(toast.amount, ctx, { reveal: true });

  const label = resolved.labelKey
    ? t(resolved.labelKey)
    : resolved.label || t('constants.annonName');
  // Reads as "I received <amount> from <who>": only contacts name a sender; for
  // assets the icon + amount already say what it is. SAR's label is the event.
  const status =
    resolved.iconKind === 'contact'
      ? t('settings.accountComponents.transferModal.receivedFrom', {
          name: label,
        })
      : resolved.labelKey === SAR_LABEL_KEY
      ? label
      : t('constants.received');

  useEffect(() => {
    const parts = [t('pushNotifications.paymentReceived.title'), amount];
    if (resolved.iconKind === 'contact') parts.push(label);
    AccessibilityInfo.announceForAccessibility(parts.join(', '));
    // Once per card: the toast id is the identity.
  }, [toast.id]);

  const icon = (() => {
    switch (resolved.iconKind) {
      case 'contact':
        return (
          <ContactAvatar
            name={label}
            seed={resolved.contact.uuid}
            address={resolved.contact.receiveAddress}
            updated={imageEntry?.updated}
            uri={imageEntry?.localUri}
            size={ICON}
            fontSize={16}
          />
        );
      case 'dollar':
        return <CurrencyIcon size={ICON} isBitcoin={false} />;
      case 'token':
        return getTokenIcon(
          [resolved.tokenId, resolved.token],
          ICON,
          tokensImageCache || {},
          14,
        );
      default:
        return <CurrencyIcon size={ICON} isBitcoin />;
    }
  })();

  return (
    <View style={styles.card} accessible={false}>
      <RevealRow delay={revealDelays.icon} reduced={reduced}>
        {icon}
      </RevealRow>
      <RevealRow
        delay={revealDelays.amount}
        reduced={reduced}
        style={styles.amount}
      >
        <ThemeText
          styles={[styles.amountText, { color: tokens.ink }]}
          content={amount}
          CustomNumberOfLines={1}
          adjustsFontSizeToFit
        />
      </RevealRow>
      <RevealRow
        delay={revealDelays.status}
        reduced={reduced}
        style={styles.status}
      >
        <View style={[styles.disc, { backgroundColor: tokens.muted }]}>
          <ThemeIcon
            iconName="Check"
            size={9}
            strokeWidth={3}
            colorOverride={tokens.surface}
          />
        </View>
        <ThemeText
          styles={[styles.statusText, { color: tokens.muted }]}
          content={status}
          CustomNumberOfLines={2}
        />
      </RevealRow>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 220,
    alignItems: 'center',
    paddingTop: 35,
    paddingHorizontal: 24,
  },
  amount: { marginTop: 20, maxWidth: '100%' },
  amountText: {
    fontFamily: FONT.Title_Medium,
    fontSize: 36,
    lineHeight: 46,
    textAlign: 'center',
  },
  status: {
    marginTop: 4,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  disc: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusText: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
});
