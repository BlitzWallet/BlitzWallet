import { useIsFocused, useNavigation } from '@react-navigation/native';
import {
  SectionList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { CENTER, MAX_WEB_CONTENT_WIDTH, TYPE } from '../../constants';
import { GlobalThemeView } from '../../functions/CustomElements';
import { useTranslation } from 'react-i18next';
import { useGlobalContextProvider } from '../../../context-store/context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSparkWallet } from '../../../context-store/sparkContext';
import { useActivitySeen } from '../../../context-store/activitySeen';
import { useFlashnet } from '../../../context-store/flashnetContext';
import {
  getActionIndex,
  getFilteredTransactions,
} from '../../functions/spark/transactions';
import TopBar, {
  TOPBAR_SIDE,
} from '../../functions/CustomElements/redesign/TopBar';
import IconButton from '../../functions/CustomElements/redesign/IconButton';
import EmptyState from '../../functions/CustomElements/redesign/EmptyState';
import SectionHeader from '../../functions/CustomElements/redesign/SectionHeader';
import ListCard, {
  ListDivider,
} from '../../functions/CustomElements/redesign/ListCard';
import ActivityRow, {
  ActivityRowSkeleton,
  buildActivitySections,
} from '../../components/admin/homeComponents/viewAllComponents/activityRow';
import { FONT } from '../../constants/theme';
import { exportTransactionsCsv } from '../../components/admin/homeComponents/exportTransactions/exportTracker';
import TxFilterHalfModal from '../../components/admin/homeComponents/homeLightning/txFilterHalfModal';
import useAfterTransition from '../../hooks/useAfterTransition';
import {
  FADE_TOP,
  FADE_TOP_BUFFER,
} from '../../functions/CustomElements/redesign/TopFade';
import { useGlobalInsets } from '../../../context-store/insetsProvider';
import FullLoadingScreen from '../../functions/CustomElements/loadingScreen';

const EMPTY_FILTER = { directions: [], dateRange: null, types: [] };
const NS = 'screens.inAccount.viewAllTxPage';
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

// Rows sit in a per-row ListCard so the SectionList stays virtualised; only
// the first/last row of a day keeps the card's rounded corners.
const ActivitySeparator = () => (
  <ListCard style={styles.middleRow}>
    <ListDivider inset={68} />
  </ListCard>
);

export default function ViewAllTxPage() {
  const navigate = useNavigation();
  const isFocused = useIsFocused();
  const [currentFilter, setCurrentFilter] = useState(EMPTY_FILTER);
  // Tagged with its account so another wallet's rows are never rendered.
  const [result, setResult] = useState(null);
  // Suppressed swap legs, read with the rows so both lists agree.
  const [actionIndex, setActionIndex] = useState(null);
  const {
    sparkInformation,
    showTokensInformation,
    txsVersion,
    historyStatus,
    retryHistorySync,
  } = useSparkWallet();
  const rawTxs =
    result?.accountId === sparkInformation.identityPubKey ? result.rows : null;
  const { hasUnseenActivity, markActivitySeen } = useActivitySeen();
  const { poolInfoRef, swapLimits } = useFlashnet();
  const { masterInfoObject } = useGlobalContextProvider();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const requestIdRef = useRef(0);
  const { t } = useTranslation();
  const { bottomPadding } = useGlobalInsets();
  const userBalanceDenomination = masterInfoObject.userBalanceDenomination;

  // Skeleton shows while the push animation runs; the SQL read waits for it.
  const isReady = useAfterTransition();

  // Opening the activity list acknowledges external incoming payments.
  // hasUnseenActivity re-runs this when another lands while the list is open.
  useEffect(() => {
    if (isFocused) markActivitySeen();
  }, [isFocused, hasUnseenActivity, markActivitySeen]);

  // txsVersion bumps on every new or updated payment: the reload signal.
  useEffect(() => {
    if (!sparkInformation.identityPubKey || !isReady) return;
    const requestId = ++requestIdRef.current;
    Promise.all([
      getFilteredTransactions(currentFilter, {
        accountId: sparkInformation.identityPubKey,
      }),
      getActionIndex(),
    ]).then(([rows, index]) => {
      if (requestId !== requestIdRef.current) return;
      setActionIndex(index);
      setResult({
        accountId: sparkInformation.identityPubKey,
        rows: rows || [],
      });
    });
  }, [currentFilter, sparkInformation.identityPubKey, txsVersion, isReady]);

  const sections = useMemo(
    () =>
      rawTxs &&
      buildActivitySections({
        transactions: rawTxs,
        tokens: sparkInformation.tokens,
        enabledLRC20: showTokensInformation,
        t,
        actionIndex,
      }),
    [rawTxs, sparkInformation.tokens, showTokensInformation, t, actionIndex],
  );

  const applyFilter = useCallback(filter => {
    setResult(null);
    setCurrentFilter(filter);
  }, []);

  const handleExport = async () => {
    let errorMessage = null;
    try {
      const response = await exportTransactionsCsv({
        accountId: sparkInformation.identityPubKey,
        tokens: sparkInformation.tokens,
        t,
      });
      if (response && !response.success) errorMessage = response.error;
    } catch (err) {
      console.log(err);
      errorMessage = 'errormessages.createTransactionsFileError';
    }
    if (!errorMessage) return;
    return () =>
      navigate.navigate('ErrorScreen', {
        errorMessage,
        useTranslationString: true,
      });
  };

  const openActions = () =>
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'ActionsHalfModal',
      actions: [
        {
          icon: 'Download',
          title: t(`${NS}.exportTitle`),
          onPress: handleExport,
        },
        {
          icon: 'ListFilter',
          title: t(`${NS}.filterTitle`),
          stepHeight: 680,
          renderStep: stepProps => (
            <TxFilterHalfModal
              currentFilter={currentFilter}
              onSelectFilter={applyFilter}
              {...stepProps}
            />
          ),
        },
      ],
    });

  const hasActiveFilters =
    currentFilter.directions.length > 0 ||
    currentFilter.dateRange !== null ||
    currentFilter.types.length > 0;

  const renderItem = useCallback(
    ({ item, index, section }) => (
      <ListCard
        style={[
          index > 0 && styles.squareTop,
          index < section.data.length - 1 && styles.squareBottom,
        ]}
      >
        <ActivityRow
          item={item}
          navigate={navigate}
          userBalanceDenomination={userBalanceDenomination}
          tokens={sparkInformation.tokens}
          poolInfoRef={poolInfoRef}
          swapLimits={swapLimits}
        />
      </ListCard>
    ),
    [
      navigate,
      userBalanceDenomination,
      sparkInformation.tokens,
      poolInfoRef,
      swapLimits,
    ],
  );

  const renderSectionHeader = useCallback(
    ({ section }) => (
      <SectionHeader
        title={section.title}
        style={
          section === sections[0] &&
          (hasActiveFilters ? styles.firstFiltered : styles.first)
        }
      />
    ),
    [sections, hasActiveFilters],
  );

  // A failed wallet connect leaves no identity to read rows for.
  const showHistoryError =
    historyStatus === 'failed' &&
    (sections?.length === 0 || !sparkInformation.identityPubKey);

  if (showHistoryError) {
    return (
      <GlobalThemeView edgeToEdge useStandardWidth={true}>
        <View style={[styles.container, { width: contentWidth }]}>
          <TopBar
            sideWidth={TOPBAR_SIDE.twoIcons}
            fade
            title={t(`${NS}.title`)}
          />

          <View style={styles.emptyContainer}>
            <EmptyState
              icon="WifiOff"
              title={t(`${NS}.historyErrorTitle`)}
              sub={t(`${NS}.historyErrorSub`)}
              onRetry={retryHistorySync}
            />
          </View>
        </View>
      </GlobalThemeView>
    );
  }

  if (historyStatus === 'loading') {
    return (
      <GlobalThemeView edgeToEdge useStandardWidth={true}>
        <View style={[styles.container, { width: contentWidth }]}>
          <TopBar
            sideWidth={TOPBAR_SIDE.twoIcons}
            fade
            title={t(`${NS}.title`)}
          />
          <FullLoadingScreen text={t(`${NS}.downloadingHistory`)} />
        </View>
      </GlobalThemeView>
    );
  }

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          sideWidth={TOPBAR_SIDE.twoIcons}
          fade
          title={t(`${NS}.title`)}
          right={
            <>
              <IconButton
                icon={'ChartColumn'}
                label={`${NS}.insightsLabel`}
                onPress={() => navigate.navigate('AnalyticsStack')}
              />
              <IconButton
                icon={'Ellipsis'}
                label={`${NS}.moreOptionsLabel`}
                showActiveDot={hasActiveFilters}
                onPress={openActions}
              />
            </>
          }
        />
        {!sections ? (
          <ListCard style={styles.skeleton}>
            {SKELETON_ROWS.map(key => (
              <ActivityRowSkeleton key={key} />
            ))}
          </ListCard>
        ) : !sections.length ? (
          <View style={styles.emptyContainer}>
            <EmptyState
              icon="Clock"
              title={t(
                hasActiveFilters
                  ? `${NS}.noFilterResultsTitle`
                  : `${NS}.noTxHistoryTitle`,
              )}
              sub={t(
                hasActiveFilters
                  ? `${NS}.noFilterResultsSub`
                  : `${NS}.noTxHistorySub`,
              )}
            />
          </View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={item => item.id}
            renderItem={renderItem}
            renderSectionHeader={renderSectionHeader}
            ItemSeparatorComponent={ActivitySeparator}
            stickySectionHeadersEnabled={false}
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={11}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: bottomPadding },
            ]}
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
  emptyContainer: {
    flex: 1,
    paddingTop: 160,
  },
  listContent: { paddingTop: FADE_TOP },
  skeleton: { marginTop: FADE_TOP },
  squareTop: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  squareBottom: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  middleRow: { borderRadius: 0 },
  first: { marginTop: 0 },
  firstFiltered: { marginTop: 0 },
  filterBar: {
    marginTop: FADE_TOP + FADE_TOP_BUFFER,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: 2,
    columnGap: 12,
    marginBottom: 10,
  },
  filterText: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.label,
    includeFontPadding: false,
    flexShrink: 1,
  },
  clearButton: {
    minHeight: 44,
    paddingLeft: 16,
    paddingRight: 12,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
