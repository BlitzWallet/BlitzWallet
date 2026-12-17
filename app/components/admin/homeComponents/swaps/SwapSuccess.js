import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import ResultAnimation from '../../../../functions/CustomElements/redesign/ResultAnimation';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { FONT, TYPE } from '../../../../constants';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';

// `pending`: the deposit left (or may have left) the wallet and the swap is
// still processing. Never a success or error: the swap keeps being tracked
// (activity list + status poller), so the user can safely leave.
export default function SwapSuccess({ onDone, onNewSwap, pending = false }) {
  const { t } = useTranslation();

  if (pending) {
    return (
      <>
        <View style={styles.result}>
          <EmptyState
            icon={'Clock'}
            title={t('constants.processing')}
            sub={t('screens.inAccount.swapsPage.swapPendingMessage')}
          />
        </View>
        <View style={styles.buttons}>
          <CustomButton
            actionFunction={onDone}
            textContent={t('constants.done')}
            size={'regular'}
          />
          <CustomButton
            actionFunction={onNewSwap}
            textContent={t('screens.inAccount.swapsPage.newSwap')}
            size={'regular'}
            tone={'secondary'}
          />
        </View>
      </>
    );
  }

  return (
    <>
      <View style={styles.result}>
        <ResultAnimation />
        <ThemeText
          styles={styles.title}
          content={t('screens.inAccount.swapsPage.swapConfimred')}
        />
      </View>
      <View style={styles.buttons}>
        <CustomButton
          actionFunction={onDone}
          textContent={t('constants.done')}
          size={'regular'}
        />
        <CustomButton
          actionFunction={onNewSwap}
          textContent={t('screens.inAccount.swapsPage.newSwap')}
          size={'regular'}
          tone={'secondary'}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  result: { marginTop: 56, alignItems: 'center' },
  title: {
    marginTop: 24,
    fontFamily: FONT.Title_Regular,
    ...TYPE.title,
    textAlign: 'center',
    includeFontPadding: false,
  },
  message: { marginTop: 12, textAlign: 'center', opacity: 0.7 },
  buttons: { marginTop: 'auto', gap: 10 },
});
