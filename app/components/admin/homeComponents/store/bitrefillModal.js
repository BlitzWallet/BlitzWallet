import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import WebView from 'react-native-webview';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import FullLoadingScreen from '../../../../functions/CustomElements/loadingScreen';
import CustomButton from '../../../../functions/CustomElements/button';
import GetThemeColors from '../../../../hooks/themeColors';
import {
  CONTENT_KEYBOARD_OFFSET,
  EMAIL_REGEX,
  MAX_WEB_CONTENT_WIDTH,
  SIZES,
} from '../../../../constants';
import { useGlobalThemeContext } from '../../../../../context-store/theme';
import { useTranslation } from 'react-i18next';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useKeysContext } from '../../../../../context-store/keys';
import {
  encriptMessage,
  decryptMessage,
} from '../../../../functions/messaging/encodingAndDecodingMessages';
import {
  useReducedMotion,
  ReduceMotion,
  fadeMs,
} from '../../../../constants/motion';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import { parseInput } from 'bitcoin-address-parser';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useActiveCustodyAccount } from '../../../../../context-store/activeAccount';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import { sparkPaymenWrapper } from '../../../../functions/spark/payments';
import {
  dollarsToMicros,
  getLightningPaymentQuote,
  microsToSats,
  USD_ASSET_ADDRESS,
} from '../../../../functions/spark/flashnet';
import useHandleBackPressNew from '../../../../hooks/useHandleBackPressNew';
import { KeyboardController } from 'react-native-keyboard-controller';
import { formatSats } from '../../../../functions/displayAmount';
import noWrapDigits from '../../../../functions/noWrapDigits';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import TopHeader from '../../../../functions/CustomElements/redesign/TopHeader';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import PageHeader from '../../../../functions/CustomElements/redesign/PageHeader';
import UserInput from '../../../../functions/CustomElements/redesign/UserInput';
import TextButton from '../../../../functions/CustomElements/redesign/TextButton';
import { msatToPaidSats } from '../../../../functions/msatToPaidSats';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import { ANDROIDSAFEAREA } from '../../../../constants/styles';

const BITREFILL_REFERRAL_TOKEN = 'blitzwallet_brtoken_26';
const BITREFILL_PAYMENT_METHODS = ['lightning'].join(',');
const BITREFILL_EMBED_HOST = 'embed.bitrefill.com';
const isWeb = Platform.OS === 'web';

// Exact-hostname match so lookalike hosts like embed.bitrefill.com.evil.com
// are rejected (a plain startsWith on the full URL would let them through).
const isBitrefillEmbedUrl = url => {
  try {
    return new URL(url).hostname === BITREFILL_EMBED_HOST;
  } catch {
    return false;
  }
};
const languages = [
  'en', // English
  'ru', // Russian
  'fr', // French
  'es', // Spanish
  'de', // German
  'it', // Italian
  'nl', // Dutch
  'pt', // Portuguese
  'vi', // Vietnamese
  'ko', // Korean
  'ja', // Japanese
  'zh-Hans', // Chinese Simplified
  'pl', // Polish
  'uk', // Ukrainian
  'tr', // Turkish
];

const normalizeLang = lang => lang.toLowerCase().split('-')[0];

const isSupportedLanguage = lang => {
  const normalized = normalizeLang(lang);
  return languages.includes(normalized);
};

// Injected into the Bitrefill embed so it reports in-page navigation back to RN
// over the existing postMessage channel. Lets us detect when the user leaves the
// "waiting for payment" screen and clear the pending checkout.
const WEBVIEW_NAV_LISTENER = `
(function() {
  if (window.__blitzNavPatched) return;
  window.__blitzNavPatched = true;
  function post(type) {
    try {
      window.ReactNativeWebView.postMessage(
        JSON.stringify({ event: 'embed_navigation', type: type, path: location.pathname }),
      );
    } catch (e) {}
  }
  var origPush = history.pushState;
  history.pushState = function() { origPush.apply(this, arguments); post('push'); };
  var origReplace = history.replaceState;
  history.replaceState = function() { origReplace.apply(this, arguments); post('replace'); };
  window.addEventListener('popstate', function() { post('pop'); });
})();
true;
`;

export default function BitrefillShopModal() {
  const naivgate = useNavigation();
  const { theme, darkModeType } = useGlobalThemeContext();
  const { backgroundColor, backgroundOffset, textColor, tokens } =
    GetThemeColors();
  const { bottomPadding } = useGlobalInsets();
  const [isLoading, setIsLoading] = useState(true);
  const { t } = useTranslation();
  const { masterInfoObject, toggleMasterInfoObject } =
    useGlobalContextProvider();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const { bitcoinBalance, dollarBalanceSat, dollarBalanceToken } =
    useUserBalanceContext();
  const { sparkInformation } = useSparkWallet();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { width } = useWindowDimensions();
  // Non-webview content is inset to the standard content width; the WebView
  // itself stays full-bleed.
  const contentStyle = useMemo(
    () => ({
      width: isWeb ? '100%' : Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40,
      alignSelf: 'center',
    }),
    [width],
  );
  const { poolInfoRef } = useFlashnet();
  const { fiatStats } = useNodeContext();
  const isSendingPayment = useRef(false);
  // Paid, or a dollar deposit that may have left: never pay these again.
  const paidPaymentUris = useRef(new Set());
  // Tried from bitcoin with an unknown outcome: retry from bitcoin only.
  const bitcoinOnlyUris = useRef(new Set());
  const initialLoadDone = useRef(false);
  const pendingPaymentIntentRef = useRef(null);
  const lastEmbedPathRef = useRef(null);
  const isMounted = useRef(true);
  const [pendingPaymentIntent, setPendingPaymentIntent] = useState(null);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const selectedLanguage = masterInfoObject?.userSelectedLanguage;

  const decryptedEmail = useMemo(() => {
    const stored = masterInfoObject?.bitrefillEmail;
    if (!stored || !contactsPrivateKey || !publicKey) return '';
    try {
      return decryptMessage(contactsPrivateKey, publicKey, stored) || '';
    } catch {
      return '';
    }
  }, [masterInfoObject?.bitrefillEmail, contactsPrivateKey, publicKey]);

  const [emailValue, setEmailValue] = useState(decryptedEmail);
  const [isSaving, setIsSaving] = useState(false);
  const [step, setStep] = useState(
    decryptedEmail ? 'webview' : 'emailReminder',
  ); // emailReminder, webview, emailEdit

  const isValidEmail = EMAIL_REGEX.test(emailValue.trim());

  const showEmailScreen = step !== 'webview';

  // ── Animations ──────────────────────────────────────────────────────────────

  const reduced = useReducedMotion();
  const contentOpacity = useSharedValue(showEmailScreen ? 0 : 1);
  const contentTranslateX = useSharedValue(showEmailScreen ? -30 : 0);

  const emailOpacity = useSharedValue(showEmailScreen ? 1 : 0);
  const emailTranslateX = useSharedValue(showEmailScreen ? 0 : 30);

  useEffect(() => {
    if (reduced) {
      const fade = { duration: fadeMs, reduceMotion: ReduceMotion.Never };
      contentOpacity.value = withTiming(showEmailScreen ? 0 : 1, fade);
      contentTranslateX.value = showEmailScreen ? -30 : 0;
      emailOpacity.value = withTiming(showEmailScreen ? 1 : 0, fade);
      emailTranslateX.value = showEmailScreen ? 0 : 30;
      return;
    }
    contentOpacity.value = withTiming(showEmailScreen ? 0 : 1, {
      duration: 250,
    });
    contentTranslateX.value = withTiming(showEmailScreen ? -30 : 0, {
      duration: 250,
    });
    emailOpacity.value = withTiming(showEmailScreen ? 1 : 0, { duration: 250 });
    emailTranslateX.value = withTiming(showEmailScreen ? 0 : 30, {
      duration: 250,
    });
  }, [showEmailScreen]);

  const webViewStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ translateX: contentTranslateX.value }],
  }));

  const emailAnimStyle = useAnimatedStyle(() => ({
    opacity: emailOpacity.value,
    transform: [{ translateX: emailTranslateX.value }],
  }));

  // ── URL ─────────────────────────────────────────────────────────────────────

  const webViewLanguage = useMemo(() => {
    if (selectedLanguage && isSupportedLanguage(selectedLanguage)) {
      return normalizeLang(selectedLanguage);
    }
    return 'en';
  }, [selectedLanguage]);

  const bitrefillHomeUrl = useMemo(() => {
    const config = {
      ref: BITREFILL_REFERRAL_TOKEN,
      paymentMethods: BITREFILL_PAYMENT_METHODS,
      theme: theme ? 'dark' : 'light',
      utm_source: 'blitzwallet',
      customStyles: JSON.stringify({
        '--brand-background:': backgroundColor,
        '--background-body': backgroundColor,
        '--background-primary': backgroundColor,
        '--text-primary': textColor,
      }),
      hl: webViewLanguage,
      ...(decryptedEmail ? { email: decryptedEmail } : {}),
    };

    return `https://embed.bitrefill.com/?${new URLSearchParams(config)}`;
  }, [
    backgroundColor,
    backgroundOffset,
    darkModeType,
    textColor,
    theme,
    decryptedEmail,
    webViewLanguage,
  ]);

  // ── Handlers ─────────────────────────────────────────────────────────────────

  // Writes the latest pending intent to both the ref (source of truth for what
  // gets paid) and state (drives the Repay button). Passing null clears both.
  const setPendingIntent = useCallback(intent => {
    pendingPaymentIntentRef.current = intent;
    setPendingPaymentIntent(intent);
  }, []);

  // Pays the current latest pending intent with the user-chosen balance. Always
  // reads from the ref so a newer intent supersedes any older one.
  const payWithMethod = useCallback(
    async method => {
      const intent = pendingPaymentIntentRef.current;
      if (!intent) return;
      if (isSendingPayment.current) return;
      if (paidPaymentUris.current.has(intent.paymentUri)) return;

      isSendingPayment.current = true;
      setIsProcessingPayment(true);

      // Skip navigation/state updates if the screen unmounted while awaiting.
      const navigateError = msg => {
        if (isMounted.current) {
          naivgate.navigate('ErrorScreen', { errorMessage: msg });
        }
      };

      try {
        const { invoiceAddress, amountSats, invoiceId } = intent;
        let paymentFee = 0;
        let swapPaymentQuote = null;

        if (method === 'BTC') {
          const btcFeeResult = await sparkPaymenWrapper({
            getFee: true,
            address: invoiceAddress,
            amountSats,
            paymentType: 'lightning',
            masterInfoObject,
            mnemonic: currentWalletMnemoinc,
          });

          if (!btcFeeResult.didWork) {
            navigateError(
              btcFeeResult.error || t('screens.bitrefill.paymentFailed'),
            );
            return;
          }

          const fee = btcFeeResult.fee ?? 0;
          if (bitcoinBalance < amountSats + fee) {
            navigateError(t('screens.bitrefill.insufficientBalance'));
            return;
          }
          paymentFee = fee;
        } else {
          const usdQuote = await getLightningPaymentQuote(
            currentWalletMnemoinc,
            invoiceAddress,
            USD_ASSET_ADDRESS,
            undefined,
            undefined,
            { amountSats: amountSats },
          );

          if (!usdQuote.didWork) {
            navigateError(t('screens.bitrefill.paymentFailed'));
            return;
          }

          const tokenAmountRequired = usdQuote.quote.tokenAmountRequired;
          const userDollarBalance = dollarsToMicros(dollarBalanceToken);

          if (userDollarBalance < tokenAmountRequired) {
            navigateError(t('screens.bitrefill.insufficientBalance'));
            return;
          }

          const estimatedAmmFeeSat = Math.round(
            microsToSats(
              usdQuote.quote.estimatedAmmFee,
              poolInfoRef.currentPriceAInB,
            ),
          );

          paymentFee =
            usdQuote.quote.estimatedLightningFee + estimatedAmmFeeSat;

          swapPaymentQuote = {
            ...usdQuote.quote,
            bitcoinBalance,
            dollarBalanceSat,
          };
        }

        const paymentResponse = await sparkPaymenWrapper({
          getFee: false,
          address: invoiceAddress,
          paymentType: 'lightning',
          amountSats,
          masterInfoObject,
          memo: t('screens.bitrefill.paymentMemo'),
          fee: paymentFee,
          userBalance: bitcoinBalance,
          sparkInformation,
          mnemonic: currentWalletMnemoinc,
          usablePaymentMethod: method,
          swapPaymentQuote,
          fromMainSendScreen: false,
          poolInfoRef,
          extraDetails: {
            bitrefillInvoiceId: invoiceId,
          },
        });

        if (!paymentResponse.didWork) {
          if (paymentResponse.outcome === 'unknown') {
            if (method === 'USD') {
              // Dollars go out as a separate deposit that nothing dedupes.
              paidPaymentUris.current.add(intent.paymentUri);
              if (isMounted.current) setPendingIntent(null);
              navigateError(
                t('screens.inAccount.confirmTxPage.statusUnknownMessage'),
              );
              return;
            }
            // The invoice itself can only settle once, so bitcoin may retry.
            bitcoinOnlyUris.current.add(intent.paymentUri);
          }
          navigateError(
            paymentResponse.error || t('screens.bitrefill.paymentFailed'),
          );
          return;
        }

        paidPaymentUris.current.add(intent.paymentUri);
        if (isMounted.current) setPendingIntent(null);
      } catch (err) {
        console.error('Bitrefill payment error:', err);
        navigateError(err.message || t('screens.bitrefill.paymentFailed'));
      } finally {
        isSendingPayment.current = false;
        if (isMounted.current) setIsProcessingPayment(false);
      }
    },
    [
      masterInfoObject,
      currentWalletMnemoinc,
      bitcoinBalance,
      dollarBalanceToken,
      dollarBalanceSat,
      poolInfoRef,
      sparkInformation,
      naivgate,
      t,
      setPendingIntent,
    ],
  );

  const openPaymentMethodSelection = useCallback(() => {
    // Only one funding source, so skip the picker.
    if (
      masterInfoObject?.bitcoinOnlyMode ||
      bitcoinOnlyUris.current.has(pendingPaymentIntentRef.current?.paymentUri)
    ) {
      payWithMethod('BTC');
      return;
    }
    const intent = pendingPaymentIntentRef.current;
    const amount = formatSats(
      intent?.amountSats || 0,
      { masterInfoObject, fiatStats },
      { as: 'sats' },
    );
    naivgate.navigate('CustomHalfModal', {
      wantedContent: 'SelectPaymentMethod',
      selectedPaymentMethod: null,
      sub: t('screens.bitrefill.orderAmount', { amount }),
      confirmText: `${t('constants.pay')} ${noWrapDigits(amount)}`,
      onSelectMethod: method => {
        // Runs once the sheet has closed: never pay an order that replaced the
        // confirmed one meanwhile.
        if (pendingPaymentIntentRef.current !== intent) return;
        return payWithMethod(method);
      },
    });
  }, [naivgate, payWithMethod, t, masterInfoObject, fiatStats]);

  const handleMessage = async e => {
    let data;
    try {
      data = JSON.parse(e.nativeEvent.data);
    } catch (err) {
      console.error('Failed to parse message data:', err);
      data = e.nativeEvent.data;
    }
    const { event, invoiceId, paymentUri } = data;

    switch (event) {
      case 'payment_intent': {
        if (!paymentUri) break;
        if (paidPaymentUris.current.has(paymentUri)) break;
        if (pendingPaymentIntentRef.current?.paymentUri === paymentUri) break;

        let parsedInvoice;
        try {
          parsedInvoice = await parseInput(paymentUri);
        } catch (err) {
          console.error('Failed to parse payment URI:', err);
          naivgate.navigate('ErrorScreen', {
            errorMessage: t('screens.bitrefill.invalidInvoice'),
          });
          break;
        }

        const invoiceAddress = parsedInvoice?.data?.address;
        if (!invoiceAddress) {
          naivgate.navigate('ErrorScreen', {
            errorMessage: t('screens.bitrefill.invalidInvoice'),
          });
          break;
        }

        const amountSats = msatToPaidSats(parsedInvoice?.data?.amountMsat || 0);

        setPendingIntent({
          paymentUri,
          invoiceId,
          invoiceAddress,
          amountSats,
          paymentPath: lastEmbedPathRef.current,
        });
        openPaymentMethodSelection();
        break;
      }
      case 'embed_navigation': {
        lastEmbedPathRef.current = data.path;
        // Drop the pending checkout + hide the Repay button once the user
        // leaves the page the invoice was created on, so a stale intent can't
        // be paid for an order that's no longer on screen. Never mid-payment.
        // Fall back to the back-navigation ('pop') heuristic when we don't have
        // a recorded path to compare against.
        const intent = pendingPaymentIntentRef.current;
        if (intent && !isSendingPayment.current) {
          const leftPaymentPage = intent.paymentPath
            ? data.path !== intent.paymentPath
            : data.type === 'pop';
          if (leftPaymentPage) setPendingIntent(null);
        }
        break;
      }
      default:
        break;
    }
  };

  const handleSave = async () => {
    if (!isValidEmail && emailValue.length > 0) return;
    setIsSaving(true);
    try {
      const encrypted = encriptMessage(
        contactsPrivateKey,
        publicKey,
        emailValue.trim(),
      );
      await toggleMasterInfoObject({ bitrefillEmail: encrypted });
      setStep('webview');
    } catch (err) {
      console.log('Bitrefill email save error:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSkip = () => {
    setStep('webview');
  };
  const handleEditEmail = () => {
    // The WebView remounts on return; show the themed loader again.
    initialLoadDone.current = false;
    setEmailValue(decryptedEmail);
    setStep('emailEdit');
    setIsLoading(true);
  };

  const handleBack = useCallback(() => {
    if (step === 'emailEdit') {
      setStep('webview');
      return true;
    }
    naivgate.goBack();
    return true;
  }, [naivgate, step]);

  useHandleBackPressNew(handleBack);

  return (
    <GlobalThemeView
      edgeToEdge={!isWeb && !showEmailScreen}
      styles={Platform.OS === 'ios' ? styles.sheetPage : undefined}
    >
      {/* TopFade is positioned from its parent's top, inside the page padding. */}
      <View style={styles.overlayContainr}>
        {/* No overlap: the page scrolls inside the WebView, so it can't slide under. */}
        <TopHeader overlap={false}>
          <View style={contentStyle}>
            <TopBar
              onBack={handleBack}
              title={showEmailScreen ? '' : t('apps.appList.shop')}
              right={
                !showEmailScreen && (
                  <IconButton icon={'Settings'} onPress={handleEditEmail} />
                )
              }
            />
          </View>
        </TopHeader>
        <View style={styles.overlayContainr}>
          {/* WebView — lazy-mounted only when step === 'webview' to save ~20–40 MB renderer until user shops */}
          <Animated.View style={[styles.webViewWrapper, webViewStyle]}>
            {/* Android edge-to-edge: stop the page at the nav bar so Bitrefill's
                footer/checkout isn't under it (its WebView has no safe-area env()). */}
            <View
              style={[
                styles.webViewContainer,
                Platform.OS === 'android' && {
                  marginBottom: bottomPadding - ANDROIDSAFEAREA,
                },
              ]}
            >
              {step === 'webview' && (
                <WebView
                  source={{ uri: bitrefillHomeUrl }}
                  style={StyleSheet.flatten([
                    styles.webView,
                    { backgroundColor },
                  ])}
                  onLoadStart={() => {
                    if (!initialLoadDone.current) setIsLoading(true);
                  }}
                  onLoadEnd={() => {
                    initialLoadDone.current = true;
                    setIsLoading(false);
                  }}
                  onError={() => {
                    initialLoadDone.current = true;
                    setIsLoading(false);
                  }}
                  startInLoadingState={true}
                  onMessage={handleMessage}
                  injectedJavaScript={WEBVIEW_NAV_LISTENER}
                  originWhitelist={[`https://${BITREFILL_EMBED_HOST}`]}
                  onShouldStartLoadWithRequest={request =>
                    isBitrefillEmbedUrl(request.url)
                  }
                />
              )}

              {isLoading && (
                <View style={[styles.loadingOverlay, { backgroundColor }]}>
                  <FullLoadingScreen showText={false} />
                </View>
              )}

              {pendingPaymentIntent &&
                !isProcessingPayment &&
                !showEmailScreen && (
                  <View style={[styles.repayOverlay, contentStyle]}>
                    <CustomButton
                      actionFunction={openPaymentMethodSelection}
                      textContent={t('screens.bitrefill.completePayment')}
                      size={'regular'}
                    />
                  </View>
                )}
            </View>
          </Animated.View>

          {/* Email screen — slides in over the WebView */}
          {showEmailScreen && (
            <TouchableWithoutFeedback onPress={KeyboardController.dismiss}>
              <Animated.View
                style={[
                  styles.emailOverlay,
                  contentStyle,
                  { backgroundColor },
                  emailAnimStyle,
                ]}
              >
                <PageHeader
                  title={
                    step === 'emailEdit' && decryptedEmail.length > 0
                      ? t('screens.bitrefill.editEmail')
                      : t('screens.bitrefill.addEmail')
                  }
                  sub={
                    step === 'emailEdit' && decryptedEmail.length > 0
                      ? t('screens.bitrefill.editEmailDesc')
                      : t('screens.bitrefill.addEmailDesc')
                  }
                />

                <UserInput
                  value={emailValue}
                  onChangeText={setEmailValue}
                  keyboardType="email-address"
                  placeholder={t('screens.bitrefill.emailplaceholder')}
                />
                <ThemeText
                  content={t('screens.bitrefill.emailHelper')}
                  variant={'hint'}
                  styles={styles.helperText}
                />

                {emailValue.length > 0 && !isValidEmail && (
                  <ThemeText
                    styles={[
                      styles.statusText,
                      {
                        color: tokens.danger,
                      },
                    ]}
                    content={t('screens.bitrefill.emailError')}
                  />
                )}

                <View style={styles.buttonRow}>
                  <CustomButton
                    actionFunction={handleSave}
                    useLoading={isSaving}
                    disabled={emailValue.length > 0 && !isValidEmail}
                    textContent={t('constants.save')}
                    size={'regular'}
                  />
                  {step === 'emailReminder' && (
                    <TextButton
                      text={t('constants.skip')}
                      align="center"
                      onPress={handleSkip}
                    />
                  )}
                </View>
              </Animated.View>
            </TouchableWithoutFeedback>
          )}
        </View>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  overlayContainr: {
    flex: 1,
  },
  webViewWrapper: {
    flex: 1,
  },
  webViewContainer: {
    flex: 1,
    overflow: 'hidden',
  },
  webView: {
    flex: 1,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  repayOverlay: {
    position: 'absolute',
    bottom: CONTENT_KEYBOARD_OFFSET,
  },
  // ── Email overlay ──
  emailOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    zIndex: 10,
    width: '100%',
    height: '100%',
  },
  sheetPage: {
    paddingTop: 30,
  },
  helperText: {
    marginTop: 10,
    marginHorizontal: 4,
  },
  statusText: {
    fontSize: SIZES.small,
    includeFontPadding: false,
    marginTop: 8,
    marginHorizontal: 4,
  },
  buttonRow: {
    marginTop: 'auto',
    gap: 10,
  },
});
