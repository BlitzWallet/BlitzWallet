import {
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useGlobalContextProvider } from '../../../../context-store/context';
import { GlobalThemeView, ThemeText } from '../../../functions/CustomElements';
import HomeNav from './navBar';
import { useNavigation } from '@react-navigation/native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStatus } from '../../../../context-store/appStatus';
import { useSparkWallet } from '../../../../context-store/sparkContext';
import { hasKnownBalance } from '../../../functions/spark/balanceEngine';
import GetThemeColors from '../../../hooks/themeColors';
import { useGlobalInsets } from '../../../../context-store/insetsProvider';
import BalanceCard, { getAssetBalanceText } from './homeLightning/balanceCard';
import { formatFiat, formatSats } from '../../../functions/displayAmount';
import BalanceActions from './homeLightning/balanceActions';
import ConnectionErrorCard from './homeLightning/connectionErrorCard';
import HomeCard from './homeLightning/homeCard';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  FONT,
  HIDDEN_BALANCE_CLOSE,
  MAX_WEB_CONTENT_WIDTH,
  SIZES,
} from '../../../constants';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  interpolate,
  FadeIn,
  LayoutAnimationConfig,
} from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../../constants/motion';
import { TAB_ITEM_HEIGHT } from '../../../../navigation/tabs';
import { useTabScrollToTop } from '../../../../navigation/tabs/useTabScrollToTop';
import { useUserBalanceContext } from '../../../../context-store/userBalanceContext';
import AmountHero from '../../../functions/CustomElements/redesign/AmountHero';
import { useNodeContext } from '../../../../context-store/nodeContext';
import Disc from '../../../functions/CustomElements/redesign/Disc';
import SkeletonBar from '../../../functions/CustomElements/redesign/SkeletonBar';
import {
  TokensIconRow,
  TokensNameRow,
  getWalletTokens,
} from '../../../functions/lrc20/utils';
import { useFlashnet } from '../../../../context-store/flashnetContext';
import {
  homeTotalFiat,
  isUsableRate,
  resolveDisplayUsdRate,
} from '../../../functions/money';
import handleDBStateChange from '../../../functions/handleDBStateChange';
import TopFade from '../../../functions/CustomElements/redesign/TopFade';
import ListCard from '../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../functions/CustomElements/redesign/ListRow';

const PRICE_WAIT_MS = 10000;

const MemoizedStickyNavbarContainer = memo(
  function MemoizedStickyNavbarContainer({
    backgroundColor,
    onLayout,
    navbarHeight,
    totalBalance,
    balanceOpacityStyle,
  }) {
    return (
      <View
        onLayout={onLayout}
        style={[
          styles.navbarContainer,
          {
            backgroundColor,
          },
        ]}
      >
        <TopFade height={navbarHeight} solid={0} />
        <View style={styles.navbarContent}>
          <HomeNav />
          <Animated.View
            style={[styles.navbarBalance, balanceOpacityStyle]}
            pointerEvents="none"
          >
            <ThemeText
              styles={styles.navbarBalanceText}
              content={totalBalance}
            />
          </Animated.View>
        </View>
      </View>
    );
  },
);

export default function HomeLightning() {
  const reduced = useReducedMotion();
  const { fiatStats, usdFiatStats } = useNodeContext();
  const {
    sparkInformation,
    showTokensInformation,
    tokensImageCache,
    sparkConnectionError,
  } = useSparkWallet();
  const { poolInfo, swapUSDPriceDollars } = useFlashnet();

  const { bitcoinBalance, totalSatValue, dollarBalanceToken } =
    useUserBalanceContext();

  const { masterInfoObject, setMasterInfoObject, toggleMasterInfoObject } =
    useGlobalContextProvider();
  const { isConnectedToTheInternet } = useAppStatus();
  const scrollViewRef = useRef(null);
  const { bottomPadding } = useGlobalInsets();
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { backgroundColor } = GetThemeColors();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  const showBackupWalletWarning =
    !masterInfoObject?.isChildAccount && !masterInfoObject?.didViewSeedPhrase;

  const showWalletConnectionError =
    !isConnectedToTheInternet ||
    (sparkInformation.didConnect === false && !!sparkConnectionError);
  // Connected, but the first Breez sync could not reach Spark.
  const showSyncError =
    !!sparkInformation.syncFailed && !sparkInformation.didSync;
  // Show a balance the wallet already holds without waiting for the first sync
  // to finish; on an error, fall back to the cached snapshot.
  const isWalletLoaded =
    hasKnownBalance(sparkInformation) ||
    ((showWalletConnectionError || showSyncError) &&
      !!sparkInformation.balanceUpdatedAt);
  // Total includes dollars, which need the pool price to convert (R2). Flashnet
  // retries forever, so stop waiting after a while: until the price arrives the
  // total counts Bitcoin only, and the Dollars tile still reads right.
  const isWaitingForPrice =
    isWalletLoaded && dollarBalanceToken > 0 && !poolInfo?.currentPriceAInB;
  const [didPriceTimeOut, setDidPriceTimeOut] = useState(false);
  useEffect(() => {
    if (!isWaitingForPrice) return;
    const timeout = setTimeout(() => setDidPriceTimeOut(true), PRICE_WAIT_MS);
    return () => clearTimeout(timeout);
  }, [isWaitingForPrice]);
  const isTotalLoaded =
    isWalletLoaded &&
    (!isWaitingForPrice ||
      didPriceTimeOut ||
      showWalletConnectionError ||
      showSyncError);
  const isHidden = masterInfoObject.userBalanceDenomination === 'hidden';
  const btcOnly = !!masterInfoObject.bitcoinOnlyMode;
  // Fiat mode shows the total at market rates (display only; totalSatValue and
  // dollarBalanceSat stay pool-valued). Null -> render the sats total instead.
  const isFiatMode = masterInfoObject.userBalanceDenomination === 'fiat';
  const totalFiat = isFiatMode
    ? homeTotalFiat({
        btcSats: bitcoinBalance,
        usdbDollars: dollarBalanceToken,
        rate: isUsableRate(fiatStats, masterInfoObject.fiatCurrency)
          ? fiatStats
          : null,
        usdRate: resolveDisplayUsdRate(usdFiatStats, swapUSDPriceDollars),
      })
    : null;
  const ctx = { masterInfoObject, fiatStats };
  // Floored like the balance cards it sums (S-5).
  const heroAmount =
    totalFiat == null
      ? formatSats(totalSatValue, ctx, {
          as: isFiatMode ? 'sats' : 'user',
          reveal: true,
        })
      : formatFiat(totalFiat, masterInfoObject.fiatCurrency, ctx, {
          floor: true,
        });
  // Bitcoin-only: the other unit under the hero (fiat, or sats in fiat mode).
  const secondaryAmount = !btcOnly
    ? null
    : isFiatMode
    ? formatSats(totalSatValue, ctx, { as: 'sats' })
    : isUsableRate(fiatStats, masterInfoObject.fiatCurrency)
    ? formatSats(totalSatValue, ctx, { as: 'fiat', floor: true })
    : null;
  const saveTimeoutRef = useRef(null);
  const initialValueRef = useRef(masterInfoObject.userBalanceDenomination);
  const scrollY = useSharedValue(0);
  const [navbarHeight, setNavbarHeight] = useState(0);

  const hasMoreThanUSDB = !!getWalletTokens(sparkInformation.tokens).length;

  const BALANCE_FADE_START = navbarHeight;
  const BALANCE_FADE_END = 100;

  useTabScrollToTop(scrollViewRef);

  const onScroll = useAnimatedScrollHandler({
    onScroll: event => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const balanceOpacityStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      scrollY.value,
      [BALANCE_FADE_START, BALANCE_FADE_END],
      [0, 1],
      'clamp',
    );

    const translateY = interpolate(
      scrollY.value,
      [BALANCE_FADE_START, BALANCE_FADE_END],
      [10, 0],
      'clamp',
    );

    return {
      opacity,
      transform: [{ translateY }],
    };
  });

  const handleNavbarLayout = useCallback(event => {
    const { height } = event.nativeEvent.layout;
    setNavbarHeight(height);
  }, []);

  const handleBackupRecovery = () =>
    navigate.navigate('SettingsContentHome', { for: 'backup wallet' });

  const handleBalanceChange = () => {
    if (!isConnectedToTheInternet) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('errormessages.nointernet'),
      });
      return;
    }
    if (!isWalletLoaded) return;

    const next = { sats: 'fiat', fiat: 'hidden' }[
      masterInfoObject.userBalanceDenomination
    ];
    handleDBStateChange(
      { userBalanceDenomination: next || 'sats' },
      setMasterInfoObject,
      toggleMasterInfoObject,
      saveTimeoutRef,
      initialValueRef,
    );
  };

  const handleBalance = asset => navigate.navigate('BalancePage', { asset });
  const handleTokens = () => navigate.navigate('TokensPage');

  const scrollViewContainerStyles = useMemo(() => {
    return {
      flexGrow: 1,
      paddingBottom: bottomPadding + TAB_ITEM_HEIGHT + 25,
    };
  }, [bottomPadding]);

  const renderPage = children => (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <Animated.ScrollView
          alwaysBounceVertical={false}
          ref={scrollViewRef}
          // refreshControl={refreshControl}
          onScroll={onScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={scrollViewContainerStyles}
          stickyHeaderIndices={[0]}
        >
          <MemoizedStickyNavbarContainer
            backgroundColor={backgroundColor}
            onLayout={handleNavbarLayout}
            navbarHeight={navbarHeight}
            totalBalance={isHidden ? HIDDEN_BALANCE_CLOSE : heroAmount}
            balanceOpacityStyle={balanceOpacityStyle}
          />
          {children}
        </Animated.ScrollView>
      </View>
    </GlobalThemeView>
  );

  const alertCards = (
    <>
      <ConnectionErrorCard
        visible={showWalletConnectionError || showSyncError}
        isSyncError={!showWalletConnectionError && showSyncError}
      />
      {showBackupWalletWarning && (
        <HomeCard
          onPress={handleBackupRecovery}
          lead={
            <Disc
              icon={'AlertTriangle'}
              size={44}
              iconSize={20}
              tone="danger"
            />
          }
          title={t('wallet.homeLightning.home.backupTitle')}
          sub={t('wallet.homeLightning.home.backupSub')}
        />
      )}
    </>
  );

  const tokensCard = showTokensInformation && hasMoreThanUSDB && (
    <ListCard>
      <ListRow
        onPress={handleTokens}
        lead={
          <TokensIconRow
            tokens={sparkInformation.tokens}
            tokensImageCache={tokensImageCache}
          />
        }
        title={t('constants.tokens')}
        sub={TokensNameRow(sparkInformation.tokens, t)}
        titleStyle={styles.title}
        subStyle={styles.sub}
      />
    </ListCard>
  );

  // Bitcoin-only Home: one balance, centred, over large Send/Receive tiles.
  // The whole balance block (hero + other unit) toggles hidden.
  if (btcOnly) {
    return renderPage(
      <>
        <View style={styles.amountCentered}>
          <LayoutAnimationConfig skipEntering>
            {isTotalLoaded ? (
              <Animated.View
                key={isHidden ? 'hidden' : 'shown'}
                entering={enterAnim(
                  FadeIn.duration(isHidden ? 150 : 250),
                  reduced,
                )}
              >
                <TouchableOpacity
                  testID="home-total-balance"
                  onPress={handleBalanceChange}
                  style={styles.balanceBlockCentered}
                >
                  <AmountHero
                    amountSize={AMOUNT_HERO_SIZE.primary}
                    amount={heroAmount}
                    formatAmount={false}
                    isHidden={isHidden}
                  />
                  {!isHidden && !!secondaryAmount && (
                    <ThemeText
                      content={secondaryAmount}
                      variant={'hint'}
                      styles={styles.secondaryAmount}
                    />
                  )}
                </TouchableOpacity>
              </Animated.View>
            ) : (
              <>
                <SkeletonBar width={176} height={46} borderRadius={14} />
                <View style={styles.secondarySkeleton}>
                  <SkeletonBar width={110} height={24} borderRadius={10} />
                </View>
              </>
            )}
          </LayoutAnimationConfig>
        </View>
        <View style={styles.footerBtcOnly}>
          {alertCards}
          {tokensCard}
          <BalanceActions tiles />
        </View>
      </>,
    );
  }

  return renderPage(
    <>
      <ThemeText
        content={t('constants.total_balance')}
        variant={'hint'}
        styles={styles.amountLabel}
      />
      <View style={styles.amount}>
        <LayoutAnimationConfig skipEntering>
          {isTotalLoaded ? (
            <Animated.View
              key={isHidden ? 'hidden' : 'shown'}
              entering={enterAnim(
                FadeIn.duration(isHidden ? 150 : 250),
                reduced,
              )}
            >
              <TouchableOpacity
                testID="home-total-balance"
                onPress={handleBalanceChange}
              >
                <AmountHero
                  amountSize={AMOUNT_HERO_SIZE.primary}
                  amount={heroAmount}
                  formatAmount={false}
                  isHidden={isHidden}
                />
              </TouchableOpacity>
            </Animated.View>
          ) : (
            <SkeletonBar width={176} height={46} borderRadius={14} />
          )}
        </LayoutAnimationConfig>
      </View>
      <BalanceActions />

      <View style={styles.footer}>
        {alertCards}
        <View style={styles.metricsRow}>
          <BalanceCard
            onPress={() => handleBalance('dollars')}
            isBitcoin={false}
            label={t('constants.dollars_upper')}
            isHidden={isHidden}
            isLoading={!isWalletLoaded}
            amount={getAssetBalanceText({
              isBitcoin: false,
              amount: dollarBalanceToken,
              masterInfoObject,
              fiatStats,
            })}
          />

          <BalanceCard
            onPress={() => handleBalance('bitcoin')}
            isBitcoin={true}
            label={t('constants.bitcoin_upper')}
            isHidden={isHidden}
            isLoading={!isWalletLoaded}
            amount={getAssetBalanceText({
              isBitcoin: true,
              amount: bitcoinBalance,
              masterInfoObject,
              fiatStats,
            })}
          />
        </View>
        {tokensCard}
      </View>
    </>,
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  amountLabel: {
    fontFamily: FONT.Title_Medium,
    marginTop: 46,
    fontSize: 14,
    includeFontPadding: false,
  },
  amount: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    height: 84,
    marginBottom: 24,
  },
  footer: {
    marginTop: 'auto',
    paddingTop: 24,
    gap: 12,
  },
  amountCentered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 84,
  },
  footerBtcOnly: { gap: 12 },
  balanceBlockCentered: { alignItems: 'center' },
  secondarySkeleton: { height: 28, marginTop: 8, justifyContent: 'center' },
  secondaryAmount: {
    fontFamily: FONT.Title_Medium,
    fontSize: SIZES.large,
    lineHeight: 28,
    includeFontPadding: false,
    marginTop: 8,
    marginBottom: 10,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  navbarContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 10,
  },
  navbarContent: { width: '100%', zIndex: 11 },
  navbarBalance: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1,
  },
  navbarBalanceText: {
    fontSize: SIZES.large,
    includeFontPadding: false,
  },
  title: {
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    fontSize: 15,
  },
  sub: { fontSize: 13, includeFontPadding: false },
});
