import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  CENTER,
  MAX_WEB_CONTENT_WIDTH,
  PERSISTED_LOGIN_COUNT_KEY,
} from '../../constants';
import { useGlobalContextProvider } from '../../../context-store/context';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import initializeUserSettingsFromHistory from '../../functions/initializeUserSettings';
import { useGlobalContactsInfo } from '../../../context-store/globalContacts';
import { useGlobalAppData } from '../../../context-store/appData';
import { GlobalThemeView, ThemeText } from '../../functions/CustomElements';
import MotionLottie from '../../functions/CustomElements/MotionLottie';
import {
  StackActions,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import { navigationRef } from '../../../navigation/navigationService';
import { useGlobalThemeContext } from '../../../context-store/theme';
import { useKeysContext } from '../../../context-store/keys';
import { getMascatWalkingAnimation } from '../../functions/lottieAnimations';
import {
  crashlyticsLogReport,
  crashlyticsRecordErrorReport,
} from '../../functions/crashlyticsLogs';
import { useSparkWallet } from '../../../context-store/sparkContext';
import { removeLocalStorageItem } from '../../functions/localStorage';
import { getAccountBalanceSnapshot } from '../../functions/spark/balanceSnapshots';
import { getPublicKey } from 'nostr-tools';
import { deriveLoginKeys } from '../../functions/gift/deriveGiftWallet';
import sha256Hash from '../../functions/hash';
import { useAppStatus } from '../../../context-store/appStatus';
import {
  DB_INIT_TIMEOUT_ERROR,
  initializeAllDatabases,
} from '../../functions/initializeAllDatabases';
import { isTabConflictError } from '../../functions/webDatabaseOwnership';
import openWebBrowser from '../../functions/openWebBrowser';
import { useNodeContext } from '../../../context-store/nodeContext';
import { getCachedFiatRate } from '../../functions/saveAndUpdateFiatData';
import wipeLocalWalletData from '../../functions/wipeLocalWalletData';
import { isWipeInProgress } from '../../functions/secureStore';
import IconButton from '../../functions/CustomElements/redesign/IconButton';
import ResultAnimation from '../../functions/CustomElements/redesign/ResultAnimation';
import CustomButton from '../../functions/CustomElements/button';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useReducedMotion, enterAnim, exitAnim } from '../../constants/motion';
import { startExitEngine } from '../../functions/unilateralExit/exitEngine';
import { startPeerEngine } from '../../functions/peer/peerEngine';

export default function ConnectingToNodeLoadingScreen() {
  const reduced = useReducedMotion();
  const navigate = useNavigation();
  const route = useRoute();
  // Hash of the exact seed the caller intends this account to load. Threaded in
  // from every entry point (create/restore via pin.js, relogin via pin/biometric,
  // no-security via App.tsx initialParams). We refuse to derive the account
  // identity until the in-context accountMnemoinc hashes to this value — see the
  // gate in the connect effect below.
  const expectedMnemonicHash = route.params?.expectedMnemonicHash;
  const {
    masterInfoObject,
    setMasterInfoObject,
    preloadedUserData,
    setPreLoadedUserData,
  } = useGlobalContextProvider();
  const { connectToSparkWallet, setSparkInformation } = useSparkWallet();
  const { toggleContactsPrivateKey, accountMnemoinc } = useKeysContext();
  const { theme, tokens } = useGlobalThemeContext();
  const { toggleGlobalContactsInformation } = useGlobalContactsInfo();
  const { toggleGlobalAppDataInformation } = useGlobalAppData();
  const { screenDimensions, toggleDidGetToHomepage, appState } = useAppStatus();
  const { toggleFiatStats } = useNodeContext();
  const [hasError, setHasError] = useState(null);
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const didRunConnectionRef = useRef(null);
  // Latched once startConnectProcess has fully settled (navigated, or errored
  // into the recoverable UI). The watchdog below keys off this, NOT off
  // didRunConnectionRef — see the comment there.
  const didCompleteRef = useRef(false);
  // Last boundary startConnectProcess got past. Reported with the watchdog error
  // so a stall in the wild names its own phase in Crashlytics.
  const phaseRef = useRef('mounted');

  // Latched by the watchdog below. Blocks the navigation dispatch only — a login
  // that resumes after the watchdog fired still applies its cached state (keys,
  // balance, fiat rate), which is what makes the doomsday settings screen useful.
  const didAbortLogin = useRef(false);

  // Auto-lock can replace this screen while a load is stalled. A load that
  // resumes after that must not restore keys or open Home over the lock screen.
  const isUnmountedRef = useRef(false);
  useEffect(() => {
    isUnmountedRef.current = false;
    return () => {
      isUnmountedRef.current = true;
    };
  }, []);

  const didWipeRef = useRef(false);
  const [attempt, setAttempt] = useState(0);
  // Never runs two loads at once: one still in flight is picked up again (the
  // watchdog restarts), one that settled is started over.
  const retryLogin = () => {
    didAbortLogin.current = false;
    if (didCompleteRef.current) {
      didCompleteRef.current = false;
      didRunConnectionRef.current = null;
    }
    setHasError(null);
    setAttempt(prev => prev + 1);
  };

  const transformedAnimation = getMascatWalkingAnimation(theme);

  useEffect(() => {
    async function startConnectProcess() {
      const startTime = Date.now();

      try {
        // A duplicate loading-screen instance can mount during the
        // restore/login navigation race. If the app has already reached the
        // home stack, this instance is stale — bail before re-running connect.
        if (navigationRef.getCurrentRoute()?.name === 'HomeAdmin') return;
        crashlyticsLogReport(
          'Begining app connnection procress in loading screen',
        );

        // Onboarding (create/restore) routes here with shouldWipeLocalData so a
        // previous wallet's stale AsyncStorage + SQLite can't render as the new
        // wallet's live data. Runs first, before any init/cache reads, and only
        // after the seed gate below has committed the correct seed. A failure
        // throws into the catch (recoverable error UI) and a hang is caught by
        // the 45s watchdog — neither was possible on the PIN page. isWipeInProgress
        // re-arms a wipe that failed or was killed mid-run on a previous launch:
        // wipeLocalWalletData leaves a keychain marker until it fully succeeds,
        // and route params are gone after a restart, so without it the partially
        // wiped previous wallet would proceed into the new account.
        const wipeArmed = await isWipeInProgress();
        if (
          !didWipeRef.current &&
          (route.params?.shouldWipeLocalData || wipeArmed)
        ) {
          if (wipeArmed) {
            crashlyticsLogReport(
              'Re-running wipe: marker armed from a previous failed wipe',
            );
          }
          phaseRef.current = 'wiping previous wallet local data';
          crashlyticsLogReport('Wiping previous wallet local data before init');
          // Best attempt a wipe, do not block login this is cosmetic and an edge case issue
          await wipeLocalWalletData();
          didWipeRef.current = true;

          // Small settle so re-created DB handles / dropped tables quiesce
          // before the parallel init + cache reads below touch them.
          await new Promise(res => setTimeout(res, 1000));
        }

        phaseRef.current = 'deriving keys + db init';
        removeLocalStorageItem(PERSISTED_LOGIN_COUNT_KEY);

        // ── Phase 1: Derive keys + init databases in parallel ──
        // initializeAllDatabases is awaited here (it's fired non-blocking from
        // the splash screen) so every local table exists before connecting or
        // reading cached data. Runs in parallel with key derivation.
        // deriveLoginKeys derives both login keys (Nostr private key + Spark
        // identity) from one PBKDF2 pass and caches the identity's public half,
        // so the connect path below never re-derives it.
        const [{ privateKey, identityPubKeyHex }] = await Promise.all([
          deriveLoginKeys(accountMnemoinc),
          initializeAllDatabases(),
        ]);

        if (isUnmountedRef.current) return;
        crashlyticsLogReport('Derived keys and db ready');
        phaseRef.current = 'loading user settings + cached balance/txs';

        // Start wallet connection after keys are derived — passes the identity
        // pubkey so initializeSparkSession can skip getSparkBalance when a
        // snapshot exists.
        connectToSparkWallet(identityPubKeyHex);

        const publicKey = privateKey ? getPublicKey(privateKey) : null;
        if (!privateKey || !publicKey)
          throw new Error(
            t('screens.inAccount.loadingScreen.userSettingsError'),
          );

        const hasSavedInfo = Object.keys(masterInfoObject || {}).length > 5;

        // ── Phase 2: Cache reads + settings init all in parallel ──────────
        const [balanceSnapshot, didLoadUserSettings] = await Promise.all([
          getAccountBalanceSnapshot(identityPubKeyHex),
          hasSavedInfo
            ? Promise.resolve({ didWork: true })
            : initializeUserSettingsFromHistory({
                setMasterInfoObject,
                toggleGlobalContactsInformation,
                toggleGlobalAppDataInformation,
                accountMnemoinc,
                preloadedData: preloadedUserData.data,
                setPreLoadedUserData,
                privateKey,
                publicKey,
              }),
        ]);

        if (!hasSavedInfo) {
          crashlyticsLogReport('Opened all SQL lite tables');
          if (!didLoadUserSettings.didWork)
            throw new Error(
              t('screens.inAccount.loadingScreen.userSettingsError'),
            );
          crashlyticsLogReport('Loaded users settings from firebase');
        }

        if (isUnmountedRef.current) return;
        // causes error in firebase let acync wait
        //https://github.com/firebase/firebase-ios-sdk/issues/15974#issuecomment-4155423268
        //https://github.com/firebase/firebase-ios-sdk/pull/15991
        toggleContactsPrivateKey(privateKey);
        console.log(balanceSnapshot, 'balance snapshot');
        crashlyticsLogReport('Loaded user settings and cached balance/txs');
        phaseRef.current = 'applying cached state + navigating home';

        // ── Phase 3: Apply cached balance ─────────────────────────────────
        setSparkInformation(prev => ({
          ...prev,
          ...(balanceSnapshot ?? {}),
        }));

        // Seed the fiat rate from cache so Home paints with a real rate
        // instead of the placeholder while nodeContext fetches a fresh one.
        const currency =
          masterInfoObject?.fiatCurrency ||
          didLoadUserSettings?.response?.fiatCurrency ||
          'USD';
        const cachedRate = await getCachedFiatRate(currency);
        if (cachedRate?.fiatRate)
          toggleFiatStats(cachedRate.fiatRate, cachedRate.lastFetched);

        // ── Phase 4: Minimum perceived loading time then navigate ─────────
        const elapsed = Date.now() - startTime;
        const minDuration = 1500;
        await new Promise(resolve =>
          setTimeout(resolve, Math.round(minDuration - elapsed)),
        );

        if (didAbortLogin.current || isUnmountedRef.current) return;
        toggleDidGetToHomepage(true);
        // Idempotent + dispatched through the container (not this instance's
        // possibly-stale navigation prop): if a duplicate instance already
        // moved us to HomeAdmin, skip — re-committing the screen is what throws
        // "No view found for id … for fragment ScreenFragment" on Android.
        if (
          navigationRef.isReady() &&
          navigationRef.getCurrentRoute()?.name !== 'HomeAdmin'
        ) {
          navigationRef.dispatch(
            StackActions.replace('HomeAdmin', { screen: 'Home' }),
          );
        }
        startExitEngine(accountMnemoinc).catch(() => {});
        startPeerEngine({
          mnemonic: accountMnemoinc,
          contactsPrivateKey: privateKey,
          publicKey,
        }).catch(() => {});
      } catch (err) {
        console.log('intializatiion error', err);
        if (isUnmountedRef.current) return;
        // a displaced web tab must never run exit passes beside the owning tab
        if (!isTabConflictError(err)) {
          startExitEngine(accountMnemoinc).catch(() => {});
        }
        if (isTabConflictError(err)) {
          // Another web tab owns the wallet. TabInUse is the single place for
          // that; its "Use here" reloads, which recreates the SQLite worker.
          navigate.reset({ index: 0, routes: [{ name: 'TabInUse' }] });
        } else if (err.message === DB_INIT_TIMEOUT_ERROR) {
          setHasError({
            title: t('screens.inAccount.loadingScreen.dbInitError1'),
            subtitle: t('screens.inAccount.loadingScreen.dbInitError2'),
            // Web only. expo-sqlite keeps the stalled worker for the page's
            // lifetime, so an in-page retry would stall again; a reload
            // replaces it. A failed open (dbInitError) keeps Recover.
            reloadOnRetry: true,
          });
        } else if (err.message === 'dbInitError') {
          setHasError({
            title: t('screens.inAccount.loadingScreen.dbInitError1'),
            subtitle: t('screens.inAccount.loadingScreen.dbInitError2'),
          });
        } else {
          setHasError({
            title: t('screens.inAccount.loadingScreen.initErrorTitle'),
            subtitle: err.message,
          });
        }
      } finally {
        // Settled either way (navigated, bailed as a stale duplicate, or errored
        // into the recoverable UI) — disarm the watchdog.
        didCompleteRef.current = true;
      }
    }

    if (didRunConnectionRef.current) return;
    if (preloadedUserData.isLoading && !preloadedUserData.data) return;

    // ── Seed gate ─────────────────────────────────────────────────────────
    // The account identity (UUID + spark identity) is derived from
    // accountMnemoinc below. Under the restore/login navigation race this
    // effect can run while accountMnemoinc is still empty/stale — deriving the
    // identity from the wrong seed while the wallet connects with the correct
    // one (real funds, wrong account). Latch the derivation only once the
    // in-context seed is exactly the seed the caller intended. We do NOT set
    // didRunConnectionRef here, so the effect re-runs (accountMnemoinc is a dep)
    // and latches the instant the seed converges.
    if (!accountMnemoinc) return;
    if (expectedMnemonicHash) {
      if (sha256Hash(accountMnemoinc) !== expectedMnemonicHash) return;
    }

    didRunConnectionRef.current = true;

    requestAnimationFrame(startConnectProcess);
  }, [
    preloadedUserData,
    masterInfoObject,
    accountMnemoinc,
    expectedMnemonicHash,
    attempt,
  ]);

  // Safety valve for the WHOLE login process, not just the seed gate.
  //
  // This previously keyed off didRunConnectionRef, which is set the instant
  // startConnectProcess is scheduled — so the only timeout in the login flow was
  // switched off at exactly the moment the risky work began. Everything after it
  // (firebase auth, firestore reads/writes, the NWC spark wallet init) is network
  // bound and can stay pending forever without ever rejecting, which no try/catch
  // can see. That produced the reported symptom: an endless mascot animation with
  // no error and no way out.
  //
  // Keying off didCompleteRef instead means no reachable path can spin forever —
  // any stall lands on the recoverable error UI below, which carries the doomsday
  // settings button, Try again and the recovery link. t is read through i18next
  // so a language change can't restart the timer. Only foreground time counts:
  // the network is suspended in the background, so a trip away is not a stall.
  useEffect(() => {
    if (appState !== 'active') return;
    const timer = setTimeout(() => {
      if (didCompleteRef.current || didAbortLogin.current) return;
      didAbortLogin.current = true;
      crashlyticsRecordErrorReport(
        `Login watchdog fired after 45s. Last phase reached: ${phaseRef.current}`,
      );
      setHasError({
        title: i18next.t('screens.inAccount.loadingScreen.initErrorTitle'),
        subtitle: i18next.t(
          'screens.inAccount.loadingScreen.userSettingsError',
        ),
      });
    }, 45000);
    return () => clearTimeout(timer);
  }, [appState, attempt]);

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        {hasError ? (
          <Animated.View
            key="error"
            entering={enterAnim(FadeIn.duration(200), reduced)}
            style={styles.innerContainer}
          >
            <View style={styles.settingsButton}>
              <IconButton
                icon={'Settings'}
                label={'screens.inAccount.settingsContent.settings'}
                iconSize={20}
                onPress={() =>
                  navigate.navigate('SettingsHome', { isDoomsday: true })
                }
              />
            </View>
            <View style={styles.centered}>
              <ResultAnimation type="error" />
              <ThemeText
                variant="title"
                styles={styles.title}
                content={hasError.title}
              />
              <ThemeText
                variant="body"
                styles={[styles.subtitle, { color: tokens.muted }]}
                content={hasError.subtitle}
              />
            </View>
            <CustomButton
              textContent={t('constants.retry')}
              size={'regular'}
              actionFunction={
                hasError.reloadOnRetry
                  ? () => window.location.reload()
                  : retryLogin
              }
            />
            {!hasError.reloadOnRetry && (
              <CustomButton
                textContent={t('constants.recover')}
                size={'regular'}
                tone={'secondary'}
                buttonStyles={styles.recoverButton}
                actionFunction={() =>
                  openWebBrowser({
                    navigate,
                    link: 'https://recover.blitzwalletapp.com/',
                  })
                }
              />
            )}
          </Animated.View>
        ) : (
          <Animated.View
            key="loading"
            exiting={exitAnim(FadeOut.duration(200), reduced)}
            style={styles.loadingContainer}
            accessible
            accessibilityLabel={t(
              'screens.inAccount.loadingScreen.loadingMessage2',
            )}
          >
            <MotionLottie
              source={transformedAnimation}
              colorFilters={[
                { keypath: '**', color: theme ? tokens.ink : tokens.accent },
              ]}
              autoPlay
              keepPlaying
              loop={true}
              style={{
                width: Math.min(screenDimensions.width * 0.4, 400),
                height: Math.min(screenDimensions.width * 0.4, 400),
              }}
            />
          </Animated.View>
        )}
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  loadingContainer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  innerContainer: { flex: 1 },
  settingsButton: { position: 'absolute', top: 0, right: 0, zIndex: 1 },
  centered: { flex: 1, alignItems: 'center', paddingTop: 166 },
  title: { marginTop: 28, textAlign: 'center' },
  subtitle: { marginTop: 8, textAlign: 'center' },
  recoverButton: { marginTop: 10 },
});
