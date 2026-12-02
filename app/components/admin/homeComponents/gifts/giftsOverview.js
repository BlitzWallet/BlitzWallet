import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import {
  CARD_RADIUS,
  CONTENT_KEYBOARD_OFFSET,
  FONT,
  TYPE,
} from '../../../../constants';
import GetThemeColors from '../../../../hooks/themeColors';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useGifts } from '../../../../../context-store/giftContext';
import { useTranslation } from 'react-i18next';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import ThemeText from '../../../../functions/CustomElements/textTheme';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import ProgressBar from '../../../../functions/CustomElements/redesign/ProgressBar';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import { AssetDisc } from '../savings/savingsSheetParts';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import {
  formatGiftAmountWithDust,
  giftAsset,
  giftNumberLabel,
  giftShortDate,
} from './giftDisplay';
import { DustText } from '../../../../functions/CustomElements/redesign/DustChevron';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const GIFT_T = 'screens.inAccount.giftPages.giftsOverview';

const isOver = gift => gift.state === 'Claimed' || gift.state === 'Reclaimed';
const isActive = (gift, now) =>
  !isOver(gift) && gift.state !== 'Expired' && now < gift.expireTime;

export default function GiftsOverview() {
  const navigate = useNavigation();
  const { giftsArray, checkForRefunds, updateGiftList } = useGifts();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const { t } = useTranslation();
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      (async () => {
        const giftList = await updateGiftList();
        await checkForRefunds(giftList);
      })();
    }, [updateGiftList, checkForRefunds]),
  );

  const { tokens } = GetThemeColors();

  const handleRefresh = async () => {
    const giftList = await updateGiftList();
    await checkForRefunds(giftList);
    setRefreshing(false);
  };

  const refreshControl = useMemo(
    () => (
      <RefreshControl
        colors={[tokens.accent]}
        tintColor={tokens.accent}
        refreshing={refreshing}
        onRefresh={handleRefresh}
      />
    ),
    [refreshing, handleRefresh, tokens],
  );

  const { active, past } = useMemo(() => {
    const now = Date.now();
    return {
      active: giftsArray
        .filter(g => isActive(g, now))
        .sort((a, b) => a.expireTime - b.expireTime),
      past: giftsArray.filter(g => !isActive(g, now)),
    };
  }, [giftsArray]);

  const viewGift = gift => {
    if (gift.claimURL)
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'giftQrCode',
        claimURL: gift.claimURL,
        title: titleOf(gift),
      });
    else
      navigate.navigate('ErrorScreen', {
        errorMessage: t(`${GIFT_T}.noClaimURL`),
      });
  };

  const amountOf = gift =>
    formatGiftAmountWithDust({ gift, masterInfoObject, fiatStats });
  const titleOf = gift =>
    gift.description ||
    `${t('constants.gift')} ${giftNumberLabel(gift.giftNum)}`;
  const progressOf = gift =>
    gift.createdTime
      ? 1 -
        (gift.expireTime - Date.now()) / (gift.expireTime - gift.createdTime)
      : 1;
  const endsInText = gift => {
    const diff = gift.expireTime - Date.now();
    if (diff >= DAY)
      return t(`${GIFT_T}.activeEndsIn.days`, {
        count: Math.floor(diff / DAY),
      });
    if (diff >= HOUR)
      return t(`${GIFT_T}.activeEndsIn.hours`, {
        count: Math.floor(diff / HOUR),
      });
    if (diff >= MINUTE)
      return t(`${GIFT_T}.activeEndsIn.minutes`, {
        count: Math.floor(diff / MINUTE),
      });
    return t(`${GIFT_T}.activeEndsIn.lessThanMin`);
  };

  const reclaim = gift =>
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'ClaimGiftScreen',
      url: gift.uuid,
      claimType: 'reclaim',
    });

  const mutedStyle = { color: tokens.muted };

  const renderHero = gift => {
    const amount = amountOf(gift);
    return (
      <View style={[styles.hero, { backgroundColor: tokens.surface }]}>
        <View style={styles.heroTop}>
          <AssetDisc asset={giftAsset(gift)} />
          <View style={styles.flex}>
            <ThemeText content={titleOf(gift)} styles={styles.title} />
            <ThemeText
              content={
                gift.description
                  ? giftNumberLabel(gift.giftNum)
                  : t(`${GIFT_T}.noNote`)
              }
              styles={[styles.sub, mutedStyle]}
            />
          </View>
        </View>
        <DustText
          text={amount.text}
          isDust={amount.isDust}
          styles={styles.heroAmount}
        />
        <ThemeText
          content={endsInText(gift)}
          styles={[styles.status, mutedStyle]}
        />
        <ProgressBar value={progressOf(gift)} height={6} style={styles.heroBar} />
        <ThemeText
          content={t(`${GIFT_T}.claimNoteSingle`, {
            date: giftShortDate(gift.expireTime),
          })}
          styles={[styles.sub, styles.heroNote, mutedStyle]}
        />
        <Pressable
          onPress={() => viewGift(gift)}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.copyButton,
            { backgroundColor: tokens.ground },
            pressed && { opacity: 0.6 },
          ]}
        >
          <ThemeIcon redesign iconName="QrCode" size={18} />
          <ThemeText content={t(`${GIFT_T}.viewGift`)} styles={styles.copyText} />
        </Pressable>
      </View>
    );
  };

  const renderCompact = gift => {
    const amount = amountOf(gift);
    return (
      <Pressable
        key={gift.uuid}
        onPress={() => viewGift(gift)}
        style={({ pressed }) => [
          styles.compact,
          { backgroundColor: tokens.surface },
          pressed && { opacity: 0.6 },
        ]}
      >
        <View style={[styles.compactTop, { gap: 0 }]}>
          <AssetDisc asset={giftAsset(gift)} />
          <View style={[styles.flex, { marginHorizontal: 12 }]}>
            <ThemeText content={titleOf(gift)} styles={styles.title} />
            <ThemeText
              content={`${
                gift.description
                  ? giftNumberLabel(gift.giftNum)
                  : t(`${GIFT_T}.noNote`)
              } · ${t(`${GIFT_T}.endsOn`, {
                date: giftShortDate(gift.expireTime),
              })}`}
              styles={[styles.sub, mutedStyle]}
            />
          </View>
          <DustText
            text={amount.text}
            isDust={amount.isDust}
            styles={styles.amount}
          />
          <ThemeIcon redesign iconName="ChevronRight" size={16} />
        </View>
        <ProgressBar
          value={progressOf(gift)}
          height={6}
          style={styles.compactBar}
        />
      </Pressable>
    );
  };

  const renderPast = gift => {
    const amount = amountOf(gift);
    const reclaimable = !isOver(gift);
    const status =
      isOver(gift) || gift.state === 'Expired'
        ? t(`${GIFT_T}.${gift.state.toLowerCase()}`)
        : t(`${GIFT_T}.expired`);
    return (
      <ListRow
        key={gift.uuid}
        minHeight={64}
        lead={<AssetDisc asset={giftAsset(gift)} />}
        title={titleOf(gift)}
        titleStyle={styles.title}
        sub={
          gift.description
            ? giftNumberLabel(gift.giftNum)
            : t(`${GIFT_T}.noNote`)
        }
        onPress={reclaimable ? () => reclaim(gift) : undefined}
        trailing={
          <View style={styles.pastTrailing}>
            <DustText
              text={amount.text}
              isDust={amount.isDust}
              styles={styles.amount}
            />
            <ThemeText content={status} styles={[styles.sub, mutedStyle]} />
          </View>
        }
      />
    );
  };

  return (
    <View style={styles.container}>
      {giftsArray.length > 0 ? (
        <CustomScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          refreshControl={refreshControl}
        >
          {active.length === 1 && renderHero(active[0])}
          {active.length > 1 && (
            <>
              <SectionHeader
                title={t(`${GIFT_T}.activeCount`, { count: active.length })}
              />
              <View style={styles.compactList}>
                {active.map(renderCompact)}
              </View>
              <ThemeText
                content={t(`${GIFT_T}.claimNoteMany`)}
                styles={[styles.sub, styles.manyNote, mutedStyle]}
              />
            </>
          )}
          {past.length > 0 && (
            <>
              <SectionHeader title={t(`${GIFT_T}.pastGifts`)} />
              <ListCard>{past.map(renderPast)}</ListCard>
            </>
          )}
        </CustomScrollView>
      ) : (
        <View style={styles.emptyContainer}>
          <EmptyState
            icon={'Gift'}
            title={t(`${GIFT_T}.noGiftsHead`)}
            sub={t(`${GIFT_T}.noGiftsDesc`)}
          />
        </View>
      )}

      <BottomActions>
        <View style={styles.buttonGroup}>
          <CustomButton
            actionFunction={() => navigate.navigate('CreateGift')}
            textContent={t(`${GIFT_T}.createGift`)}
            size={'regular'}
          />
          <CustomButton
            actionFunction={() =>
              navigate.navigate('CustomHalfModal', {
                wantedContent: 'ClaimGiftHomeHalfModal',
              })
            }
            textContent={t('screens.inAccount.giftPages.claimHome.claim')}
            tone={'secondary'}
          />
        </View>
      </BottomActions>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrollContent: { flexGrow: 1, paddingTop: FADE_TOP, paddingBottom: FADE },
  buttonGroup: {
    gap: 10,
    marginTop: CONTENT_KEYBOARD_OFFSET,
  },
  hero: { borderRadius: CARD_RADIUS, padding: 20, marginTop: 20 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroAmount: {
    fontFamily: FONT.Title_Medium,
    fontSize: 36,
    lineHeight: 48,
    letterSpacing: -0.7,
    includeFontPadding: false,
    marginTop: 14,
  },
  status: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.label,
    includeFontPadding: false,
    marginTop: 2,
  },
  heroBar: { marginTop: 14 },
  heroNote: { marginTop: 10 },
  copyButton: {
    minHeight: 52,
    borderRadius: 999,
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
  },
  copyText: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.button,
    includeFontPadding: false,
  },
  compactList: { gap: 8 },
  compact: { borderRadius: CARD_RADIUS, padding: 16 },
  compactTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  compactBar: { marginTop: 12 },
  manyNote: { marginTop: 12, marginHorizontal: 4 },
  title: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.body,
    includeFontPadding: false,
  },
  sub: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.hint,
    includeFontPadding: false,
  },
  amount: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.body,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  pastTrailing: { alignItems: 'flex-end' },
});
