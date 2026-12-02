import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import SheetHeader from '../../../../functions/CustomElements/redesign/SheetHeader';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import PickRow from '../../../../functions/CustomElements/redesign/PickRow';
import CurrencyIcon, {
  ASSET_ICON_ROW,
  ASSET_ROW_HEIGHT,
  assetDividerInset,
} from '../../../../functions/CustomElements/redesign/CurrencyIcon';

// Picks what the gift holds (BTC or USD), separate from what pays for it.
export default function GiftCurrencyHalfModal({
  selectedOption,
  onSelectOption,
  handleBackPressFunction,
}) {
  const { t } = useTranslation();

  const select = value => {
    onSelectOption?.(value);
    handleBackPressFunction?.();
  };

  return (
    <View>
      <SheetHeader
        first
        title={t('screens.inAccount.giftPages.createGift.currencyHeader')}
      />
      <ListCard dividerInset={assetDividerInset(ASSET_ICON_ROW)}>
        <PickRow
          lead={<CurrencyIcon size={ASSET_ICON_ROW} isBitcoin />}
          minHeight={ASSET_ROW_HEIGHT}
          title={t('screens.inAccount.giftPages.createGift.bitcoinGift')}
          selected={selectedOption === 'BTC'}
          onPress={() => select('BTC')}
        />
        <PickRow
          lead={<CurrencyIcon size={ASSET_ICON_ROW} />}
          minHeight={ASSET_ROW_HEIGHT}
          title={t('screens.inAccount.giftPages.createGift.dollarGift')}
          selected={selectedOption === 'USD'}
          onPress={() => select('USD')}
        />
      </ListCard>
    </View>
  );
}
