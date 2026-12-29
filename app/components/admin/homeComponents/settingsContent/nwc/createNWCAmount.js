import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { AMOUNT_HERO_SIZE, CENTER, TYPE } from '../../../../../constants';
import { INSET_WINDOW_WIDTH } from '../../../../../constants/theme';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../../functions/CustomElements';
import CustomButton from '../../../../../functions/CustomElements/button';
import FullLoadingScreen from '../../../../../functions/CustomElements/loadingScreen';
import CustomNumberKeyboard from '../../../../../functions/CustomElements/customNumberKeyboard';
import ThemeIcon from '../../../../../functions/CustomElements/themeIcon';
import AmountHero from '../../../../../functions/CustomElements/redesign/AmountHero';
import TopBar, {
  TOPBAR_SIDE,
} from '../../../../../functions/CustomElements/redesign/TopBar';
import BudgetCurrencyButton from '../../../../../functions/CustomElements/redesign/CurrencyButton';
import { useGlobalContextProvider } from '../../../../../../context-store/context';
import { useNodeContext } from '../../../../../../context-store/nodeContext';
import { useTheme } from '../../../../../../context-store/theme';
import useCurrencyDisplay from '../../../../../hooks/useCurrencyDisplay';
import useAmountInputConversion from '../../../../../hooks/useAmountInputConversion';
import useDisplayCurrencyController from '../../../../../hooks/useDisplayCurrencyController';
import {
  getDefaultDisplayCurrency,
  normalizeDisplayCurrency,
  SATS_DISPLAY_CURRENCY,
} from '../../../../../functions/displayCurrency';
import { saveNWCAccount } from '../../../../../functions/nwc';
import createNWCConnectionString, {
  getNWCLud16,
} from '../../../../../functions/nwc/createConnectionString';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import useDisplayUsdRate from '../../../../../hooks/useDisplayUsdRate';

export default function CreateNWCAmount(props) {
  const navigate = useNavigation();
  const { tokens } = useTheme();
  const { masterInfoObject, toggleNWCInformation } = useGlobalContextProvider();
  const { globalContactsInformation } = useGlobalContactsInfo();
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const { t } = useTranslation();
  const { height: windowHeight } = useWindowDimensions();

  const passedParams = props?.route?.params || {};
  const isEditing = passedParams?.mode === 'edit' || !!passedParams?.accountID;
  const savedData =
    masterInfoObject?.NWC?.accounts?.[passedParams?.accountID] || {};

  const accountName = isEditing
    ? savedData.accountName
    : passedParams?.accountName;
  const accountPermissions = isEditing
    ? savedData.permissions
    : passedParams?.permissions;

  const [amountValue, setAmountValue] = useState('');
  const [renewalOption, setRenewalOption] = useState(() => {
    const amount = savedData?.budgetRenewalSettings?.amount;
    if (isEditing && typeof amount === 'number' && amount > 0) {
      return savedData?.budgetRenewalSettings?.option || 'Weekly';
    }
    return null;
  });
  const [isSaving, setIsSaving] = useState(false);
  // Display string we prefilled; while untouched, save the exact saved sats so a
  // fiat round-trip can't nudge the budget.
  const prefillRef = useRef(null);
  // Set on the first keypad press; a currency switch alone doesn't count.
  const editedRef = useRef(false);
  const setTypedAmount = useCallback(value => {
    editedRef.current = true;
    setAmountValue(value);
  }, []);

  const initialDisplayCurrency = useMemo(
    () =>
      getDefaultDisplayCurrency({
        paymentMode: 'BTC',
        masterInfoObject,
        fiatStats,
      }),
    [masterInfoObject, fiatStats],
  );
  const { displayCurrency, currencyRates, isLoadingRate, selectCurrency } =
    useDisplayCurrencyController({
      initialCurrency: initialDisplayCurrency,
      fiatStats,
      usdFiatStats,
      masterInfoObject,
    });

  const {
    primaryDisplay,
    conversionFiatStats,
    convertDisplayToSats,
    convertSatsToDisplay,
    rateUnavailable,
  } = useCurrencyDisplay({
    displayCurrency,
    fiatStats,
    usdFiatStats,
    currencyRates,
    masterInfoObject,
  });
  const { exactSats } = useAmountInputConversion({
    amount: amountValue,
    setAmount: setAmountValue,
    primaryDisplay,
    conversionFiatStats,
  });

  const savedBudgetAmount = savedData?.budgetRenewalSettings?.amount;
  // The untouched prefill is shown and saved from the exact saved sats.
  const showsSaved =
    prefillRef.current !== null &&
    amountValue !== '' &&
    (!editedRef.current || amountValue === prefillRef.current);
  const localSatAmount = showsSaved
    ? savedBudgetAmount
    : exactSats ?? convertDisplayToSats(amountValue);
  const hasBudget = localSatAmount > 0;
  const activeRenewalOption = renewalOption || 'Weekly';
  const canSubmit =
    !!accountName &&
    (accountPermissions?.receivePayments ||
      accountPermissions?.sendPayments ||
      accountPermissions?.getBalance ||
      accountPermissions?.transactionHistory ||
      accountPermissions?.lookupInvoice);

  // Prefill the amount when editing an existing capped budget.
  useEffect(() => {
    if (prefillRef.current !== null || !isEditing) return;
    if (typeof savedBudgetAmount === 'number' && savedBudgetAmount > 0) {
      prefillRef.current = String(convertSatsToDisplay(savedBudgetAmount));
      setAmountValue(prefillRef.current);
    }
  }, [isEditing, savedBudgetAmount, convertSatsToDisplay]);

  const openPicker = useCallback(async () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'displayCurrencySelect',
      sliderHight: 0.6,
      currentCurrency: displayCurrency,
      onSelectCurrency: async code => {
        const response = await selectCurrency(code);
        return response;
      },
    });
  }, [navigate, displayCurrency, selectCurrency]);

  const openRenewalPicker = useCallback(() => {
    if (!hasBudget) return;
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'nwcBudgetPeriod',
      sliderHight: Math.min(Math.max(380 / windowHeight, 0.45), 0.6),
      selectedOption: activeRenewalOption,
      onSelectOption: setRenewalOption,
    });
  }, [navigate, hasBudget, windowHeight, activeRenewalOption]);

  const handleSave = async () => {
    if (!accountName) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('settings.nwc.createNWCAccount.noAccountNameError'),
      });
      return;
    }
    if (
      !accountPermissions?.receivePayments &&
      !accountPermissions?.sendPayments &&
      !accountPermissions?.getBalance &&
      !accountPermissions?.transactionHistory &&
      !accountPermissions?.lookupInvoice
    ) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('settings.nwc.createNWCAccount.noPermissionsError'),
      });
      return;
    }

    const budgetRenewalSettings = hasBudget
      ? { option: activeRenewalOption, amount: localSatAmount }
      : { option: null, amount: 'Unlimited' };

    try {
      setIsSaving(true);
      const result = await saveNWCAccount({
        savedData: isEditing ? savedData : {},
        accountName,
        permissions: accountPermissions,
        budgetRenewalSettings,
        existingAccounts: masterInfoObject?.NWC?.accounts || {},
      });
      if (!(await toggleNWCInformation(result))) return;
      if (isEditing) {
        navigate.goBack();
      } else {
        const newAccount =
          result.accounts[
            Object.keys(result.accounts).find(
              key => !masterInfoObject?.NWC?.accounts?.[key],
            )
          ];
        const connectionString = createNWCConnectionString({
          publicKey: newAccount.publicKey,
          connectionSecret: newAccount.secret,
          lud16: getNWCLud16(
            masterInfoObject,
            globalContactsInformation?.myProfile?.uniqueName,
          ),
        });
        setTimeout(() => {
          navigate.navigate('NWCAccountCreated', {
            connectionString,
            accountName,
          });
        }, 50);
      }
    } catch (error) {
      console.error('Error saving NWC account:', error);
      if (!isEditing) {
        navigate.navigate('ErrorScreen', {
          errorMessage: t('settings.nwc.authRequest.errors.saveFailed'),
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const normalizedDisplayCurrency = normalizeDisplayCurrency(displayCurrency);
  const isSats = normalizedDisplayCurrency === SATS_DISPLAY_CURRENCY;
  const amountHeroMasterInfoObject = useMemo(
    () => ({
      ...(masterInfoObject || {}),
      userBalanceDenomination: primaryDisplay.denomination,
      fiatCurrency:
        primaryDisplay.forceCurrency || masterInfoObject?.fiatCurrency || 'USD',
    }),
    [masterInfoObject, primaryDisplay, isSats],
  );
  const resetLabel = hasBudget
    ? t(`settings.nwc.createNWCAmount.resets${activeRenewalOption}`)
    : t('settings.nwc.createNWCAmount.noLimit');

  if (isSaving) {
    return (
      <GlobalThemeView useStandardWidth={true} styles={{ width: '100%' }}>
        <View style={[styles.inner, { width: INSET_WINDOW_WIDTH }, CENTER]}>
          <TopBar
            title={t('settings.nwc.createNWCAmount.title')}
            shouldDismissKeyboard={true}
          />
          <FullLoadingScreen
            text={t(
              isEditing
                ? 'settings.nwc.createNWCAccount.updatingMessage'
                : 'settings.nwc.createNWCAccount.loadingMessage',
            )}
          />
        </View>
      </GlobalThemeView>
    );
  }

  return (
    <GlobalThemeView useStandardWidth={true} styles={{ width: '100%' }}>
      <View style={[styles.inner, { width: INSET_WINDOW_WIDTH }, CENTER]}>
        <TopBar
          sideWidth={TOPBAR_SIDE.pill}
          title={t('settings.nwc.createNWCAmount.title')}
          shouldDismissKeyboard={true}
          right={
            <BudgetCurrencyButton
              label={
                isSats || rateUnavailable ? 'SAT' : normalizedDisplayCurrency
              }
              onPress={openPicker}
              disabled={isLoadingRate}
              accessibilityLabel={t(
                'settings.nwc.createNWCAmount.changeCurrency',
              )}
            />
          }
        />

        <View style={styles.amountSection}>
          <AmountHero
            amount={showsSaved ? localSatAmount : amountValue}
            typedIn={showsSaved ? undefined : primaryDisplay}
            fiatStats={conversionFiatStats}
            masterInfoObject={amountHeroMasterInfoObject}
            amountSize={AMOUNT_HERO_SIZE.sheet}
            mutedValue={!(showsSaved ? localSatAmount : amountValue)}
          />
          {hasBudget ? (
            <TouchableOpacity
              onPress={openRenewalPicker}
              accessibilityRole="button"
              accessibilityLabel={resetLabel}
              accessibilityHint={t('settings.nwc.createNWCAmount.resetHint')}
              accessibilityState={{ expanded: false }}
              style={[
                styles.resetPill,
                styles.activeResetPill,
                { backgroundColor: tokens.disc },
              ]}
            >
              <ThemeText content={resetLabel} styles={styles.resetLabel} />
              <ThemeIcon
                redesign
                iconName="ChevronDown"
                size={16}
                colorOverride={tokens.ink}
              />
            </TouchableOpacity>
          ) : (
            <View
              accessibilityRole="text"
              style={[styles.resetPill, { backgroundColor: tokens.disc }]}
            >
              <ThemeText content={resetLabel} styles={styles.resetLabel} />
            </View>
          )}
        </View>

        <View style={styles.spacer} />

        <CustomNumberKeyboard
          showDot={primaryDisplay.denomination === 'fiat'}
          setInputValue={setTypedAmount}
          usingForBalance={true}
          fiatStats={conversionFiatStats}
          redesign={true}
          bottomLeftEmpty={true}
        />

        <CustomButton
          disabled={!canSubmit}
          buttonStyles={styles.buttonContainer}
          textContent={t(
            isEditing
              ? 'constants.save'
              : 'settings.nwc.createNWCAmount.createButton',
          )}
          actionFunction={handleSave}
          size="regular"
        />
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  inner: {
    flex: 1,
  },
  amountSection: {
    alignItems: 'center',
    marginTop: 56,
  },
  resetPill: {
    minHeight: 36,
    marginTop: 12,
    paddingHorizontal: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  activeResetPill: {
    paddingRight: 12,
  },
  resetLabel: {
    ...TYPE.label,
    includeFontPadding: false,
  },
  spacer: {
    flex: 1,
  },
  buttonContainer: {
    width: '100%',
    marginTop: 12,
    ...CENTER,
  },
});
