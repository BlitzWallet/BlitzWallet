import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import {
  useReducedMotion,
  enterAnim,
  exitAnim,
} from '../../../../constants/motion';
import { openComposer } from 'react-native-email-link';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useToast } from '../../../../../context-store/toastManager';
import { useAppStatus } from '../../../../../context-store/appStatus';
import { useTheme } from '../../../../../context-store/theme';
import { copyToClipboard } from '../../../../functions';
import { touchAccountBalanceSnapshot } from '../../../../functions/spark/balanceSnapshots';
import CustomButton from '../../../../functions/CustomElements/button';
import Disc from '../../../../functions/CustomElements/redesign/Disc';
import HomeCard from './homeCard';
import formatDate from '../../../../functions/formatDate';
import { TYPE } from '../../../../constants';

const SUPPORT_EMAIL = 'support@blitzwalletapp.com';

// Today shows the time alone, older adds the date.
function formatLastConnected(timestamp) {
  return new Date(timestamp).toDateString() === new Date().toDateString()
    ? formatDate(timestamp, 'time')
    : formatDate(timestamp, 'dateTime');
}

// Retry reconnects; after one failed retry the pill reports the error (same
// two steps as SparkErrorScreen). The last connected time lives on the wallet's
// balance snapshot, so a failure right at launch can say how old the balance is.
// isSyncError: connected, but the Breez sync can't reach Spark. Retry syncs
// again and the title says when Spark's status page reports an outage.
export default function ConnectionErrorCard({ visible, isSyncError }) {
  const reduced = useReducedMotion();
  const { t } = useTranslation();
  const navigate = useNavigation();
  const { tokens } = useTheme();
  const { showToast } = useToast();
  const { isConnectedToTheInternet } = useAppStatus();
  const {
    sparkInformation,
    sparkConnectionError,
    connectToSparkWallet,
    retrySparkSync,
  } = useSparkWallet();
  const [isRetrying, setIsRetrying] = useState(false);
  const [didRetryFail, setDidRetryFail] = useState(false);
  const [connectedAt, setConnectedAt] = useState(null);
  const lastConnectedAt = connectedAt ?? sparkInformation.balanceUpdatedAt;

  // A later failure starts over at Retry.
  useEffect(() => {
    if (!visible) setDidRetryFail(false);
  }, [visible]);

  useEffect(() => {
    if (!sparkInformation.identityPubKey) return;
    // Only a synced balance is current; a connect alone may be the cache.
    if (!sparkInformation.didSync || !isConnectedToTheInternet) return;
    setConnectedAt(Date.now());
    touchAccountBalanceSnapshot(sparkInformation.identityPubKey);
  }, [
    sparkInformation.identityPubKey,
    sparkInformation.didSync,
    sparkInformation.balance,
    isConnectedToTheInternet,
  ]);

  const handleRetry = async () => {
    if (!isConnectedToTheInternet) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('errormessages.nointernet'),
      });
      return;
    }
    if (didRetryFail) {
      try {
        await openComposer({
          to: SUPPORT_EMAIL,
          subject: 'Spark Wallet Error Report',
          body:
            sparkConnectionError ||
            'An error occurred while connecting to Spark Wallet.',
        });
      } catch (err) {
        copyToClipboard(SUPPORT_EMAIL, showToast);
      }
      return;
    }
    setIsRetrying(true);
    try {
      const { didWork } = isSyncError
        ? await retrySparkSync()
        : await connectToSparkWallet(sparkInformation.identityPubKey);
      setDidRetryFail(!didWork);
    } catch (err) {
      console.log('home connection retry error', err);
      setDidRetryFail(true);
    } finally {
      setIsRetrying(false);
    }
  };

  if (!visible) return null;

  return (
    <Animated.View
      entering={enterAnim(FadeIn.duration(200), reduced)}
      exiting={exitAnim(FadeOut.duration(200), reduced)}
    >
      <HomeCard
        lead={<Disc icon={'WifiOff'} size={44} iconSize={20} tone="warm" />}
        title={t(
          isSyncError &&
            ['partial', 'major'].includes(sparkInformation.sparkStatus)
            ? 'wallet.homeLightning.home.sparkOutageTitle'
            : 'wallet.homeLightning.home.connectionTitle',
        )}
        sub={
          lastConnectedAt
            ? t('wallet.homeLightning.home.connectionSub', {
                time: formatLastConnected(lastConnectedAt),
              })
            : undefined
        }
        trailing={
          <CustomButton
            textContent={t(
              didRetryFail ? 'constants.reportError' : 'constants.retry',
            )}
            size={'regular'}
            tone={'secondary'}
            useLoading={isRetrying}
            buttonStyles={{ backgroundColor: tokens.ground }}
            textStyles={styles.retryText}
            actionFunction={handleRetry}
          />
        }
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  retryText: { ...TYPE.label },
});
