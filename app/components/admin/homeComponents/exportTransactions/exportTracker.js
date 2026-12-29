import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useCallback, useMemo } from 'react';
import { ThemeText } from '../../../../functions/CustomElements';
import GetThemeColors from '../../../../hooks/themeColors';
import writeAndShareFileToFilesystem from '../../../../functions/writeFileToFilesystem';
import SwipeButtonNew from '../../../../functions/CustomElements/sliderButton';
import { crashlyticsLogReport } from '../../../../functions/crashlyticsLogs';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useTranslation } from 'react-i18next';
import { getAllSparkTransactions } from '../../../../functions/spark/transactions';
import formatDate from '../../../../functions/formatDate';
import formatTokensNumber from '../../../../functions/lrc20/formatTokensBalance';
import { USDB_TOKEN_ID } from '../../../../constants';
import { isOrchestraSwapFailed } from '../../../../functions/spark/orchestraLightning';

// Text others control (payer notes, token tickers): a leading = + - @ would run
// as a formula.
const escapeFormula = text => String(text).replace(/^[=+\-@\t\r]/, "'$&");

// [amount, currency] for a row. Token rows store base units, not sats. Amounts
// are plain numbers: grouped ones ("12 500") open as text in spreadsheets.
function exportAmount(details, tokens) {
  if (!details.isLRC20Payment) return [Number(details.amount) || 0, 'SAT'];

  const id = details.LRC20Token;
  // A token that is no longer held can be missing from the wallet's list.
  const saved = tokens?.[id]?.tokenMetadata || details.tokenMetadata;
  const decimals = saved?.decimals ?? (id === USDB_TOKEN_ID ? 6 : null);
  // Unknown scale: keep the stored number and say so instead of guessing.
  if (decimals === null) return [details.amount, `${id} (base units)`];

  return [
    formatTokensNumber(details.amount, decimals),
    id === USDB_TOKEN_ID
      ? 'USDB'
      : escapeFormula(saved.tokenTicker || saved.ticker || id),
  ];
}

// Same wording and rules as the transaction sheet (expandedTxPage).
function exportStatus(tx, t) {
  if (tx.paymentStatus === 'pending') return t('transactionLabelText.pending');
  if (tx.paymentStatus === 'failed' || isOrchestraSwapFailed(tx))
    return t('transactionLabelText.failed');
  return t('transactionLabelText.successful');
}

// Builds the CSV of every Spark tx and opens the share sheet. Resolves null
// when there is nothing to export.
export async function exportTransactionsCsv({
  accountId,
  tokens,
  t,
}) {
  const allTxs = await getAllSparkTransactions({
    accountId,
  });
  if (!allTxs || !allTxs.length) return null;
  crashlyticsLogReport('Stating transaction exporting');
  const headers = [
    [
      t('wallet.exportTransactions.paymentType'),
      t('wallet.exportTransactions.description'),
      t('wallet.exportTransactions.date'),
      t('wallet.exportTransactions.txFees'),
      t('constants.amount'),
      t('settings.posPath.settings.currency'),
      t('wallet.exportTransactions.sent/received'),
      t('screens.inAccount.expandedTxPage.status'),
    ],
  ];

  const conjoinedTxList = allTxs;
  let formatedData = [];

  for (let index = 0; index < conjoinedTxList.length; index++) {
    const tx = conjoinedTxList[index];

    try {
      const txDetails = JSON.parse(tx.details);
      const txDate = new Date(txDetails.time);

      const formattedTx = [
        tx.paymentType,
        txDetails.description
          ? escapeFormula(txDetails.description)
          : t('constants.noDescription'),
        formatDate(txDate, 'sortable'),
        Number(txDetails.fee) || 0,
        ...exportAmount(txDetails, tokens),
        txDetails.direction === 'OUTGOING'
          ? t('constants.sent')
          : t('constants.received'),
        exportStatus(tx, t),
      ];
      formatedData.push(formattedTx);
    } catch (err) {
      console.log(err);
    }
  }

  const csvData = headers
    .concat(formatedData)
    .map(row =>
      row.map(field => `"${String(field).replace(/"/g, '""')}"`).join(','),
    )
    .join('\n');

  const fileName = 'BlitzWallet.csv';

  return writeAndShareFileToFilesystem(csvData, fileName, 'text/csv');
}

export default function ConfirmExportPayments({
  startExport,
  handleBackPressFunction,
}) {
  const navigate = useNavigation();
  const { sparkInformation } = useSparkWallet();
  const { tokens } = GetThemeColors();
  const { t } = useTranslation();

  const onSwipeSuccess = useCallback(() => {
    setTimeout(async () => {
      try {
        const response = await exportTransactionsCsv({
          accountId: sparkInformation.identityPubKey,
          tokens: sparkInformation.tokens,
          t,
        });
        if (!response) return;

        handleBackPressFunction(() => {
          navigate.goBack();
          if (!response.success) {
            navigate.navigate('ErrorScreen', {
              errorMessage: response.error,
              useTranslationString: true,
            });
          }
        });
      } catch (err) {
        console.log(err);
        handleBackPressFunction(() => {
          navigate.goBack();
          navigate.navigate('ErrorScreen', {
            errorMessage: 'errormessages.createTransactionsFileError',
            useTranslationString: true,
          });
        });
      }
    }, 1000);
  }, [
    handleBackPressFunction,
    navigate,
    sparkInformation.identityPubKey,
    sparkInformation.tokens,
    t,
  ]);

  const dynamicStyles = useMemo(() => {
    return {
      backgroundColor: tokens.accent,
      borderColor: tokens.accent,
    };
  }, [tokens]);

  return (
    <View style={styles.containerStyle}>
      <ThemeText
        styles={styles.titleText}
        content={t('wallet.exportTransactions.title')}
      />
      <View style={styles.loadingMessageContainer} />
      <SwipeButtonNew
        onSwipeSuccess={onSwipeSuccess}
        width={0.95}
        title={t('constants.slideToExport')}
        shouldAnimateViewOnSuccess={true}
        thumbIconStyles={dynamicStyles}
        railStyles={dynamicStyles}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  titleText: { textAlign: 'center' },
  containerStyle: {
    flex: 1,
    alignItems: 'center',
  },
  loadingMessageContainer: {
    width: '100%',
    marginBottom: 10,
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
});
