import { useEffect } from 'react';
import { useAppStatus } from '../../context-store/appStatus';
import {
  CONTRIBUTION_ATTEMPT_EVENT,
  poolContributionEmitter,
  settleOpenContributions,
} from '../functions/pools/poolContributions';
import { retryWithBackoff } from '../functions/retryWithBackoff';

// Pool contributions with an unknown payment result, or that the pool hasn't
// counted yet. Runs app-wide: the payer may never open the pool again. Coming
// back to the app, reconnecting or a new attempt restarts the backoff, until the
// contribution is out of attempts. Being offline doesn't use any up.
export default function useSettlePoolContributions() {
  const { didGetToHomepage, appState, isConnectedToTheInternet } =
    useAppStatus();

  useEffect(() => {
    if (!didGetToHomepage || appState !== 'active' || !isConnectedToTheInternet)
      return;
    let cancel;
    const start = () => {
      cancel?.();
      cancel = retryWithBackoff(['open'], settleOpenContributions);
    };
    start();
    poolContributionEmitter.on(CONTRIBUTION_ATTEMPT_EVENT, start);
    return () => {
      poolContributionEmitter.off(CONTRIBUTION_ATTEMPT_EVENT, start);
      cancel?.();
    };
  }, [didGetToHomepage, appState, isConnectedToTheInternet]);
}
