import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import SheetHeader from '../../../../functions/CustomElements/redesign/SheetHeader';
import UserInput from '../../../../functions/CustomElements/redesign/UserInput';
import GetThemeColors from '../../../../hooks/themeColors';
import { useToast } from '../../../../../context-store/toastManager';
import { useAccumulationAddresses } from '../../../../hooks/useAccumulationAddresses';
import {
  ACCUMULATION_CHAINS,
  isValidRefundAddressFormat,
} from '../../../../constants/accumulationAddresses';

const SHEET_HEIGHT = 460;
const P = 'screens.accumulationAddresses.refund';

const errorKey = code => {
  switch (code) {
    case 'invalid_refund_address':
    case 'invalid_request':
      return `${P}.errors.invalidAddress`;
    case 'refund_not_available':
    case 'already_requested':
      return `${P}.errors.notAvailable`;
    case 'requires_support':
    case 'sanctioned_address':
    case 'screening_blocked':
    case 'standing_refund_sender_unattributed':
      return `${P}.errors.support`;
    default:
      return `${P}.errors.tryAgain`;
  }
};

export default function AccumulationRefundHalfModal({
  depositId,
  chain,
  asset,
  destinationAsset,
  amountLabel,
  onDone,
  handleBackPressFunction,
  setContentHeight,
  setDismissLocked,
}) {
  const { t } = useTranslation();
  const { tokens } = GetThemeColors();
  const { showToast } = useToast();
  const { requestRefund } = useAccumulationAddresses();
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const chainLabel =
    ACCUMULATION_CHAINS.find(c => c.id === chain)?.label ?? chain;

  useEffect(() => {
    setContentHeight(SHEET_HEIGHT);
  }, [setContentHeight]);

  // The sheet can't be swiped away while the request is in flight.
  useEffect(() => {
    setDismissLocked?.(isSubmitting);
  }, [isSubmitting, setDismissLocked]);

  const handleConfirm = useCallback(async () => {
    const refundAddress = address.trim();
    if (!isValidRefundAddressFormat(chain, refundAddress)) {
      setError(t(`${P}.errors.invalidAddress`));
      return;
    }
    setError('');
    setIsSubmitting(true);
    const result = await requestRefund({
      destinationAsset,
      depositId,
      refundAddress,
    });
    setIsSubmitting(false);
    if (result?.error) {
      setError(t(errorKey(result.error.code)));
      return;
    }
    showToast({ type: 'success', title: t(`${P}.requested`) });
    onDone?.();
    handleBackPressFunction();
  }, [
    address,
    chain,
    destinationAsset,
    depositId,
    requestRefund,
    showToast,
    onDone,
    handleBackPressFunction,
    t,
  ]);

  return (
    <View style={styles.container}>
      <SheetHeader
        first={true}
        title={t(`${P}.title`)}
        sub={amountLabel}
      />
      <ThemeText
        styles={[styles.body, { color: tokens.muted }]}
        content={t(`${P}.body`, { chain: chainLabel, asset })}
      />
      <UserInput
        value={address}
        onChangeText={text => {
          setAddress(text);
          if (error) setError('');
        }}
        placeholder={t(`${P}.placeholder`)}
      />
      {!!error && (
        <ThemeText styles={[styles.error, { color: tokens.danger }]} content={error} />
      )}
      <View style={styles.spacer} />
      <CustomButton
        size="regular"
        textContent={t(`${P}.confirm`)}
        actionFunction={handleConfirm}
        useLoading={isSubmitting}
        disabled={!address.trim()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  body: { marginBottom: 16 },
  error: { marginTop: 8 },
  spacer: { flex: 1 },
});
