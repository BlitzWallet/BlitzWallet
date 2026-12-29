import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import PinPage from '../../components/admin/loginComponents/pinPage';
import BiometricsLogin from '../../components/admin/loginComponents/biometricsPage';
import PasswordPage from '../../components/admin/loginComponents/passwordPage';
import PasskeyLoginPage from '../../components/admin/loginComponents/passkeyPage';
import { GlobalThemeView } from '../../functions/CustomElements';
import { CENTER, MAX_WEB_CONTENT_WIDTH } from '../../constants';
import StorageError from '../../components/admin/loginComponents/storageError';
import { readLoginState } from '../../functions/handleMnemonic';
import TextButton from '../../functions/CustomElements/redesign/TextButton';
import { useTranslation } from 'react-i18next';

// Failed tries before the other unlock method is offered. Until its first unlock
// on this version every older wallet counts as uncertain, and nearly all of them
// open with the method shown.
const TRIES_BEFORE_OTHER_METHOD = 3;
// Nothing is on screen until the read lands, so one that hangs shows the retry
// screen. If it lands after that, the lock screen still opens.
const READ_TIMEOUT_MS = 10000;

export default function AdminLogin(props) {
  const initialSettings = props.route.params;
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  if (Platform.OS === 'web') {
    // usesPasskey comes from the stored envelope (App.tsx), never from the
    // login-mode flags the onboarding wipe clears.
    return (
      <GlobalThemeView useStandardWidth={true}>
        <View style={[styles.container, { width: contentWidth }]}>
          {initialSettings?.usesPasskey ? (
            <PasskeyLoginPage />
          ) : (
            <PasswordPage initialSettings={initialSettings} />
          )}
        </View>
      </GlobalThemeView>
    );
  }
  return (
    <NativeLock initialSettings={initialSettings} contentWidth={contentWidth} />
  );
}

// The method is read from storage as the lock screen mounts. The route params
// are a snapshot that an auto-lock right after a method switch can find stale.
function NativeLock({ initialSettings, contentWidth }) {
  const [settings, setSettings] = useState(null);
  // false, true, or 'slow' when the read has not answered.
  const [isUnreadable, setIsUnreadable] = useState(false);
  const [isMethodUncertain, setIsMethodUncertain] = useState(false);
  // Stays on once set, so the way back remains after switching.
  const [hasFailedTries, setHasFailedTries] = useState(false);
  const { t } = useTranslation();

  const load = useCallback(async () => {
    try {
      const state = await readLoginState();
      setSettings({ ...initialSettings, ...state.settings });
      setIsMethodUncertain(!!state.isMethodUncertain);
      setIsUnreadable(false);
    } catch (err) {
      console.log('lock screen read error', err);
      setIsUnreadable(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isLoading = !settings;
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(
      () => setIsUnreadable(prev => prev || 'slow'),
      READ_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [isLoading]);

  // A switch still being saved when the auto-lock fired lands behind this
  // screen. A failed unlock asks here before it counts as a wrong PIN.
  const didLoginMethodChange = async () => {
    try {
      const state = await readLoginState();
      if (
        state.isMethodUncertain ||
        !!state.settings.isBiometricEnabled === !!settings.isBiometricEnabled
      )
        return false;
      setSettings(prev => ({ ...prev, ...state.settings }));
      return true;
    } catch {
      return false;
    }
  };

  const onFailedTries = count => {
    if (count >= TRIES_BEFORE_OTHER_METHOD) setHasFailedTries(true);
  };

  if (isUnreadable)
    return (
      <StorageError onRetry={load} allowReset={isUnreadable !== 'slow'} />
    );

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        {!settings ? null : settings.isBiometricEnabled ? (
          <BiometricsLogin
            didLoginMethodChange={didLoginMethodChange}
            onFailedTries={onFailedTries}
          />
        ) : (
          <PinPage
            didLoginMethodChange={didLoginMethodChange}
            isMethodUncertain={isMethodUncertain}
            onFailedTries={onFailedTries}
          />
        )}
        {isMethodUncertain && hasFailedTries && (
          <TextButton
            align="center"
            text={t(
              settings.isBiometricEnabled
                ? 'adminLogin.pinPage.enterPinMessage'
                : 'adminLogin.pinPage.biometricsHeader',
            )}
            onPress={() =>
              setSettings(prev => ({
                ...prev,
                isBiometricEnabled: !prev.isBiometricEnabled,
              }))
            }
          />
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
});
