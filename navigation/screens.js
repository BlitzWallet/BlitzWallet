import { Platform } from 'react-native';
import {
  AddOrDeleteContactImage,
  CameraModal,
  EditReceivePaymentInformation,
  ErrorScreen,
  SendPaymentScreen,
  ConfirmSplitPayment,
} from '../app/components/admin';
import {
  ConfirmLeaveChatGPT,
  SwitchGenerativeAIModel,
} from '../app/components/admin/homeComponents/apps';
import ConfirmSMSReceivePage from '../app/components/admin/homeComponents/apps/sms4sats/confirmReceivePaymentScreen';
import SMSMessagingReceivedPage from '../app/components/admin/homeComponents/apps/sms4sats/receivePage';
import SMSMessagingSendPage from '../app/components/admin/homeComponents/apps/sms4sats/sendPage';
import SMSMessagingSendPhonePage from '../app/components/admin/homeComponents/apps/sms4sats/sendPhonePage';
import SMSMessagingReceiveCountryPage from '../app/components/admin/homeComponents/apps/sms4sats/receiveCountryPage';
import SMSMessagingSendDescriptionPage from '../app/components/admin/homeComponents/apps/sms4sats/sendDescriptionPage';
import {
  AddFriendsToSplit,
  CreateSplitBill,
  EditMyProfilePage,
  EditProfileFieldPage,
  ExpandedAddContactsPage,
  ExpandedContactsPage,
  // MyContactProfilePage,
  SendAndRequestPage,
  ViewAllGiftCards,
  ViewGiftCardCodePage,
} from '../app/components/admin/homeComponents/contacts';

import {
  ConfirmActionPage,
  NosterWalletConnect,
} from '../app/components/admin/homeComponents/settingsContent';
import POSStack from './POSStack';
import CreateCustodyAccountPage from '../app/components/admin/homeComponents/settingsContent/accountComponents/createAccountPage';
import SelectCreateAccountType from '../app/components/admin/homeComponents/settingsContent/accountComponents/selectCreateAccountType';
import EditAccountPage from '../app/components/admin/homeComponents/settingsContent/accountComponents/editAccountPage';
import EditAccountName from '../app/components/admin/homeComponents/settingsContent/accountComponents/editAccountName';
import EmojiAvatarSelector from '../app/components/admin/homeComponents/settingsContent/accountComponents/selectProfileImage';
import RemoveAccountPage from '../app/components/admin/homeComponents/settingsContent/accountComponents/removeAccountPage';
import RestoreDerivedAccountPage from '../app/components/admin/homeComponents/settingsContent/accountComponents/restoreDerivedAccountPage';
import ChildEnterName from '../app/components/admin/homeComponents/settingsContent/accountComponents/childAccounts/childEnterName';
import ChildSpendingLimit from '../app/components/admin/homeComponents/settingsContent/accountComponents/childAccounts/childSpendingLimit';
import ChildPairingStack from './ChildPairingStack';
import ChildClaimStack from './ChildClaimStack';
import SeedPhraseWarning from '../app/components/admin/homeComponents/settingsContent/seedPhraseWarning';
import Nip5VerificationPage from '../app/components/admin/homeComponents/settingsContent/nip5/nip5Account';
import CreateNWCName from '../app/components/admin/homeComponents/settingsContent/nwc/createNWCName';
import CreateNWCPermissions from '../app/components/admin/homeComponents/settingsContent/nwc/createNWCPermissions';
import CreateNWCAmount from '../app/components/admin/homeComponents/settingsContent/nwc/createNWCAmount';
import NWCAccountPage from '../app/components/admin/homeComponents/settingsContent/nwc/nwcAccountPage';
import NWCAccountCreated from '../app/components/admin/homeComponents/settingsContent/nwc/nwcAccountCreated';
import AddPOSItemsPage from '../app/components/admin/homeComponents/settingsContent/posPath/items/addPOSItemsPage';
import EditStoreNamePage from '../app/components/admin/homeComponents/settingsContent/posPath/editStoreName';
import POSInstructionsPath from '../app/components/admin/homeComponents/settingsContent/posPath/posInstructionsPath';
import { CustomWebView } from '../app/functions/CustomElements';
import CustomHalfModal from '../app/functions/CustomElements/halfModal';
import InformationPopup from '../app/functions/CustomElements/informationPopup';
import ShowProfileQr from '../app/functions/CustomElements/showProfileQr';
import ProfilePrintPage from '../app/functions/CustomElements/profilePrintPage';
import ViewContibutors from '../app/components/admin/homeComponents/pools/viewContributors';
import PoolsStack from './PoolsStack';
import GiftsStack from './GiftsStack';
import SavingsStack from './SavingsStack';
import UnilateralExitStack from './UnilateralExitStack';
import {
  CreateAccountHome,
  DislaimerPage,
  GenerateKey,
  PinSetupPage,
  RestoreWallet,
  SkipCreateAccountPathMessage,
  WalletSetupFork,
} from '../app/screens/createAccount';
import {
  AdminHomeIndex,
  AppStorePageIndex,
  ConfirmTxPage,
  ReceivePaymentHome,
  SendPaymentHome,
  SettingsContentIndex,
  SettingsIndex,
  ViewAllTxPage,
  ManagedAccountActivityPage,
  SettingsHub,
} from '../app/screens/inAccount';
import SelectStablecoinParamsScreen from '../app/screens/inAccount/selectStablecoinParamsScreen';
import StablecoinSendScreen from '../app/components/admin/homeComponents/sendBitcoin/stablecoinSendScreen';
import AccumulationAddressDetail from '../app/components/admin/homeComponents/accumulationAddresses/AccumulationAddressDetail';
import AccumulationAddressesHome from '../app/components/admin/homeComponents/accumulationAddresses/AccumulationAddressesHome';
import AnalyticsStack from './analyticsStack';
import BTCMapScreen from '../app/screens/inAccount/btcMap';
import BitrefillShopModal from '../app/components/admin/homeComponents/store/bitrefillModal';
import SparkHodlInvoiceTest from '../app/screens/sparkHodlInvoiceTest';
import ConfirmDialog from '../app/functions/CustomElements/redesign/ConfirmDialog';
import ReceiveHomeRedesign from '../app/screens/inAccount/ReceiveHomeRedesign';
import ReceiveAddressPage from '../app/screens/inAccount/receiveAddressPage';
import PaymentAppSendScreen from '../app/components/admin/homeComponents/paymentApps/paymentAppSendScreen';
import PaymentAppStatusScreen from '../app/components/admin/homeComponents/paymentApps/paymentAppStatusScreen';
import PaymentAppBuyScreen from '../app/components/admin/homeComponents/paymentApps/paymentAppBuyScreen';
import ReceiveStablecoinNetworks from '../app/screens/inAccount/receiveStablecoinNetworks';
import SendList from '../app/screens/inAccount/sendList';
import MobileMoneyCountryScreen from '../app/components/admin/homeComponents/homeLightning/mobileMoneyCountryScreen';
import MobileMoneyPhoneScreen from '../app/components/admin/homeComponents/homeLightning/mobileMoneyPhoneScreen';
import SendAmountScreen from '../app/components/admin/homeComponents/sendBitcoin/sendAmountScreen';
import SendDescriptionScreen from '../app/components/admin/homeComponents/sendBitcoin/sendDescriptionScreen';
import SendReviewScreen from '../app/components/admin/homeComponents/sendBitcoin/sendReviewScreen';
import LNURLAuthConfirm from '../app/components/admin/homeComponents/sendBitcoin/lnurlAuthConfirm';
import BalancePage from '../app/components/admin/homeComponents/homeLightning/balancePage';
import TokensPage from '../app/components/admin/homeComponents/homeLightning/tokensPage';
import AllTokensPage from '../app/components/admin/homeComponents/homeLightning/allTokensPage';

const SLIDE_FROM_BOTTOM_SCREENS = [
  { name: 'CustomWebView', component: CustomWebView },
  { name: 'ProfilePrintPage', component: ProfilePrintPage },
  { name: 'SendBTC', component: SendPaymentHome },

  // {name: 'LiquidSettingsPage', component: LiquidSettingsPage},
  // Same screen as the right-slide route below, but presented as a sheet when
  // opened from the ReceiveBTC page. Everyone else uses the card presentation.
  {
    name: 'EditReceivePaymentInformation_slideTop',
    component: EditReceivePaymentInformation,
  },

  { name: 'CameraModal', component: CameraModal },
  { name: 'SwitchGenerativeAIModel', component: SwitchGenerativeAIModel },
  { name: 'ShowProfileQr', component: ShowProfileQr },
  { name: 'ViewContributor', component: ViewContibutors },
];
const SLIDE_FROM_RIGHT_SCREENS = [
  {
    name: 'CreateAccountHome',
    component: CreateAccountHome,
    options: { gestureEnabled: true },
  },
  { name: 'SettingsIndex', component: SettingsIndex },
  { name: 'SettingsHome', component: SettingsHub },
  // {name: 'HistoricalOnChainPayments', component: HistoricalOnChainPayments},
  { name: 'SettingsContentHome', component: SettingsContentIndex },
  {
    name: 'ConfirmPaymentScreen',
    component: SendPaymentScreen,
    options: { gestureEnabled: false },
  },
  {
    name: 'SendAmount',
    component: SendAmountScreen,
    options: { gestureEnabled: false },
  },
  {
    name: 'SendDescription',
    component: SendDescriptionScreen,
    options: { gestureEnabled: false },
  },
  {
    name: 'SendReview',
    component: SendReviewScreen,
    options: { gestureEnabled: false },
  },
  { name: 'LNURLAuthConfirm', component: LNURLAuthConfirm },
  { name: 'ExpandedContactsPage', component: ExpandedContactsPage },
  { name: 'ReceiveBTC', component: ReceivePaymentHome },
  // { name: 'MyContactProfilePage', component: MyContactProfilePage },
  { name: 'EditMyProfilePage', component: EditMyProfilePage },
  { name: 'EditProfileFieldPage', component: EditProfileFieldPage },
  { name: 'ExpandedAddContactsPage', component: ExpandedAddContactsPage },
  { name: 'SendAndRequestPage', component: SendAndRequestPage },
  { name: 'AddFriendsToSplit', component: AddFriendsToSplit },
  { name: 'CreateSplitBill', component: CreateSplitBill },
  { name: 'ViewAllGiftCards', component: ViewAllGiftCards },
  { name: 'ViewGiftCardCode', component: ViewGiftCardCodePage },
  { name: 'AppStorePageIndex', component: AppStorePageIndex },
  { name: 'POSInstructionsPath', component: POSInstructionsPath },
  // {name: 'ManualSwapPopup', component: ManualSwapPopup},
  { name: 'POSStack', component: POSStack },
  // {name: 'LspDescriptionPopup', component: LspDescriptionPopup},
  { name: 'WalletSetupFork', component: WalletSetupFork },
  { name: 'DisclaimerPage', component: DislaimerPage },
  { name: 'GenerateKey', component: GenerateKey },
  { name: 'PinSetup', component: PinSetupPage },
  {
    name: 'ChildClaimStack',
    component: ChildClaimStack,
    options: { gestureEnabled: false },
  },
  { name: 'RestoreWallet', component: RestoreWallet },
  // {name: 'EcashSettings', component: EcashSettings},
  { name: 'AddPOSItemsPage', component: AddPOSItemsPage },
  { name: 'EditStoreNamePage', component: EditStoreNamePage },
  { name: 'CreateCustodyAccount', component: CreateCustodyAccountPage },
  { name: 'SelectCreateAccountType', component: SelectCreateAccountType },
  { name: 'RestoreDerivedAccount', component: RestoreDerivedAccountPage },
  { name: 'ChildEnterName', component: ChildEnterName },
  { name: 'ChildSpendingLimit', component: ChildSpendingLimit },
  { name: 'ManagedAccountActivity', component: ManagedAccountActivityPage },
  {
    name: 'ChildPairingStack',
    component: ChildPairingStack,
    options: { gestureEnabled: false },
  },
  { name: 'EditAccountName', component: EditAccountName },
  { name: 'EditAccountPage', component: EditAccountPage },
  { name: 'RemoveAccountPage', component: RemoveAccountPage },
  { name: 'SeedPhraseWarning', component: SeedPhraseWarning },
  { name: 'EmojiAvatarSelector', component: EmojiAvatarSelector },
  { name: 'NosterWalletConnect', component: NosterWalletConnect },
  { name: 'NWCAccountPage', component: NWCAccountPage },
  { name: 'CreateNWCName', component: CreateNWCName },
  { name: 'CreateNWCPermissions', component: CreateNWCPermissions },
  { name: 'CreateNWCAmount', component: CreateNWCAmount },
  { name: 'NWCAccountCreated', component: NWCAccountCreated },
  { name: 'Nip5VerificationPage', component: Nip5VerificationPage },
  { name: 'SMSMessagingReceivedPage', component: SMSMessagingReceivedPage },
  { name: 'SMSMessagingSendPage', component: SMSMessagingSendPage },
  { name: 'SMSMessagingSendPhonePage', component: SMSMessagingSendPhonePage },
  {
    name: 'SMSMessagingSendDescriptionPage',
    component: SMSMessagingSendDescriptionPage,
  },
  {
    name: 'SMSMessagingReceiveCountryPage',
    component: SMSMessagingReceiveCountryPage,
  },
  { name: 'PoolsStack', component: PoolsStack },
  { name: 'GiftsStack', component: GiftsStack },
  { name: 'SavingsStack', component: SavingsStack },
  { name: 'UnilateralExitStack', component: UnilateralExitStack },
  {
    name: 'ConfirmSplitPayment',
    component: ConfirmSplitPayment,
    options: { gestureEnabled: false },
  },
  {
    name: 'SelectStablecoinParamsScreen',
    component: SelectStablecoinParamsScreen,
  },
  {
    name: 'StablecoinSendScreen',
    component: StablecoinSendScreen,
    options: { gestureEnabled: false },
  },
  {
    name: 'PaymentAppSendScreen',
    component: PaymentAppSendScreen,
    options: { gestureEnabled: false },
  },
  { name: 'PaymentAppStatusScreen', component: PaymentAppStatusScreen },
  { name: 'PaymentAppBuyScreen', component: PaymentAppBuyScreen },
  { name: 'AccumulationAddressesHome', component: AccumulationAddressesHome },
  { name: 'AccumulationAddressDetail', component: AccumulationAddressDetail },
  { name: 'SparkHodlInvoiceTest', component: SparkHodlInvoiceTest },
  { name: 'AnalyticsStack', component: AnalyticsStack },
  { name: 'ViewAllTxPage', component: ViewAllTxPage },
  { name: 'ReceiveHomeRedesign', component: ReceiveHomeRedesign },
  { name: 'ReceiveAddressPage', component: ReceiveAddressPage },
  { name: 'ReceiveStablecoinNetworks', component: ReceiveStablecoinNetworks },
  { name: 'SendList', component: SendList },
  { name: 'MobileMoneyCountryScreen', component: MobileMoneyCountryScreen },
  { name: 'MobileMoneyPhoneScreen', component: MobileMoneyPhoneScreen },
  { name: 'BalancePage', component: BalancePage },
  { name: 'TokensPage', component: TokensPage },
  { name: 'AllTokensPage', component: AllTokensPage },
  { name: 'BTCMapScreen', component: BTCMapScreen },
  // Card presentation for entry points other than ReceiveBTC (e.g. the Receive
  // modal on the homepage). ReceiveBTC opens the slide-top route above.
  {
    name: 'EditReceivePaymentInformation',
    component: EditReceivePaymentInformation,
  },
];

const FADE_SCREENS = [
  { name: 'CustomHalfModal', component: CustomHalfModal },
  { name: 'ConfirmActionPage', component: ConfirmActionPage },
  { name: 'ConfirmDialog', component: ConfirmDialog },
  { name: 'ConfirmLeaveChatGPT', component: ConfirmLeaveChatGPT },
  { name: 'ErrorScreen', component: ErrorScreen },
  // {name: 'ExplainBalanceScreen', component: ExplainBalanceScreen},
  // {name: 'RestoreProofsPopup', component: RestoreProofsPopup},
  // {name: 'MigrateProofsPopup', component: MigrateProofsPopup},
  { name: 'AddOrDeleteContactImage', component: AddOrDeleteContactImage },
  {
    name: 'SkipCreateAccountPathMessage',
    component: SkipCreateAccountPathMessage,
  },
  { name: 'InformationPopup', component: InformationPopup },

  {
    name: 'ConfirmTxPage',
    component: ConfirmTxPage,
    // Opaque card, not the group's transparent modal: ConfirmTxPage trims the
    // stack beneath itself, and on Android trimming under a translucent top
    // re-adds its fragment ("Fragment already added" in ScreenStack).
    options: {
      animation: 'fade',
      animationDuration: 200,
      presentation: 'card',
      gestureEnabled: false,
    },
  },
  {
    name: 'HomeAdmin',
    component: AdminHomeIndex,
    options: { gestureEnabled: false, animationDuration: 250 },
  },
  // {
  //   name: 'ViewCustodyKey',
  //   component: ViewCustodyKey,
  // },
  { name: 'ConfirmSMSReceivePage', component: ConfirmSMSReceivePage },
];
const BITREFILL_SCREEN = {
  name: 'BitrefillShopModal',
  component: BitrefillShopModal,
};
// Web: Bitrefill is a normal page (like online listings / SMS), not a modal.
const MODAL_CARD_SCREENS = Platform.OS === 'web' ? [] : [BITREFILL_SCREEN];
if (Platform.OS === 'web') SLIDE_FROM_RIGHT_SCREENS.push(BITREFILL_SCREEN);

// Dev-only primitives gallery (audit/IMPLEMENTATION_PLAN.md §10 T9).
if (__DEV__) {
  const PrimitivesGallery =
    require('../app/screens/dev/primitivesGallery').default;
  SLIDE_FROM_RIGHT_SCREENS.push({
    name: 'PrimitivesGallery',
    component: PrimitivesGallery,
  });
  // Open it from the dev menu (Cmd+D in the simulator; no dev menu on web).
  require('react-native').DevSettings?.addMenuItem('Primitives gallery', () =>
    require('./navigationService').navigationRef.navigate('PrimitivesGallery'),
  );
  SLIDE_FROM_RIGHT_SCREENS.push({
    name: 'BalanceStatesGallery',
    component: require('../app/screens/dev/balanceStatesGallery').default,
  });
  require('react-native').DevSettings?.addMenuItem('Balance states', () =>
    require('./navigationService').navigationRef.navigate(
      'BalanceStatesGallery',
    ),
  );
}

export {
  SLIDE_FROM_BOTTOM_SCREENS,
  SLIDE_FROM_RIGHT_SCREENS,
  FADE_SCREENS,
  MODAL_CARD_SCREENS,
};
