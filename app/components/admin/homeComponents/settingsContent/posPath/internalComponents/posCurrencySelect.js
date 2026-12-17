import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import CustomScrollView from '../../../../../../functions/CustomElements/scrollView';
import { useTranslation } from 'react-i18next';
import { useAppStatus } from '../../../../../../../context-store/appStatus';
import { fiatCurrencies } from '../../../../../../functions/currencyOptions';
import SheetHeader from '../../../../../../functions/CustomElements/redesign/SheetHeader';
import SearchField from '../../../../../../functions/CustomElements/redesign/SearchField';
import ListCard, {
  ListDivider,
} from '../../../../../../functions/CustomElements/redesign/ListCard';
import CurrencyRow from '../../../currencyPicker/currencyRow';
import EmptyState from '../../../../../../functions/CustomElements/redesign/EmptyState';

// Store currency picker for Point of sale (same rows as Settings › Currency).
export default function POSCurrencySelect({
  currentCurrency,
  onSelectCurrency,
  handleBackPressFunction,
  setContentHeight,
  setIsKeyboardActive,
}) {
  const { t } = useTranslation();
  const { screenDimensions } = useAppStatus();
  const [search, setSearch] = useState('');
  const [pinnedCurrency] = useState(currentCurrency);

  useEffect(() => {
    setContentHeight(screenDimensions.height * 0.7);
  }, [setContentHeight, screenDimensions.height]);

  const currencies = useMemo(() => {
    const sorted = [...fiatCurrencies].sort((a, b) => a.id.localeCompare(b.id));
    const current = sorted.find(currency => currency.id === pinnedCurrency);
    const ordered = current
      ? [current, ...sorted.filter(currency => currency !== current)]
      : sorted;
    const term = search.toLowerCase();
    return ordered.filter(
      currency =>
        currency.info.name.toLowerCase().includes(term) ||
        currency.id.toLowerCase().startsWith(term),
    );
  }, [pinnedCurrency, search]);

  const handleSelect = useCallback(
    currencyId => {
      handleBackPressFunction();
      if (currencyId !== currentCurrency) onSelectCurrency?.(currencyId);
    },
    [currentCurrency, handleBackPressFunction, onSelectCurrency],
  );

  const renderItem = useCallback(
    ({ item }) => (
      <CurrencyRow
        currency={item}
        isSelected={item.id === currentCurrency}
        onSelect={handleSelect}
      />
    ),
    [currentCurrency, handleSelect],
  );

  return (
    <View style={styles.container}>
      <SheetHeader
        first
        title={t('settings.posPath.settings.currencySheetTitle')}
      />
      <SearchField
        pill
        value={search}
        onChangeText={setSearch}
        placeholder={t('settings.fiatCurrency.placeholderText')}
        onFocus={() => setIsKeyboardActive?.(true)}
        onBlur={() => setIsKeyboardActive?.(false)}
      />
      <ListCard tone="flush" style={styles.card}>
        <FlatList
          renderScrollComponent={props => <CustomScrollView {...props} />}
          data={currencies}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
          initialNumToRender={15}
          ItemSeparatorComponent={CurrencySeparator}
          ListEmptyComponent={
            <View style={styles.empty}>
              <EmptyState
                icon="Search"
                title={t('constants.noSearchResults')}
                sub={t('constants.noSearchResultsSub')}
              />
            </View>
          }
        />
      </ListCard>
    </View>
  );
}

const keyExtractor = currency => currency.id;

function CurrencySeparator() {
  return <ListDivider inset={52} />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  card: { flex: 1, marginTop: 16 },
  empty: { marginTop: 32 },
});
