import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { CENTER } from '../../constants';
import GlobalThemeView from '../../functions/CustomElements/globalThemeView';
import CustomScrollView from '../../functions/CustomElements/scrollView';
import TopBar from '../../functions/CustomElements/redesign/TopBar';
import Note from '../../functions/CustomElements/redesign/Note';
import BottomActions from '../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../functions/CustomElements/redesign/BottomFade';
import { formatFiat } from '../../functions/displayAmount';
import { initializeAddressProcess } from '../../functions/receiveBitcoin/addressGeneration';
import { shareMessage } from '../../functions/handleShare';
import {
  ACCUMULATION_CHAINS,
  formatMinimumUsd,
} from '../../constants/accumulationAddresses';
import { useAccumulationAddresses } from '../../hooks/useAccumulationAddresses';
import useQrSize from '../../hooks/useQrSize';
import { useGlobalContextProvider } from '../../../context-store/context';
import { useFlashnet } from '../../../context-store/flashnetContext';
import { useSparkWallet } from '../../../context-store/sparkContext';
import { useActiveCustodyAccount } from '../../../context-store/activeAccount';
import { useKeysContext } from '../../../context-store/keys';
import { useGlobalInsets } from '../../../context-store/insetsProvider';
import {
  ReceiveActions,
  ReceiveQrCard,
  shortAddress,
} from '../../components/admin/homeComponents/receiveBitcoin/receiveParts';
import { FADE_TOP } from '../../functions/CustomElements/redesign/TopFade';

// No-amount address QR (Receive.dc.html "Bitcoin address", ReceiveMore.dc.html
// "USDT on Tron", "Tokens"). Params:
//   { selectedRecieveOption: 'Bitcoin' }                       Bitcoin address
//   { selectedRecieveOption: 'spark', fromTokens: true }       Spark tokens
//   { selectedRecieveOption: 'Stablecoins', sourceChain,
//     sourceAsset, destinationAsset }                          USDT/USDC, cbBTC
export default function ReceiveAddressPage(props) {
  const config = props.route.params;
  const option = config.selectedRecieveOption.toLowerCase();
  const isStable = option === 'stablecoins';
  const isBitcoin = option === 'bitcoin';

  const navigate = useNavigation();
  const { t } = useTranslation();
  const { bottomPadding } = useGlobalInsets();
  const { masterInfoObject } = useGlobalContextProvider();
  const { swapLimits, poolInfoRef } = useFlashnet();
  const { sparkInformation } = useSparkWallet();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { contactsPrivateKey, publicKey: contactsPublicKey } = useKeysContext();
  const { createAddress } = useAccumulationAddresses();

  const { qrSize, contentWidth } = useQrSize();
  const chain = ACCUMULATION_CHAINS.find(c => c.id === config.sourceChain);

  const [addressState, setAddressState] = useState({
    generatedAddress: '',
    isGeneratingInvoice: true,
    errorMessageText: { type: null, text: '' },
  });
  // Flashnet's route floor for this sourceChain/sourceAsset; null hides the row.
  const [minimum, setMinimum] = useState(null);

  // Same address rules as the old deposit QR view (depositQRView.js):
  // stablecoin routes fetch the standing deposit address (the hook falls back
  // to the cached one on transient errors); everything else goes through
  // initializeAddressProcess.
  useEffect(() => {
    let cancelled = false;
    const finish = (generatedAddress, errorText) => {
      if (cancelled) return;
      setAddressState({
        generatedAddress: generatedAddress || '',
        isGeneratingInvoice: false,
        errorMessageText: { type: errorText ? 'stop' : null, text: errorText },
      });
    };

    if (isStable) {
      const triple = {
        sourceChain: config.sourceChain,
        sourceAsset: config.sourceAsset,
        destinationAsset: config.destinationAsset,
      };
      createAddress(triple)
        .then(result => {
          const deposit = result?.address?.depositAddress;
          if (!result?.error && deposit) {
            if (!cancelled)
              setMinimum(formatMinimumUsd(result.address.effectiveMinimum));
            return finish(deposit);
          }
          finish(
            '',
            result?.error === 'route_unavailable'
              ? 'screens.accumulationAddresses.errors.routeUnavailable'
              : result?.error === 'paused'
              ? 'screens.accumulationAddresses.errors.paused'
              : 'screens.accumulationAddresses.errors.createFailed',
          );
        })
        .catch(() =>
          finish('', 'screens.accumulationAddresses.errors.createFailed'),
        );
      return () => {
        cancelled = true;
      };
    }

    initializeAddressProcess({
      userBalanceDenomination: masterInfoObject.userBalanceDenomination,
      receivingAmount: 0,
      description: undefined,
      masterInfoObject,
      setAddressState: updater => {
        if (!cancelled) setAddressState(updater);
      },
      selectedRecieveOption: config.selectedRecieveOption,
      navigate,
      signer: null,
      currentWalletMnemoinc,
      sparkInformation,
      endReceiveType: 'BTC',
      swapLimits,
      setInitialSendAmount: () => {},
      userReceiveAmount: 0,
      poolInfoRef,
      isHoldInvoice: false,
      holdExpirySeconds: 2592000,
      contactsPrivateKey,
      contactsPublicKey,
      createAddress,
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const usd = amount => formatFiat(Number(amount), 'USD', { masterInfoObject });

  const info = (title, body) => () =>
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'receiveInfo',
      title,
      body,
    });

  const openAddressSheet = () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'sendAddress',
      address: address,
      isReceive: true,
      title: t(
        `receive.address_share_${
          isBitcoin ? 'bitcoin' : isStable ? 'stablecoin' : 'tokens'
        }`,
      ),
      sliderHight: 0.6,
    });
  };

  const title = isBitcoin
    ? t('receive.bitcoinAddress')
    : isStable
    ? t('wallet.halfModal.stablecoinSelectedTitle', {
        curr: config.sourceAsset,
        chain: chain?.label,
      })
    : t('receive.receiveTokens');

  const rows = isBitcoin
    ? [
        {
          label: t('receive.networkFee'),
          value: t('receive.fromTheAmount'),
          onPress: info(t('receive.networkFee'), t('receive.networkFeeInfo')),
        },
        {
          label: t('receive.arrives'),
          value: t('receive.afterConfirmations'),
          onPress: info(t('receive.arrives'), t('receive.arrivesInfoBitcoin')),
        },
      ]
    : isStable
    ? [
        ...(minimum
          ? [
              {
                label: t('receive.minimum'),
                value: minimum,
                onPress: info(
                  t('receive.minimum'),
                  t('screens.accumulationAddresses.detail.minimum', {
                    amount: minimum,
                  }),
                ),
              },
            ]
          : []),
        {
          label: t('receive.fee'),
          value: t('receive.aboutOnePercent'),
          onPress: info(
            t('receive.fee'),
            t(
              config.destinationAsset === 'BTC'
                ? 'wallet.halfModal.depositFeePopup_accumulation_bitcoin'
                : 'wallet.halfModal.depositFeePopup_stablecoins',
            ),
          ),
        },
        {
          label: t('receive.arrives'),
          value: t('receive.inAFewMinutes'),
          onPress: info(
            t('receive.arrives'),
            t('receive.arrivesInfoStable', { chain: chain?.label }),
          ),
        },
      ]
    : [];

  const warning = isBitcoin
    ? t('receive.bitcoinWarning', { amount: usd(50) })
    : isStable
    ? t('receive.stableWarning', {
        asset: config.sourceAsset,
        chain: chain?.label,
      })
    : t('receive.tokensWarning');

  const address = addressState.generatedAddress;

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar fade title={title} />
        <CustomScrollView contentContainerStyle={styles.scroll}>
          <ReceiveQrCard
            onPress={openAddressSheet}
            value={address}
            size={qrSize}
            loading={addressState.isGeneratingInvoice}
            errorText={
              addressState.errorMessageText?.text
                ? t(addressState.errorMessageText.text)
                : ''
            }
            caption={shortAddress(address)}
            rows={rows}
            removeCard
          />
        </CustomScrollView>
        <BottomActions overlap={false}>
          <View style={styles.warning}>
            <Note tone="warn" text={warning} />
          </View>
          <ReceiveActions
            value={address}
            onShare={() => shareMessage({ message: address })}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: FADE_TOP,
    paddingBottom: FADE,
  },
  warning: { marginBottom: 16 },
});
