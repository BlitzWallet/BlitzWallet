import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  getLocalStorageItem,
  retrieveData,
  setLocalStorageItem,
} from '../../../functions';
import {
  ICONS,
  LOCK_SCREEN_PROFILE_KEY,
  PERSISTED_LOGIN_COUNT_KEY,
  RANDOM_LOGIN_KEYBOARD_LAYOUT_KEY,
  TYPE,
} from '../../../constants';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../../functions/CustomElements';
import KeyForKeyboard from '../../../functions/CustomElements/key';
import IconButton from '../../../functions/CustomElements/redesign/IconButton';
import RNRestart from 'react-native-restart-newarch';
import { Image } from 'expo-image';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../../constants/motion';
import { useTheme } from '../../../../context-store/theme';
import { tintStyle } from '../../../functions/webTintColor';
import { useNavigation } from '@react-navigation/native';
import factoryResetWallet from '../../../functions/factoryResetWallet';
import sha256Hash from '../../../functions/hash';
import { useKeysContext } from '../../../../context-store/keys';
import {
  decryptMnemonicWithBiometrics,
  decryptMnemonicWithPin,
  handleLoginSecuritySwitch,
  isEncryptedMnemonicFormat,
  storedPinDigest,
} from '../../../functions/handleMnemonic';
import { readLocalStorageItem } from '../../../functions/localStorage';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';

// Unreadable attempts in a row before the reset icon appears. More than one, so
// a passing keychain glitch never invites deleting a healthy wallet.
const UNREADABLE_BEFORE_RESET = 3;

export default function PinPage({
  didLoginMethodChange,
  isMethodUncertain,
  onFailedTries,
}) {
  const reduced = useReducedMotion();
  const [loginSettings, setLoginSettings] = useState({
    enteredPin: [null, null, null, null],
    enteredPinCount: 0,
  });
  const [unreadableCount, setUnreadableCount] = useState(0);
  const [useRanomPinLayout, setUseRandomPinLayout] = useState(false);
  // E2: photo cached on Home. undefined until read (the greeting
  // stays hidden so it never flashes the logo first), null when never cached.
  const [lockProfile, setLockProfile] = useState(undefined);
  const [photoFailed, setPhotoFailed] = useState(false);
  const { tokens, scheme } = useTheme();
  const [isShaking, setIsShaking] = useState(false);
  const isShakingRef = useRef(false);
  const dotsShake = useSharedValue(0);
  const dotsShakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dotsShake.value }],
  }));
  const { setAccountMnemonic } = useKeysContext();
  const { t } = useTranslation();
  const didNavigate = useRef(null);
  // Block async Argon2 decrypt window from runing two checks that both fail and
  // both increment the wrong-PIN count toward the factory reset.
  const isCheckingPinRef = useRef(false);

  const navigate = useNavigation();

  // Generate randomized keyboard layout
  const keyboardLayout = useMemo(() => {
    if (!useRanomPinLayout) {
      return [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
        ['C', 0, 'back'],
      ];
    }

    const numbers = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = numbers.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
    }

    return [
      [numbers[0], numbers[1], numbers[2]],
      [numbers[3], numbers[4], numbers[5]],
      [numbers[6], numbers[7], numbers[8]],
      ['C', numbers[9], 'back'],
    ];
  }, [useRanomPinLayout, loginSettings.enteredPinCount]);

  const resetWallet = useCallback(async () => {
    const deleted = await factoryResetWallet();
    if (deleted) {
      clearSettings();
      RNRestart.restart();
    } else {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('errormessages.deleteAccount'),
      });
    }
  }, [navigate, t]);

  const logIn = useCallback(
    seed => {
      setAccountMnemonic(seed);
      didNavigate.current = true;
      navigate.replace('ConnectingToNodeLoadingScreen', {
        expectedMnemonicHash: sha256Hash(seed),
      });
    },
    [navigate, setAccountMnemonic],
  );

  const handleWrongPin = useCallback(
    async attempts => {
      // The PIN was tested, so the wallet data is readable again.
      setUnreadableCount(0);
      if (attempts >= 7) {
        if (isMethodUncertain) {
          // Biometrics may be what locks this seed, and then no PIN was ever
          // right: rule that out before deleting it. The count is saved first,
          // so cancelling or killing the prompt wins no more PIN guesses.
          await setLocalStorageItem(PERSISTED_LOGIN_COUNT_KEY, '8');
          setLoginSettings({
            enteredPinCount: 8,
            enteredPin: [null, null, null, null],
          });
          const seed = await decryptMnemonicWithBiometrics();
          if (seed) return logIn(seed);
          if (seed === null) return;
        }
        await resetWallet();
      } else {
        const next = attempts + 1;
        setLocalStorageItem(PERSISTED_LOGIN_COUNT_KEY, JSON.stringify(next));
        setLoginSettings(prev => {
          return {
            ...prev,
            enteredPinCount: next,
            enteredPin: [null, null, null, null],
          };
        });
        // The PIN itself is cleared above, at once: a full PIN left in state
        // re-runs the check and counts one entry several times. Only the dots
        // stay filled while they shake 3× over 240 ms; keys wait until then.
        isShakingRef.current = true;
        setIsShaking(true);
        if (!reduced) {
          dotsShake.value = withSequence(
            ...[8, -8, 8, -8, 8, 0].map(x => withTiming(x, { duration: 40 })),
          );
        }
        setTimeout(() => {
          isShakingRef.current = false;
          setIsShaking(false);
        }, 240);
      }
    },
    [loginSettings, resetWallet, isMethodUncertain, logIn],
  );

  const handleUnreadable = useCallback(() => {
    setUnreadableCount(prev => prev + 1);
    setLoginSettings(prev => ({
      ...prev,
      enteredPin: [null, null, null, null],
    }));
    navigate.navigate('ErrorScreen', {
      errorMessage: t('adminLogin.passwordPage.storageError'),
    });
  }, [navigate, t]);

  // Way out when the wallet data stays unreadable: same confirm sheet as the
  // biometrics page.
  const promptWalletReset = () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'walletReset',
      title: t('adminLogin.pinPage.unreadableResetTitle'),
      message: t('adminLogin.resetSheet.message'),
      confirmFunction: resetWallet,
    });
  };

  const handlePinCheck = useCallback(async () => {
    const filteredPin = loginSettings.enteredPin.filter(pin => {
      if (typeof pin === 'number') return true;
    });

    if (filteredPin.length != 4) return;
    if (didNavigate.current) return;
    if (isCheckingPinRef.current) return;

    isCheckingPinRef.current = true;
    let attempts;
    try {
      // Read at check time: a failed count must not restart the wipe limit.
      try {
        const count = await readLocalStorageItem(PERSISTED_LOGIN_COUNT_KEY);
        attempts = Math.max(loginSettings.enteredPinCount, Number(count) || 0);
      } catch {
        return handleUnreadable();
      }
      // Out of PIN guesses; only biometrics is left to try (handleWrongPin).
      if (isMethodUncertain && attempts >= 8)
        return await handleWrongPin(attempts);

      const savedMnemonic = await retrieveData('encryptedMnemonic');
      if (!savedMnemonic.didWork || !savedMnemonic.value)
        return handleUnreadable();

      if (isEncryptedMnemonicFormat(savedMnemonic.value)) {
        // Decrypt-to-verify: the ciphertext is the PIN verifier, whatever
        // pinHash holds. Never re-encrypt it as if it were a seed.
        const mnemonicPlain = await decryptMnemonicWithPin(
          JSON.stringify(loginSettings.enteredPin),
        );
        if (mnemonicPlain) return logIn(mnemonicPlain);
        if (await didLoginMethodChange?.()) return;
        if (mnemonicPlain === null) return handleUnreadable();
      } else {
        // Very old plaintext-seed install: only its saved PIN can verify.
        const pinHash = await retrieveData('pinHash');
        if (!pinHash.didWork) return handleUnreadable();
        const savedDigest = storedPinDigest(pinHash.value);

        if (!savedDigest || !validateMnemonic(savedMnemonic.value, wordlist)) {
          return handleUnreadable();
        } else if (
          // savedMnemonic is still the plaintext seed and savedDigest comes from
          // the user's own PIN (very old plaintext-seed installs).
          // The sha256 comparison is the ONLY authentication factor on this
          // branch — validateMnemonic alone is always true for a valid seed —
          // so it MUST stay: without it, anyone at the unlocked PIN screen
          // types any 4 digits and the seed is re-encrypted under their PIN
          // (wallet takeover). Comparing it is not an offline oracle — it is
          // fixed the moment this login re-encrypts the seed to v3 below.
          savedDigest === sha256Hash(JSON.stringify(loginSettings.enteredPin))
        ) {
          const migrationResponse = await handleLoginSecuritySwitch(
            savedMnemonic.value,
            loginSettings.enteredPin,
            'pin',
          );
          if (migrationResponse) {
            logIn(savedMnemonic.value);
          } else {
            navigate.navigate('ErrorScreen', {
              errorMessage: t('errormessages.failedToDecryptPin'),
            });
          }
          return;
        }
      }

      await handleWrongPin(attempts);
    } finally {
      isCheckingPinRef.current = false;
    }
  }, [
    loginSettings,
    navigate,
    handleWrongPin,
    handleUnreadable,
    didLoginMethodChange,
    isMethodUncertain,
    logIn,
    t,
  ]);

  useEffect(() => {
    const filteredPin = loginSettings.enteredPin.filter(pin => {
      if (typeof pin === 'number') return true;
    });
    if (filteredPin.length != 4) return;

    handlePinCheck();
  }, [loginSettings.enteredPin, handlePinCheck]);

  // Includes wrong PINs from before a restart, and tries that could not be
  // checked: a seed whose PIN verifier was lost never counts a wrong one.
  useEffect(() => {
    onFailedTries?.(loginSettings.enteredPinCount + unreadableCount);
  }, [loginSettings.enteredPinCount, unreadableCount]);

  useEffect(() => {
    async function loadPageInformation() {
      try {
        const [ranomkeyboardLayout, persistedPinEnterCount, storedLockProfile] =
          await Promise.all([
            getLocalStorageItem(RANDOM_LOGIN_KEYBOARD_LAYOUT_KEY)
              .then(JSON.parse)
              .catch(() => false),
            getLocalStorageItem(PERSISTED_LOGIN_COUNT_KEY).then(JSON.parse),
            // Display-only: a bad cached value must never fail the rest.
            getLocalStorageItem(LOCK_SCREEN_PROFILE_KEY)
              .then(JSON.parse)
              .catch(() => null),
          ]);
        setUseRandomPinLayout(ranomkeyboardLayout);
        setLockProfile(storedLockProfile || null);

        setLoginSettings(prev => ({
          ...prev,
          enteredPinCount: Number(persistedPinEnterCount) || 0,
        }));
      } catch (err) {
        setLockProfile(null);
        console.log('Load pin page information error', err);
      }
    }
    loadPageInformation();
  }, []);

  // Greeting follows the time of day; no name (owner 2026-10-26).
  const hour = new Date().getHours();
  const greeting = t(
    `adminLogin.pinPage.${
      hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening'
    }`,
  );
  const showPhoto = !!lockProfile?.imageUri && !photoFailed;

  return (
    <View style={styles.contentContainer}>
      <View
        style={[styles.greeting, lockProfile === undefined && styles.hidden]}
      >
        {showPhoto ? (
          <Image
            source={{ uri: lockProfile.imageUri }}
            style={[styles.avatar, styles.photo]}
            contentFit="cover"
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          <Image
            source={ICONS.logoIcon}
            style={[
              styles.avatar,
              tintStyle(scheme === 'light' ? undefined : tokens.ink),
            ]}
          />
        )}
        <ThemeText variant="title" styles={styles.header} content={greeting} />
      </View>

      {!!loginSettings.enteredPinCount && (
        <Animated.View entering={enterAnim(FadeIn.duration(150), reduced)}>
          <ThemeText
            styles={[styles.attemptsText, { color: tokens.danger }]}
            content={t('adminLogin.pinPage.attemptsText', {
              attempts: 8 - loginSettings.enteredPinCount,
            })}
          />
        </Animated.View>
      )}

      <Animated.View
        accessible={true}
        accessibilityRole="image"
        accessibilityLabel={`${
          loginSettings.enteredPin.filter(n => typeof n === 'number').length
        } of 4`}
        style={[
          styles.dotContainer,
          { marginTop: loginSettings.enteredPinCount ? 48 : 76 },
          dotsShakeStyle,
        ]}
      >
        {loginSettings.enteredPin.map((digit, index) => (
          <LoginPinDot
            key={index}
            filled={isShaking || typeof digit === 'number'}
            filledColor={tokens.accent}
            emptyColor={tokens.tabPill}
          />
        ))}
      </Animated.View>
      <View style={styles.keyboardContainer}>
        {keyboardLayout.map((row, rowIndex) => (
          <View key={rowIndex} style={styles.keyboard_row}>
            {row.map((num, colIndex) => (
              <KeyForKeyboard
                key={`${rowIndex}-${colIndex}`}
                num={num}
                addPin={addPin}
                redesign
                pinPad
              />
            ))}
          </View>
        ))}
      </View>
      {unreadableCount >= UNREADABLE_BEFORE_RESET && (
        <Animated.View
          entering={enterAnim(FadeIn, reduced)}
          style={styles.removeButton}
        >
          <IconButton
            onPress={promptWalletReset}
            icon={'Trash2'}
            iconSize={20}
            label={'adminLogin.pinPage.removeWalletLabel'}
            testID="remove-unreadable-wallet"
          />
        </Animated.View>
      )}
    </View>
  );

  function addPin(id) {
    if (isShakingRef.current) return;
    if (typeof id != 'number') {
      if (id === null) {
        setLoginSettings(prev => {
          let prePin = prev.enteredPin;
          const nullIndex = prePin.indexOf(null);
          const newPin = prePin.map((item, id) => {
            if (id === nullIndex - 1) {
              return null;
            } else if (nullIndex === -1 && id === 3) {
              return null;
            } else return item;
          });
          return { ...prev, enteredPin: newPin };
        });
      } else {
        setLoginSettings(prev => ({
          ...prev,
          enteredPin: [null, null, null, null],
        }));
      }
    } else {
      setLoginSettings(prev => {
        let prePin = prev.enteredPin;
        const nullIndex = prePin.indexOf(null);
        const newPin = prePin.map((number, count) => {
          if (count === nullIndex) {
            return id;
          } else return number;
        });
        return { ...prev, enteredPin: newPin };
      });
    }
  }
  function clearSettings() {
    setLoginSettings(prev => {
      return {
        ...prev,
        enteredPin: [null, null, null, null],
        enteredPinCount: 0,
      };
    });
  }
}

// Each digit fills its dot over 120 ms with the same 1.1 bounce as PinDot.
export function LoginPinDot({ filled, filledColor, emptyColor }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  useEffect(() => {
    if (!filled || reduced) return;
    scale.value = withSequence(
      withTiming(1.1, { duration: 100 }),
      withTiming(1, { duration: 100 }),
    );
  }, [filled, scale]);
  const bounceStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  return (
    <Animated.View
      style={[
        styles.dot,
        {
          backgroundColor: filled ? filledColor : emptyColor,
          transitionProperty: 'backgroundColor',
          transitionDuration: 120,
        },
        bounceStyle,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  contentContainer: {
    flex: 1,
    alignItems: 'center',
  },
  removeButton: {
    position: 'absolute',
    top: 0,
    right: 0,
  },
  greeting: { alignItems: 'center' },
  hidden: { opacity: 0 },
  avatar: {
    width: 72,
    height: 72,
    marginTop: 64,
  },
  photo: { borderRadius: 36 },
  header: {
    textAlign: 'center',
    marginTop: 20,
  },
  attemptsText: {
    ...TYPE.label,
    marginTop: 8,
    textAlign: 'center',
    includeFontPadding: false,
  },
  dotContainer: {
    flexDirection: 'row',
    gap: 24,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  keyboardContainer: {
    width: '100%',
    marginTop: 'auto',
    gap: 10,
  },
  keyboard_row: {
    flexDirection: 'row',
    gap: 10,
  },
});
