import { StyleSheet, View } from 'react-native';
import { useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../../functions/CustomElements';
import CustomButton from '../../../../../functions/CustomElements/button';
import CustomScrollView from '../../../../../functions/CustomElements/scrollView';
import { copyToClipboard } from '../../../../../functions';
import { useTheme } from '../../../../../../context-store/theme';
import { useToast } from '../../../../../../context-store/toastManager';
import useHandleBackPressNew from '../../../../../hooks/useHandleBackPressNew';
import TopBar from '../../../../../functions/CustomElements/redesign/TopBar';
import ResultAnimation from '../../../../../functions/CustomElements/redesign/ResultAnimation';
import BottomActions from '../../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../../functions/CustomElements/redesign/BottomFade';
import useContentWidth from '../../../../../functions/CustomElements/redesign/useContentWidth';
import ListRow from '../../../../../functions/CustomElements/redesign/ListRow';
import Disc from '../../../../../functions/CustomElements/redesign/Disc';
import ListCard from '../../../../../functions/CustomElements/redesign/ListCard';
import IconButton from '../../../../../functions/CustomElements/redesign/IconButton';
import { CENTER } from '../../../../../constants';
import { FADE_TOP } from '../../../../../functions/CustomElements/redesign/TopFade';

export default function NWCAccountCreated(props) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { tokens } = useTheme();
  const contentWidth = useContentWidth();
  const { connectionString, accountName } = props.route.params;
  const handleDone = useCallback(() => {
    navigate.popTo('NosterWalletConnect', undefined, { merge: true });
    return true;
  }, []);

  useHandleBackPressNew(handleDone);

  return (
    <GlobalThemeView useStandardWidth={true} styles={styles.globalContainer}>
      <View style={[styles.contentContainer, { width: contentWidth }]}>
        <TopBar onBack={handleDone} />
        <CustomScrollView contentContainerStyle={styles.scrollContent}>
          <ResultAnimation />
          <ThemeText
            variant="title"
            styles={styles.title}
            content={t('settings.nwc.accountCreated.title')}
          />
          <ThemeText
            variant="body"
            styles={[styles.subtitle, { color: tokens.muted }]}
            content={t('settings.nwc.accountCreated.subtitle', {
              connection: accountName,
            })}
          />
          <ListCard style={styles.card}>
            <ListRow
              title={t('settings.nwc.accountCreated.connectionStringLabel')}
              sub={connectionString}
              lead={<Disc icon={'Plug'} />}
              trailing={
                <IconButton
                  icon={'Copy'}
                  label={'constants.copy'}
                  onPress={() => copyToClipboard(connectionString, showToast)}
                />
              }
              subLines={1}
            />
          </ListCard>
        </CustomScrollView>
        <BottomActions>
          <CustomButton
            actionFunction={handleDone}
            textContent={t('constants.done')}
            size={'regular'}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  globalContainer: { flex: 1, alignItems: 'center' },
  contentContainer: { flex: 1, ...CENTER },

  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    width: '100%',
    paddingBottom: FADE,
    paddingTop: FADE_TOP,
  },
  column: {
    alignItems: 'center',
  },
  title: {
    marginTop: 20,
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 8,
    maxWidth: 300,
    textAlign: 'center',
  },
  card: { width: '100%', marginTop: 24 },
});
