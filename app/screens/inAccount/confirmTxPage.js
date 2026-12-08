import { StyleSheet, View, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { AMOUNT_HERO_SIZE, FONT, TYPE } from '../../constants';
import { CommonActions, useNavigation } from '@react-navigation/native';
import { useEffect, useRef, useState } from 'react';
import { GlobalThemeView, ThemeText } from '../../functions/CustomElements';
import CustomButton from '../../functions/CustomElements/button';
import FormattedSatText from '../../functions/CustomElements/satTextDisplay';
import AmountHero from '../../functions/CustomElements/redesign/AmountHero';
import useContentWidth from '../../functions/CustomElements/redesign/useContentWidth';
import { formatAmountText } from '../../components/admin/homeComponents/sendBitcoin/functions/formatSendText';
import { useGlobalContextProvider } from '../../../context-store/context';
import CustomScrollView from '../../functions/CustomElements/scrollView';
import GetThemeColors from '../../hooks/themeColors';
import { useSparkWallet } from '../../../context-store/sparkContext';
import formatTokensNumber from '../../functions/lrc20/formatTokensBalance';
import { useTranslation } from 'react-i18next';
import customUUID from '../../functions/customUUID';
import { useGlobalContactsInfo } from '../../../context-store/globalContacts';
import { getSingleContact } from '../../../db';
import { getCachedProfileImage } from '../../functions/cachedImage';
import normalizeLNURLAddress from '../../functions/lnurl/normalizeLNURLAddress';
import { isBlitzLNURLAddress } from '../../functions/lnurl';
import { canonicalizePhonePaymentAddress } from '../../functions/sendBitcoin/getPhonePaymentAddress';
import {
  RecipientAvatar,
  resolveRecipientDisplay,
} from '../../components/admin/homeComponents/sendBitcoin/components/recipientCard';
import {
  SplitAvatars,
  formatSplitNames,
} from '../../components/admin/homeComponents/sendBitcoin/components/splitRecipients';
import openWebBrowser from '../../functions/openWebBrowser';
import { getNormalizedWebsiteUrl } from '../../functions/getNormalizedWebsiteUrl';
import TextButton from '../../functions/CustomElements/redesign/TextButton';
import BottomActions from '../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../functions/CustomElements/redesign/BottomFade';
import TopBar from '../../functions/CustomElements/redesign/TopBar';
import ResultAnimation from '../../functions/CustomElements/redesign/ResultAnimation';
import { fadeMs, useReducedMotion } from '../../constants/motion';
import StatusMark from './confirmTx/StatusMark';
import useHeroTop from './confirmTx/useHeroTop';
import AmountDust from './confirmTx/AmountDust';
import { takeDustHandoff } from './confirmTx/dustModel';

// Status disc size. Every state stacks the same column: mark, status line,
// amount, recipient, paragraph.
const MARK = 52;
// Condense: the dust gathers where the review's amount sat (TopBar slot +
// heroTop) and drifts down with the column to the amount's spot here, in
// step with the gather (~0.97 s), so the amount settles into place.
const SETTLE_MS = 800;
const SETTLE_EASING = Easing.inOut(Easing.cubic);
// The mark pops in (scale from 0.6, slight overshoot) once the grains land.
const POP = Easing.out(Easing.back(2));

// One revealed block: [delay ms, duration ms, translateY from, scale from].
// Reveal timings by case, measured from mount. 'condense' = the sent amount
// re-forms from dust (the dust draws it while condensing; the text takes over
// when the dust is done, see dustDone) and the rest follows from dustDone, so
// a UI stall that slows the gather can't put the check ahead of the amount;
// 'fade' = a hand-off with no matching amount (S9, split, token results): dust
// fades out over 300 ms and the page follows; 'plain' = no hand-off or reduced
// motion: everything fades in together.
const PLAIN = [0, fadeMs, 0];
const REVEAL = {
  condense: {
    amount: [0, 0, 0],
    mark: [0, 420, 0, 0.6],
    status: [80, 260, 4],
    pill: [160, 300, 6],
    paragraph: [240, 260, 0],
    footer: [240, 260, 0],
  },
  fade: {
    amount: [200, 200, 0],
    mark: [200, 420, 0, 0.6],
    status: [300, 260, 4],
    pill: [400, 300, 6],
    paragraph: [500, 260, 0],
    footer: [500, 260, 0],
  },
  // S9 has no amount: mark and heading from 150 ms, then paragraph and footer.
  unknown: {
    mark: [150, 420, 0, 0.6],
    status: [250, 260, 4],
    paragraph: [350, 260, 0],
    footer: [450, 260, 0],
  },
  plain: {
    amount: PLAIN,
    mark: PLAIN,
    status: PLAIN,
    pill: PLAIN,
    paragraph: PLAIN,
    footer: PLAIN,
  },
};

// `wait`: hold the reveal until it turns false; `at` counts from then.
function Reveal({ children, style, at = PLAIN, wait = false }) {
  const [delay, duration, dy, scale] = at;
  const opacity = useSharedValue(0);
  useEffect(() => {
    if (wait) return;
    opacity.value = withDelay(
      delay,
      withTiming(1, scale ? { duration, easing: POP } : { duration }),
    );
  }, [wait]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, opacity.value),
    transform: [
      { translateY: (1 - opacity.value) * dy },
      { scale: scale ? scale + (1 - scale) * opacity.value : 1 },
    ],
  }));
  return (
    <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
  );
}

// The dust canvas over the amount. Condense: it draws the amount re-forming
// and calls onDone when the grains have landed (the caller then shows its text
// and unmounts this). Otherwise it fades out over 300 ms, then unmounts.
// Fills its parent; AmountDust centres itself on `box` inside.
function DustLayer({ condense, text, box, color, onDone }) {
  const opacity = useSharedValue(1);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    // Fallback: show the text even if the dust never draws (font failed).
    if (condense) {
      const id = setTimeout(onDone, 2500);
      return () => clearTimeout(id);
    }
    const unmount = () => setGone(true);
    const done = finished => {
      'worklet';
      if (finished) scheduleOnRN(unmount);
    };
    opacity.value = withTiming(0, { duration: 300 }, done);
  }, []);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  if (gone) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.dustLayer, animatedStyle]}
    >
      <AmountDust
        mode="condense"
        text={text}
        box={box}
        color={color}
        onDone={condense ? onDone : undefined}
      />
    </Animated.View>
  );
}

export default function ConfirmTxPage(props) {
  const { sparkInformation } = useSparkWallet();
  const navigate = useNavigation();
  const { tokens } = GetThemeColors();
  const heroTop = useHeroTop();
  const { t } = useTranslation();
  const { decodedAddedContacts } = useGlobalContactsInfo();
  const { masterInfoObject } = useGlobalContextProvider();
  const contentWidth = useContentWidth();
  const reduced = useReducedMotion();
  // Read once per mount: the take clears the store. The dust uses the review's
  // amount box (same spot, see useHeroTop), so it mounts with this screen and
  // its first frame is the review's cloud, not a blank gap.
  const [dust] = useState(() => {
    const h = takeDustHandoff(Date.now());
    return h?.box ? { text: h.text, box: h.box } : null;
  });
  // Condense: the amount text stays hidden until the dust has re-formed it.
  const [dustDone, setDustDone] = useState(false);
  const [isAddingContact, setIsAddingContact] = useState(false);
  // Condense: the dust slot follows the amount from the review's spot
  // (heroTop) to its spot in this page's column (see SETTLE_MS).
  const settle = useSharedValue(0);
  const settleStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: settle.value }],
  }));
  const amountLayout = useRef({});
  // Set by a send whose outcome could not be confirmed. Non-final: the payment
  // may still have gone through, so there is no resend until it is checked.
  const isUnknownOutcome = props.route.params?.paymentStatus === 'unknown';
  const isLNURLAuth = props.route.params?.useLNURLAuth;
  const transaction = props.route.params?.transaction;
  const paymentInformation = transaction?.details || {};
  const hasError = props.route.params?.error || !paymentInformation;
  const lnurlAddress = normalizeLNURLAddress(props.route.params?.lnurlAddress);
  const isBlitzAddress = isBlitzLNURLAddress(lnurlAddress);
  const lnurlUsername = lnurlAddress?.split('@')[0]?.toLowerCase();
  const blitzContactInfo = props.route.params?.blitzContactInfo;
  const displayAmount = props.route.params?.displayAmount;
  const displaySats = props.route.params?.displaySats;
  const stablecoinInfo = props.route.params?.stablecoinInfo;
  // The display currency the user entered/reviewed the payment in (e.g. EUR),
  // passed from the send screens so the success amount matches what they saw.
  const paymentDisplay = props.route.params?.paymentDisplay;
  // Set only when the send screen actually labelled the amount with a token
  // ticker. USDB-funded sends carry token info on the tx but were shown as fiat.
  const displayTokenTicker = props.route.params?.displayTokenTicker;
  // Contact requests (single or split) have no transaction; they show the
  // requested amount and recipient(s) like a send.
  const isRequest = !!props.route.params?.isRequest;
  // Contact payments: the message is posted after the payment settles. If it
  // fails, say so here; the payment itself is unaffected.
  const messageDelivery = props.route.params?.messageDelivery;
  // Split send or request: [{ contact }] shown as one avatars + names row.
  const splitRecipients = props.route.params?.isSplitPayment
    ? props.route.params?.splitRecipients
    : null;

  // Callers navigate here (not reset) so this page fades in over the send
  // screen instead of a freshly remounted Home. Once it is fully shown, drop
  // the screens beneath it, keeping HomeAdmin's key so Home isn't remounted,
  // and select the Home tab: back, Done and replace then land on Home as the
  // old reset did. Web's native-stack has no transition events, so trim now.
  useEffect(() => {
    const trimStack = () => {
      const state = navigate.getState();
      const root = state.routes[0];
      const top = state.routes[state.routes.length - 1];
      if (
        state.routes.length <= 2 ||
        root.name !== 'HomeAdmin' ||
        top.key !== props.route.key
      )
        return;
      navigate.dispatch(
        CommonActions.reset({
          ...state,
          index: 1,
          routes: [{ ...root, params: { screen: 'Home' } }, top],
        }),
      );
    };
    if (Platform.OS === 'web') return trimStack();
    return navigate.addListener('transitionEnd', e => {
      if (!e.data.closing) trimStack();
    });
  }, []);

  const successAction = paymentInformation?.successAction || {};
  const successActionDescription =
    successAction?.description || successAction?.message;
  // Payee-controlled (LUD-09). Allow-list to https before it can be opened so a
  // javascript:/data:/app-deeplink scheme can never reach the browser; '' hides
  // the button entirely.
  const successActionUrl =
    successAction?.tag === 'url'
      ? getNormalizedWebsiteUrl(successAction?.url)
      : '';

  const didSucceed = !hasError || isLNURLAuth;

  const canonicalLnurl = lnurlAddress
    ? canonicalizePhonePaymentAddress(lnurlAddress)
    : null;

  const isAlreadyContact = lnurlAddress
    ? decodedAddedContacts.some(c =>
        isBlitzAddress
          ? c.uniqueName?.toLowerCase() === lnurlUsername
          : c.isLNURL &&
            (c.receiveAddress?.toLowerCase() === lnurlAddress.toLowerCase() ||
              (canonicalLnurl &&
                canonicalizePhonePaymentAddress(c.receiveAddress) ===
                  canonicalLnurl)),
      )
    : false;
  const showAddContact =
    didSucceed && !isLNURLAuth && lnurlAddress && !isAlreadyContact;

  const isAlreadyBlitzContact = blitzContactInfo
    ? decodedAddedContacts.some(c => c.uuid === blitzContactInfo.uuid)
    : false;
  const showAddBlitzContact =
    didSucceed && !isLNURLAuth && blitzContactInfo && !isAlreadyBlitzContact;

  // Only on-chain and cross-chain stablecoin sends actually leave the user
  // waiting — a lightning tx is written 'pending' but settles immediately.
  const showPendingMessage =
    (transaction?.paymentStatus === 'pending' &&
      (paymentInformation?.isFlashnetStablecoin ||
        transaction?.paymentType === 'bitcoin')) ||
    successActionDescription;

  // Recipient "name card": show a real avatar (branta logo, LNURL provider logo,
  // contact image, or mobile-money country flag) + name for single-recipient sends.
  // All the data is already in the route params / tx details — no extra wiring.
  const recipientResolved = resolveRecipientDisplay({
    lnurlAddress,
    contactInfo: blitzContactInfo,
    brantaName: paymentInformation?.brantaMerchantName,
    brantaLogo: paymentInformation?.brantaMerchantLogo,
    transaction,
    stablecoinInfo,
  });
  const showRecipientCard =
    !isLNURLAuth && !splitRecipients && !!recipientResolved;

  const buttonText = t('constants.done');

  const errorMessage = hasError || t('errormessages.genericError');

  const amount = paymentInformation?.amount || 0;

  const isLRC20Payment = paymentInformation?.isLRC20Payment;
  const token = isLRC20Payment
    ? sparkInformation.tokens?.[paymentInformation?.LRC20Token]
    : '';

  const formattedTokensBalance = formatTokensNumber(
    amount,
    token?.tokenMetadata?.decimals,
  );

  const isSplitFailure = !!props.route.params?.splitHasFailures;
  const isPending = !!showPendingMessage && !successActionDescription;
  const statusKind = isUnknownOutcome
    ? 'warn'
    : !didSucceed
    ? 'error'
    : isSplitFailure
    ? 'warn'
    : isPending
    ? 'pending'
    : 'success';
  const statusText = !didSucceed
    ? t('screens.inAccount.confirmTxPage.failedToSend')
    : isSplitFailure
    ? t('screens.inAccount.confirmTxPage.splitPartialFailure')
    : isPending
    ? t('transactionLabelText.pending')
    : t('screens.inAccount.confirmTxPage.confirmMessage', {
        context: splitRecipients
          ? isRequest
            ? 'requested'
            : 'sent'
          : isRequest
          ? 'requested'
          : paymentInformation.direction?.toLowerCase() === 'outgoing'
          ? 'sent'
          : 'received',
      });
  // Line under the status: the pending explanation, the payee's LUD-09
  // message, or the LNURL-auth text.
  const paragraph = isLNURLAuth
    ? t('screens.inAccount.confirmTxPage.lnurlAuthSuccess')
    : isPending
    ? t('screens.inAccount.confirmTxPage.sendingInProgress')
    : successActionDescription || '';
  // Same slot height as the review's TopBar, so the dust starts exactly over
  // the review's cloud.
  const topBarSpacer = <TopBar showBack={false} title="" />;
  // The dust sits over the review amount's spot (TopBar slot + heroTop) but
  // outside the scroll view, which would clip the cloud to its own bounds; the
  // review's cloud reaches the screen edges. Before the scroll view, so the
  // page's text draws over it as on the review.
  const dustSlot = layer => (
    <View pointerEvents="none" style={styles.dustSlot}>
      <Animated.View
        style={[
          styles.dustBox,
          { top: heroTop, height: dust.box.height },
          settleStyle,
        ]}
      >
        {layer}
      </Animated.View>
    </View>
  );
  // Every state: the column sits a little above the middle of the space
  // between the top bar and the buttons, and scrolls if it doesn't fit.
  const page = ({ dustLayer, column, footer }) => (
    <GlobalThemeView useStandardWidth={true} styles={styles.globalConatianer}>
      {topBarSpacer}
      {dustLayer && dustSlot(dustLayer)}
      <CustomScrollView
        style={styles.scroll}
        contentContainerStyle={styles.contentContainer}
      >
        <View style={styles.spaceAbove} />
        {column}
        <View style={styles.spaceBelow} />
      </CustomScrollView>
      <BottomActions style={styles.actions}>{footer}</BottomActions>
    </GlobalThemeView>
  );
  const renderStatusVisual = (kind, hidden = false) => {
    if (kind === 'success' || kind === 'error') {
      if (hidden) {
        return <View style={styles.resultAnimationPlaceholder} />;
      }
      return <ResultAnimation type={kind} />;
    }
    return <StatusMark kind={kind} size={MARK} />;
  };

  const heading = (kind, text, at) => (
    <>
      <Reveal at={at.mark}>{renderStatusVisual(kind)}</Reveal>
      <Reveal style={styles.headingWrap} at={at.status}>
        <ThemeText variant="title" styles={styles.title} content={text} />
      </Reveal>
    </>
  );

  if (isUnknownOutcome) {
    const at = reduced || !dust ? REVEAL.plain : REVEAL.unknown;
    return page({
      // No amount here: dust over where the review amount sat.
      dustLayer: !!dust && !reduced && (
        <DustLayer text={dust.text} box={dust.box} color={tokens.ink} />
      ),
      column: (
        <View style={styles.column}>
          {heading(
            'warn',
            t('screens.inAccount.confirmTxPage.statusUnknown'),
            at,
          )}
          <Reveal style={styles.paragraphWrap} at={at.paragraph}>
            <ThemeText
              styles={[styles.paragraph, { color: tokens.muted }]}
              content={t(
                'screens.inAccount.confirmTxPage.statusUnknownMessage',
              )}
            />
          </Reveal>
        </View>
      ),
      footer: (
        <Reveal style={[styles.footer, { width: contentWidth }]} at={at.footer}>
          <CustomButton
            size="regular"
            actionFunction={() => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  navigate.popToTop();
                });
              });
            }}
            textContent={buttonText}
          />
          <TextButton
            onPress={() =>
              navigate.push('CustomHalfModal', {
                wantedContent: 'contactUs',
                emailSubject: t(
                  'screens.inAccount.confirmTxPage.failedPaymentSupportSubject',
                ),
                emailBody: [errorMessage, props.route.params?.intentId]
                  .filter(Boolean)
                  .join('\n'),
                copyBody: true,
              })
            }
            text={t('screens.inAccount.confirmTxPage.sendReport')}
            align="center"
          />
        </Reveal>
      ),
    });
  }

  // The exact string AmountHero shows; the dust only re-forms an identical one.
  const heroText =
    displayAmount && paymentDisplay
      ? formatAmountText(
          displayAmount,
          {
            masterInfoObject,
            primaryDisplay: paymentDisplay,
            conversionFiatStats: paymentDisplay.forceFiatStats,
            isUsingLRC20: !!displayTokenTicker,
            tokenDecimals: token?.tokenMetadata?.decimals ?? 0,
            displayTokenTicker,
          },
          displaySats,
        )
      : null;
  // A failed send keeps the amount it tried to send (muted) when the send
  // screen passed it, so the dust re-forms it and the page says what failed.
  const showHero =
    (didSucceed || amount > 0 || heroText != null) && !isLNURLAuth;
  const showDust = !!dust && !reduced && showHero;
  const condense = showDust && dust.text === heroText;
  const at = !showDust
    ? REVEAL.plain
    : condense
    ? REVEAL.condense
    : REVEAL.fade;
  const amountHidden = condense && !dustDone;
  // Amount's top in the scroll content = the dust slot's target top. Both
  // parts are known after the first layout pass; the drift starts then.
  const trackAmount = part => e => {
    const l = amountLayout.current;
    l[part] = e.nativeEvent.layout.y;
    if (!condense || l.started || l.column == null || l.amount == null) return;
    l.started = true;
    settle.value = withTiming(l.column + l.amount - heroTop, {
      duration: SETTLE_MS,
      easing: SETTLE_EASING,
    });
  };

  return page({
    dustLayer: showDust && !(condense && dustDone) && (
      <DustLayer
        condense={condense}
        text={dust.text}
        box={dust.box}
        color={didSucceed ? tokens.ink : tokens.muted}
        onDone={() => setDustDone(true)}
      />
    ),
    column: (
      <View style={styles.column} onLayout={trackAmount('column')}>
        {isLNURLAuth ? (
          heading(
            statusKind,
            t('screens.inAccount.confirmTxPage.walletConnected'),
            at,
          )
        ) : (
          <>
            <Reveal at={at.mark} wait={amountHidden}>
              {renderStatusVisual(statusKind, amountHidden)}
            </Reveal>
            <Reveal
              style={styles.statusWrap}
              at={at.status}
              wait={amountHidden}
            >
              <ThemeText styles={styles.statusText} content={statusText} />
            </Reveal>
          </>
        )}

        {showHero && (
          <View style={styles.amountBox} onLayout={trackAmount('amount')}>
            <Reveal at={at.amount} style={styles.heroAmount}>
              <View
                style={[styles.heroAmount, amountHidden && styles.hiddenAmount]}
              >
                {heroText != null ? (
                  <AmountHero
                    amount={heroText}
                    formatAmount={false}
                    amountSize={AMOUNT_HERO_SIZE.primary}
                    fill
                    mutedValue={!didSucceed}
                  />
                ) : (
                  <FormattedSatText
                    styles={[
                      styles.amountText,
                      !didSucceed && { color: tokens.muted },
                    ]}
                    neverHideBalance={true}
                    autoAdjustFontSize
                    balance={isLRC20Payment ? formattedTokensBalance : amount}
                    useCustomLabel={isLRC20Payment}
                    customLabel={token?.tokenMetadata?.tokenTicker}
                    globalBalanceDenomination={
                      paymentDisplay && !isLRC20Payment
                        ? paymentDisplay.denomination
                        : undefined
                    }
                    forceCurrency={
                      paymentDisplay && !isLRC20Payment
                        ? paymentDisplay.forceCurrency
                        : null
                    }
                    forceFiatStats={
                      paymentDisplay && !isLRC20Payment
                        ? paymentDisplay.forceFiatStats
                        : null
                    }
                  />
                )}
              </View>
            </Reveal>
          </View>
        )}

        {splitRecipients && (
          <Reveal style={styles.recipientWrap} at={at.pill} wait={amountHidden}>
            <View style={styles.recipient}>
              <SplitAvatars contacts={splitRecipients} size={45} />
            </View>
          </Reveal>
        )}

        {showRecipientCard && (
          <Reveal style={styles.recipientWrap} at={at.pill} wait={amountHidden}>
            <TouchableOpacity
              activeOpacity={recipientResolved.fullAddress ? 0.6 : 1}
              disabled={!recipientResolved.fullAddress}
              accessibilityRole={
                recipientResolved.fullAddress ? 'button' : undefined
              }
              onPress={() =>
                navigate.navigate('CustomHalfModal', {
                  wantedContent: 'sendAddress',
                  address: recipientResolved.fullAddress,
                  title: t(
                    'screens.inAccount.receiveBtcPage.invoiceDescription_lightningAddress',
                  ),
                  sliderHight: 0.6,
                })
              }
              style={styles.recipient}
            >
              <RecipientAvatar
                resolved={recipientResolved}
                size={32}
                backgroundColor={tokens.disc}
              />
              <ThemeText
                styles={styles.recipientName}
                CustomNumberOfLines={2}
                content={recipientResolved.displayName}
              />
            </TouchableOpacity>
          </Reveal>
        )}

        {!!paragraph && (
          <Reveal
            style={styles.paragraphWrap}
            at={at.paragraph}
            wait={amountHidden}
          >
            <ThemeText
              styles={[styles.paragraph, { color: tokens.muted }]}
              content={paragraph}
            />
          </Reveal>
        )}

        {messageDelivery === false && (
          <View style={styles.paragraphWrap}>
            <ThemeText
              styles={[styles.paragraph, { color: tokens.muted }]}
              content={t('screens.inAccount.confirmTxPage.messageNotDelivered')}
            />
          </View>
        )}
      </View>
    ),
    footer: (
      <Reveal
        style={[styles.footer, { width: contentWidth }]}
        at={at.footer}
        wait={amountHidden}
      >
        <CustomButton
          size="regular"
          tone={didSucceed ? undefined : 'secondary'}
          actionFunction={() => {
            // This will go to whatever the base homsecreen is set to
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                navigate.popToTop();
              });
            });
          }}
          textContent={buttonText}
        />

        {!didSucceed && !isLNURLAuth && (
          <TextButton
            onPress={() =>
              navigate.push('CustomHalfModal', {
                wantedContent: 'contactUs',
                emailSubject: t(
                  'screens.inAccount.confirmTxPage.failedPaymentSupportSubject',
                ),
                emailBody: String(errorMessage),
                copyBody: true,
              })
            }
            text={t('screens.inAccount.confirmTxPage.sendReport')}
            align="center"
          />
        )}

        {didSucceed && successActionUrl && (
          <CustomButton
            textStyles={[styles.linkText, { color: tokens.link }]}
            buttonStyles={{
              width: '100%',
              paddingHorizontal: 15,
              backgroundColor: 'unset',
            }}
            actionFunction={async () => {
              openWebBrowser({ navigate, link: successActionUrl });
            }}
            textContent={t('screens.inAccount.confirmTxPage.lud9SuccessAction')}
          />
        )}

        {showAddContact && (
          <CustomButton
            textStyles={[styles.linkText, { color: tokens.link }]}
            buttonStyles={{
              width: '100%',
              paddingHorizontal: 15,
              backgroundColor: 'unset',
            }}
            loadingColor={tokens.link}
            useLoading={isAddingContact}
            disabled={isAddingContact}
            actionFunction={async () => {
              if (isAddingContact) return;
              if (isBlitzAddress) {
                setIsAddingContact(true);
                try {
                  const username = lnurlAddress.split('@')[0];
                  const results = await getSingleContact(username);
                  if (!results.length) {
                    setIsAddingContact(false);
                    return;
                  }
                  const user = results[0];
                  await getCachedProfileImage(user.contacts.myProfile.uuid);
                  const newContact = {
                    name: user.contacts.myProfile.name || '',
                    bio: user.contacts.myProfile.bio || '',
                    uniqueName: user.contacts.myProfile.uniqueName || '',
                    uuid: user.contacts.myProfile.uuid,
                    isFavorite: false,
                    transactions: [],
                    unlookedTransactions: 0,
                    isAdded: true,
                  };
                  navigate.replace('ExpandedAddContactsPage', { newContact });
                } catch (err) {
                  setIsAddingContact(false);
                  if (err.code === 'DUPLICATE_USERNAME')
                    navigate.navigate('ErrorScreen', {
                      errorMessage: t('errormessages.duplicateUsernameError'),
                    });
                }
              } else {
                const uuid = customUUID();
                if (!uuid) return;
                const newContact = {
                  name: lnurlAddress.split('@')[0],
                  bio: '',
                  uniqueName: '',
                  isFavorite: false,
                  transactions: [],
                  unlookedTransactions: 0,
                  receiveAddress: lnurlAddress,
                  isAdded: true,
                  isLNURL: true,
                  profileImage: '',
                  uuid,
                };
                navigate.replace('ExpandedAddContactsPage', { newContact });
              }
            }}
            textContent={t('contacts.contactsPage.addContactButton')}
          />
        )}

        {showAddBlitzContact && (
          <CustomButton
            textStyles={[styles.linkText, { color: tokens.link }]}
            buttonStyles={{
              width: '100%',
              paddingHorizontal: 15,
              backgroundColor: 'unset',
            }}
            actionFunction={() => {
              const newContact = {
                name: blitzContactInfo.name || '',
                bio: blitzContactInfo.bio || '',
                uniqueName: blitzContactInfo.uniqueName || '',
                uuid: blitzContactInfo.uuid,
                isFavorite: false,
                transactions: [],
                unlookedTransactions: 0,
                isAdded: true,
              };
              navigate.replace('ExpandedAddContactsPage', { newContact });
            }}
            textContent={t('contacts.contactsPage.addContactButton')}
          />
        )}
      </Reveal>
    ),
  });
}

const styles = StyleSheet.create({
  globalConatianer: {
    flex: 1,
    alignItems: 'center',
  },
  scroll: { flex: 1, width: '100%' },
  contentContainer: {
    flexGrow: 1,
    alignItems: 'center',
    width: '100%',
    paddingBottom: FADE,
  },
  // 2 : 3 puts the column a little above the middle of the free space.
  spaceAbove: { flexGrow: 2, minHeight: 16 },
  spaceBelow: { flexGrow: 3 },
  // Stretch: the amount fits the same width as on the review.
  column: { alignItems: 'center', alignSelf: 'stretch' },
  amountBox: { alignItems: 'center', alignSelf: 'stretch' },
  resultAnimationPlaceholder: { width: 125, height: 125 },
  dustLayer: { alignItems: 'center' },
  hiddenAmount: { opacity: 0 },
  // Full width: the hero text centres itself (AmountHero `fill`), as on the review.
  heroAmount: { alignSelf: 'stretch' },
  dustSlot: { alignSelf: 'stretch', height: 0 },
  dustBox: { position: 'absolute', left: 0, right: 0 },
  statusWrap: { marginTop: 20, alignSelf: 'stretch' },
  statusText: {
    ...TYPE.rowTitle,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    textAlign: 'center',
  },
  headingWrap: { marginTop: 20, alignSelf: 'stretch' },
  title: { textAlign: 'center' },
  amountText: {
    fontFamily: FONT.Title_Medium,
    fontSize: AMOUNT_HERO_SIZE.primary,
    letterSpacing: -(AMOUNT_HERO_SIZE.primary * 0.035),
    includeFontPadding: false,
    textAlign: 'center',
  },
  recipientWrap: { alignSelf: 'center', maxWidth: 300, marginTop: 12 },
  recipient: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    minHeight: 44,
    columnGap: 10,
  },
  recipientName: {
    ...TYPE.rowTitle,
    flexShrink: 1,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
  },
  paragraphWrap: { alignItems: 'center', marginTop: 20 },
  paragraph: {
    ...TYPE.body,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    maxWidth: 300,
    textAlign: 'center',
  },
  actions: { alignItems: 'center' },
  footer: { paddingTop: 8, rowGap: 4 },
  linkText: {
    fontFamily: FONT.Title_Regular,
    fontSize: 15,
  },
});
