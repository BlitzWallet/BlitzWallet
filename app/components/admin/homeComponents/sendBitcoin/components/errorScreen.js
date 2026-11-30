import { StyleSheet, View } from 'react-native';
import CustomScrollView from '../../../../../functions/CustomElements/scrollView';
import CustomButton from '../../../../../functions/CustomElements/button';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../../functions/CustomElements';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import GetThemeColors from '../../../../../hooks/themeColors';
import ResultAnimation from '../../../../../functions/CustomElements/redesign/ResultAnimation';
import TopBar from '../../../../../functions/CustomElements/redesign/TopBar';
import BottomActions from '../../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../../functions/CustomElements/redesign/BottomFade';
import useContentWidth from '../../../../../functions/CustomElements/redesign/useContentWidth';
import { CENTER } from '../../../../../constants';
import { FADE_TOP } from '../../../../../functions/CustomElements/redesign/TopFade';

export default function ErrorWithPayment({ reason, onContinue }) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { tokens } = GetThemeColors();
  const contentWidth = useContentWidth();

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar showBack={false} title="" fade />
        <CustomScrollView contentContainerStyle={styles.contentContainer}>
          <ResultAnimation type="error" />
          <ThemeText
            variant="title"
            styles={styles.title}
            content={t('wallet.sendPages.errorScreen.title')}
          />
          <ThemeText
            variant="body"
            styles={[styles.errorText, { color: tokens.muted }]}
            content={String(reason)}
          />
        </CustomScrollView>

        <BottomActions>
          <CustomButton
            textContent={t('constants.continue')}
            actionFunction={() => {
              if (onContinue) return onContinue();
              navigate.popTo('HomeAdmin', { screen: 'Home' });
            }}
            size={'regular'}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  contentContainer: {
    flexGrow: 1,
    alignItems: 'center',

    paddingBottom: FADE,
    paddingTop: FADE_TOP,
  },
  title: {
    textAlign: 'center',
    marginTop: 20,
  },
  errorText: {
    marginTop: 12,
    textAlign: 'center',
  },
});
