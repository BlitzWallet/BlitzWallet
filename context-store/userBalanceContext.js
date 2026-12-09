import React, { createContext, useEffect, useMemo } from 'react';

import { useSparkWallet } from './sparkContext';
import { useFlashnet } from './flashnetContext';
import { useGlobalContextProvider } from './context';
import { USDB_TOKEN_ID } from '../app/constants';
import formatTokensNumber from '../app/functions/lrc20/formatTokensBalance';
import { dollarsToSats } from '../app/functions/spark/flashnet';
import {
  setBitcoinBalance,
  setDollarBalanceToken,
} from '../app/functions/spark/balanceStore';

const UserBalanceContext = createContext(null);

export const UserBalanceProvider = ({ children }) => {
  const { sparkInformation } = useSparkWallet();
  const { poolInfo } = useFlashnet();
  const { masterInfoObject } = useGlobalContextProvider();
  const bitcoinOnlyMode = masterInfoObject.bitcoinOnlyMode;

  const usdbTokenInfo = sparkInformation?.tokens?.[USDB_TOKEN_ID];

  const dollarBalanceToken = useMemo(() => {
    if (
      bitcoinOnlyMode ||
      !usdbTokenInfo?.balance ||
      usdbTokenInfo?.tokenMetadata?.decimals == null
    ) {
      return 0;
    }

    try {
      const formatted = formatTokensNumber(
        usdbTokenInfo.balance,
        usdbTokenInfo.tokenMetadata.decimals,
      );

      return parseFloat(formatted) || 0;
    } catch (error) {
      console.error('Error formatting dollar balance:', error, {
        balance: usdbTokenInfo.balance,
        decimals: usdbTokenInfo.tokenMetadata.decimals,
      });
      return 0;
    }
  }, [
    bitcoinOnlyMode,
    usdbTokenInfo?.balance,
    usdbTokenInfo?.tokenMetadata?.decimals,
  ]);

  const bitcoinBalance = useMemo(() => {
    try {
      const balance = sparkInformation?.balance;
      if (balance == null) return 0;

      let num;
      if (typeof balance === 'bigint') {
        num = Number(balance);
      } else if (typeof balance === 'string') {
        num = parseFloat(balance);
      } else {
        num = Number(balance);
      }

      if (!isFinite(num) || isNaN(num)) return 0;
      return Math.max(0, Math.trunc(num));
    } catch (error) {
      console.error('Error processing bitcoin balance:', error);
      return 0;
    }
  }, [sparkInformation?.balance]);

  const dollarBalanceSat = useMemo(() => {
    try {
      const price = poolInfo?.currentPriceAInB;
      if (!price || dollarBalanceToken === 0) {
        return 0;
      }

      const result = dollarsToSats(dollarBalanceToken, price);
      return Number(result) || 0;
    } catch (error) {
      console.error('Error calculating dollar balance in sats:', error, {
        dollarBalanceToken,
        currentPriceAInB: poolInfo?.currentPriceAInB,
      });
      return 0;
    }
  }, [dollarBalanceToken, poolInfo?.currentPriceAInB]);

  const totalSatValue = useMemo(() => {
    try {
      const total = bitcoinBalance + dollarBalanceSat;
      return isNaN(total) ? 0 : total;
    } catch (error) {
      console.error('Error calculating total sat value:', error);
      return 0;
    }
  }, [bitcoinBalance, dollarBalanceSat]);

  useEffect(() => {
    try {
      const numberTokenBalance = Number(usdbTokenInfo?.balance ?? 0);
      if (isNaN(numberTokenBalance)) return;
      setDollarBalanceToken(numberTokenBalance);
    } catch {}
  }, [usdbTokenInfo?.balance]);

  useEffect(() => {
    try {
      const numberBitcoinBalance = Number(bitcoinBalance);
      if (isNaN(numberBitcoinBalance)) return;
      setBitcoinBalance(numberBitcoinBalance);
    } catch {}
  }, [bitcoinBalance]);

  const contextValue = useMemo(() => {
    return {
      bitcoinBalance,
      dollarBalanceSat,
      totalSatValue,
      dollarBalanceToken,
    };
  }, [bitcoinBalance, dollarBalanceToken, totalSatValue, dollarBalanceSat]);

  return (
    <UserBalanceContext.Provider value={contextValue}>
      {children}
    </UserBalanceContext.Provider>
  );
};

export const useUserBalanceContext = () => {
  return React.useContext(UserBalanceContext);
};
