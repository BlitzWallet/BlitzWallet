import { useCallback } from 'react';
import { Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { withShareTouchBlock } from '../../../../functions/CustomElements/shareTouchBlocker';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { GlobalThemeView } from '../../../../functions/CustomElements';
import { CENTER, MAX_WEB_CONTENT_WIDTH } from '../../../../constants';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import ContributorAvatar from './contributorAvatar';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import displayCorrectDenomination, {
  displayDenominationWithDust,
} from '../../../../functions/displayCorrectDenomination';
import { DustText } from '../../../../functions/CustomElements/redesign/DustChevron';
import { useTranslation } from 'react-i18next';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import formatDate from '../../../../functions/formatDate';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';

export default function ViewContibutors(props) {
  const pool = props.route?.params?.pool;
  const contributions = props.route?.params?.contributions;
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const { t } = useTranslation();
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const contributers = [pool, ...contributions];
  const raised = displayDenominationWithDust({
    amount: pool.currentAmount,
    masterInfoObject,
    fiatStats,
  });

  const handleShare = useCallback(async () => {
    try {
      await withShareTouchBlock(() =>
        Share.share({
          message: `https://blitzwalletapp.com/pools/${pool.poolId}`,
        }),
      );
    } catch (err) {
      console.log('Error sharing pool:', err);
    }
  }, [pool]);

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          title={t('wallet.pools.viewActivityTitle')}
          right={
            <IconButton
              icon={'Share2'}
              label="wallet.pools.share"
              onPress={handleShare}
            />
          }
        />
        <CustomScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomPadding },
          ]}
        >
          <SectionHeader
            first={true}
            titleDustAmount={raised.isDust ? raised.text : undefined}
            title={t('wallet.pools.activityInfoHeader', {
              count: contributions.length,
              numPeople: contributions.length,
              contributionAmount: raised.text,
              totalAmount: displayCorrectDenomination({
                amount: pool.goalAmount,
                masterInfoObject,
                fiatStats,
              }),
            })}
          />
          <ListCard>
            {contributers.map((item, index) => {
              if (!item) return null;

              let name = item?.creatorName || item?.contributorName;

              if (typeof name !== 'string' || !name) {
                name = t('wallet.pools.unknown');
              }

              const isOrganizer = index === 0;

              const contributedDate = formatContributedDate(item?.createdAt);

              return (
                <ListRow
                  lead={
                    <ContributorAvatar avatarSize={40} contributorName={name} />
                  }
                  title={name === 'Anonymous' ? t('constants.annonName') : name}
                  sub={
                    isOrganizer ? t('wallet.pools.organizer') : contributedDate
                  }
                  trailing={
                    <DustText
                      styles={styles.amountLabel}
                      {...displayDenominationWithDust({
                        amount: item.amount,
                        masterInfoObject,
                        fiatStats,
                      })}
                    />
                  }
                />
              );
            })}
          </ListCard>
        </CustomScrollView>
      </View>
    </GlobalThemeView>
  );
}

const formatContributedDate = createdAt => {
  try {
    if (!createdAt) return '';

    let date;

    if (typeof createdAt === 'number') {
      date = new Date(createdAt);
    } else if (typeof createdAt.toDate === 'function') {
      date = createdAt.toDate();
    } else if (createdAt.seconds !== undefined) {
      date = new Date(createdAt.seconds * 1000);
    } else {
      return '';
    }

    return formatDate(date, 'day');
  } catch (err) {
    return '';
  }
};

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  scrollContent: {
    flexGrow: 1,
    paddingTop: FADE_TOP,
  },
  amountLabel: {
    includeFontPadding: false,
    flexShrink: 0,
  },
});
