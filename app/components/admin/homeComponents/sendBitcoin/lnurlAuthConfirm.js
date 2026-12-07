import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { GlobalThemeView } from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import { CENTER } from '../../../../constants';
import { useKeysContext } from '../../../../../context-store/keys';
import { lnurlAuth } from '../../../../functions/lnurl/lnurlAuth';

const ACTIONS = ['register', 'login', 'link', 'auth'];

// LUD-04 consent: nothing is signed until the user taps Log in. The domain shown
// is the callback host, the same domain the linking key is derived for.
export default function LNURLAuthConfirm(props) {
  const { k1, callback } = props.route.params;
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { accountMnemoinc } = useKeysContext();
  const contentWidth = useContentWidth();
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const callbackUrl = new URL(callback);
  const domain = callbackUrl.hostname;
  const action = callbackUrl.searchParams.get('action');
  const copy = `wallet.sendPages.lnurlAuthConfirm.${
    ACTIONS.includes(action) ? action : 'login'
  }`;

  const logIn = async () => {
    setIsLoggingIn(true);
    try {
      await lnurlAuth({ k1, callback, mnemonic: accountMnemoinc });
      navigate.replace('ConfirmTxPage', { useLNURLAuth: true });
    } catch (err) {
      console.log('LNURL auth error', err);
      setIsLoggingIn(false);
      navigate.navigate('ErrorScreen', {
        errorMessage: err.isServiceRejection
          ? t('wallet.sendPages.handlingAddressErrors.lnurlFailedAuthMessage')
          : t('errormessages.tryAgain'),
      });
    }
  };

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar />
        <View style={styles.content}>
          <EmptyState
            icon={'Info'}
            iconTone="ink"
            size="large"
            title={t(`${copy}.title`)}
            sub={t(`${copy}.desc`, { domain })}
          />
        </View>
        <BottomActions>
          <CustomButton
            size={'regular'}
            useLoading={isLoggingIn}
            textContent={t(`${copy}.button`)}
            actionFunction={logIn}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  content: { flex: 1, justifyContent: 'center' },
});
