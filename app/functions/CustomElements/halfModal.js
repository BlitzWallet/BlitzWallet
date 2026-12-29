import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SheetDragContext } from './scrollView';
import { StyleSheet, View, TouchableOpacity, Platform } from 'react-native';
import {
  KeyboardAvoidingView,
  KeyboardController,
  useKeyboardState,
} from 'react-native-keyboard-controller';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import {
  CONTENT_KEYBOARD_OFFSET,
  MAX_WEB_CONTENT_WIDTH,
  SIZES,
} from '../../constants';
import {
  ConfirmSMSPayment,
  SwitchGenerativeAIModel,
} from '../../components/admin/homeComponents/apps';
import ThemeText from './textTheme';
import ThemeIcon from './themeIcon';
import ConfirmChatGPTPage from '../../components/admin/homeComponents/apps/chatGPT/components/confirmationPage';
import AddContactsHalfModal from '../../components/admin/homeComponents/contacts/addContactsHalfModal';
import GetThemeColors from '../../hooks/themeColors';
// import MyProfileQRCode from '../../components/admin/homeComponents/contacts/internalComponents/profilePageQrPopup';
import ExpandedMessageHalfModal from '../../components/admin/homeComponents/contacts/expandedMessageHalfModal';
// import LiquidAddressModal from '../../components/admin/homeComponents/settingsContent/bankComponents/invoicePopup';
import useHandleBackPressNew from '../../hooks/useHandleBackPressNew';
import { CENTER, KEYBOARDTIMEOUT } from '../../constants/styles';
import { useGlobalThemeContext } from '../../../context-store/theme';

import AddPOSItemHalfModal from '../../components/admin/homeComponents/settingsContent/posPath/items/addItemHalfModal';
import { useGlobalInsets } from '../../../context-store/insetsProvider';
import CustomInputHalfModal from './CustomInputHalfModal';
import ConfirmSMSReceiveCode from '../../components/admin/homeComponents/apps/sms4sats/receiveCodeConfirmation';
import ViewSmsReceiveCode from '../../components/admin/homeComponents/apps/sms4sats/viewSMScode';
import SelectLRC20Token from '../../components/admin/homeComponents/sendBitcoin/components/selectLRC20Token';
import SelectPaymentMethod from '../../components/admin/homeComponents/sendBitcoin/components/selectPaymentMethod';
import ViewAllTokensHalfModal from '../../components/admin/homeComponents/homeLightning/viewAllTokensHalfModal';
import CreateAccumulationAddressModal from '../../components/admin/homeComponents/accumulationAddresses/CreateAccumulationAddressModal';
import AccumulationRefundHalfModal from '../../components/admin/homeComponents/accumulationAddresses/AccumulationRefundHalfModal';
import AccumulationAddressSelectHalfModal from '../../components/admin/homeComponents/accumulationAddresses/AccumulationAddressSelectHalfModal';

import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  cancelAnimation,
} from 'react-native-reanimated';
import {
  useReducedMotion,
  ReduceMotion,
  fadeMs,
  DIM_ROUTES,
} from '../../constants/motion';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { useAppStatus } from '../../../context-store/appStatus';
import ClaimGiftScreen from '../../components/admin/homeComponents/gifts/claimGiftScreen';
import CreatePoolFlow from '../../components/admin/homeComponents/pools/createPoolFlow';
import { SelectContactRequestCurrency } from '../../components/admin/homeComponents/contacts';
import ClosePoolConfirmation from '../../components/admin/homeComponents/pools/closePoolConfirmation';
import ContributeToPoolHalfModal from '../../components/admin/homeComponents/pools/contributeToPoolHalfModal';
import NWCAuthApproval from '../../components/admin/homeComponents/settingsContent/nwc/nwcAuthApproval';
import NWCBudgetPeriodHalfModal from '../../components/admin/homeComponents/settingsContent/nwc/nwcBudgetPeriodHalfModal';
import NWCConnectionStringHalfModal from '../../components/admin/homeComponents/settingsContent/nwc/nwcConnectionStringHalfModal';
import AddMoneyToSavingsHalfModal from '../../components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal';
import WithdrawFromSavingsHalfModal from '../../components/admin/homeComponents/savings/WithdrawFromSavingsHalfModal';
import { SavingsProvider } from '../../../context-store/savingsContext';
import ClaimGiftHomeHalfModal from '../../components/admin/homeComponents/gifts/claimGiftHomeHalfModal';
import AddGiftQuantityHalfModal from '../../components/admin/homeComponents/gifts/addGiftQuantityHalfModal';
import GiftCurrencyHalfModal from '../../components/admin/homeComponents/gifts/giftCurrencyHalfModal';
import GiftQrHalfModal from '../../components/admin/homeComponents/gifts/giftQrHalfModal';
import SwapFlowHalfModal from '../../components/admin/homeComponents/swaps/swapFlowHalfModal';
import POSCurrencySelect from '../../components/admin/homeComponents/settingsContent/posPath/internalComponents/posCurrencySelect';
import TotalTipsScreen from '../../components/admin/homeComponents/settingsContent/posPath/totalTipsScreen';
import OnlineListingsFilterHalfModal from '../../components/admin/homeComponents/apps/onlineListings/onlineListingsFilterHalfModal';
import DisplayCurrencySelect from '../../components/admin/homeComponents/currencyPicker/displayCurrencySelect';
import LnurlReceiveCurrencySelect from '../../components/admin/homeComponents/receiveBitcoin/lnurlReceiveCurrencySelect';
import StablecoinAssetPickerHalfModal from './stablecoinAssetPickerHalfModal';
import RemoveBudgetHalfModal from '../../components/admin/homeComponents/analytics/removeBudgetHalfModal';
import AnalyticsFilterHalfModal from '../../components/admin/homeComponents/analytics/analyticsFilterHalfModal';
import ExploreFilterHalfModal from '../../components/admin/homeComponents/explore/exploreFilterHalfModal';
import BudgetWarningModal from '../../components/admin/homeComponents/sendBitcoin/components/nearBudgetLimitWarning';
import OnchainSpeedSheet from '../../components/admin/homeComponents/sendBitcoin/components/onchainSpeedSheet';
import BTCMapMerchantContent from '../../screens/inAccount/btcMapMerchant';
import BTCMapFilterContent from '../../screens/inAccount/btcMapFilter';
import BTCMapListContent from '../../screens/inAccount/btcMapList';
import RootstockSwapInfo from '../../components/admin/homeComponents/settingsContent/swapsComponents/rootstockSwapInfo';
import SelectSwapNetworkHalfModal from '../../components/admin/homeComponents/settingsContent/swapsComponents/selectSwapNetworkHalfModal';
import ContactUsHalfModal from '../../components/admin/homeComponents/contactUsHalfModal';
import DefaultTokenPicker from '../../components/admin/homeComponents/settingsContent/defaultTokenPicker';
import AccountTransferHalfModal from '../../components/admin/homeComponents/settingsContent/accountComponents/AccountTransferHalfModal';
import ChildMatchCodeConfirmation from '../../components/admin/homeComponents/settingsContent/accountComponents/childAccounts/childMatchCodeConfirmation';
import LNURLAccountMangement from '../../components/admin/homeComponents/settingsContent/accountComponents/LNURLAccountMangement';
import ProfilePhotoModal from '../../components/admin/homeComponents/contacts/profilePhotoModal';
import { SocialLinksSheet } from '../../components/admin/homeComponents/settingsContent/socialOptions';
import ActionsHalfModal from '../../components/admin/homeComponents/actionsHalfModal';
import { SheetSurface } from './redesign/sheetSurface';
import ExpandedTx from '../../screens/inAccount/expandedTxPage';
import WalletResetSheet from '../../components/admin/loginComponents/walletResetSheet';
import ReceiveInfoSheet from '../../components/admin/homeComponents/receiveBitcoin/ReceiveInfoSheet';
import AddressSheet from '../../components/admin/homeComponents/sendBitcoin/components/addressSheet';
import VerifiedSheet from '../../components/admin/homeComponents/sendBitcoin/components/verifiedSheet';
import ReceiveAssetSheet from '../../components/admin/homeComponents/receiveBitcoin/ReceiveAssetSheet';
import PaymentAppsSheet from '../../components/admin/homeComponents/paymentApps/paymentAppsSheet';
import PaymentSpeedSheet from '../../components/admin/homeComponents/paymentApps/paymentSpeedSheet';
import PaymentDetailsSheet from '../../components/admin/homeComponents/paymentApps/paymentDetailsSheet';
import useContentWidth from './redesign/useContentWidth';
import ExitFeeSheet from '../../components/admin/homeComponents/settingsContent/leaves/unilateralExit/feeSheet';
import ExitTxSheet from '../../components/admin/homeComponents/settingsContent/leaves/unilateralExit/txSheet';
import ConfirmPinForLoginMode from '../../components/admin/homeComponents/settingsContent/loginSecurity/enterPinPage';
// The bottom padding every sheet's hardcoded height already accounts for.
const SHEET_ASSUMED_BOTTOM = 34;
const IS_ANDROID = Platform.OS === 'android';
const selectKeyboardVisible = state => state.isVisible;
// Platform is fixed for the app's lifetime, so this hook choice is stable.
const useAndroidKeyboardVisible = IS_ANDROID
  ? () => useKeyboardState(selectKeyboardVisible)
  : () => false;
const CONTENT_TYPES_WITH_MOUNT_FOCUS = new Set([
  'AddMessageReceivePage',
  'addContacts',
]);

export default function CustomHalfModal(props) {
  const { theme, darkModeType } = useGlobalThemeContext();
  const { screenDimensions } = useAppStatus();
  const navigation = useNavigation();
  const contentWidth = useContentWidth();
  const contentType = props?.route?.params?.wantedContent;
  const slideHeight = props?.route?.params?.sliderHight || 0.5;
  const { transparentOveraly, tokens } = GetThemeColors();
  const [contentHeight, setContentHeightState] = useState(0);
  // Ignore sub-2px changes: resizing a bottom-anchored sheet moves its top,
  // which re-snaps the content to the pixel grid and flips onLayout's
  // rounded height by 1px — a resize loop that jitters the sheet forever.
  const setContentHeight = useCallback(
    height =>
      setContentHeightState(prev =>
        Math.abs(height - prev) < 2 ? prev : height,
      ),
    [],
  );

  // Content sets this while it must not be swiped or tapped away (a payment
  // in flight). Its own buttons can still close the sheet.
  const [dismissLocked, setDismissLocked] = useState(false);
  const [isKeyboardActive, setIsKeyboardActive] = useState(
    contentType === 'AddMessageReceivePage' ? true : false,
  );
  const isScreenActive = useRef(false);
  const { bottomPadding, topPadding, leftPadding, rightPadding } =
    useGlobalInsets();
  const didHandleBackpress = useRef(false);
  const closeTimerRef = useRef(null);
  const shouldDismissKeyboardOnMount =
    !CONTENT_TYPES_WITH_MOUNT_FOCUS.has(contentType);

  const reduced = useReducedMotion();
  const translateY = useSharedValue(reduced ? 0 : screenDimensions.height);
  const opacity = useSharedValue(reduced ? 0 : 1);
  const maxHeight = screenDimensions.height * 0.95;
  const animatedHeight = useSharedValue(
    Math.min(maxHeight, screenDimensions.height * slideHeight),
  );
  // Sheets size themselves assuming SHEET_ASSUMED_BOTTOM of bottom padding
  // (iOS home indicator). Android edge-to-edge insets can be larger (3-button
  // nav ≈ 48 + gap), which would clip the content, so grow by the difference.
  // While the keyboard is up it already covers the nav bar, so cap the pad at
  // the iOS value instead of leaving a 58px gap above the keyboard.
  // ponytail: never shrinks, so smaller-inset devices keep their old spacing.
  const isAndroidKeyboardVisible = useAndroidKeyboardVisible();
  const sheetBottomPadding = isAndroidKeyboardVisible
    ? Math.min(bottomPadding, SHEET_ASSUMED_BOTTOM)
    : bottomPadding;
  const sheetHeight =
    contentHeight && IS_ANDROID
      ? contentHeight + Math.max(0, sheetBottomPadding - SHEET_ASSUMED_BOTTOM)
      : contentHeight;

  const slideIn = useCallback(() => {
    if (reduced) {
      translateY.value = 0;
      opacity.value = withTiming(1, {
        duration: fadeMs,
        reduceMotion: ReduceMotion.Never,
      });
      return;
    }
    translateY.value = withTiming(0, { duration: 200 });
  }, [translateY, opacity, reduced]);

  const slideOut = useCallback(() => {
    if (reduced) {
      opacity.value = withTiming(0, {
        duration: fadeMs,
        reduceMotion: ReduceMotion.Never,
      });
      return;
    }
    translateY.value = withTiming(screenDimensions.height, { duration: 200 });
  }, [screenDimensions.height, translateY, opacity, reduced]);

  useEffect(() => {
    // Reduced motion sizes the sheet with a plain style (below) instead.
    if (sheetHeight && !reduced) {
      animatedHeight.value = withTiming(Math.min(sheetHeight, maxHeight), {
        duration: 200,
      });
    }
  }, [sheetHeight, maxHeight]);

  // Reduced motion on Android, leaving for another screen
  // (handleBackPressFunction with a follow-up): the sheet stays put and the
  // native replace fades it out while the next screen fades in. A popup or
  // sheet shows this one through its dim, so fade this one out too.
  const leavingInPlace = useRef(false);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', e => {
        const { type, payload } = e.data.action;
        if (!leavingInPlace.current || type !== 'REPLACE') return;
        leavingInPlace.current = false;
        if (
          payload.name === 'CustomHalfModal' ||
          DIM_ROUTES.includes(payload.name)
        ) {
          slideOut();
        }
      }),
    [navigation, slideOut],
  );

  useFocusEffect(
    useCallback(() => {
      isScreenActive.current = true;
      return () => {
        isScreenActive.current = false;
      };
    }, [contentType]),
  );

  const handleBackPressFunction = useCallback(
    customBackFunction => {
      const resolvedCustomBackFunction =
        typeof customBackFunction === 'function' ? customBackFunction : null;

      if (!isScreenActive.current) return;
      if (didHandleBackpress.current) return true;
      didHandleBackpress.current = true;
      const keyboardVisible = KeyboardController.isVisible();
      KeyboardController.dismiss();
      // Reduced motion on Android: the follow-up's screen fades in over the
      // sheet. Fading the sheet out first would flash the page underneath.
      const leaveInPlace =
        IS_ANDROID && reduced && !!resolvedCustomBackFunction;
      leavingInPlace.current = leaveInPlace;
      if (!leaveInPlace) slideOut();
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = setTimeout(
        () => {
          closeTimerRef.current = null;

          if (resolvedCustomBackFunction) {
            resolvedCustomBackFunction();
          } else {
            navigation.goBack();
          }
        },
        keyboardVisible ? KEYBOARDTIMEOUT : leaveInPlace ? 0 : 200,
      );
      return true;
    },
    [navigation, slideOut, reduced],
  );

  useHandleBackPressNew(handleBackPressFunction);

  useEffect(() => {
    if (shouldDismissKeyboardOnMount && KeyboardController.isVisible()) {
      KeyboardController.dismiss();
    }

    slideIn();

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(animatedHeight);
    };
  }, [shouldDismissKeyboardOnMount, slideIn]);

  const renderContent = () => {
    switch (contentType) {
      case 'receiveInfo':
        return (
          <ReceiveInfoSheet
            title={props.route.params?.title}
            body={props.route.params?.body}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'receiveAsset':
        return (
          <ReceiveAssetSheet
            asset={props.route.params?.asset}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
            isHalfModal
          />
        );
      case 'confirmSMS':
        return (
          <ConfirmSMSPayment
            message={props.route.params?.message}
            normalizedPhoneNumber={props.route.params?.normalizedPhoneNumber}
            sendTextMessage={props.route.params?.sendTextMessage}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'confirmSMSReceive':
        return (
          <ConfirmSMSReceiveCode
            serviceCode={props.route.params?.serviceCode}
            location={props.route.params?.location}
            countryLabel={props.route.params?.countryLabel}
            title={props.route.params?.title}
            getReceiveCode={props.route.params?.getReceiveCode}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'viewSMSCode':
        return (
          <ViewSmsReceiveCode
            code={props.route.params?.code}
            title={props.route.params?.title}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );

      case 'switchGenerativeAiModel':
        return (
          <SwitchGenerativeAIModel
            setContentHeight={setContentHeight}
            currentModel={props.route.params?.currentModel}
            setSelectedRecieveOption={props.route.params?.setSelectedModel}
            setIsKeyboardActive={setIsKeyboardActive}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'chatGPT':
        return (
          <ConfirmChatGPTPage
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'addContacts':
        return (
          <AddContactsHalfModal
            theme={theme}
            darkModeType={darkModeType}
            slideHeight={slideHeight}
            setIsKeyboardActive={setIsKeyboardActive}
            startingSearchValue={props.route.params?.startingSearchValue}
            handleBackPressFunction={handleBackPressFunction}
            isScreenActive={isScreenActive}
          />
        );

      case 'expandedContactMessage':
        return (
          <ExpandedMessageHalfModal
            message={props.route.params?.message}
            selectedContact={props.route.params?.selectedContact}
            txParsed={props.route.params?.txParsed}
            amount={props.route.params?.amount}
            isWaitingToArrive={props.route.params?.isWaitingToArrive}
            timestamp={props.route.params?.timestamp}
          />
        );
      case 'addPOSItemsHalfModal':
        return (
          <AddPOSItemHalfModal
            isKeyboardActive={isKeyboardActive}
            setIsKeyboardActive={setIsKeyboardActive}
            initialSettings={props.route.params?.initialSettings}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'posCurrencySelect':
        return (
          <POSCurrencySelect
            currentCurrency={props.route.params?.currentCurrency}
            onSelectCurrency={props.route.params?.onSelectCurrency}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setIsKeyboardActive={setIsKeyboardActive}
          />
        );
      case 'posTipsDetail':
        return (
          <TotalTipsScreen
            name={props.route.params?.name}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
          />
        );

      case 'customInputText':
        return (
          <CustomInputHalfModal
            handleBackPressFunction={handleBackPressFunction}
            theme={theme}
            darkModeType={darkModeType}
            slideHeight={slideHeight}
            setContentHeight={setContentHeight}
            message={props?.route?.params?.message}
            type={props?.route?.params?.type}
            returnLocation={props?.route?.params?.returnLocation}
            passedParams={props?.route?.params?.passedParams}
            forceUSD={props?.route?.params?.forceUSD}
            title={props?.route?.params?.title}
          />
        );

      case 'SelectContactRequestCurrency':
        return (
          <SelectContactRequestCurrency
            theme={theme}
            handleBackPressFunction={handleBackPressFunction}
            darkModeType={darkModeType}
            slideHeight={slideHeight}
            setContentHeight={setContentHeight}
            selectedRecieveOption={props?.route?.params?.selectedRecieveOption}
            fromPage={props?.route?.params?.fromPage}
            onSelectMethod={props?.route?.params?.onSelectMethod}
          />
        );

      case 'SelectLRC20Token':
        return (
          <SelectLRC20Token
            handleBackPressFunction={handleBackPressFunction}
            fromPage={props?.route?.params?.fromPage}
            isKeyboardActive={isKeyboardActive}
            setIsKeyboardActive={setIsKeyboardActive}
            theme={theme}
            darkModeType={darkModeType}
          />
        );
      case 'SelectPaymentMethod':
        return (
          <SelectPaymentMethod
            selectedPaymentMethod={props?.route?.params?.selectedPaymentMethod}
            handleBackPressFunction={handleBackPressFunction}
            fromPage={props?.route?.params?.fromPage}
            onSelectMethod={props?.route?.params?.onSelectMethod}
            bitcoinBalance={props?.route?.params?.bitcoinBalance}
            dollarBalanceToken={props?.route?.params?.dollarBalanceToken}
            sub={props?.route?.params?.sub}
            confirmText={props?.route?.params?.confirmText}
            isKeyboardActive={isKeyboardActive}
            setIsKeyboardActive={setIsKeyboardActive}
            theme={theme}
            darkModeType={darkModeType}
          />
        );
      case 'ClaimGiftScreen':
        return (
          <ClaimGiftScreen
            url={props?.route?.params?.url}
            claimType={props?.route?.params?.claimType}
            expertMode={props?.route?.params?.expertMode}
            customGiftIndex={props?.route?.params?.customGiftIndex}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'giftQrCode':
        return (
          <GiftQrHalfModal
            claimURL={props?.route?.params?.claimURL}
            title={props?.route?.params?.title}
            setContentHeight={setContentHeight}
          />
        );

      case 'sendAddress':
        return (
          <AddressSheet
            address={props?.route?.params?.address}
            title={props?.route?.params?.title}
            isReceive={props?.route?.params?.isReceive}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'brantaVerified':
        return (
          <VerifiedSheet
            merchantName={props?.route?.params?.merchantName}
            verificationURL={props?.route?.params?.verificationURL}
            address={props?.route?.params?.address}
            addressTitle={props?.route?.params?.addressTitle}
            verificationStatus={props?.route?.params?.verificationStatus}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'createPoolFlow':
        return (
          <CreatePoolFlow
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
            navigate={navigation}
          />
        );
      case 'closePoolConfirmation':
        return (
          <ClosePoolConfirmation
            pool={props?.route?.params?.pool}
            autoStart={props?.route?.params?.autoStart}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'contributeToPool':
        return (
          <ContributeToPoolHalfModal
            pool={props?.route?.params?.pool}
            poolId={props?.route?.params?.poolId}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'nwcAuthApproval':
        return (
          <NWCAuthApproval
            url={props?.route?.params?.url}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'nwcBudgetPeriod':
        return (
          <NWCBudgetPeriodHalfModal
            selectedOption={props?.route?.params?.selectedOption}
            onSelectOption={props?.route?.params?.onSelectOption}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'nwcConnectionString':
        return (
          <NWCConnectionStringHalfModal
            data={props?.route?.params?.data}
            accountName={props?.route?.params?.accountName}
            setContentHeight={setContentHeight}
          />
        );
      case 'giftCurrency':
        return (
          <GiftCurrencyHalfModal
            selectedOption={props?.route?.params?.selectedOption}
            onSelectOption={props?.route?.params?.onSelectOption}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'addGiftQuantity':
        return (
          <AddGiftQuantityHalfModal
            amount={props?.route?.params?.amount}
            dollarAmount={props?.route?.params?.dollarAmount}
            giftDenomination={props?.route?.params?.giftDenomination}
            paymentMethod={props?.route?.params?.paymentMethod}
            displayDenomination={props?.route?.params?.displayDenomination}
            displayCurrency={props?.route?.params?.displayCurrency}
            displayFiatStats={props?.route?.params?.displayFiatStats}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'addMoneyToSavings':
        return (
          <SavingsProvider>
            <AddMoneyToSavingsHalfModal
              selectedGoalUUID={props?.route?.params?.selectedGoalUUID}
              hasGoals={props?.route?.params?.hasGoals}
              setContentHeight={setContentHeight}
              handleBackPressFunction={handleBackPressFunction}
              setDismissLocked={setDismissLocked}
            />
          </SavingsProvider>
        );
      case 'withdrawFromSavings':
        return (
          <SavingsProvider>
            <WithdrawFromSavingsHalfModal
              currentBalance={props?.route?.params?.currentBalance}
              selectedGoalUUID={props?.route?.params?.selectedGoalUUID}
              setContentHeight={setContentHeight}
              handleBackPressFunction={handleBackPressFunction}
              setDismissLocked={setDismissLocked}
            />
          </SavingsProvider>
        );

      case 'ViewAllTokensHalfModal':
        return (
          <ViewAllTokensHalfModal
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            token={props?.route?.params?.token}
          />
        );

      case 'ClaimGiftHomeHalfModal':
        return (
          <ClaimGiftHomeHalfModal
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setIsKeyboardActive={setIsKeyboardActive}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'swapFlow':
        return (
          <SwapFlowHalfModal
            initialFromAsset={props?.route?.params?.fromAsset}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );

      case 'onlineListingsFilter':
        return (
          <OnlineListingsFilterHalfModal
            currentFilter={props?.route?.params?.currentFilter}
            onSelectFilter={props?.route?.params?.onSelectFilter}
            categoryOptions={props?.route?.params?.categoryOptions}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setIsKeyboardActive={setIsKeyboardActive}
          />
        );

      case 'displayCurrencySelect':
        return (
          <DisplayCurrencySelect
            currentCurrency={props?.route?.params?.currentCurrency}
            onSelectCurrency={props?.route?.params?.onSelectCurrency}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'lnurlReceiveCurrencySelect':
        return (
          <LnurlReceiveCurrencySelect
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            accountsLnurlId={props?.route?.params?.accountsLnurlId}
          />
        );
      case 'stablecoinAssetPicker':
        return (
          <StablecoinAssetPickerHalfModal
            selectedChain={props?.route?.params?.selectedChain}
            address={props?.route?.params?.address}
            preSelectedPaymentMethod={
              props?.route?.params?.preSelectedPaymentMethod
            }
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'createAccumulationAddress':
        return (
          <CreateAccumulationAddressModal
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'accumulationRefund':
        return (
          <AccumulationRefundHalfModal
            {...props?.route?.params}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'accumulationAddressSelect':
        return (
          <AccumulationAddressSelectHalfModal
            addresses={props?.route?.params?.addresses}
            selectedId={props?.route?.params?.selectedId}
            onSelect={props?.route?.params?.onSelect}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );

      case 'RemoveBudgetHalfModal':
        return (
          <RemoveBudgetHalfModal
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'analyticsFilter':
        return (
          <AnalyticsFilterHalfModal
            timeframe={props?.route?.params?.timeframe}
            onChange={props?.route?.params?.onChange}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'exploreFilter':
        return (
          <ExploreFilterHalfModal
            timeframe={props?.route?.params?.timeframe}
            onChange={props?.route?.params?.onChange}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'onchainSpeed':
        return (
          <OnchainSpeedSheet
            description={props?.route?.params?.description}
            options={props?.route?.params?.options}
            selectedSpeed={props?.route?.params?.selectedSpeed}
            onSelectSpeed={props?.route?.params?.onSelectSpeed}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'nearBudgetLimitWarning':
        return (
          <BudgetWarningModal
            handleBackPressFunction={handleBackPressFunction}
            sendingAmount={props?.route?.params?.sendingAmount}
            setContentHeight={setContentHeight}
          />
        );

      case 'btcMapMerchant':
        return (
          <BTCMapMerchantContent
            handleBackPressFunction={handleBackPressFunction}
            placeId={props?.route?.params?.placeId}
            source={props?.route?.params?.source}
            setContentHeight={setContentHeight}
          />
        );
      case 'btcMapFilter':
        return (
          <BTCMapFilterContent
            currentFilter={props?.route?.params?.currentFilter}
            onSelectFilter={props?.route?.params?.onSelectFilter}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'btcMapList':
        return (
          <BTCMapListContent
            bbox={props?.route?.params?.bbox}
            categories={props?.route?.params?.categories}
            distanceUnit={props?.route?.params?.distanceUnit}
            userLocation={props?.route?.params?.userLocation}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            placeCount={props?.route?.params?.placeCount}
          />
        );
      case 'rootstockSwapInfo':
        return (
          <RootstockSwapInfo
            swap={props?.route?.params?.swap}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'selectSwapNetwork':
        return (
          <SelectSwapNetworkHalfModal
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'contactUs':
        return (
          <ContactUsHalfModal
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            emailSubject={props?.route?.params?.emailSubject}
            emailBody={props?.route?.params?.emailBody}
            copyBody={props?.route?.params?.copyBody}
          />
        );

      case 'defaultTokenPicker':
        return (
          <DefaultTokenPicker
            options={props?.route?.params?.options}
            selected={props?.route?.params?.selected}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'accountTransfer':
        return (
          <AccountTransferHalfModal
            mode={props?.route?.params?.mode}
            account={props?.route?.params?.account}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            setDismissLocked={setDismissLocked}
          />
        );
      case 'childMatchCodeConfirmation':
        return (
          <ChildMatchCodeConfirmation
            confirmMatch={props?.route?.params?.confirmMatch}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );

      case 'LNURLAccountMangement':
        return (
          <LNURLAccountMangement
            account={props?.route?.params?.account}
            lnurlAddress={props?.route?.params?.lnurlAddress}
            setContentHeight={setContentHeight}
          />
        );
      case 'ProfilePhotoModal':
        return (
          <ProfilePhotoModal
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
            addPhoto={props.route.params?.addPhoto}
            deletePhoto={props.route.params?.deletePhoto}
            hasImage={props.route.params?.hasImage}
          />
        );
      case 'socialLinks':
        return (
          <SocialLinksSheet
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'ActionsHalfModal':
        return (
          <ActionsHalfModal
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
            actions={props?.route?.params?.actions}
          />
        );
      case 'expandedTx':
        return (
          <ExpandedTx
            transaction={props?.route?.params?.transaction}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
            canEditMemo={props?.route?.params?.canEditMemo}
          />
        );
      case 'paymentApps':
        return (
          <PaymentAppsSheet
            mode={props.route.params?.mode}
            preSelectedPaymentMethod={
              props.route.params?.preSelectedPaymentMethod
            }
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'paymentAppSpeed':
        return (
          <PaymentSpeedSheet
            description={props.route.params?.description}
            options={props.route.params?.options}
            selectedSpeed={props.route.params?.selectedSpeed}
            onSelectSpeed={props.route.params?.onSelectSpeed}
            split={props.route.params?.split}
            setContentHeight={setContentHeight}
            handleBackPressFunction={handleBackPressFunction}
          />
        );
      case 'paymentAppDetails':
        return (
          <PaymentDetailsSheet
            id={props.route.params?.id}
            setContentHeight={setContentHeight}
          />
        );
      case 'exitFeeAddress':
        return <ExitFeeSheet />;
      case 'exitTxDetail':
        return (
          <ExitTxSheet
            txid={props.route.params?.txid}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'walletReset':
        return (
          <WalletResetSheet
            title={props.route.params?.title}
            message={props.route.params?.message}
            confirmFunction={props.route.params?.confirmFunction}
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );
      case 'confirmPinForLoginMode':
        return (
          <ConfirmPinForLoginMode
            handleBackPressFunction={handleBackPressFunction}
            setContentHeight={setContentHeight}
          />
        );

      default:
        return <ThemeText content={'TST'} />;
    }
  };

  // Drag anywhere on the sheet to close. Scrollers in the sheet run alongside
  // (CustomScrollView) and hold the sheet still while scrolled down; the drag
  // counts from the moment the list reaches its top.
  const scrollBlocksDrag = useSharedValue(false);
  const dragStart = useSharedValue(null);
  // ponytail: no momentum handoff and no scroll lock while the sheet is
  // pulled down; add both if a list sheet feels off.
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!dismissLocked)
        .activeOffsetY(10)
        .failOffsetX([-15, 15])
        .onUpdate(e => {
          if (scrollBlocksDrag.value) {
            dragStart.value = null;
            return;
          }
          if (dragStart.value === null) dragStart.value = e.translationY;
          translateY.value = Math.max(0, e.translationY - dragStart.value);
        })
        .onEnd(() => {
          if (translateY.value > 100) {
            scheduleOnRN(handleBackPressFunction);
          } else {
            translateY.value = reduced ? 0 : withSpring(0);
          }
        })
        .onFinalize(() => {
          dragStart.value = null;
        }),
    [dismissLocked, handleBackPressFunction, reduced],
  );
  const sheetDrag = useMemo(
    () => ({ panGesture, scrollBlocksDrag }),
    [panGesture],
  );

  const animatedStyle = useAnimatedStyle(() =>
    reduced
      ? {
          transform: [{ translateY: translateY.value }],
          opacity: opacity.value,
        }
      : {
          transform: [{ translateY: translateY.value }],
          height: animatedHeight.value,
          opacity: opacity.value,
        },
  );
  // Reduced motion fades the dim with the sheet, so it can crossfade with
  // the next popup's dim instead of stacking under it.
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: reduced ? opacity.value : 1,
  }));
  // A React-state height lands in the same commit as the content that set
  // it, so the sheet never shows a frame at the old size.
  const reducedHeightStyle = reduced && {
    height: Math.min(
      sheetHeight || screenDimensions.height * slideHeight,
      maxHeight,
    ),
  };

  return (
    <KeyboardAvoidingView
      behavior={'padding'}
      style={styles.keyboardAvoidingView}
    >
      <Animated.View
        style={[
          styles.backdrop,
          { backgroundColor: transparentOveraly },
          backdropStyle,
        ]}
      >
        <TouchableOpacity
          style={styles.fill}
          activeOpacity={1}
          disabled={dismissLocked}
          onPress={handleBackPressFunction}
        />
      </Animated.View>
      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[
            styles.contentContainer,
            reducedHeightStyle,
            animatedStyle,
            {
              marginTop: topPadding + CONTENT_KEYBOARD_OFFSET,
            },
            Platform.OS === 'web' && styles.webContentConteiner,
          ]}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: tokens.surface,
              ...(Platform.OS === 'web' && {
                paddingLeft: leftPadding,
                paddingRight: rightPadding,
              }),
              paddingBottom: sheetBottomPadding,
            }}
          >
            <View style={styles.topBarContainer}>
              <View
                style={[
                  styles.topBar,
                  {
                    backgroundColor: tokens.grab,
                  },
                ]}
              />
            </View>
            <SheetDragContext.Provider value={sheetDrag}>
              <SheetSurface>
                <View style={[styles.gutter, { width: contentWidth }]}>
                  {renderContent()}
                </View>
              </SheetSurface>
            </SheetDragContext.Provider>
          </View>
        </Animated.View>
      </GestureDetector>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardAvoidingView: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  fill: { flex: 1 },
  // The one side inset for every sheet; content fills it and sets no width.
  gutter: {
    flex: 1,
    ...CENTER,
  },
  topBarContainer: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  topBar: {
    width: 36,
    height: 5,
    borderRadius: 999,
    marginTop: 0,
    marginBottom: 5,
  },

  contentContainer: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    flexShrink: 1,
    overflow: 'hidden',
  },

  webContentConteiner: {
    width: '100%',
    maxWidth: MAX_WEB_CONTENT_WIDTH,
    ...CENTER,
  },
});
