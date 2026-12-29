import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { ICONS } from '../../../constants';
import { Image } from 'expo-image';
import CustomButton from '../../../functions/CustomElements/button';
import { useGlobalThemeContext } from '../../../../context-store/theme';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { retrieveData, storeData } from '../../../functions';
import {
  decryptMnemonicWithBiometrics,
  handleLoginSecuritySwitch,
  PIN_MARKER,
} from '../../../functions/handleMnemonic';
import sha256Hash from '../../../functions/hash';
import { tintStyle } from '../../../functions/webTintColor';
import { useKeysContext } from '../../../../context-store/keys';
import { useTranslation } from 'react-i18next';
import RNRestart from 'react-native-restart-newarch';
import factoryResetWallet from '../../../functions/factoryResetWallet';
import { useAppStatus } from '../../../../context-store/appStatus';
import IconButton from '../../../functions/CustomElements/redesign/IconButton';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../../constants/motion';
import { LOGIN_LOGO_TOP } from './loginLayout';

export default function BiometricsLogin({
  didLoginMethodChange,
  onFailedTries,
}) {
  const reduced = useReducedMotion();
  const { appState, isAppFocused } = useAppStatus();
  const { t } = useTranslation();
  const { setAccountMnemonic } = useKeysContext();
  const { theme, tokens } = useGlobalThemeContext();
  const navigate = useNavigation();
  const didNavigate = useRef(null);
  const numRetriesBiometric = useRef(0);
  // After more than 4 unsuccessful biometric prompts, reveal a trash icon that
  // lets the user remove the wallet from the biometric system. The button keeps
  // working regardless — this is an escape hatch, not a forced dead end.
  const [showRemoveOption, setShowRemoveOption] = useState(false);
  // Tracks whether a biometric attempt is currently in flight. We guard
  // re-entry on this ref (not the isAuthenticating state) so a stale render
  // closure can't slip a second concurrent attempt through.
  const isAuthenticatingRef = useRef(false);
  // The prompt shows by itself once; after that only the button shows it.
  // Closing the prompt returns focus to the app, so without this every cancel
  // would bring it straight back.
  const hasPromptedRef = useRef(false);
  const authTimeoutRef = useRef(null);
  // Drives only the button's in-flight visual/disabled state. It starts false
  // so the button is always tappable as a manual fallback — a stuck focus
  // signal (Android blur/focus is unreliable) can never leave the user with a
  // disabled button and no prompt.
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const isFocused = useIsFocused();
  const logoScale = useSharedValue(1);
  const logoOpacity = useSharedValue(1);
  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));

  // Clear timeout on unmount
  useEffect(() => {
    return () => {
      if (authTimeoutRef.current) {
        clearTimeout(authTimeoutRef.current);
        authTimeoutRef.current = null;
      }
    };
  }, []);

  // Handle focus changes with 500ms delay
  useEffect(() => {
    // Clear any existing timeout
    if (authTimeoutRef.current) {
      clearTimeout(authTimeoutRef.current);
      authTimeoutRef.current = null;
    }

    // Only proceed if app is active AND screen is focused AND Android focus events say we're focused
    const isFullyFocused = appState === 'active' && isFocused && isAppFocused;

    if (isFullyFocused && !hasPromptedRef.current) {
      console.log(
        'App fully focused (appState + isFocused + isAppFocused), starting 500ms timer...',
      );

      authTimeoutRef.current = setTimeout(() => {
        console.log('500ms elapsed, triggering authentication');
        runAuthentication();
      }, 500);
    } else {
      console.log(
        'App not fully focused, canceling any pending authentication',
      );
    }

    // Cleanup timeout if dependencies change before 500ms
    return () => {
      if (authTimeoutRef.current) {
        clearTimeout(authTimeoutRef.current);
        authTimeoutRef.current = null;
      }
    };
  }, [appState, isFocused, isAppFocused]);

  // Single guarded entry point for both the auto-trigger and the manual
  // button. isAuthenticatingRef is set synchronously, so it is the one guard
  // against a second concurrent attempt / double biometric prompt; the finally
  // always clears the in-flight flag so the button can't get stuck disabled.
  const runAuthentication = async () => {
    if (isAuthenticatingRef.current) {
      console.log('Already authenticating, ignoring duplicate call');
      return;
    }
    if (didNavigate.current) return;

    isAuthenticatingRef.current = true;
    hasPromptedRef.current = true;
    setIsAuthenticating(true);

    try {
      await loadPageInformation();
    } catch (err) {
      console.log('run authentication error', err);
    } finally {
      isAuthenticatingRef.current = false;
      setIsAuthenticating(false);
    }
  };

  // The stored seed decides the path, not the pinHash marker.
  async function loadPageInformation() {
    const savedMnemonic = await retrieveData('encryptedMnemonic');

    // Anything but a readable plaintext seed (an encrypted value, or a failed
    // read) goes to the biometric prompt, which re-reads and counts the try.
    // Re-encrypting ciphertext here would corrupt the wallet identity.
    if (
      savedMnemonic.didWork &&
      !!savedMnemonic.value &&
      validateMnemonic(savedMnemonic.value, wordlist)
    ) {
      if (didNavigate.current) return;
      const migrationResponse = await handleLoginSecuritySwitch(
        savedMnemonic.value,
        '',
        'biometric',
      );
      console.log('after login security switch');

      if (migrationResponse) {
        // Marker last (handleLoginSecuritySwitch wrote the ciphertext first).
        await storeData('pinHash', PIN_MARKER);
        setAccountMnemonic(savedMnemonic.value);
        didNavigate.current = true;
        navigate.replace('ConnectingToNodeLoadingScreen', {
          expectedMnemonicHash: sha256Hash(savedMnemonic.value),
        });
      } else {
        // Also what a cancelled prompt looks like, with the seed untouched:
        // retry, and offer removal only after repeated failures.
        countAttempt();
      }
      return;
    }

    await handleFaceID();
  }

  // Once tried more than 4 times with no success, surface the trash icon.
  const countAttempt = () => {
    numRetriesBiometric.current++;
    if (numRetriesBiometric.current > 4) {
      setShowRemoveOption(true);
    }
  };

  // Routes to the confirm page that removes the wallet from the biometric
  // system (factory reset). Shared by the migration-failure path and the trash
  // icon that appears after repeated biometric failures.
  const promptBiometricRemoval = () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'walletReset',
      title: t('adminLogin.pinPage.biometricsResetTitle'),
      message: t('adminLogin.resetSheet.message'),
      confirmFunction: async () => {
        const deleted = await factoryResetWallet();
        if (deleted) {
          RNRestart.restart();
        } else {
          navigate.navigate('ErrorScreen', {
            errorMessage: t('errormessages.deleteAccount'),
          });
        }
      },
    });
  };

  const handleFaceID = async () => {
    if (didNavigate.current) return;

    countAttempt();

    console.log('Starting biometric authentication...');

    const decryptResponse = await decryptMnemonicWithBiometrics();

    if (decryptResponse) {
      // Scrubs a legacy raw PIN left in the marker; never reports failure.
      await storeData('pinHash', PIN_MARKER);
      setAccountMnemonic(decryptResponse);
      didNavigate.current = true;
      // Logo scales 1 → 0.9 and fades over 200 ms into the loading screen.
      logoScale.value = withTiming(0.9, { duration: 200 });
      logoOpacity.value = withTiming(0, { duration: 200 });
      setTimeout(() => {
        navigate.replace('ConnectingToNodeLoadingScreen', {
          expectedMnemonicHash: sha256Hash(decryptResponse),
        });
      }, 200);
    } else {
      onFailedTries?.(numRetriesBiometric.current);
      await didLoginMethodChange?.();
    }
  };

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.logoContainer, logoStyle]}>
        <Image
          source={ICONS.logoIcon}
          style={[styles.logo, tintStyle(theme ? tokens.ink : undefined)]}
        />
      </Animated.View>
      {showRemoveOption && (
        <Animated.View
          entering={enterAnim(FadeIn, reduced)}
          style={styles.removeButton}
        >
          <IconButton
            onPress={promptBiometricRemoval}
            icon={'Trash2'}
            iconSize={20}
            label={'adminLogin.pinPage.removeWalletLabel'}
            testID="remove-biometric-wallet"
          />
        </Animated.View>
      )}
      <CustomButton
        actionFunction={runAuthentication}
        textContent={t('adminLogin.pinPage.biometricsHeader')}
        disabled={isAuthenticating}
        size={'regular'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  removeButton: {
    position: 'absolute',
    top: 0,
    right: 0,
  },
  logoContainer: {
    position: 'absolute',
    top: LOGIN_LOGO_TOP,
    alignSelf: 'center',
  },
  logo: {
    width: 88,
    height: 88,
  },
});
