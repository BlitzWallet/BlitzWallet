import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import CurrencyIcon, {
  ASSET_ICON_ROW,
  ASSET_ROW_HEIGHT,
  assetDividerInset,
} from '../../../../../functions/CustomElements/redesign/CurrencyIcon';
import SheetHeader from '../../../../../functions/CustomElements/redesign/SheetHeader';
import ListCard from '../../../../../functions/CustomElements/redesign/ListCard';
import PickRow from '../../../../../functions/CustomElements/redesign/PickRow';
import { useGlobalContextProvider } from '../../../../../../context-store/context';

export default function SelectContactRequestCurrency({
  selectedRecieveOption,
  handleBackPressFunction,
  setContentHeight,
  fromPage,
  onSelectMethod,
}) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { masterInfoObject } = useGlobalContextProvider();

  const selectSendingBalance = term => {
    const selected = term || selectedRecieveOption;
    if (onSelectMethod) {
      onSelectMethod(selected);
      handleBackPressFunction();
      return;
    }
    handleBackPressFunction(() =>
      navigate.popTo(
        fromPage || 'SendAndRequestPage',
        {
          selectedRequestMethod: selected,
        },
        { merge: true },
      ),
    );
  };

  return (
    <View style={styles.innerContainer}>
      <SheetHeader first title={t('contacts.selectCurrencyToRequest.header')} />
      <ListCard dividerInset={assetDividerInset(ASSET_ICON_ROW)}>
        <PickRow
          lead={<CurrencyIcon size={ASSET_ICON_ROW} isBitcoin />}
          onPress={() => selectSendingBalance('BTC')}
          title={t('constants.bitcoin_upper')}
          selected={selectedRecieveOption === 'BTC'}
          minHeight={ASSET_ROW_HEIGHT}
        />
        {!masterInfoObject.bitcoinOnlyMode && (
          <PickRow
            lead={<CurrencyIcon size={ASSET_ICON_ROW} />}
            onPress={() => selectSendingBalance('USD')}
            title={t('constants.dollars_upper')}
            selected={selectedRecieveOption === 'USD'}
            minHeight={ASSET_ROW_HEIGHT}
          />
        )}
      </ListCard>
    </View>
  );
}

const styles = StyleSheet.create({
  innerContainer: {
    flex: 1,
  },
});
