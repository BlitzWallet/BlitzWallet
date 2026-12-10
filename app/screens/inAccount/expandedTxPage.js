import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TouchableOpacity, View } from 'react-native';
import CustomScrollView from '../../functions/CustomElements/scrollView';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../constants/motion';
import { Image as ExpoImage } from 'expo-image';
import {
  APPROXIMATE_SYMBOL,
  BLITZ_DEFAULT_PAYMENT_DESCRIPTION,
  FONT,
  TOKEN_TICKER_MAX_LENGTH,
  USDB_TOKEN_ID,
  TYPE,
} from '../../constants';
import { useNavigation } from '@react-navigation/native';
import ListRow from '../../functions/CustomElements/redesign/ListRow';
import Disc from '../../functions/CustomElements/redesign/Disc';
import { ThemeText } from '../../functions/CustomElements';
import FormattedSatText from '../../functions/CustomElements/satTextDisplay';
import CustomButton from '../../functions/CustomElements/button';
import ThemeIcon from '../../functions/CustomElements/themeIcon';
import CurrencyIcon from '../../functions/CustomElements/redesign/CurrencyIcon';
import UserInput from '../../functions/CustomElements/redesign/UserInput';
import AdaptiveButtonRow from '../../functions/CustomElements/adaptiveButtonRow';
import { useGlobalThemeContext } from '../../../context-store/theme';
import { useSparkWallet } from '../../../context-store/sparkContext';
import formatTokensNumber from '../../functions/lrc20/formatTokensBalance';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../../context-store/toastManager';
import {
  bulkUpdateSparkTransactions,
  getActionSteps,
  getSingleSparkTransaction,
  getSwapResultTransaction,
  SPARK_TX_UPDATE_ENVENT_NAME,
  sparkTransactionsEventEmitter,
} from '../../functions/spark/transactions';
import { formatFiat, formatSats } from '../../functions/displayAmount';
import { useNodeContext } from '../../../context-store/nodeContext';
import { useGlobalContextProvider } from '../../../context-store/context';
import { useGlobalContactsInfo } from '../../../context-store/globalContacts';
import { useImageCache } from '../../../context-store/imageCache';
import { currentPriceAinBToPriceDollars } from '../../functions/spark/flashnet';
import { copyToClipboard } from '../../functions';
import { useNavigateToContact } from '../../components/admin/homeComponents/contacts/utils/navigateToExpandedContact';
import { isOrchestraSwapFailed } from '../../functions/spark/orchestraLightning';
import { getRootstockSwapStatusLabel } from '../../functions/boltz/rootstock/swapProgress';
import openWebBrowser from '../../functions/openWebBrowser';
import { getNormalizedWebsiteUrl } from '../../functions/getNormalizedWebsiteUrl';
import ContactAvatar from '../../components/admin/homeComponents/contacts/internalComponents/contactAvatar';
import { getTokenIcon } from '../../functions/lrc20/utils';
import formatDate from '../../functions/formatDate';
import { txFiatAmount, txStoredRateStats } from '../../functions/txFiatValue';

// Sheet chrome around the content: grab area (10 + 5 + 5) + 34 bottom padding.
const SHEET_CHROME = 54;

// Was the separate Technical details page; now the "More details" rows.
function getTechnicalRows(transaction, t) {
  const { details, sparkID } = transaction;
  const isPending = transaction.paymentStatus === 'pending';
  const isConfirmed = transaction.paymentStatus === 'completed';
  const label = key =>
    t(`screens.inAccount.technicalTransactionDetails.${key}`);

  if (transaction.paymentType === 'spark') {
    if (details.isFlashnetStablecoin) {
      return [
        [label('paymentId'), sparkID],
        [label('quoteId'), details.quoteId],
        [label('destinationAddress'), details.destinationAddress],
        [label('destinationAsset'), details.destinationAsset],
        [label('destinationChain'), details.destinationChain],
      ];
    }
    if (details.isLRC20Payment) return [[label('txHash'), sparkID]];
    return [[label('paymentId'), sparkID]];
  }

  if (transaction.paymentType === 'lightning') {
    const rows = [
      [label('paymentId'), sparkID],
      [label('preimage'), details.preimage],
      [label('address'), details.address],
    ];
    if (details.isRootstockSwap) {
      rows.push([label('rootstockSwapId'), details.rootstockSwapId]);
      if (!isConfirmed) {
        rows.push(
          [label('rootstockSwapStatus'), details.rootstockSwapStatus],
          [
            label('rootstockPaymentTxId'),
            details.rootstockPaymentTxId || details.lockTxHash,
          ],
        );
      }
    }
    if (details.bitrefillInvoiceId) {
      rows.push([label('bitrefillInvoiceId'), details.bitrefillInvoiceId]);
    }
    return rows;
  }

  // bitcoin
  const rows = [
    [label('paymentId'), sparkID],
    [label('bitcoinTxId'), details.onChainTxid],
    [label('address'), details.address],
    [label('paymentExp'), details.expiresAt || 'N/A'],
  ];
  return rows.slice(0, details.direction === 'OUTGOING' && isPending ? 4 : 3);
}

function DetailRow({
  label,
  value,
  valueColor,
  mono,
  onPress,
  icon,
  onIconPress,
  lines = 1,
  useList = false,
}) {
  const { tokens } = useGlobalThemeContext();
  const Container = onPress ? TouchableOpacity : View;
  return (
    <Container
      onPress={onPress}
      style={[styles.row, { marginLeft: useList ? 8 : 0 }]}
    >
      <ThemeText
        CustomNumberOfLines={2}
        content={label}
        styles={[
          styles.rowLabel,
          mono && styles.rowLabelMono,
          { color: tokens.muted },
        ]}
      />
      <ThemeText
        CustomNumberOfLines={lines}
        CustomEllipsizeMode={mono ? 'middle' : 'tail'}
        content={value}
        styles={[
          styles.rowValue,
          mono && styles.rowValueMono,
          { color: valueColor || tokens.ink },
        ]}
      />
      {!!icon && (
        <TouchableOpacity
          onPress={onIconPress}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={styles.rowButton}
        >
          <ThemeIcon
            redesign
            iconName={icon}
            size={16}
            colorOverride={tokens.muted}
          />
        </TouchableOpacity>
      )}
    </Container>
  );
}

export default function ExpandedTx({
  transaction: initialTransaction,
  handleBackPressFunction,
  setContentHeight,
  canEditMemo = true,
}) {
  const reduced = useReducedMotion();
  const { decodedAddedContacts } = useGlobalContactsInfo();
  const { cache } = useImageCache();
  const { sparkInformation, tokensImageCache } = useSparkWallet();
  const navigate = useNavigation();
  const { tokens } = useGlobalThemeContext();
  const { t } = useTranslation();
  const { fiatStats } = useNodeContext();
  const { masterInfoObject } = useGlobalContextProvider();
  const { showToast } = useToast();
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  // Measured sizes, so the toggle can resize the sheet in the same render.
  const sheetHeightRef = useRef(0);
  const detailsHeightRef = useRef(0);
  const [isEditingMemo, setIsEditingMemo] = useState(false);
  const [memoText, setMemoText] = useState('');
  const didCancelMemoRef = useRef(false);
  const didRunMemoSaveRef = useRef(false);
  const scrollRef = useRef(null);

  const contactSupportLabel = t(
    'screens.inAccount.expandedTxPage.contactSupport',
  );
  const viewProgressLabel = t('screens.inAccount.expandedTxPage.viewProgress');
  const moreDetailsLabel = t(
    showMoreDetails
      ? 'screens.inAccount.expandedTxPage.showLess'
      : 'screens.inAccount.expandedTxPage.moreDetails',
  );

  const [transaction, setTransaction] = useState(initialTransaction);
  // Swap/convert legs of this action, oldest first. Empty for a plain payment.
  const [steps, setSteps] = useState([]);

  const isBulkPayment = !!transaction.details?.isBulkPayment;
  const bulkPaymentGroup = transaction.details?.bulkPaymentGroup ?? [];
  const successfulGroup = bulkPaymentGroup.filter(e => e.status !== 'failed');

  const showLNOrchestraAsFailed = isOrchestraSwapFailed(transaction);

  const isFailedPayment =
    transaction.paymentStatus === 'failed' || showLNOrchestraAsFailed;
  const isPending = transaction.paymentStatus === 'pending';
  const isOutgoing = transaction.details.direction === 'OUTGOING';

  const showViewProgress =
    isPending &&
    transaction.paymentType === 'bitcoin' &&
    !!transaction.details?.onChainTxid;

  const secondaryLabel = isFailedPayment
    ? contactSupportLabel
    : showViewProgress
    ? viewProgressLabel
    : null;

  const showSuccessActionLabel = transaction.details?.successAction;

  useEffect(() => {
    const selectedTx = initialTransaction;
    const isSwap = !!selectedTx.details?.performSwaptoUSD;

    async function handleUpdate() {
      try {
        const txFromDB = isSwap
          ? await getSwapResultTransaction(selectedTx.sparkID)
          : await getSingleSparkTransaction(selectedTx.id);
        if (!txFromDB) return;

        setTransaction(prev => {
          if (prev.paymentStatus !== txFromDB.paymentStatus) {
            return txFromDB; // details already parsed
          }
          return prev;
        });
      } catch (err) {
        console.log('Error updating tx in expanded view', err.message);
      }
    }

    sparkTransactionsEventEmitter.on(SPARK_TX_UPDATE_ENVENT_NAME, handleUpdate);
    return () => {
      sparkTransactionsEventEmitter.removeListener(
        SPARK_TX_UPDATE_ENVENT_NAME,
        handleUpdate,
      );
    };
  }, []);

  // A tall sheet can't fit above the keyboard, so keep the memo field and
  // its Cancel / Save buttons in view.
  useEffect(() => {
    if (!isEditingMemo) return;
    const subscription = Keyboard.addListener('keyboardDidShow', () =>
      scrollRef.current?.scrollToEnd({ animated: true }),
    );
    return () => subscription.remove();
  }, [isEditingMemo]);

  // Steps: the swap/convert legs stored in the same tx_links group. Refreshed
  // when a leg is written after the sheet opened, same event as the row update.
  useEffect(() => {
    let isCurrent = true;
    const loadSteps = () => {
      getActionSteps(transaction.sparkID)
        .then(rows => {
          if (isCurrent) setSteps(rows || []);
        })
        .catch(() => {});
    };

    loadSteps();
    sparkTransactionsEventEmitter.on(SPARK_TX_UPDATE_ENVENT_NAME, loadSteps);
    return () => {
      isCurrent = false;
      sparkTransactionsEventEmitter.removeListener(
        SPARK_TX_UPDATE_ENVENT_NAME,
        loadSteps,
      );
    };
  }, [transaction.sparkID]);

  const localContact = useMemo(() => {
    if (!decodedAddedContacts) return undefined;
    return decodedAddedContacts?.find(
      contact => contact.uuid === transaction.details?.sendingUUID,
    );
  }, [decodedAddedContacts, transaction.details?.sendingUUID]);

  const remoteContact = transaction?.details?.remoteContactPayment;

  const selectedContact = localContact || remoteContact;
  const sendingContactUUID = selectedContact?.uuid;

  const showConversionLine =
    transaction?.details?.showSwapLabel &&
    !!transaction?.details?.currentPriceAInB;

  const storedFiat = transaction?.details?.fiatValue;
  const showFiatValueRows =
    !transaction?.details?.isLRC20Payment &&
    !showConversionLine &&
    txFiatAmount(transaction?.details) != null;
  const fiatText = (value, currency) =>
    formatFiat(value, currency, { masterInfoObject });

  // The value is stored in sats; fiat is sats x the rate saved with the tx,
  // so it always matches the amount shown above.
  const storedValueText = () => {
    if (masterInfoObject.userBalanceDenomination !== 'sats') {
      return fiatText(txFiatAmount(transaction.details), storedFiat.currency);
    }
    return formatSats(
      transaction.details.amount,
      { masterInfoObject, fiatStats },
      { reveal: true },
    );
  };

  const feeDisplay = formatSats(
    transaction.details.fee || 0,
    { masterInfoObject, fiatStats },
    { reveal: true },
  );

  const isSuccessful = !isFailedPayment && !isPending;
  const paymentDate = new Date(transaction.details.time);
  const amount = transaction?.details?.amount;
  const description = transaction.details.description || '';

  const navigateToExpandedContact = useNavigateToContact();

  const handleSave = async newMemo => {
    try {
      if (newMemo === transaction.details.description) return;
      // deep copy
      let newTx = JSON.parse(JSON.stringify(transaction));
      newTx.details.description = newMemo;
      newTx.useTempId = true;
      newTx.id = transaction.sparkID;
      newTx.tempId = transaction.sparkID;

      await bulkUpdateSparkTransactions(
        [newTx],
        undefined,
        undefined,
        undefined,
        true,
      );

      setTransaction(newTx);
    } catch (err) {
      console.log(err);
    }
  };

  const handleContactSupport = () => {
    const fields = [
      ['Payment ID', transaction.sparkID],
      ['Quote ID', transaction.details?.quoteId],
      ['Destination Address', transaction.details?.destinationAddress],
      ['Destination Asset', transaction.details?.destinationAsset],
      ['Destination Chain', transaction.details?.destinationChain],
      ['Preimage', transaction.details?.preimage],
      ['Address', transaction.details?.address],
      ['Bitcoin TX ID', transaction.details?.onChainTxid],
    ];
    const body = fields
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n');

    navigate.push('CustomHalfModal', {
      wantedContent: 'contactUs',
      emailSubject: 'Failed Payment Support',
      emailBody: body,
    });
  };

  const handleViewProgress = () =>
    navigate.navigate('CustomWebView', {
      webViewURL: `https://mempool.space/tx/${transaction.details.onChainTxid}`,
      headerText: viewProgressLabel,
    });

  // Memo editing: the pencil swaps the row for a field and the buttons for
  // Cancel / Save. Blur still saves, like the old memo box.
  const runMemoSave = async () => {
    if (didRunMemoSaveRef.current) return;
    didRunMemoSaveRef.current = true;
    if (!didCancelMemoRef.current) {
      await handleSave(memoText);
    }
    setIsEditingMemo(false);
    Keyboard.dismiss();
  };

  const handleEditMemo = () => {
    if (isEditingMemo) return;
    didCancelMemoRef.current = false;
    didRunMemoSaveRef.current = false;
    setMemoText(description);
    setIsEditingMemo(true);
  };

  const handleCancelMemo = () => {
    didCancelMemoRef.current = true;
    setMemoText(description);
    setIsEditingMemo(false);
    Keyboard.dismiss();
  };

  const isLRC20Payment = transaction.details.isLRC20Payment;
  const isUSDBPayment =
    isLRC20Payment && transaction.details.LRC20Token === USDB_TOKEN_ID;
  const selectedToken = isLRC20Payment
    ? sparkInformation.tokens?.[transaction.details.LRC20Token]
    : '';
  const formattedTokensBalance = formatTokensNumber(
    transaction?.details?.amount,
    selectedToken?.tokenMetadata?.decimals,
  );
  const showFeeInfoRow =
    transaction?.paymentType?.toLowerCase() !== 'bitcoin' ||
    (transaction?.paymentType?.toLowerCase() === 'bitcoin' &&
      transaction?.details?.direction === 'OUTGOING') ||
    (transaction?.paymentType?.toLowerCase() === 'bitcoin' &&
      transaction?.details?.direction === 'INCOMING' &&
      isSuccessful);

  const bulkNamesArray = successfulGroup
    .map(entry => {
      const contact = decodedAddedContacts?.find(
        c => c.uuid === entry.contactUUID,
      );
      return contact?.name || contact?.uniqueName;
    })
    .filter(Boolean);

  const brantaMerchantName = transaction.details?.brantaMerchantName;
  const counterpartyName = brantaMerchantName
    ? brantaMerchantName
    : isBulkPayment
    ? bulkNamesArray.join(', ')
    : selectedContact?.name || selectedContact?.uniqueName;

  // External image first (merchant logo, contact photo, token logo), then
  // the asset's standard logo.
  const renderHeroIcon = () => {
    if (isBulkPayment) {
      // ponytail: first 5 avatars + a count disc; scroll if splits get huge.
      const shown = successfulGroup.slice(0, 5);
      const extra = successfulGroup.length - shown.length;
      return (
        <View style={styles.splitAvatars}>
          {shown.map((entry, index) => {
            const entryContact = decodedAddedContacts?.find(
              c => c.uuid === entry.contactUUID,
            );
            const name = entryContact?.name || entryContact?.uniqueName;
            return (
              <View
                key={entry.contactUUID}
                style={[
                  styles.heroIcon,
                  styles.splitAvatar,
                  {
                    borderColor: tokens.surface,
                    marginLeft: index === 0 ? 0 : -14,
                    zIndex: shown.length - index,
                  },
                ]}
              >
                <ContactAvatar
                  name={name || t('constants.annonName')}
                  seed={entry.contactUUID}
                  address={
                    decodedAddedContacts?.find(
                      c => c.uuid === entry.contactUUID,
                    )?.receiveAddress
                  }
                  updated={cache[entry.contactUUID]?.updated}
                  uri={cache[entry.contactUUID]?.localUri}
                  size={56}
                  fontSize={56 / 3}
                />
              </View>
            );
          })}
          {extra > 0 && (
            <View
              style={[
                styles.heroIcon,
                styles.splitAvatar,
                {
                  backgroundColor: tokens.disc,
                  borderColor: tokens.surface,
                  marginLeft: -14,
                },
              ]}
            >
              <ThemeText content={`+${extra}`} />
            </View>
          )}
        </View>
      );
    }

    if (sendingContactUUID) {
      const contactImage = cache[sendingContactUUID]?.localUri;
      return (
        <View style={[styles.heroIcon, { backgroundColor: tokens.disc }]}>
          <ContactAvatar
            name={selectedContact?.name || selectedContact?.uniqueName}
            seed={selectedContact?.uuid}
            updated={cache[sendingContactUUID]?.updated}
            uri={contactImage}
            address={selectedContact?.receiveAddress}
            size={56}
            fontSize={56 / 3}
          />
        </View>
      );
    }

    const externalImage = transaction.details?.brantaMerchantLogo;
    if (externalImage) {
      return (
        <View style={[styles.heroIcon, { backgroundColor: tokens.disc }]}>
          <ExpoImage
            source={{ uri: externalImage }}
            style={styles.heroImage}
            contentFit="cover"
            transition={0}
          />
        </View>
      );
    }

    if (isLRC20Payment && !isUSDBPayment) {
      return (
        <View style={styles.heroIcon}>
          {getTokenIcon(
            [transaction.details.LRC20Token, selectedToken],
            56,
            tokensImageCache,
            18,
          )}
        </View>
      );
    }

    // The half-modal body is a surface.
    return <CurrencyIcon size={56} isBitcoin={!isUSDBPayment} />;
  };

  const renderSuccessAction = () => {
    if (!showSuccessActionLabel) return null;
    const { tag, description: linkText, url } = showSuccessActionLabel;
    if (tag !== 'url') return null;

    // Payee-controlled (LUD-09). Allow-list to https before it can be
    // opened so a javascript:/data: scheme can never reach the browser;
    // '' hides the row entirely (mirrors confirmTxPage).
    const safeUrl = getNormalizedWebsiteUrl(url);
    if (!safeUrl) return null;
    const openLink = () => openWebBrowser({ navigate, link: safeUrl });
    return (
      <TouchableOpacity onPress={openLink} style={styles.row}>
        <ThemeText
          CustomNumberOfLines={2}
          content={linkText}
          styles={[styles.rowValue, styles.successActionText]}
        />
        <View style={styles.rowButton}>
          <ThemeIcon
            redesign
            iconName="ExternalLink"
            size={16}
            colorOverride={tokens.muted}
          />
        </View>
      </TouchableOpacity>
    );
  };

  // Swap/convert legs as a short timeline. Stored rows only: legs dropped at
  // ingest simply don't appear. No section for a plain payment (< 2 rows).
  const renderSteps = () => {
    if (steps.length < 2) return null;

    return (
      <View>
        <View style={[styles.solidDivider, { borderColor: tokens.divider }]} />
        <ThemeText
          content={t('screens.inAccount.expandedTxPage.steps')}
          styles={[styles.sectionLabel, { color: tokens.muted }]}
        />
        {steps.map(step => {
          const stepDetails = step.details || {};
          const isStepReceive = stepDetails.direction === 'INCOMING';
          const stepToken = stepDetails.isLRC20Payment
            ? sparkInformation.tokens?.[stepDetails.LRC20Token]?.tokenMetadata
            : null;
          const stepDescription = stepDetails.description?.trim();
          const stepTitle =
            !stepDescription ||
            stepDescription === BLITZ_DEFAULT_PAYMENT_DESCRIPTION
              ? t(isStepReceive ? 'constants.received' : 'constants.sent')
              : stepDescription;

          return (
            <ListRow
              key={step.sparkID}
              minHeight={56}
              lead={
                <Disc
                  icon={isStepReceive ? 'ArrowDown' : 'ArrowUp'}
                  size={32}
                />
              }
              title={stepTitle}
              titleLines={2}
              sub={
                stepDetails.time
                  ? formatDate(Number(stepDetails.time), 'time')
                  : ''
              }
              trailing={
                <FormattedSatText
                  neverHideBalance={true}
                  styles={styles.stepAmount}
                  frontText={isStepReceive ? '+' : '-'}
                  balance={
                    stepDetails.isLRC20Payment
                      ? formatTokensNumber(
                          stepDetails.amount,
                          stepToken?.decimals,
                        )
                      : stepDetails.amount
                  }
                  useCustomLabel={!!stepDetails.isLRC20Payment}
                  customLabel={stepToken?.tokenTicker}
                  useMillionDenomination={true}
                  forceFiatStats={txStoredRateStats(stepDetails)}
                />
              }
            />
          );
        })}
      </View>
    );
  };

  const renderTechnicalRows = () => {
    const rows = getTechnicalRows(transaction, t).map(([label, value]) => {
      const missing = !isPending && !value;
      return (
        <DetailRow
          key={label}
          label={label}
          value={value || 'N/A'}
          mono={!!value}
          icon={value ? 'Copy' : missing ? 'Info' : null}
          onIconPress={() => {
            if (value) {
              copyToClipboard(value, showToast);
              return;
            }
            navigate.navigate('InformationPopup', {
              textContent: t(
                'screens.inAccount.technicalTransactionDetails.noInformationLabel',
                { item: label },
              ),
              buttonText: t('constants.understandText'),
            });
          }}
        />
      );
    });

    return (
      <Animated.View
        key={String(showMoreDetails)}
        entering={enterAnim(FadeIn.duration(200), reduced)}
        onLayout={e => {
          detailsHeightRef.current = Math.round(e.nativeEvent.layout.height);
        }}
      >
        <View style={[styles.solidDivider, { borderColor: tokens.divider }]} />
        {rows}
        {isBulkPayment && !!successfulGroup.length && (
          <>
            <ThemeText
              content={t(
                'screens.inAccount.technicalTransactionDetails.transferIds',
              )}
              styles={[styles.sectionLabel, { color: tokens.muted }]}
            />
            {successfulGroup.map(entry => {
              const contact = decodedAddedContacts?.find(
                c => c.uuid === entry.contactUUID,
              );
              const transferId = entry?.transferId || '';
              return (
                <DetailRow
                  key={entry.contactUUID}
                  label={
                    contact?.name || contact?.uniqueName || entry.contactUUID
                  }
                  value={isLRC20Payment ? '' : transferId}
                  mono={true}
                  icon={transferId ? 'Copy' : null}
                  onIconPress={() => copyToClipboard(transferId, showToast)}
                  useList
                />
              );
            })}
          </>
        )}
        {showFiatValueRows && (
          <>
            <DetailRow
              label={t(
                `screens.inAccount.expandedTxPage.${
                  isOutgoing ? 'valueWhenSent' : 'valueWhenReceived'
                }`,
              )}
              value={`${
                storedFiat.source === 'snapshot' ? '≈ ' : ''
              }${storedValueText()}`}
            />
            <DetailRow
              label={t('screens.inAccount.expandedTxPage.rateAtTime')}
              value={`1 BTC = ${fiatText(
                storedFiat.rate,
                storedFiat.currency,
              )}`}
            />
          </>
        )}
      </Animated.View>
    );
  };

  // One status row: a Rootstock swap shows its step, a pending on-chain
  // payment shows the confirmations it waits for.
  const statusLabel =
    transaction.details?.isRootstockSwap &&
    transaction.paymentStatus !== 'completed' &&
    transaction.details.rootstockSwapStatus
      ? getRootstockSwapStatusLabel(transaction.details.rootstockSwapStatus)
      : isPending && transaction.paymentType === 'bitcoin'
      ? t('screens.inAccount.expandedTxPage.waitingForConfirmations', {
          count: 3,
        })
      : isPending
      ? t('transactionLabelText.pending')
      : isFailedPayment
      ? t('transactionLabelText.failed')
      : t('transactionLabelText.successful');
  const statusColor = isPending
    ? tokens.warn
    : isFailedPayment
    ? tokens.danger
    : tokens.ink;

  return (
    <CustomScrollView
      ref={scrollRef}
      style={styles.scroll}
      keyboardShouldPersistTaps="handled"
    >
      <View
        onLayout={e => {
          sheetHeightRef.current =
            Math.round(e.nativeEvent.layout.height) + SHEET_CHROME;
          setContentHeight?.(sheetHeightRef.current);
        }}
      >
        <ThemeText
          styles={styles.title}
          content={
            isFailedPayment
              ? t('screens.inAccount.expandedTxPage.paymentFailed')
              : isOutgoing
              ? t('transactionLabelText.sent')
              : t('transactionLabelText.received')
          }
        />

        <View style={styles.heroIconContainer}>{renderHeroIcon()}</View>

        <FormattedSatText
          containerStyles={styles.amountContainer}
          neverHideBalance={true}
          styles={styles.primaryAmount}
          balance={isLRC20Payment ? formattedTokensBalance : amount}
          useCustomLabel={isLRC20Payment}
          customLabel={selectedToken?.tokenMetadata?.tokenTicker}
          forceFiatStats={txStoredRateStats(transaction.details)}
          autoAdjustFontSize
        />

        {!isLRC20Payment && (
          <FormattedSatText
            containerStyles={styles.secondaryAmountContainer}
            neverHideBalance={true}
            globalBalanceDenomination={
              masterInfoObject.userBalanceDenomination === 'fiat'
                ? 'sats'
                : 'fiat'
            }
            styles={{ ...styles.secondaryAmount, color: tokens.muted }}
            balance={amount}
            forceFiatStats={txStoredRateStats(transaction.details)}
          />
        )}

        <View style={[styles.dashedDivider, { borderColor: tokens.divider }]} />

        {!!counterpartyName && (
          <DetailRow
            label={t(isOutgoing ? 'constants.to' : 'constants.from')}
            lines={2}
            value={counterpartyName}
            onPress={
              localContact && !isBulkPayment && !brantaMerchantName
                ? () =>
                    handleBackPressFunction(() =>
                      navigateToExpandedContact(localContact, 'expandedTx'),
                    )
                : undefined
            }
          />
        )}

        <DetailRow
          label={t('screens.inAccount.expandedTxPage.status')}
          value={statusLabel}
          valueColor={statusColor}
          lines={2}
        />

        <DetailRow
          label={t('transactionLabelText.date')}
          value={formatDate(paymentDate, 'dateTime')}
        />

        {showFeeInfoRow && (
          <DetailRow label={t('constants.fee')} value={feeDisplay} />
        )}

        {isLRC20Payment && !isUSDBPayment && (
          <DetailRow
            label={t('constants.token')}
            value={selectedToken?.tokenMetadata?.tokenTicker
              ?.toUpperCase()
              ?.slice(0, TOKEN_TICKER_MAX_LENGTH)}
          />
        )}

        {showConversionLine && (
          <DetailRow
            label={t('constants.rate')}
            value={`${APPROXIMATE_SYMBOL} ${formatFiat(
              Number(
                currentPriceAinBToPriceDollars(
                  transaction.details.currentPriceAInB,
                ),
              ),
              'USD',
              { masterInfoObject },
            )}`}
          />
        )}

        {isEditingMemo ? (
          <View style={styles.memoInput}>
            <UserInput
              value={memoText}
              onChangeText={setMemoText}
              placeholder={t('transactionLabelText.memo')}
              maxLength={200}
              autoFocus={true}
              focusRing
              onBlur={runMemoSave}
            />
          </View>
        ) : canEditMemo ? (
          <DetailRow
            label={t('transactionLabelText.memo')}
            lines={2}
            value={description}
            icon="Pencil"
            onIconPress={handleEditMemo}
          />
        ) : (
          !!description && (
            <DetailRow
              label={t('transactionLabelText.memo')}
              lines={2}
              value={description}
            />
          )
        )}

        {renderSuccessAction()}

        {renderSteps()}

        {/* Always mounted (collapsed when hidden) so its height is known
            before the toggle. */}
        {!isEditingMemo && (
          <View
            style={!showMoreDetails && styles.collapsed}
            pointerEvents={showMoreDetails ? 'auto' : 'none'}
            accessibilityElementsHidden={!showMoreDetails}
            importantForAccessibility={
              showMoreDetails ? 'auto' : 'no-hide-descendants'
            }
          >
            {renderTechnicalRows()}
          </View>
        )}

        {isEditingMemo ? (
          <AdaptiveButtonRow
            pill
            labels={[t('constants.cancel'), t('constants.save')]}
            containerStyle={styles.buttons}
          >
            {({ buttonStyle }) => (
              <>
                <CustomButton
                  size="regular"
                  tone="secondary"
                  buttonStyles={buttonStyle}
                  actionFunction={handleCancelMemo}
                  textContent={t('constants.cancel')}
                />
                <CustomButton
                  size="regular"
                  tone="primary"
                  buttonStyles={buttonStyle}
                  actionFunction={runMemoSave}
                  textContent={t('constants.save')}
                />
              </>
            )}
          </AdaptiveButtonRow>
        ) : (
          <AdaptiveButtonRow
            pill
            labels={[secondaryLabel, moreDetailsLabel].filter(Boolean)}
            containerStyle={styles.buttons}
          >
            {({ buttonStyle }) => (
              <>
                {!!secondaryLabel && (
                  <CustomButton
                    size="regular"
                    tone="secondary"
                    buttonStyles={buttonStyle}
                    actionFunction={
                      isFailedPayment
                        ? handleContactSupport
                        : handleViewProgress
                    }
                    textContent={secondaryLabel}
                  />
                )}
                <CustomButton
                  size="regular"
                  tone="secondary"
                  buttonStyles={buttonStyle}
                  actionFunction={() => {
                    const next = !showMoreDetails;
                    if (sheetHeightRef.current) {
                      setContentHeight?.(
                        sheetHeightRef.current +
                          (next ? 1 : -1) * detailsHeightRef.current,
                      );
                    }
                    setShowMoreDetails(next);
                  }}
                  textContent={moreDetailsLabel}
                />
              </>
            )}
          </AdaptiveButtonRow>
        )}
      </View>
    </CustomScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  // Out of flow but still laid out, so it keeps its real height.
  collapsed: { position: 'absolute', left: 0, right: 0, opacity: 0 },
  title: {
    marginTop: 14,
    ...TYPE.rowTitle,
    textAlign: 'center',
    includeFontPadding: false,
  },
  heroIconContainer: {
    marginTop: 18,
    alignItems: 'center',
  },
  heroIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroImage: { width: '100%', height: '100%' },
  splitAvatars: { flexDirection: 'row' },
  splitAvatar: { borderWidth: 2 },
  amountContainer: { marginTop: 14, alignSelf: 'stretch' },
  primaryAmount: {
    fontFamily: FONT.Title_Medium,
    fontSize: 44,
    lineHeight: 52,
    letterSpacing: -1.5,
    includeFontPadding: false,
    textAlign: 'center',
  },
  secondaryAmountContainer: { marginTop: 2 },
  secondaryAmount: {
    ...TYPE.label,
    includeFontPadding: false,
    textAlign: 'center',
  },
  dashedDivider: {
    marginTop: 20,
    marginBottom: 8,
    borderTopWidth: 1.5,
    borderStyle: 'dashed',
  },
  solidDivider: {
    marginVertical: 8,
    borderTopWidth: 1,
  },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowLabel: {
    flex: 1,
    ...TYPE.body,
    includeFontPadding: false,
  },
  rowValue: {
    maxWidth: '65%',
    textAlign: 'right',
    ...TYPE.body,
    includeFontPadding: false,
  },
  rowLabelMono: {
    flex: 0,
    flexShrink: 1,
    maxWidth: '45%',
  },
  rowValueMono: {
    flex: 1,
    minWidth: 0,
    maxWidth: '35%',
    fontFamily: FONT.mono,
    ...TYPE.hint,
    marginLeft: 'auto',
  },
  rowButton: {
    width: 44,
    height: 44,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successActionText: { flex: 1, maxWidth: '100%', textAlign: 'left' },
  sectionLabel: {
    marginTop: 12,
    marginBottom: 4,
    ...TYPE.hint,
    includeFontPadding: false,
  },
  memoInput: { marginTop: 6 },
  stepAmount: { fontSize: 15, includeFontPadding: false },
  buttons: { width: '100%', marginTop: 20 },
});
