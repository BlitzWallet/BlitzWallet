import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import RNRestart from 'react-native-restart-newarch';
import { GlobalThemeView, ThemeText } from '../../../functions/CustomElements';
import CustomButton from '../../../functions/CustomElements/button';
import factoryResetWallet from '../../../functions/factoryResetWallet';

// Shown when wallet storage cannot be read: never guess that there is no wallet
// or which lock screen applies. Pass `allowReset` where this screen is the only
// thing left on screen, so storage that never recovers has a way out.
export default function StorageError({ onRetry, allowReset }) {
  const { t } = useTranslation();
  const [retries, setRetries] = useState(0);
  const [isConfirming, setIsConfirming] = useState(false);
  const [didResetFail, setDidResetFail] = useState(false);

  const resetWallet = async () => {
    if (!(await factoryResetWallet())) return setDidResetFail(true);
    if (Platform.OS === 'web') window.location.reload();
    else RNRestart.restart();
  };

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={styles.container}>
        <ThemeText
          styles={styles.text}
          content={
            didResetFail
              ? t('errormessages.deleteAccount')
              : isConfirming
              ? t('adminLogin.resetSheet.message')
              : t('adminLogin.passwordPage.storageError')
          }
        />
        <View style={styles.buttons}>
          {isConfirming ? (
            <>
              <CustomButton
                size="regular"
                tone="danger"
                textContent={t('adminLogin.resetSheet.deleteWalletData')}
                actionFunction={resetWallet}
              />
              <CustomButton
                size="regular"
                tone="secondary"
                textContent={t('constants.cancel')}
                actionFunction={() => setIsConfirming(false)}
              />
            </>
          ) : (
            <>
              <CustomButton
                testID="storage-retry"
                size="regular"
                tone="primary"
                textContent={t('createAccount.keySetup.passkey.tryAgain')}
                actionFunction={() => {
                  setRetries(prev => prev + 1);
                  onRetry();
                }}
              />
              {allowReset && retries >= 3 && (
                <CustomButton
                  size="regular"
                  tone="secondary"
                  textContent={t('adminLogin.resetSheet.deleteWalletData')}
                  actionFunction={() => setIsConfirming(true)}
                />
              )}
            </>
          )}
        </View>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, width: '90%', alignSelf: 'center' },
  text: { marginTop: 'auto', marginBottom: 'auto', textAlign: 'center' },
  buttons: { gap: 10, marginBottom: 20 },
});
