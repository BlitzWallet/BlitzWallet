import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import { useTheme } from '../../../../../context-store/theme';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import ResultAnimation from '../../../../functions/CustomElements/redesign/ResultAnimation';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { AMOUNT_HERO_SIZE, FONT, TYPE } from '../../../../constants';
import { useNavigation } from '@react-navigation/native';
import {
  RecipientAvatar,
  resolveRecipientDisplay,
} from '../sendBitcoin/components/recipientCard';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

export default function ConfirmPaymentRequset(props) {
  const navigate = useNavigation();
  const { tokens } = useTheme();
  const { t } = useTranslation();
  const contentWidth = useContentWidth();
  const {
    amount,
    fiatStats,
    masterInfoObject,
    forceCurrency,
    selectedContact,
  } = props?.route?.params || {};

  const recipientResolved = resolveRecipientDisplay({
    lnurlAddress: '',
    contactInfo: selectedContact,
    brantaName: '',
    brantaLogo: '',
    transaction: '',
    stablecoinInfo: '',
  });

  return (
    <GlobalThemeView useStandardWidth={true} styles={styles.globalContainer}>
      <TopBar showBack={false} title="" fade />
      <CustomScrollView
        style={styles.scroll}
        contentContainerStyle={styles.contentContainer}
      >
        <View style={styles.spaceAbove} />
        <View style={styles.column}>
          <ResultAnimation />
          <View style={styles.statusWrap}>
            <ThemeText
              content={t('screens.inAccount.confirmTxPage.confirmMessage_sent')}
              styles={styles.statusText}
            />
          </View>

          <View style={styles.amountBox}>
            <AmountHero
              amount={amount}
              convertAmount={false}
              fiatStats={fiatStats}
              forceCurrency={forceCurrency}
              masterInfoObject={masterInfoObject}
              amountSize={AMOUNT_HERO_SIZE.primary}
              fill
            />
          </View>

          {!!recipientResolved && (
            <View style={styles.recipientWrap}>
              <View style={styles.recipient}>
                <RecipientAvatar
                  resolved={recipientResolved}
                  size={32}
                  backgroundColor={tokens.disc}
                />
                <ThemeText
                  styles={styles.recipientName}
                  CustomNumberOfLines={2}
                  content={recipientResolved.displayName}
                />
              </View>
            </View>
          )}
        </View>
        <View style={styles.spaceBelow} />
      </CustomScrollView>

      <BottomActions style={styles.actions}>
        <View style={[styles.footer, { width: contentWidth }]}>
          <CustomButton
            actionFunction={navigate.goBack}
            textContent={t('constants.done')}
            size={'regular'}
          />
        </View>
      </BottomActions>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  globalContainer: {
    flex: 1,
    alignItems: 'center',
  },
  scroll: { flex: 1, width: '100%' },
  contentContainer: {
    flexGrow: 1,
    alignItems: 'center',
    width: '100%',
    paddingBottom: FADE,
    paddingTop: FADE_TOP,
  },
  spaceAbove: { flexGrow: 2, minHeight: 16 },
  spaceBelow: { flexGrow: 3 },
  column: { alignItems: 'center', alignSelf: 'stretch' },
  amountBox: { alignItems: 'center', alignSelf: 'stretch' },
  statusWrap: { marginTop: 20, alignSelf: 'stretch' },
  statusText: {
    ...TYPE.rowTitle,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
    textAlign: 'center',
  },
  recipientWrap: { alignSelf: 'center', maxWidth: 300, marginTop: 12 },
  recipient: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    minHeight: 44,
    columnGap: 10,
  },
  recipientName: {
    ...TYPE.rowTitle,
    flexShrink: 1,
    fontFamily: FONT.Title_Regular,
    includeFontPadding: false,
  },
  actions: { alignItems: 'center' },
  footer: { paddingTop: 8, rowGap: 4 },
});
