import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomNumberKeyboard from '../../../../functions/CustomElements/customNumberKeyboard';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import PaymentMethod from '../../../../functions/CustomElements/redesign/PaymentMethod';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  TYPE,
} from '../../../../constants';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { dollarsToMicros } from '../../../../functions/spark/flashnet';
import { formatTyped } from '../../../../functions/displayAmount';
import openWebBrowser from '../../../../functions/openWebBrowser';
import { platformName } from '../../../../functions/peer/constants';
import { startBuy } from '../../../../functions/peer/peerEngine';
import { createBuyOrder } from '../../../../functions/peer/peerPay';
import { errorKey } from '../../../../functions/peer/peerText';
import PlatformLogo from './platformLogo';

const USD = { denomination: 'fiat', forceCurrency: 'USD' };

// "Add money": an amount, then Peer Pay's hosted checkout. The balance only
// changes once the backend has verified the order and the USDC is on Base.
export default function PaymentAppBuyScreen() {
  const navigate = useNavigation();
  const { platform } = useRoute().params;
  const { t } = useTranslation();
  const contentWidth = useContentWidth();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const [rawInput, setRawInput] = useState('');
  const [method, setMethod] = useState(
    masterInfoObject.bitcoinOnlyMode ? 'BTC' : 'USD',
  );
  const [opening, setOpening] = useState(false);
  const acting = useRef(false);

  const app = platformName(platform);
  const micros = dollarsToMicros(rawInput || 0);

  const handleContinue = async () => {
    if (acting.current || !(micros > 0)) return;
    acting.current = true;
    setOpening(true);
    try {
      const amount = String(micros);
      const { id, checkoutUrl } = await startBuy({
        platform,
        amount,
        returnAsset: method === 'BTC' ? 'BTC' : 'USDB',
        createOrder: args =>
          createBuyOrder({ ...args, amount, currency: 'USD', platform }),
      });
      navigate.replace('PaymentAppStatusScreen', { id });
      openWebBrowser({ navigate, link: checkoutUrl });
    } catch (err) {
      navigate.navigate('ErrorScreen', { errorMessage: t(errorKey(err)) });
    } finally {
      acting.current = false;
      setOpening(false);
    }
  };

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar fade title={t('paymentApps.addMoney')} />
        <CustomScrollView contentContainerStyle={styles.content}>
          <PlatformLogo platform={platform} size={56} />
          <ThemeText
            styles={styles.from}
            content={t('paymentApps.fromYour', { app })}
          />
          <View style={styles.hero}>
            <AmountHero
              amount={formatTyped(rawInput || 0, USD, { masterInfoObject })}
              formatAmount={false}
              mutedValue={!(micros > 0)}
              amountSize={AMOUNT_HERO_SIZE.primary}
              fill
            />
          </View>
        </CustomScrollView>
        <BottomActions>
          <PaymentMethod
            isSend={false}
            determinePaymentMethod={method}
            handleSelectPaymentMethod={() =>
              navigate.navigate('CustomHalfModal', {
                wantedContent: 'SelectPaymentMethod',
                selectedPaymentMethod: method,
                onSelectMethod: setMethod,
              })
            }
            masterInfoObject={masterInfoObject}
            fiatStats={fiatStats}
            uiState="EDIT_AMOUNT"
            t={t}
            containerStyles={styles.method}
          />
          <View style={styles.keyboard}>
            <CustomNumberKeyboard
              setInputValue={setRawInput}
              showDot
              usingForBalance
              useMaxBalance={false}
              redesign
            />
          </View>
          <CustomButton
            size="regular"
            textContent={t('paymentApps.continueTo', { app })}
            actionFunction={handleContinue}
            useLoading={opening}
            buttonStyles={{
              ...CENTER,
              opacity: micros > 0 ? 1 : HIDDEN_OPACITY,
            }}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
  },
  from: { ...TYPE.rowTitle, marginTop: 14, includeFontPadding: false },
  hero: { alignSelf: 'stretch', marginTop: 6 },
  method: { marginTop: 5 },
  keyboard: { marginVertical: CONTENT_KEYBOARD_OFFSET },
});
