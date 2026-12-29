/**
 * Sample React Native App
 * https://github.com/facebook/react-native
 *
 * @format
 */

import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import {
  createNativeStackNavigator,
  NativeStackNavigationOptions,
} from '@react-navigation/native-stack';
import {
  useReducedMotion,
  screenAnimation,
  fadeMs,
  DIM_ROUTES,
} from './app/constants/motion';
import Animated from 'react-native-reanimated';
import React, {
  JSX,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { registerRootComponent } from 'expo';
import {
  getLocalStorageItem,
  setLocalStorageItem,
  removeLocalStorageItem,
} from './app/functions';

import {
  AdminLogin,
  ConnectingToNodeLoadingScreen,
} from './app/screens/inAccount';

import { GlobalContextProvider } from './context-store/context';

import {
  DeviceEventEmitter,
  Linking,
  Platform,
  NativeModules,
} from 'react-native';
import {
  SCANNER_BACKGROUND,
  SCANNER_EVENT,
} from './app/functions/CustomElements/camera/scannerView';
import { useGlobalInsets } from './context-store/insetsProvider';
import { ANDROIDSAFEAREA } from './app/constants/styles';

import SplashScreen from './app/screens/splashScreen';
import sha256Hash from './app/functions/hash';
import {
  isEncryptedMnemonicFormat,
  isPasskeyMnemonicFormat,
  readLoginState,
} from './app/functions/handleMnemonic';
import StorageError from './app/components/admin/loginComponents/storageError';
import { GlobalContactsList } from './context-store/globalContacts';

import { CreateAccountHome } from './app/screens/createAccount';
import LegacyWebMigration from './app/screens/createAccount/legacyWebMigration';
import { LEGACY_WALLET_KEY } from './app/functions/legacyWebMigration';
import TabInUse from './app/screens/tabInUse';
import WebUpdate from './app/screens/webUpdate';
import {
  checkForWebUpdate,
  getPendingWebUpdate,
} from './app/functions/pwaRelease';
import { acquireWebDatabaseOwnership } from './app/functions/webDatabaseOwnership';
import { isNWCAuthRequestURL } from './app/functions/nwc/walletAuth';
import { GlobalAppDataProvider } from './context-store/appData';
import { PushNotificationProvider } from './context-store/notificationManager';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import GetThemeColors from './app/hooks/themeColors';
import useSettlePoolContributions from './app/hooks/useSettlePoolContributions';
import {
  BLITZ_PAYMENT_DEEP_LINK_SCHEMES,
  CONTACT_UNIVERSAL_LINK_REGEX,
  GIFT_DEEPLINK_REGEX,
  POOL_DEEPLINK_REGEX,
  PAYLINK_DEEPLINK_REGEX,
  LOGIN_SECUITY_MODE_KEY,
} from './app/constants';
import { LiquidEventProvider } from './context-store/liquidEventContext';
import {
  GlobalThemeProvider,
  useGlobalThemeContext,
} from './context-store/theme';
import { GLobalNodeContextProider } from './context-store/nodeContext';
import { AppStatusProvider, useAppStatus } from './context-store/appStatus';
import { KeysContextProvider, useKeysContext } from './context-store/keys';
import {
  FADE_SCREENS,
  // FADE_TRANSPARENT_MODAL_SCREENS,
  MODAL_CARD_SCREENS,
  SLIDE_FROM_BOTTOM_SCREENS,
  SLIDE_FROM_RIGHT_SCREENS,
} from './navigation/screens';
import getDeepLinkUser from './app/components/admin/homeComponents/contacts/internalComponents/getDeepLinkUser';
import { navigationRef } from './navigation/navigationService';
import { ImageCacheProvider } from './context-store/imageCache';
import {
  runPinAndMnemoicMigration,
  runSecureStoreMigrationV2,
} from './app/functions/secureStore';
import { readLocalStorageItem } from './app/functions/localStorage';
import { resolveUserLanguage } from './i18n';
import i18next from 'i18next';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import HandleLNURLPayments from './context-store/lnurl';
import { SparkWalletProvider } from './context-store/sparkContext';
import { ActivitySeenProvider } from './context-store/activitySeen';
import * as ExpoSplashScreen from 'expo-splash-screen';
import * as NavigationBar from 'expo-navigation-bar';
import { setStatusBarStyle } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { InsetsProvider } from './context-store/insetsProvider';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from './context-store/toastManager';
import { ToastContainer } from './context-store/toastContainer';
import ShareTouchBlocker from './app/functions/CustomElements/shareTouchBlocker';
import { RootstockSwapProvider } from './context-store/rootstockSwapContext';
import { GlobalServerTimeProvider } from './context-store/serverTime';
import { AuthStatusProvider } from './context-store/authContext';
import { ActiveCustodyAccountProvider } from './context-store/activeAccount';
import { UserBalanceProvider } from './context-store/userBalanceContext';
import { FlashnetProvider } from './context-store/flashnetContext';
import { AnalyticsNumbersProvider } from './context-store/analyticsContext';
import { BTCMapProvider } from './context-store/btcMapContext';
import { SpendAndReplaceProvider } from './context-store/spendAndReplaceContext';
import {
  crashlyticsLogReport,
  crashlyticsRecordErrorReport,
} from './app/functions/crashlyticsLogs';
const DeepLinkIntentModule = NativeModules.DeepLinkIntentModule;
// Last URL handled via getInitialURL in this JS context. Belt-and-braces only:
// getInitialURL runs once per JS context, and this resets on a JS reload, so
// historical-intent suppression is owned by the native side
// (MainActivity.launchIntentIsHistorical). Deliberately not persisted: a stored
// value would swallow genuine re-taps of reusable links (lnurlp, bitcoin address).
let lastInitialUrl: string | null = null;
// Pending deep links older than this are discarded instead of replayed.
const PENDING_DEEP_LINK_MAX_AGE_MS = 10 * 60 * 1000;
// Foreground time initWallet gets before the retry screen replaces the splash.
const INIT_TIMEOUT_MS = 20000;
const WEB_DEV_URL_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?([?#].*)?$/i;
const Stack = createNativeStackNavigator();
// will unhide splashscreen when showing dynamic loading in splashscreen component
ExpoSplashScreen.preventAutoHideAsync()
  .then(result =>
    console.log(`SplashScreen.preventAutoHideAsync() succeeded: ${result}`),
  )
  .catch(console.warn);

function App(): JSX.Element {
  return (
    <GestureHandlerRootView>
      <SafeAreaProvider>
        <InsetsProvider>
          <KeyboardProvider>
            <ToastProvider>
              <GlobalThemeProvider>
                <AppStatusProvider>
                  <AuthStatusProvider>
                    <KeysContextProvider>
                      <BTCMapProvider>
                        <GlobalContactsList>
                          <GlobalContextProvider>
                            <ActiveCustodyAccountProvider>
                              <SparkWalletProvider>
                                <ActivitySeenProvider>
                                  <GLobalNodeContextProider>
                                    <GlobalAppDataProvider>
                                      <PushNotificationProvider>
                                        <LiquidEventProvider>
                                          <RootstockSwapProvider>
                                            <ImageCacheProvider>
                                              <GlobalServerTimeProvider>
                                                <FlashnetProvider>
                                                  <UserBalanceProvider>
                                                    <AnalyticsNumbersProvider>
                                                      <SpendAndReplaceProvider>
                                                        {/* <Suspense
                    fallback={<FullLoadingScreen text={'Loading Page'} />}> */}
                                                        <ResetStack />
                                                      </SpendAndReplaceProvider>
                                                    </AnalyticsNumbersProvider>
                                                  </UserBalanceProvider>
                                                </FlashnetProvider>
                                                {/* </Suspense> */}
                                              </GlobalServerTimeProvider>
                                            </ImageCacheProvider>
                                          </RootstockSwapProvider>
                                        </LiquidEventProvider>
                                      </PushNotificationProvider>
                                    </GlobalAppDataProvider>
                                  </GLobalNodeContextProider>
                                </ActivitySeenProvider>
                              </SparkWalletProvider>
                            </ActiveCustodyAccountProvider>
                          </GlobalContextProvider>
                        </GlobalContactsList>
                      </BTCMapProvider>
                    </KeysContextProvider>
                  </AuthStatusProvider>
                </AppStatusProvider>
              </GlobalThemeProvider>
            </ToastProvider>
          </KeyboardProvider>
        </InsetsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

// Android 3-button nav sits over our content (edge-to-edge); give it a
// translucent strip of the page colour so the buttons stay legible, like
// system apps. Gesture nav (thin inset) keeps the fully transparent look.
// The strip matches whatever touches it: a surface panel or sheet, or the
// scanner's dark ground. Popups get none so their dim reaches the screen edge.
// ponytail: inset size stands in for nav mode; 3-button = 48dp, gesture ≈ 24dp.
const THREE_BUTTON_MIN_INSET = 32;
const SURFACE_ROUTES = ['CustomHalfModal', 'SendList', 'ReceiveHomeRedesign'];
// How long react-native-screens' Android transitions take, so the strip changes
// in step with the screen. animationDuration options only apply on iOS.
const SLIDE_MS = 400; // config_mediumAnimTime
const SHEET_MS = 200; // CustomHalfModal's own slide
const transitionMs = (name: string) => {
  if (name === 'CustomHalfModal') return SHEET_MS;
  const fades =
    ['Home', 'TabInUse', 'ConnectingToNodeLoadingScreen'].includes(name) ||
    FADE_SCREENS.some(screen => screen.name === name);
  return fades ? fadeMs : SLIDE_MS;
};
function NavBarScrim({
  backgroundColor,
  surfaceColor,
  isDarkTheme,
}: {
  backgroundColor: string;
  surfaceColor: string;
  isDarkTheme: boolean;
}): JSX.Element | null {
  const { bottomPadding } = useGlobalInsets();
  const reduced = useReducedMotion();
  const [scannerKey, setScannerKey] = useState<string | null>(null);
  // Root stack, the focused (possibly nested) route, and the screen whose
  // transition the strip keeps pace with.
  const [nav, setNav] = useState<{
    routes: { key: string; name: string }[];
    top?: { key: string; name: string };
    routeName: string;
    animName: string;
  }>({ routes: [], routeName: '', animName: '' });
  // A strip that is fading out keeps its colour.
  const lastColorRef = useRef(backgroundColor);
  useEffect(
    () =>
      navigationRef.addListener('state', () => {
        const root = navigationRef.getRootState();
        const routes = root?.routes ?? [];
        const top = root?.routes[root.index];
        const routeName = navigationRef.getCurrentRoute()?.name ?? '';
        setNav(prev => {
          // Going back animates the screen that left, going forward the new one.
          const previous = prev.top;
          let animName = prev.animName;
          if (top && top.key !== previous?.key) {
            const wentBack =
              previous && !routes.some(route => route.key === previous.key);
            animName = wentBack ? previous.name : top.name;
          }
          return { routes, top, routeName, animName };
        });
      }),
    [],
  );
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(SCANNER_EVENT, setScannerKey);
    return () => sub.remove();
  }, []);
  const { routes, top, routeName, animName } = nav;
  // The page itself, looking through any popups on top of it.
  const pageKey = [...routes]
    .reverse()
    .find(route => !DIM_ROUTES.includes(route.name))?.key;
  const isScanning = !!scannerKey && scannerKey === pageKey;
  // White buttons over the dark scanner, including while a popup dims it.
  useEffect(() => {
    NavigationBar.NavigationBar.setStyle(
      isScanning || isDarkTheme ? 'light' : 'dark',
    );
  }, [isScanning, isDarkTheme]);
  const navInset = bottomPadding - ANDROIDSAFEAREA;
  if (navInset < THREE_BUTTON_MIN_INSET) return null;
  // Tab pages: the tab bar's BottomFade is already solid page colour down to
  // the screen edge; a scrim on top would only clip the bar's shadow.
  const hidden = top?.name === 'HomeAdmin' || DIM_ROUTES.includes(routeName);
  if (!hidden) {
    lastColorRef.current = isScanning
      ? SCANNER_BACKGROUND
      : SURFACE_ROUTES.includes(routeName)
      ? surfaceColor
      : backgroundColor;
  }
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: navInset,
        backgroundColor: lastColorRef.current,
        opacity: hidden ? 0 : 0.9,
        transitionProperty: ['backgroundColor', 'opacity'],
        transitionDuration: reduced ? fadeMs : transitionMs(animName),
      }}
    />
  );
}

function ResetStack(): JSX.Element | null {
  const [initSettings, setInitSettings] = useState<{
    isLoggedIn: boolean | null;
    hasSecurityEnabled: boolean | null;
    needsLegacyMigration: boolean;
    isTabInUse: boolean;
    isUpdateRequired: boolean;
    // 'slow': a read has not answered yet, rather than failed.
    isStorageUnreadable?: boolean | 'slow';
    isLoaded: boolean | null;
  }>({
    isLoggedIn: null,
    hasSecurityEnabled: null,
    needsLegacyMigration: false,
    isTabInUse: false,
    isUpdateRequired: false,
    isLoaded: null,
  });
  const [securitySettings, setSecuritySettings] = useState<any>(null);
  const [linkTrigger, setLinkTrigger] = useState(0);
  const { theme, darkModeType } = useGlobalThemeContext();
  const { didGetToHomepage, appState } = useAppStatus();
  useSettlePoolContributions();
  const { publicKey, accountMnemoinc, setAccountMnemonic } = useKeysContext();
  const accountMnemoincRef = useRef(accountMnemoinc);
  accountMnemoincRef.current = accountMnemoinc;
  const didInitializeSettings = useRef(false);
  const [initAttempt, setInitAttempt] = useState(0);
  const lastBarKeyRef = useRef<string | null>(null);
  const { backgroundColor, backgroundOffset } = GetThemeColors();

  const handleDeepLink = useCallback(
    async (event: { url: string }, isInitialLoad = false) => {
      console.log(event, 'deeplink event');
      const { url } = event;
      // Web: Linking.getInitialURL() returns window.location.href on every load
      // (http://localhost:8081/ on Expo/Metro). Not a payment link — ignore.
      // Platform-gated so iOS/Android behavior is unchanged.
      if (Platform.OS === 'web' && WEB_DEV_URL_REGEX.test(url)) {
        console.log('[deeplink] ignoring web dev server url:', url);
        return;
      }
      try {
        if (isInitialLoad) {
          // Suppress Android relaunches from Recents, which redeliver the
          // original VIEW intent. A genuine re-tap of the same (possibly
          // reusable — lnurlp, bitcoin address) link launches without the
          // history flag, so it still goes through. Read before clearIntent.
          let launchedFromHistory = false;
          if (
            Platform.OS === 'android' &&
            DeepLinkIntentModule?.isLaunchedFromHistory
          ) {
            launchedFromHistory =
              await DeepLinkIntentModule.isLaunchedFromHistory();
          }

          if (Platform.OS === 'android' && DeepLinkIntentModule?.clearIntent) {
            DeepLinkIntentModule.clearIntent();
          }

          // In-memory guard against duplicate delivery of the launch URL
          // within this JS context (clearIntent covers Android natively).
          if (launchedFromHistory || lastInitialUrl === url) {
            console.log('Deep link already handled:', url);
            return;
          }
          lastInitialUrl = url;
        }

        console.log(
          `[deeplink] handleDeepLink entry url=${url} isInitialLoad=${isInitialLoad}`,
        );
        console.log('Deep link URL:', url);
        const linkData = {
          url: event.url,
          timestamp: Date.now(),
        };

        await setLocalStorageItem(
          'pendingDeepLinkData',
          JSON.stringify(linkData),
        );
        setLinkTrigger(t => t + 1);
        console.log(
          `[deeplink] stored pendingDeepLinkData + bumped trigger url=${url}`,
        );
      } catch (error) {
        console.error('Error handling deep link:', error);
      }
    },
    [],
  );

  const getInitialURL = useCallback(async () => {
    const url = await Promise.race([
      Linking.getInitialURL(),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 5000)),
    ]);
    if (!url) return;
    // Belt-and-braces: same web dev-origin check as handleDeepLink, so we
    // never store localhost as pendingDeepLinkData in the first place.
    if (Platform.OS === 'web' && WEB_DEV_URL_REGEX.test(url)) {
      console.log(
        '[deeplink] ignoring web dev server url at getInitialURL:',
        url,
      );
      return;
    }
    handleDeepLink({ url }, true);
    console.log('Initial deep link stored:', url);
  }, [handleDeepLink]);

  const setNavigationBar = useCallback(async () => {
    if (appState === 'active') {
      // Bar colors survive backgrounding, so only re-apply on a real change.
      // On Android each status/nav bar color set is a synchronous Binder call
      // (Activity.setTaskDescription) on the main thread; re-sending it on
      // every foreground ANR'd slow devices (itel A6610L, Android 14).
      const barKey = `${backgroundColor}|${theme}`;
      if (lastBarKeyRef.current === barKey) return;
      try {
        if (Platform.OS === 'android') {
          // Edge-to-edge (SDK 55+): bar background colors can no longer be
          // set; the bars are transparent and SystemUI's root color below
          // shows through. Only icon contrast is set here. Natively setStyle
          // names the icon colour like StatusBar ('dark' = dark icons), despite
          // its d.ts wording; 'auto' resolves to 'dark' on a light scheme.
          NavigationBar.NavigationBar.setStyle(theme ? 'light' : 'dark');
          setStatusBarStyle(theme ? 'light' : 'dark', false);
        }
        if (Platform.OS === 'web') {
          (globalThis as any).document
            .querySelector('meta[name="theme-color"]')
            ?.setAttribute('content', backgroundColor);
        }
        await SystemUI.setBackgroundColorAsync(backgroundColor);
        lastBarKeyRef.current = barKey;
      } catch (error) {
        console.warn('Failed to set navigation bar:', error);
      }
    }
  }, [backgroundColor, theme, appState]);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    debounceTimer = setTimeout(async () => {
      if (cancelled) return;

      if (!navigationRef.current) return;
      if (appState !== 'active') return;
      if (!didGetToHomepage || !publicKey) return;
      if (Platform.OS === 'web') return;

      const stored = await getLocalStorageItem('pendingDeepLinkData');
      if (cancelled || !stored) return;

      let parsed: { url?: string; timestamp?: number } | null = null;
      try {
        parsed = JSON.parse(stored);
      } catch {
        // Corrupt value would otherwise throw on every run — drop it.
        await removeLocalStorageItem('pendingDeepLinkData');
        return;
      }
      const { url, timestamp } = parsed || {};
      if (!url) return;

      // Web: discard localhost dev origin if it was stored before the
      // handleDeepLink/getInitialURL guards existed. Web-only.
      // @ts-expect-error unreachable: web already returned above
      if (Platform.OS === 'web' && WEB_DEV_URL_REGEX.test(url)) {
        console.log(`[deeplink] discarding web dev pending link url=${url}`);
        await removeLocalStorageItem('pendingDeepLinkData');
        return;
      }

      // Discard stale links (e.g. tapped while locked and abandoned) instead
      // of replaying a long-expired invoice after a much later unlock.
      if (!timestamp || Date.now() - timestamp > PENDING_DEEP_LINK_MAX_AGE_MS) {
        console.log(`[deeplink] discarding stale pending link url=${url}`);
        await removeLocalStorageItem('pendingDeepLinkData');
        return;
      }

      try {
        // Convert URL to lowercase for case-insensitive checks
        const lowerUrl = url.toLowerCase();
        const contactSchemePrefix = 'blitz-wallet:';

        console.log(
          'Processing link:',
          url,
          'at timestamp:',
          timestamp,
          'conditions:',
          {
            didGetToHomepage,
            hasNavigationRef: !!navigationRef.current,
            hasPublicKey: !!publicKey,
          },
        );
        const rootState = navigationRef?.getRootState() ?? { routes: [] };
        const blockSoftReset =
          (rootState.routes[0]?.name === 'Home' &&
            rootState.routes.length === 1) ||
          rootState.routes[0]?.name === 'Splash' ||
          rootState.routes[0]?.name === 'SplashReload';

        console.log(
          `[deeplink] processing gate url=${url} didGetToHomepage=${didGetToHomepage} hasPublicKey=${!!publicKey} appState=${appState} navReady=${!!navigationRef.current} blockSoftReset=${blockSoftReset}`,
        );

        if (blockSoftReset) {
          console.log(
            `[deeplink] early-return blockSoftReset, keeping stored link url=${url}`,
          );
        }

        if (!blockSoftReset) {
          let isContactLink = false;

          if (isNWCAuthRequestURL(url)) {
            navigationRef.current.reset({
              index: 0,
              routes: [
                {
                  name: 'HomeAdmin',
                  params: { screen: 'Home' },
                },
                {
                  name: 'CustomHalfModal',
                  params: { wantedContent: 'nwcAuthApproval', url },
                },
              ],
            });
          } else if (PAYLINK_DEEPLINK_REGEX.test(url)) {
            const match = url.match(/paylink\/([A-Za-z0-9]{9})/i);
            if (match) {
              navigationRef.current.reset({
                index: 0,
                routes: [
                  {
                    name: 'HomeAdmin',
                    params: { screen: 'Home' },
                  },
                  {
                    name: 'ConfirmPaymentScreen',
                    params: {
                      btcAdress: `paylink://${match[1]}`,
                      fromPage: 'paylink',
                      deeplinkOrigin: true,
                    },
                  },
                ],
              });
            }
          } else if (POOL_DEEPLINK_REGEX.test(url)) {
            const poolIdMatch = url.match(/pools\/([0-9a-f-]{36})/i);
            if (poolIdMatch) {
              navigationRef.current.reset({
                index: 0,
                routes: [
                  {
                    name: 'HomeAdmin',
                    params: { screen: 'Home' },
                  },
                  {
                    name: 'PoolsStack',
                    params: {
                      screen: 'PoolDetailScreen',
                      params: { poolId: poolIdMatch[1] },
                    },
                  },
                ],
              });
            }
          } else if (GIFT_DEEPLINK_REGEX.test(url)) {
            navigationRef.current.reset({
              index: 0,
              routes: [
                {
                  name: 'HomeAdmin',
                  params: { screen: 'Home' },
                },
                {
                  name: 'CustomHalfModal',
                  params: {
                    wantedContent: 'ClaimGiftScreen',
                    url,
                    sliderHight: 0.6,
                    claimType: 'claim',
                  },
                },
              ],
            });
          } else {
            if (CONTACT_UNIVERSAL_LINK_REGEX.test(url)) {
              isContactLink = true;
            }

            if (lowerUrl.startsWith(contactSchemePrefix)) {
              // If the URL starts with the contact scheme, check if it contains a wrapped payment scheme.
              const contentAfterScheme = lowerUrl.substring(
                contactSchemePrefix.length,
              );

              const isWrappedPaymentLink = BLITZ_PAYMENT_DEEP_LINK_SCHEMES.some(
                scheme =>
                  // Check if the content starts with "scheme:" (e.g., "lightning:")
                  contentAfterScheme.startsWith(scheme + ':'),
              );

              isContactLink = !isWrappedPaymentLink;
            }

            if (isContactLink) {
              // Logic for handling contact deep links
              const deepLinkContact = await getDeepLinkUser({
                deepLinkContent: url,
                userProfile: { uuid: publicKey },
              });
              // A newer run may have started during the network await; let it
              // own the (still stored) link instead of double-processing.
              if (cancelled) return;

              if (deepLinkContact.didWork) {
                // Land on ExpandedAddContactsPage with the underlying tab set
                // to Contacts, so back returns to the contacts page not Home.
                navigationRef.current.reset({
                  index: 0,
                  routes: [
                    {
                      name: 'HomeAdmin',
                      params: { screen: 'ContactsPageInit' },
                    },
                    {
                      name: 'ExpandedAddContactsPage',
                      params: { newContact: deepLinkContact.data },
                    },
                  ],
                });
              } else {
                navigationRef.current.navigate('ErrorScreen', {
                  errorMessage: deepLinkContact.reason,
                  useTranslationString: true,
                });
              }
            } else {
              // Regex to strip 'blitz-wallet:' OR 'blitz:' prefix if it exists.
              // This ensures only the core payment URI is passed to the ConfirmPaymentScreen.
              const paymentUrl = url.replace(/^(blitz-wallet|blitz):/i, '');
              // reset (not navigate) so any open transparent modal
              // (e.g. CustomHalfModal) is torn down instead of staying
              // presented above the pushed card. Mirrors the paylink branch.
              console.log(paymentUrl, 'payments url');
              navigationRef.current.reset({
                index: 0,
                routes: [
                  {
                    name: 'HomeAdmin',
                    params: { screen: 'Home' },
                  },
                  {
                    name: 'ConfirmPaymentScreen',
                    params: {
                      btcAdress: paymentUrl,
                      deeplinkOrigin: true,
                    },
                  },
                ],
              });
            }
          }

          // Consume the pending link after successful processing
          await removeLocalStorageItem('pendingDeepLinkData');
          console.log(`[deeplink] consumed pendingDeepLinkData url=${url}`);
        }
      } catch (err) {
        // A cancelled run must not navigate or consume the link a newer run
        // may be about to own (e.g. getDeepLinkUser rejecting after cleanup).
        if (cancelled) return;
        console.error('Error processing deep link:', err);
        navigationRef.current.navigate('ErrorScreen', {
          errorMessage: 'errormessages.processingDeepLinkError',
          useTranslationString: true,
        });

        // Consume the pending link even if there was an error
        await removeLocalStorageItem('pendingDeepLinkData');
        console.log(
          `[deeplink] consumed pendingDeepLinkData after error url=${url}`,
        );
      }
    }, 700);

    return () => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [linkTrigger, appState, didGetToHomepage, publicKey]);

  // Web: offer an optional PWA update once per launch, on top of home.
  const didOfferWebUpdate = useRef(false);
  useEffect(() => {
    if (!didGetToHomepage || didOfferWebUpdate.current) return;
    const update = getPendingWebUpdate();
    if (!update || update.mandatory || !navigationRef.isReady()) return;
    didOfferWebUpdate.current = true;
    navigationRef.navigate('WebUpdate');
  }, [didGetToHomepage]);

  useEffect(() => {
    const subscription = Linking.addEventListener('url', handleDeepLink);

    return () => {
      subscription.remove();
    };
  }, [handleDeepLink]);

  useEffect(() => {
    let cancelled = false;
    // Screens shown before the normal init path still need the language. Must
    // not throw: they have to appear even when the language cannot be read.
    const applyUserLanguage = async () => {
      try {
        const language = await resolveUserLanguage();
        if (i18next.resolvedLanguage !== language) {
          await i18next.changeLanguage(language);
        }
      } catch {}
    };
    async function initWallet(skipURL = false) {
      crashlyticsLogReport('initWallet: start');
      // Web: claim the wallet for this tab before any storage read, migration
      // or routing, so two tabs never write seed storage at once. The newest
      // tab takes over; a tab that loses lands on TabInUse and does nothing.
      if (Platform.OS === 'web') {
        try {
          await acquireWebDatabaseOwnership();
        } catch {
          if (cancelled) return;
          await applyUserLanguage();
          setInitSettings(prev =>
            prev.isTabInUse && prev.isLoaded
              ? prev
              : {
                  ...prev,
                  isTabInUse: true,
                  isStorageUnreadable: false,
                  isLoaded: true,
                },
          );
          return;
        }
        // Mandatory PWA updates block the wallet; optional ones are offered
        // once home is reached. Offline checks resolve null and never block.
        const update = await checkForWebUpdate();
        if (cancelled) return;
        if (update?.mandatory) {
          await applyUserLanguage();
          setInitSettings(prev => ({
            ...prev,
            isUpdateRequired: true,
            isStorageUnreadable: false,
            isLoaded: true,
          }));
          return;
        }
      }
      const didMigratePins = await runPinAndMnemoicMigration();
      const didMigrateStore = await runSecureStoreMigrationV2();
      crashlyticsLogReport('initWallet: secure store migrations done');
      // Every read below rejects on failure, which shows the retry screen.
      const [_initialURL, loginState, resolvedLanguage, legacyWalletKey] =
        await Promise.all([
          skipURL ? Promise.resolve() : getInitialURL(),
          readLoginState(),
          // Language resolution runs alongside the other reads so it adds no
          // serial cold-start time.
          resolveUserLanguage(),
          // Seed left behind by the legacy blitz-web-app, in this origin's
          // localStorage. Native never wrote this key.
          Platform.OS === 'web'
            ? readLocalStorageItem(LEGACY_WALLET_KEY)
            : Promise.resolve(null),
        ]);
      const {
        mnemonic,
        hasWallet,
        settings: parsedSettings,
        storedSettings,
        isMethodUncertain,
      } = loginState;

      // A legacy copy that did not finish can leave the wallet or its PIN only
      // in the old entries: that must not look like a new install.
      if (!hasWallet && !(didMigratePins && didMigrateStore))
        throw new Error('Legacy wallet migration incomplete');

      crashlyticsLogReport('initWallet: read secure store + local settings');

      // An uncertain correction is only a guess, so it stays unsaved.
      if (parsedSettings !== storedSettings && !isMethodUncertain)
        await setLocalStorageItem(
          LOGIN_SECUITY_MODE_KEY,
          JSON.stringify(parsedSettings),
        );

      if (cancelled) return;

      // No startup re-encryption happens here (unlike the copy-only V1/V2
      // migrations above): the encryption key material is unavailable before
      // authentication — the PIN is never stored and the biometric key is
      // keychain-gated — so v3 migration runs inside the login decrypt paths
      // (`decryptMnemonicWithPin` / `decryptMnemonicWithBiometrics`). The v3
      // envelope is self-describing, so no flag is needed.
      const isNoSecurityLogin = mnemonic && !parsedSettings.isSecurityEnabled;
      if (isNoSecurityLogin) {
        // R4 guard: only inject a plaintext seed. A legacy crash artifact that
        // left ciphertext under encryptedMnemonic while security is disabled
        // must not be injected as the wallet identity (garbage identity, no
        // recovery UI).
        if (!isEncryptedMnemonicFormat(mnemonic)) {
          setAccountMnemonic(mnemonic);
        }
      }

      // For the no-security path the loading screen renders directly as Home, so
      // thread the intended seed's hash through its initialParams (kept out of the
      // persisted security-settings object) to gate its identity derivation.
      const nextSecuritySettings = isNoSecurityLogin
        ? {
            ...parsedSettings,
            expectedMnemonicHash: sha256Hash(mnemonic),
          }
        : {
            ...parsedSettings,
            usesPasskey: isPasskeyMnemonicFormat(mnemonic),
          };
      setSecuritySettings((prev: any) =>
        JSON.stringify(prev) === JSON.stringify(nextSecuritySettings)
          ? prev
          : nextSecuritySettings,
      );

      // Close the cold-start translation flash: hold the render gate below
      // until the lazily loaded translation for the resolved language is
      // ready, so first paint never shows English before swapping. Rejections
      // still open the gate via onInitFailure.
      // changeLanguage emits languageChanged unconditionally, and every
      // useTranslation subscriber gets a new `t` identity from it — a no-op
      // call on a foreground rerenders the whole app. Compare resolvedLanguage
      // (not i18n.language) so a failed lazy load still retries.
      if (i18next.resolvedLanguage !== resolvedLanguage) {
        await i18next
          .changeLanguage(resolvedLanguage)
          .catch(err => console.log('language change error', err));
      }

      setInitSettings(prev => {
        const isLoggedIn = hasWallet;
        const hasSecurityEnabled = parsedSettings.isSecurityEnabled;
        // Only offer the migration to a browser with no wallet of its own — a
        // user who already onboarded here keeps the wallet they onboarded with.
        const needsLegacyMigration = !!legacyWalletKey && !isLoggedIn;
        if (
          prev.isLoggedIn === isLoggedIn &&
          prev.hasSecurityEnabled === hasSecurityEnabled &&
          prev.needsLegacyMigration === needsLegacyMigration &&
          prev.isLoaded &&
          !prev.isStorageUnreadable
        )
          return prev;
        return {
          ...prev,
          isLoggedIn,
          hasSecurityEnabled,
          needsLegacyMigration,
          isStorageUnreadable: false,
          // Settings are now resolved — unblock the render gate below. Until this
          // is true the navigator stays unmounted so Home never mounts with the
          // wrong (still-loading) component. This is the login race-condition fix.
          isLoaded: true,
        };
      });
    }

    if (appState === 'background') return;

    // iOS reports 'inactive' for system-modal interruptions (Face ID prompt,
    // Control Center, app-switcher peek) and on the way into background. The
    // re-run only exists to re-inject the seed after an auth reset, which
    // happens on the 'active' transition. First run stays unconditional so a
    // non-'active' cold start can never strand the native splash.
    if (didInitializeSettings.current && appState !== 'active') return;

    // initWallet is the ONLY thing that sets isLoaded, and the render gate below
    // returns null until it does. Because preventAutoHideAsync() runs at module
    // scope, a rejection here would leave the native splash up forever. Open the
    // gate on the retry screen, never on onboarding: an unread wallet is not a
    // missing one, and onboarding overwrites it. A wallet already loaded keeps
    // its screens, unless it has no lock and auto-lock cleared its seed: only
    // this read puts that back, and the loading screen would wait for nothing.
    const onInitFailure = async (err: unknown) => {
      console.log('initWallet error', err);
      if (cancelled) return;
      await applyUserLanguage();
      if (cancelled) return;
      setInitSettings(prev => {
        const isSeedMissing =
          prev.isLoggedIn &&
          !prev.hasSecurityEnabled &&
          !accountMnemoincRef.current;
        return prev.isLoaded && !prev.isStorageUnreadable && !isSeedMissing
          ? prev
          : { ...prev, isStorageUnreadable: true, isLoaded: true };
      });
    };

    const skipURL = didInitializeSettings.current;
    didInitializeSettings.current = true;
    initWallet(skipURL).catch(onInitFailure);
    return () => {
      cancelled = true;
    };
  }, [appState, initAttempt]);

  // onInitFailure only sees rejections. A native read can also never answer,
  // which would hold the splash forever. The run is not cancelled: if it lands
  // later it replaces the retry screen by itself.
  useEffect(() => {
    if (initSettings.isLoaded || appState !== 'active') return;
    const timer = setTimeout(() => {
      crashlyticsRecordErrorReport('initWallet did not finish within 20s');
      setInitSettings(prev =>
        prev.isLoaded
          ? prev
          : { ...prev, isStorageUnreadable: 'slow', isLoaded: true },
      );
    }, INIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [initSettings.isLoaded, appState]);

  const navigationTheme = useMemo(
    () => ({
      ...DefaultTheme,
      dark: theme,
      colors: {
        ...DefaultTheme.colors,
        primary: '#1E1E1E',
        background: backgroundColor,
        card: '#1E1E1E',
        text: '#1E1E1E',
        border: '#1E1E1E',
        notification: '#1E1E1E',
      },
    }),
    [theme, backgroundColor],
  );

  useEffect(() => {
    if (appState === 'background') return;
    setNavigationBar();
  }, [backgroundColor, theme, appState]);

  const reduced = useReducedMotion();
  const screenOptions = useMemo(() => {
    return {
      headerShown: false,
      keyboardHandlingEnabled: true,
    };
  }, []);

  const HomeComponent = useMemo(() => {
    if (initSettings.isTabInUse) return TabInUse;
    if (initSettings.isUpdateRequired) return WebUpdate;
    if (initSettings.isLoggedIn) {
      return initSettings.hasSecurityEnabled
        ? AdminLogin
        : ConnectingToNodeLoadingScreen;
    }
    if (initSettings.needsLegacyMigration) return LegacyWebMigration;
    return CreateAccountHome;
  }, [
    initSettings.isTabInUse,
    initSettings.isUpdateRequired,
    initSettings.isLoggedIn,
    initSettings.hasSecurityEnabled,
    initSettings.needsLegacyMigration,
  ]);

  // The retry screen renders in place of SplashScreen, which normally hides
  // the native splash.
  useEffect(() => {
    if (initSettings.isStorageUnreadable)
      ExpoSplashScreen.hideAsync().catch(() => {});
  }, [initSettings.isStorageUnreadable]);

  if (theme === null || darkModeType === null || !initSettings.isLoaded) {
    return null;
  }

  if (initSettings.isStorageUnreadable) {
    return (
      <StorageError
        onRetry={() => setInitAttempt(prev => prev + 1)}
        // Slow is not broken: don't offer to delete the wallet for it.
        allowReset={initSettings.isStorageUnreadable !== 'slow'}
      />
    );
  }

  return (
    <NavigationContainer
      theme={navigationTheme}
      ref={navigationRef}
      documentTitle={{ formatter: () => 'Blitz Wallet' }}
    >
      {/* <StatusBar style={theme ? 'light' : 'dark'} translucent={true} /> */}
      <HandleLNURLPayments />
      <ToastContainer />
      <ShareTouchBlocker />
      <Stack.Navigator screenOptions={screenOptions}>
        <Stack.Screen
          name="Splash"
          component={SplashScreen}
          options={{
            animation: screenAnimation('fade', reduced),
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="SplashReload"
          component={SplashScreen}
          options={{ animation: 'none', gestureEnabled: false }}
        />
        <Stack.Screen
          name="Home"
          component={HomeComponent}
          initialParams={securitySettings}
          options={{
            animation: screenAnimation('fade', reduced),
            gestureEnabled: false,
            contentStyle: {
              backgroundColor: backgroundColor,
              backfaceVisibility: 'hidden',
            },
          }}
        />
        <Stack.Screen
          name="TabInUse"
          component={TabInUse}
          options={{
            animation: screenAnimation('fade', reduced),
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="WebUpdate"
          component={WebUpdate}
          options={{ animation: screenAnimation('slide_from_bottom', reduced) }}
        />
        <Stack.Screen
          name="ConnectingToNodeLoadingScreen"
          component={ConnectingToNodeLoadingScreen}
          options={{
            gestureEnabled: false,
            animation: screenAnimation('fade', reduced),
            contentStyle: {
              backgroundColor: backgroundColor,
              backfaceVisibility: 'hidden',
            },
          }}
        />

        <Stack.Group
          screenOptions={{
            presentation: 'containedTransparentModal',
            animation: screenAnimation('slide_from_bottom', reduced),
          }}
        >
          {SLIDE_FROM_BOTTOM_SCREENS.map(({ name, component: Component }) => (
            <Stack.Screen
              key={name}
              name={name}
              component={Component as React.ComponentType<any>}
            />
          ))}
        </Stack.Group>
        <Stack.Group
          screenOptions={{
            animation: screenAnimation('slide_from_right', reduced),
            presentation: 'card',
          }}
        >
          {SLIDE_FROM_RIGHT_SCREENS.map(
            ({ name, component: Component, options = {} }) => (
              <Stack.Screen
                key={name}
                name={name}
                component={Component as React.ComponentType<any>}
                options={{ ...options }}
              />
            ),
          )}
        </Stack.Group>
        <Stack.Group
          screenOptions={{
            animation: screenAnimation('fade', reduced),
            presentation: 'containedTransparentModal',
          }}
        >
          {FADE_SCREENS.map(({ name, component: Component, options = {} }) => (
            <Stack.Screen
              key={name}
              name={name}
              options={{ ...options } as NativeStackNavigationOptions}
              component={Component as React.ComponentType<any>}
            />
          ))}
        </Stack.Group>
        {/* <Stack.Group
          screenOptions={{
            animation: 'fade',
            presentation: 'transparentModal',
          }}
        >
          {FADE_TRANSPARENT_MODAL_SCREENS.map(
            ({ name, component: Component }) => (
              <Stack.Screen
                key={name}
                name={name}
                component={Component as React.ComponentType<any>}
              />
            ),
          )}
        </Stack.Group> */}
        <Stack.Group
          screenOptions={{
            presentation: 'modal',
          }}
        >
          {MODAL_CARD_SCREENS.map(({ name, component: Component }) => (
            <Stack.Screen
              key={name}
              name={name}
              component={Component as React.ComponentType<any>}
            />
          ))}
        </Stack.Group>
      </Stack.Navigator>
      {Platform.OS === 'android' && (
        <NavBarScrim
          backgroundColor={backgroundColor}
          surfaceColor={backgroundOffset}
          isDarkTheme={theme}
        />
      )}
    </NavigationContainer>
  );
}

export default App;
registerRootComponent(App);
