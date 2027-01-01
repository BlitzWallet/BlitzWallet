import { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SHADOWS, SIZES } from '../../../../constants';
import { useTheme } from '../../../../../context-store/theme';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { ThemeText } from '../../../../functions/CustomElements';
import UserInput from '../../../../functions/CustomElements/redesign/UserInput';
import CustomButton from '../../../../functions/CustomElements/button';
import BottomFade from '../../../../functions/CustomElements/redesign/BottomFade';
import { hasStringAsync } from 'expo-clipboard';
import useSendInputSubmit from './hooks/useSendInputSubmit';
import { PAYMENT_APPS_ENABLED } from '../../../../functions/peer/constants';
import { usePeerOperations } from '../../../../functions/peer/peerEngine';
import { isFinished } from '../../../../functions/peer/peerStore';

export default function SendModal({
  contentWidth,
  onPhonePress,
  preSelectedPaymentMethod,
}) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const { bottomPadding } = useGlobalInsets();
  const [manualInput, setManualInput] = useState('');
  const [showPasteButton, setShowPasteButton] = useState(true);
  const [panelHeight, setPanelHeight] = useState(0);
  const { submit, paste, isSubmitting, inputError, clearError } =
    useSendInputSubmit(preSelectedPaymentMethod);
  const pasteOpacity = useSharedValue(1);
  const { operations } = usePeerOperations();
  const showApps =
    PAYMENT_APPS_ENABLED || operations.some(op => !isFinished(op));

  const checkClipboard = useCallback(async () => {
    try {
      const hasString = await hasStringAsync();
      setShowPasteButton(hasString);
    } catch (err) {
      console.log('error checking clipboard', err);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      Platform.OS !== 'web' && checkClipboard();
    }, [checkClipboard]),
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') checkClipboard();
    });
    return () => sub.remove();
  }, [checkClipboard]);

  const hasText = !!manualInput.trim();
  const showAction = hasText || showPasteButton;

  useEffect(() => {
    pasteOpacity.value = withTiming(showAction ? 1 : 0, { duration: 150 });
  }, [showAction]);

  const pasteStyle = useAnimatedStyle(() => ({ opacity: pasteOpacity.value }));

  const handleChangeText = useCallback(
    text => {
      setManualInput(text);
      clearError();
    },
    [clearError],
  );

  const handleSubmit = useCallback(
    () => submit(manualInput),
    [submit, manualInput],
  );

  return (
    <>
      {panelHeight > 0 && (
        <BottomFade height={panelHeight} blockTouches={false} />
      )}
      <View
        onLayout={e => setPanelHeight(e.nativeEvent.layout.height)}
        style={[
          styles.panel,
          { backgroundColor: tokens.surface, paddingBottom: bottomPadding },
        ]}
      >
        <View style={{ width: contentWidth }}>
          <View style={styles.buttons}>
            <TouchableOpacity
              style={styles.button}
              onPress={() =>
                navigate.navigate('GiftsStack', {
                  screen: 'CreateGift',
                  params: { preSelectedPaymentMethod },
                })
              }
            >
              <ThemeIcon size={22} redesign iconName={'Gift'} />
              <ThemeText styles={styles.text} content={t('constants.gift')} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.button} onPress={onPhonePress}>
              <ThemeIcon size={22} redesign iconName={'Phone'} />
              <ThemeText
                styles={styles.text}
                content={t('screens.inAccount.sendList.phone')}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.button}
              onPress={() =>
                navigate.navigate('CustomHalfModal', {
                  wantedContent: 'paymentApps',
                  mode: 'send',
                  sliderHight: 0.64,
                  preSelectedPaymentMethod,
                })
              }
            >
              <ThemeIcon size={22} redesign iconName={'LayoutGrid'} />
              <ThemeText styles={styles.text} content={t('paymentApps.apps')} />
            </TouchableOpacity>
          </View>
          <View>
            <UserInput
              value={manualInput}
              onChangeText={handleChangeText}
              onSubmitEditing={handleSubmit}
              forceSheet={true}
              placeholder={t(
                showPasteButton
                  ? 'screens.inAccount.sendList.placeholder'
                  : 'screens.inAccount.sendList.placeholderEmpty',
              )}
              right={
                <Animated.View
                  style={pasteStyle}
                  pointerEvents={showAction ? 'auto' : 'none'}
                >
                  <CustomButton
                    textContent={t(
                      hasText ? 'constants.next' : 'constants.paste',
                    )}
                    size={'small'}
                    useLoading={isSubmitting}
                    actionFunction={hasText ? handleSubmit : paste}
                  />
                </Animated.View>
              }
            />
            {!!inputError && (
              <ThemeText
                styles={[styles.error, { color: tokens.danger }]}
                content={inputError}
              />
            )}
          </View>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: '100%',
    alignItems: 'center',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    ...SHADOWS.small,
    paddingTop: 20,
    zIndex: 10,
  },
  buttons: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    marginBottom: 15,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  text: {
    fontSize: SIZES.smedium,
    textAlign: 'center',
  },
  error: {
    fontSize: SIZES.smedium,
    marginTop: 8,
  },
});
