import {
  createContext,
  useState,
  useContext,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import { AppState, Dimensions, Platform } from 'react-native';
// import { getBoltzSwapPairInformation } from '../app/functions/boltz/boltzSwapInfo';
// import {
//   buildRootstockSubmarineLimits,
//   DEFAULT_ROOTSTOCK_SUBMARINE_PAIR,
// } from '../app/functions/boltz/rootstock/swapLimits';
// SWAP LIMITS DISABLED: Boltz pair-info + rootstock limits imports removed so
// those network modules are never loaded. minMaxLiquidSwapAmounts below is now
// frozen static defaults; setMinMaxLiquidSwapAmounts was removed.
import * as Network from 'expo-network';
import { navigationRef } from '../navigation/navigationService';
import {
  BACKGROUND_THRESHOLD_MS,
  // FORCE_RESET_SPAARK_STATE_MS,
} from '../app/constants';
import { crashlyticsLogReport } from '../app/functions/crashlyticsLogs';

// Initiate context
const AppStatusManager = createContext(null);

const AppStatusProvider = ({ children }) => {
  // SWAP LIMITS DISABLED: frozen static defaults (no updater, no fetch).
  // Original dynamic initializer kept below for re-enable.
  const [minMaxLiquidSwapAmounts] = useState({
    min: 1000,
    max: 25000000,
    rsk: {
      // min: DEFAULT_ROOTSTOCK_SUBMARINE_PAIR.limits.minimal,
      // max: DEFAULT_ROOTSTOCK_SUBMARINE_PAIR.limits.maximal,
      // submarine: DEFAULT_ROOTSTOCK_SUBMARINE_PAIR,
      min: 2500,
      max: 25000000,
      submarine: null,
    },
  });
  const [isConnectedToTheInternet, setIsConnectedToTheInternet] =
    useState(true);
  const [didGetToHomepage, setDidGetToHomePage] = useState(false);
  const [appState, setAppState] = useState(AppState.currentState);
  const [isAppFocused, setIsAppFocused] = useState(true);
  // react-native-web's 'screen' is window.screen, the physical monitor. It never
  // tracks the browser window the app is drawn in, so web sizes off 'window'.
  const dimensionKey = Platform.OS === 'web' ? 'window' : 'screen';
  const [screenDimensions, setScreenDimensions] = useState(() =>
    Dimensions.get(dimensionKey),
  );
  const shouldResetStateRef = useRef(null);
  // const lastConnectedTimeRef = useRef(null);
  const timeInBackgroundRef = useRef(0);

  const hasInitializedNavListener = useRef(false);

  const toggleDidGetToHomepage = useCallback(newInfo => {
    setDidGetToHomePage(newInfo);
  }, []);

  // const toggleMinMaxLiquidSwapAmounts = useCallback(newInfo => {
  //   setMinMaxLiquidSwapAmounts(prev => ({ ...prev, ...newInfo }));
  // }, []);
  // SWAP LIMITS DISABLED: setMinMaxLiquidSwapAmounts removed — no updater is
  // exposed anymore. Original kept above for re-enable.

  useEffect(() => {
    const handleWindowSizeChange = newDimensions => {
      console.log('Window size state changed to:', newDimensions[dimensionKey]);
      setScreenDimensions(newDimensions[dimensionKey]);
    };

    const subscription = Dimensions.addEventListener(
      'change',
      handleWindowSizeChange,
    );

    return () => {
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    const handleAppStateChange = nextAppState => {
      console.log('App state changed to:', nextAppState);
      if (nextAppState === 'background') {
        shouldResetStateRef.current = false;
        timeInBackgroundRef.current = Date.now();
      } else if (nextAppState === 'active') {
        const timeInBackground = timeInBackgroundRef.current
          ? Date.now() - timeInBackgroundRef.current
          : 0;
        // const timeSinceLastReset = lastConnectedTimeRef.current
        //   ? Date.now() - lastConnectedTimeRef.current
        //   : 0;

        if (
          // Negative when the clock was set back while away: lock then too.
          Math.abs(timeInBackground) > BACKGROUND_THRESHOLD_MS
          //  ||
          // (timeSinceLastReset > FORCE_RESET_SPAARK_STATE_MS &&
          //   timeInBackground > 45 * 1000)
        ) {
          setTimeout(() => {
            toggleDidGetToHomepage(false);
          }, 100);

          shouldResetStateRef.current = true;
          // lastConnectedTimeRef.current = null;
        } else {
          shouldResetStateRef.current = false;
        }
        timeInBackgroundRef.current = null;
      }

      setAppState(nextAppState);
    };

    const subscription = AppState.addEventListener(
      'change',
      handleAppStateChange,
    );
    // The state can change between the first render reading it and this effect
    // subscribing. App.tsx waits for the app to leave the background before it
    // starts, so a missed change would leave the native splash up.
    if (AppState.currentState) setAppState(AppState.currentState);

    return () => {
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'ios') {
      setIsAppFocused(true);
      return;
    }

    const handleFocus = () => {
      console.log('Android AppState focus event');
      setIsAppFocused(true);
    };

    const handleBlur = () => {
      console.log('Android AppState blur event');
      setIsAppFocused(false);
    };
    let focusListener, blurListener;

    try {
      if (Platform.OS === 'web') {
        window.addEventListener('blur', handleBlur);
        window.addEventListener('focus', handleFocus);
        window.addEventListener('beforeunload', handleBlur);
      } else {
        focusListener = AppState.addEventListener('focus', handleFocus);
        blurListener = AppState.addEventListener('blur', handleBlur);
      }
    } catch (err) {}

    return () => {
      if (Platform.OS === 'web') {
        window.removeEventListener('blur', handleBlur);
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('beforeunload', handleBlur);
      } else {
        focusListener?.remove();
        blurListener?.remove();
      }
    };
  }, []);

  // Latches true on first 'active' so later appState changes don't tear the
  // listener down.
  const navListenerEnabled =
    appState === 'active' || hasInitializedNavListener.current;
  useEffect(() => {
    if (!navListenerEnabled) return;

    console.log('Setting up navigation listener - first time app is active');
    hasInitializedNavListener.current = true;

    const unsubscribe = navigationRef.addListener('state', () => {
      const routes = navigationRef.getRootState().routes;
      const routeNames = routes.map(item => item.name).join('|');

      crashlyticsLogReport(routeNames);

      console.log('Current navigation stack', routeNames);
    });

    return () => {
      unsubscribe();
    };
  }, [navListenerEnabled]);

  // useEffect(() => {
  //   if (appState !== 'active' || hasInitializedBoltzData.current) {
  //     if (appState !== 'active' && !hasInitializedBoltzData.current) {
  //       console.log('Skipping Boltz API calls - app not active');
  //     }
  //     return;
  //   }
  //   console.log('Making Boltz API calls - first time app is active');
  //   hasInitializedBoltzData.current = true;
  //   (async () => {
  //     try {
  //       const [submarineSwapStats, reverseSwapStats] = await Promise.all([
  //         getBoltzSwapPairInformation('submarine'),
  //         getBoltzSwapPairInformation('reverse'),
  //       ]);
  //       const liquidReverse = reverseSwapStats?.BTC?.['L-BTC'];
  //       const min = liquidReverse?.limits?.minimal || 1000;
  //       const max = liquidReverse?.limits?.maximal || 25000000;
  //       setMinMaxLiquidSwapAmounts(prev => ({
  //         // reverseSwapStats: liquidReverse,
  //         // submarineSwapStats: submarineSwapStats['L-BTC'].BTC,
  //         ...prev,
  //         min,
  //         max,
  //         rsk: buildRootstockSubmarineLimits(submarineSwapStats, prev.rsk),
  //       }));
  //     } catch (error) {
  //       console.error('Error fetching Boltz swap information:', error);
  //     }
  //   })();
  // }, [appState]);
  // SWAP LIMITS DISABLED: Boltz pair-info fetch removed so those network
  // modules never load. Original effect kept above for re-enable.

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (appState !== 'active') {
      console.log('Stopping network monitoring - app not active');
      return;
    }

    console.log('Setting up network monitoring');
    let isCancelled = false;

    const handleNetworkState = networkState => {
      console.log(networkState, 'network state in listener');
      setIsConnectedToTheInternet(networkState.isInternetReachable);
    };

    const checkNetworkState = async () => {
      try {
        const networkState = await Network.getNetworkStateAsync();
        if (isCancelled) return;
        console.log(networkState, 'network state in startup function');
        setIsConnectedToTheInternet(networkState.isInternetReachable);
      } catch (error) {
        console.error('Error checking network state:', error);
      }
    };

    checkNetworkState();

    const subscription = Network.addNetworkStateListener(handleNetworkState);

    return () => {
      console.log('Cleaning up network monitoring');
      isCancelled = true;
      subscription?.remove();
    };
  }, [appState]);

  console.log(minMaxLiquidSwapAmounts, 'min max liquid swap amounts');

  const contextValue = useMemo(
    () => ({
      minMaxLiquidSwapAmounts,
      // toggleMinMaxLiquidSwapAmounts,
      isConnectedToTheInternet,
      didGetToHomepage,
      toggleDidGetToHomepage,
      appState,
      screenDimensions,
      shouldResetStateRef,
      isAppFocused,
      // lastConnectedTimeRef,
    }),
    [
      minMaxLiquidSwapAmounts,
      // toggleMinMaxLiquidSwapAmounts,
      isConnectedToTheInternet,
      didGetToHomepage,
      toggleDidGetToHomepage,
      appState,
      screenDimensions,
      shouldResetStateRef,
      isAppFocused,
      // lastConnectedTimeRef,
    ],
  );

  return (
    <AppStatusManager.Provider value={contextValue}>
      {children}
    </AppStatusManager.Provider>
  );
};

function useAppStatus() {
  const context = useContext(AppStatusManager);
  if (!context) {
    throw new Error('useAppStatus must be used within a AppStatusProvider');
  }
  return context;
}

export { AppStatusManager, AppStatusProvider, useAppStatus };
