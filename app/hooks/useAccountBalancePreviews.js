import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { SATSPERBITCOIN } from '../constants';
import { useGlobalContextProvider } from '../../context-store/context';
import { useActiveCustodyAccount } from '../../context-store/activeAccount';
import { useSparkWallet } from '../../context-store/sparkContext';
import { useFlashnet } from '../../context-store/flashnetContext';
import {
  getAllAccountBalanceSnapshots,
  getUsdTokenDollars,
} from '../functions/spark/balanceSnapshots';
import { createFormattedDate } from '../components/admin/homeComponents/contacts/contactsPageComponents/utilityFunctions';
import { useTranslation } from 'react-i18next';

// Cached balance snapshots keyed by identity pubkey, re-read every time the
// page regains focus so balances updated while inside an account are current
// when the user navigates back. Returns { computeTotalSats, computeLastUpdated }:
// computeTotalSats(account) -> combined BTC+USDB total in sats (null = unknown,
// hide); computeLastUpdated(account) -> snapshot updatedAt ms (null = live or
// no snapshot).
export default function useAccountBalancePreviews() {
  const { activeAccount } = useActiveCustodyAccount();
  const { masterInfoObject } = useGlobalContextProvider();
  const { sparkInformation } = useSparkWallet();
  const { swapUSDPriceDollars } = useFlashnet();
  const now = useMemo(() => Date.now(), []);
  const { t } = useTranslation();

  const [snapshotMap, setSnapshotMap] = useState({});
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const snapshots = await getAllAccountBalanceSnapshots();
        if (cancelled) return;
        const map = {};
        for (const s of snapshots) {
          map[s.identityPubKey] = {
            balance: s.balance,
            tokens: s.tokens,
            updatedAt: s.updatedAt,
          };
        }
        setSnapshotMap(map);
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  // Offline uuid -> pubkey map. Reuses the already-derived, Firebase-synced
  // accountsLnurl registry instead of re-deriving from seeds every render.
  // Main is synthesized (not in the registry) but is the active account here,
  // so computeTotalSats reads its balance from sparkInformation, not a snapshot.
  const accountPubkeys = useMemo(() => {
    const map = {};
    for (const v of Object.values(masterInfoObject.accountsLnurl || {})) {
      if (v?.uuid && v?.identityPubKey) map[v.uuid] = v.identityPubKey;
    }
    return map;
  }, [masterInfoObject.accountsLnurl]);

  const computeTotalSats = useCallback(
    account => {
      const isActiveAccount = account.uuid === activeAccount?.uuid;
      let btcSats;
      let tokensObj;
      if (isActiveAccount) {
        if (sparkInformation?.didConnect !== true) return null;
        btcSats = Number(sparkInformation.balance || 0);
        tokensObj = sparkInformation.tokens;
      } else {
        const pubkey = accountPubkeys[account.uuid];
        const snapshot = pubkey ? snapshotMap[pubkey] : null;
        if (!snapshot) return null;
        btcSats = Number(snapshot.balance || 0);
        tokensObj = snapshot.tokens;
      }
      const usdDollars = masterInfoObject.bitcoinOnlyMode
        ? 0
        : getUsdTokenDollars(tokensObj);
      const usdToSats =
        swapUSDPriceDollars > 0
          ? (usdDollars * SATSPERBITCOIN) / swapUSDPriceDollars
          : 0;
      return btcSats + usdToSats;
    },
    [
      masterInfoObject.bitcoinOnlyMode,
      activeAccount?.uuid,
      sparkInformation,
      accountPubkeys,
      snapshotMap,
      swapUSDPriceDollars,
    ],
  );

  // When we last got a real balance for this account (snapshot timestamp).
  // Null for the active account — its balance is live, so the cached
  // snapshot's freshness is meaningless.
  const computeLastUpdated = useCallback(
    account => {
      const isActiveAccount = account.uuid === activeAccount?.uuid;
      if (isActiveAccount) return null;
      const pubkey = accountPubkeys[account.uuid];
      const snapshot = pubkey ? snapshotMap[pubkey] : null;
      if (!snapshot?.updatedAt) return null;
      return createFormattedDate(snapshot?.updatedAt, now, t);
    },
    [activeAccount?.uuid, accountPubkeys, snapshotMap, now],
  );

  return { computeTotalSats, computeLastUpdated };
}
