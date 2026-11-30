import { StyleSheet, View, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { AMOUNT_HERO_SIZE, FONT, TYPE } from '../../constants';
import { CommonActions, useNavigation } from '@react-navigation/native';
import { useEffect, useState } from 'react';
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
import openWebBrowser from '../../functions/openWebBrowser';
import { getNormalizedWebsiteUrl } from '../../functions/getNormalizedWebsiteUrl';
import TextButton from '../../functions/CustomElements/redesign/TextButton';
import BottomActions from '../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../functions/CustomElements/redesign/BottomFade';
import TopBar from '../../functions/CustomElements/redesign/TopBar';
import { fadeMs, useReducedMotion } from '../../constants/motion';
import StatusMark from './confirmTx/StatusMark';
import useHeroTop from './confirmTx/useHeroTop';
import AmountDust from './confirmTx/AmountDust';
import { takeDustHandoff } from './confirmTx/dustModel';

// Gap from the status row to the amount, and from the amount to the pill.
const STATUS_GAP = 8;
const PILL_TOP = 6;

// One revealed block: [delay ms, duration ms, translateY from]. Reveal timings
// by case, measured from mount. 'condense' = the sent amount re-forms from dust
// (the dust draws it while condensing; the text takes over when the dust is
// done, see dustDone); 'fade' = a hand-off with no matching amount
// (S9, split, token results): dust fades out over 300 ms and the page follows;
// 'plain' = no hand-off or reduced motion: everything fades in together.
const PLAIN = [0, fadeMs, 0];
const REVEAL = {
  condense: {
    amount: [0, 0, 0],
    status: [820, 260, 4],
    pill: [920, 300, 6],
    paragraph: [1020, 260, 0],
    footer: [1020, 260, 0],
  },
  fade: {
    amount: [200, 200, 0],
    status: [300, 260, 4],
    pill: [400, 300, 6],
    paragraph: [500, 260, 0],
    footer: [500, 260, 0],
  },
  // S9 has no amount: heading at 200 ms, then paragraph and footer.
  unknown: {
    status: [200, 260, 4],
    paragraph: [300, 260, 0],
    footer: [400, 260, 0],
  },
  plain: {
    amount: PLAIN,
    status: PLAIN,
    pill: PLAIN,
    paragraph: PLAIN,
    footer: PLAIN,
  },
};

function Reveal({ children, style, at = PLAIN }) {
  const [delay, duration, dy] = at;
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withDelay(delay, withTiming(1, { duration }));
  }, []);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: (1 - opacity.value) * dy }],
  }));
  return (
    <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
  );
}

// The dust canvas over the amount. Condense: it draws the amount re-forming
// and calls onDone when the grains have landed (the caller then shows its text
// and unmounts this). Otherwise it fades out over 300 ms, then unmounts.
// Fills its parent; AmountDust centres itself on `box` inside.
function DustLayer({ condense, text, box, color, wanderBase, onDone }) {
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
        wanderBase={wanderBase}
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
  // Read once per mount: the take clears the store.
  const [dust] = useState(() => {
    const h = takeDustHandoff(Date.now());
    return h && { text: h.text, wanderBase: Date.now() - h.startedAt };
  });
  const [amountBox, setAmountBox] = useState(null);
  // Condense: the amount text stays hidden until the dust has re-formed it.
  const [dustDone, setDustDone] = useState(false);
  const [isAddingContact, setIsAddingContact] = useState(false);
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
  const stablecoinInfo = props.route.params?.stablecoinInfo;
  // The display currency the user entered/reviewed the payment in (e.g. EUR),
  // passed from the send screens so the success amount matches what they saw.
  const paymentDisplay = props.route.params?.paymentDisplay;
  // Set only when the send screen actually labelled the amount with a token
  // ticker. USDB-funded sends carry token info on the tx but were shown as fiat.
  const displayTokenTicker = props.route.params?.displayTokenTicker;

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
  const showRecipientCard = !isLNURLAuth && !!recipientResolved;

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
        context:
          paymentInformation.direction?.toLowerCase() === 'outgoing'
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
  const scrollContentStyle = [styles.contentContainer, { paddingTop: heroTop }];
  // Same slot height as the review's TopBar, so the amount tops match.
  const topBarSpacer = <TopBar showBack={false} title="" />;

  if (isUnknownOutcome) {
    const at = reduced || !dust ? REVEAL.plain : REVEAL.unknown;
    return (
      <GlobalThemeView useStandardWidth={true} styles={styles.globalConatianer}>
        {topBarSpacer}
        <CustomScrollView
          style={styles.scroll}
          contentContainerStyle={scrollContentStyle}
        >
          {!!dust && !reduced && (
            // No amount here: dust over where the review amount sat.
            <View
              pointerEvents="none"
              style={[styles.unknownDust, { top: heroTop }]}
            >
              <DustLayer
                text={dust.text}
                box={{ width: contentWidth, height: 64 }}
                color={tokens.ink}
                wanderBase={dust.wanderBase}
              />
            </View>
          )}
          <Reveal style={styles.heading} at={at.status}>
            <StatusMark kind="warn" />
            <ThemeText
              variant="title"
              styles={styles.title}
              content={t('screens.inAccount.confirmTxPage.statusUnknown')}
            />
          </Reveal>
          <Reveal style={styles.paragraphWrap} at={at.paragraph}>
            <ThemeText
              styles={[styles.paragraph, { color: tokens.muted }]}
              content={t(
                'screens.inAccount.confirmTxPage.statusUnknownMessage',
              )}
            />
          </Reveal>
        </CustomScrollView>
        <BottomActions style={styles.actions}>
          <Reveal
            style={[styles.footer, { width: contentWidth }]}
            at={at.footer}
          >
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
        </BottomActions>
      </GlobalThemeView>
    );
  }

  if (props.route.params?.isSplitPayment && props.route.params?.isRequset) {
    return (
      <GlobalThemeView useStandardWidth={true} styles={styles.globalConatianer}>
        {topBarSpacer}
        <CustomScrollView
          style={styles.scroll}
          contentContainerStyle={scrollContentStyle}
        >
          <Reveal style={styles.heading}>
            <StatusMark kind={statusKind} />
            <ThemeText
              variant="title"
              styles={styles.title}
              content={t('screens.inAccount.confirmTxPage.bulkSuccess')}
            />
          </Reveal>
        </CustomScrollView>
        <BottomActions style={styles.actions}>
          <Reveal style={[styles.footer, { width: contentWidth }]}>
            <CustomButton
              size="regular"
              actionFunction={() => {
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    navigate.popToTop();
                  });
                });
              }}
              textContent={t('constants.continue')}
            />
          </Reveal>
        </BottomActions>
      </GlobalThemeView>
    );
  }

  const showHero = (didSucceed || amount > 0) && !isLNURLAuth;
  // The exact string AmountHero shows; the dust only re-forms an identical one.
  const heroText =
    displayAmount && paymentDisplay
      ? formatAmountText(displayAmount, {
          masterInfoObject,
          primaryDisplay: paymentDisplay,
          conversionFiatStats: paymentDisplay.forceFiatStats,
          isUsingLRC20: !!displayTokenTicker,
          tokenDecimals: token?.tokenMetadata?.decimals ?? 0,
          displayTokenTicker,
        })
      : null;
  const showDust = !!dust && !reduced && showHero;
  const condense = showDust && dust.text === heroText;
  const at = !showDust
    ? REVEAL.plain
    : condense
    ? REVEAL.condense
    : REVEAL.fade;
  const amountHidden = condense && !dustDone;
  const statusRow = (
    <>
      <StatusMark kind={statusKind} />
      <ThemeText styles={styles.statusText} content={statusText} />
    </>
  );

  return (
    <GlobalThemeView useStandardWidth={true} styles={styles.globalConatianer}>
      {topBarSpacer}
      <CustomScrollView
        style={styles.scroll}
        contentContainerStyle={scrollContentStyle}
      >
        {showHero ? (
          <View style={styles.hero}>
            <Reveal style={styles.statusRow} at={at.status}>
              {statusRow}
            </Reveal>
            {/* Plain View so the dust can measure the amount. */}
            <View
              style={styles.amountBox}
              onLayout={e => {
                const { width, height } = e.nativeEvent.layout;
                setAmountBox(b =>
                  b && b.width === width && b.height === height
                    ? b
                    : { width, height },
                );
              }}
            >
              <Reveal at={at.amount}>
                <View style={amountHidden && styles.hiddenAmount}>
                  {heroText != null ? (
                    <AmountHero
                      amount={heroText}
                      formatAmount={false}
                      amountSize={AMOUNT_HERO_SIZE.primary}
                      mutedValue={!didSucceed}
                    />
                  ) : (
                    <FormattedSatText
                      styles={[
                        styles.amountText,
                        !didSucceed && { color: tokens.muted },
                      ]}
                      neverHideBalance={true}
                      balance={isLRC20Payment ? formattedTokensBalance : amount}
                      useCustomLabel={isLRC20Payment}
                      customLabel={token?.tokenMetadata?.tokenTicker}
                      useMillionDenomination={true}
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
              {showDust && amountBox && !(condense && dustDone) && (
                <DustLayer
                  condense={condense}
                  text={dust.text}
                  box={amountBox}
                  color={didSucceed ? tokens.ink : tokens.muted}
                  wanderBase={dust.wanderBase}
                  onDone={() => setDustDone(true)}
                />
              )}
            </View>
          </View>
        ) : isLNURLAuth ? (
          <Reveal style={styles.heading}>
            <StatusMark kind={statusKind} />
            <ThemeText
              variant="title"
              styles={styles.title}
              content={t('screens.inAccount.confirmTxPage.walletConnected')}
            />
          </Reveal>
        ) : (
          <Reveal style={styles.statusRowInline} at={at.status}>
            {statusRow}
          </Reveal>
        )}

        {showRecipientCard && (
          <Reveal style={styles.pillWrap} at={at.pill}>
            <TouchableOpacity
              activeOpacity={recipientResolved.fullAddress ? 0.6 : 1}
              disabled={!recipientResolved.fullAddress}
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
              style={[
                styles.recipientCard,
                { backgroundColor: tokens.surface },
              ]}
            >
              <RecipientAvatar
                resolved={recipientResolved}
                size={30}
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
          <Reveal style={styles.paragraphWrap} at={at.paragraph}>
            <ThemeText
              styles={[styles.paragraph, { color: tokens.muted }]}
              content={paragraph}
            />
          </Reveal>
        )}
      </CustomScrollView>
      <BottomActions style={styles.actions}>
        <Reveal style={[styles.footer, { width: contentWidth }]} at={at.footer}>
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
              textContent={t(
                'screens.inAccount.confirmTxPage.lud9SuccessAction',
              )}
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
      </BottomActions>
    </GlobalThemeView>
  );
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
    justifyContent: 'flex-start',
    width: '100%',
    paddingBottom: FADE,
  },
  // Relative: the status row hangs STATUS_GAP above the amount.
  // Stretch: the dust sizes its glyphs from this width, as on the review.
  hero: { alignItems: 'center', position: 'relative', alignSelf: 'stretch' },
  amountBox: { alignItems: 'center', alignSelf: 'stretch' },
  dustLayer: { alignItems: 'center' },
  hiddenAmount: { opacity: 0 },
  unknownDust: { position: 'absolute', left: 0, right: 0, height: 64 },
  statusRow: {
    position: 'absolute',
    bottom: '100%',
    marginBottom: STATUS_GAP,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 8,
  },
  statusRowInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 8,
  },
  statusText: {
    ...TYPE.body,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    flexShrink: 1,
    textAlign: 'center',
  },
  heading: { alignItems: 'center', rowGap: 12 },
  amountText: {
    fontFamily: FONT.Title_Medium,
    fontSize: AMOUNT_HERO_SIZE.primary,
    letterSpacing: -(AMOUNT_HERO_SIZE.primary * 0.035),
    includeFontPadding: false,
  },
  title: { textAlign: 'center' },
  paragraphWrap: { alignItems: 'center', marginTop: 20 },
  paragraph: {
    ...TYPE.body,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    maxWidth: 300,
    textAlign: 'center',
  },
  pillWrap: { alignSelf: 'center', maxWidth: '100%', marginTop: PILL_TOP },
  actions: { alignItems: 'center' },
  footer: { paddingTop: 8, rowGap: 4 },
  linkText: {
    fontFamily: FONT.Title_Regular,
    fontSize: 15,
  },
  recipientCard: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: '100%',
    minHeight: 54,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 20,
    borderRadius: 999,
    columnGap: 10,
  },
  recipientName: {
    flexShrink: 1,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    fontSize: 15,
  },
});
