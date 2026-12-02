import React, { useEffect, useCallback, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  withTiming,
  useAnimatedStyle,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion, ReduceMotion, fadeMs } from '../constants/motion';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { ThemeText } from '../functions/CustomElements';
import { COLORS, FONT, USDB_TOKEN_ID } from '../constants';
import { useGlobalInsets } from '../../context-store/insetsProvider';
import { SIZES, WINDOWWIDTH } from '../constants/theme';
import { useTranslation } from 'react-i18next';
import GetThemeColors from '../hooks/themeColors';
import { useGlobalThemeContext } from '../../context-store/theme';
import { displayDenominationWithDust } from '../functions/displayCorrectDenomination';
import formatDollarBalance, { isDollarDust } from '../functions/dollarBalance';
import { DustText } from '../functions/CustomElements/redesign/DustChevron';
import formatTokensNumber from '../functions/lrc20/formatTokensBalance';
import ThemeIcon from '../functions/CustomElements/themeIcon';

export function Toast({
  toast,
  onHide,
  fiatStats,
  sparkInformation,
  masterInfoObject,
}) {
  const { topPadding } = useGlobalInsets();
  const { t } = useTranslation();
  const { backgroundColor, tokens } = GetThemeColors();
  const { mode } = useGlobalThemeContext();
  // Toast card is always white; Lights out's accent is white too, so use dark ink.
  const iconColor = mode === 'lightsOut' ? COLORS.lightModeText : tokens.accent;

  const reduced = useReducedMotion();
  // shared values
  const slideY = useSharedValue(reduced ? 0 : 50);
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(0);
  const isAnimatingOut = useRef(false);

  // Animate out
  const animateOut = useCallback(
    callback => {
      if (isAnimatingOut.current) return;
      isAnimatingOut.current = true;

      if (reduced) {
        opacity.value = withTiming(
          0,
          { duration: fadeMs, reduceMotion: ReduceMotion.Never },
          finished => {
            if (finished && callback) {
              scheduleOnRN(callback);
            }
          },
        );
        return;
      }
      slideY.value = withTiming(-100, { duration: 300 });
      opacity.value = withTiming(0, { duration: 200 }, finished => {
        if (finished && callback) {
          scheduleOnRN(callback);
        }
      });
    },
    [opacity, slideY, reduced],
  );

  // Animate in
  useEffect(() => {
    if (reduced) {
      opacity.value = withTiming(1, {
        duration: fadeMs,
        reduceMotion: ReduceMotion.Never,
      });
      return;
    }
    slideY.value = withTiming(0, { duration: 200 });
    opacity.value = withTiming(1, { duration: 300 });
  }, [slideY, opacity]);

  // Gesture for swipe up
  const panGesture = Gesture.Pan()
    .onUpdate(event => {
      if (event.translationY < 0) {
        translateY.value = event.translationY;
      }
    })
    .onEnd(event => {
      if (event.translationY < -20) {
        scheduleOnRN(animateOut, onHide);
      } else {
        translateY.value = reduced ? 0 : withSpring(0);
      }
    });

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateY: slideY.value + translateY.value }],
      opacity: opacity.value,
    };
  });

  const getToastStyle = () => {
    const baseStyle = [
      styles.toast,
      { borderWidth: 1, borderColor: backgroundColor },
    ];
    switch (toast.type) {
      case 'clipboard':
        return [...baseStyle, styles.clipboardToast];
      case 'confirmTx':
        return [...baseStyle, styles.clipboardToast];
      case 'handleSwap':
        return [...baseStyle, styles.clipboardToast];
      case 'error':
        return [...baseStyle, styles.clipboardToast];
      case 'success':
        return [...baseStyle, styles.clipboardToast];
      default:
        return [...baseStyle, styles.clipboardToast];
    }
  };

  const getIconForType = () => {
    switch (toast.type) {
      case 'error':
        return '✕';
      case 'warning':
        return '⚠';
      case 'info':
        return 'ℹ';
      default:
        return '•';
    }
  };

  const token = toast.isLRC20Payment
    ? sparkInformation.tokens?.[toast?.LRC20Token]
    : '';

  const formattedTokensBalance =
    toast.type === 'confirmTx' && !!token
      ? formatTokensNumber(toast.amount, token?.tokenMetadata?.decimals)
      : 0;

  // Under one cent reads "‹ 0.01": sats in fiat mode, or USDB dust.
  const receivedAmount =
    toast.LRC20Token === USDB_TOKEN_ID && isDollarDust(formattedTokensBalance)
      ? {
          text: formatDollarBalance({
            amount: formattedTokensBalance,
            masterInfoObject,
            fiatStats,
          }),
          isDust: true,
        }
      : displayDenominationWithDust({
          amount: token ? formattedTokensBalance : toast.amount,
          masterInfoObject,
          fiatStats,
          useCustomLabel: !!token,
          customLabel: token?.tokenMetadata?.tokenTicker,
          useMillionDenomination: true,
        });

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View
        style={[styles.toastContainer, { top: topPadding }, animatedStyle]}
      >
        <View style={getToastStyle()}>
          <View style={styles.toastContent}>
            {toast.type === 'clipboard' ? (
              <ThemeIcon
                colorOverride={iconColor}
                size={25}
                styles={{ marginRight: 15 }}
                iconName={'Copy'}
              />
            ) : toast.type === 'confirmTx' ? (
              <ThemeIcon
                colorOverride={iconColor}
                size={25}
                styles={{ marginRight: 15 }}
                iconName={'Info'}
              />
            ) : toast.type === 'handleSwap' ? (
              <ThemeIcon
                colorOverride={iconColor}
                size={25}
                styles={{ marginRight: 15 }}
                iconName={'ArrowUpDown'}
              />
            ) : toast.type === 'error' ? (
              <ThemeIcon
                colorOverride={iconColor}
                size={25}
                styles={{ marginRight: 15 }}
                iconName={'Info'}
              />
            ) : toast.type === 'success' ? (
              <ThemeIcon
                colorOverride={iconColor}
                size={25}
                styles={{ marginRight: 15 }}
                iconName={'Check'}
              />
            ) : (
              <ThemeText styles={styles.toastIcon} content={getIconForType()} />
            )}
            <View style={styles.textContainer}>
              {toast.isSARPayment ? (
                <View>
                  <ThemeText
                    CustomNumberOfLines={1}
                    styles={[
                      styles.paymentReceivedTitle,
                      { fontFamily: FONT.Title_Medium },
                    ]}
                    content={t(
                      'screens.inAccount.sendAndReplace.toastMessageTitle',
                    )}
                  />
                  <DustText
                    numberOfLines={1}
                    styles={styles.paymentReceivedTitle}
                    text={t('pushNotifications.paymentReceived.body', {
                      totalAmount: receivedAmount.text,
                    })}
                    amount={receivedAmount.text}
                    isDust={receivedAmount.isDust}
                  />
                </View>
              ) : toast.type === 'confirmTx' ? (
                <View>
                  <ThemeText
                    CustomNumberOfLines={1}
                    styles={[
                      styles.paymentReceivedTitle,
                      { fontFamily: FONT.Title_Medium },
                    ]}
                    content={t('pushNotifications.paymentReceived.title')}
                  />
                  <DustText
                    numberOfLines={1}
                    styles={styles.paymentReceivedTitle}
                    text={t('pushNotifications.paymentReceived.body', {
                      totalAmount: receivedAmount.text,
                    })}
                    amount={receivedAmount.text}
                    isDust={receivedAmount.isDust}
                  />
                </View>
              ) : toast.type === 'handleSwap' ? (
                <View>
                  <ThemeText
                    CustomNumberOfLines={1}
                    styles={[
                      styles.paymentReceivedTitle,
                      { fontFamily: FONT.Title_Medium },
                    ]}
                    content={t('toastmessages.handleSwap.title')}
                  />
                  <ThemeText
                    CustomNumberOfLines={1}
                    styles={styles.paymentReceivedTitle}
                    content={t('toastmessages.handleSwap.desc')}
                  />
                </View>
              ) : (
                <ThemeText
                  CustomNumberOfLines={2}
                  adjustsFontSizeToFit={true}
                  styles={styles.toastTitle}
                  content={t(toast.title)}
                />
              )}
            </View>
          </View>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

// Styles
const styles = StyleSheet.create({
  toastContainer: {
    width: WINDOWWIDTH,
    flex: 1,
    position: 'absolute',
    left: '2.5%',
    right: '2.5%',
    zIndex: 1000,
  },
  toast: {
    borderRadius: 8,
    padding: 15,
  },
  clipboardToast: {
    backgroundColor: COLORS.darkModeText,
  },
  toastContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toastIcon: {
    fontSize: 20,
    color: 'white',
    marginRight: 12,
    fontWeight: 'bold',
  },
  textContainer: {
    flex: 1,
  },
  toastTitle: {
    color: COLORS.lightModeText,
    includeFontPadding: false,
    fontSize: SIZES.smedium,
    flexShrink: 1,
  },
  paymentReceivedTitle: {
    color: COLORS.lightModeText,
    includeFontPadding: false,
    fontSize: SIZES.smedium,
    flexShrink: 1,
  },
});
