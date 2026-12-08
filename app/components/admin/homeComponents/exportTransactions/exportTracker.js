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
import formatTokensNumber from '../../../../functions/lrc20/formatTokensBalance';
import formatDate from '../../../../functions/formatDate';

// Builds the CSV of every Spark tx and opens the share sheet. Resolves null
// when there is nothing to export.
export async function exportTransactionsCsv({ accountId, tokens, t }) {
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
      t('wallet.exportTransactions.amount'),
      t('wallet.exportTransactions.sent/received'),
      t('wallet.exportTransactions.unit'),
    ],
  ];

  const conjoinedTxList = allTxs;
  let formatedData = [];

  for (let index = 0; index < conjoinedTxList.length; index++) {
    const tx = conjoinedTxList[index];

    try {
      const txDetails = JSON.parse(tx.details);
      const txDate = new Date(txDetails.time);
      // CSV is data: plain numbers, token rows in token units, not base units.
      const tokenMetadata = txDetails.isLRC20Payment
        ? tokens?.[txDetails.LRC20Token]?.tokenMetadata
        : null;

      const formattedTx = [
        tx.paymentType,
        txDetails.description
          ? // Payer-supplied text: a leading = + - @ would run as a formula.
            String(txDetails.description).replace(/^[=+\-@\t\r]/, "'$&")
          : t('constants.noDescription'),
        formatDate(txDate, 'sortable'),
        String(txDetails.fee ?? 0),
        tokenMetadata
          ? formatTokensNumber(txDetails.amount, tokenMetadata.decimals)
          : String(txDetails.amount ?? 0),
        txDetails.direction === 'OUTGOING'
          ? t('constants.sent')
          : t('constants.received'),
        tokenMetadata?.tokenTicker ||
          (txDetails.isLRC20Payment ? txDetails.LRC20Token : 'SAT'),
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
