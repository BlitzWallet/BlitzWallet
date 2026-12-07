// InsetsContext.js
import React, {
  createContext,
  useState,
  useContext,
  useEffect,
  useMemo,
} from 'react';
import {Platform} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {ANDROIDSAFEAREA} from '../app/constants/styles';

// 1. Create context
const InsetsContext = createContext(null);

// 2. Provider
export function InsetsProvider({children}) {
  const safeInsets = useSafeAreaInsets();
  const [insets, setInsets] = useState({
    topPadding: safeInsets.top,
    bottomPadding: safeInsets.bottom,
    leftPadding: safeInsets.left,
    rightPadding: safeInsets.right,
  });

  console.log(insets, 'safe area insets in context');
  // 3. Update when safeInsets change
  useEffect(() => {
    if (
      safeInsets.top === insets.topPadding &&
      safeInsets.bottom === insets.bottomPadding &&
      safeInsets.left === insets.leftPadding &&
      safeInsets.right === insets.rightPadding
    )
      return;
    setInsets({
      topPadding: safeInsets.top,
      bottomPadding: safeInsets.bottom,
      leftPadding: safeInsets.left,
      rightPadding: safeInsets.right,
    });
  }, [safeInsets]);

  const contextValues = useMemo(() => {
    return {
      // Android edge-to-edge insets end exactly at the system bars (iOS insets
      // already include breathing room), so add a fixed gap on Android.
      topPadding:
        Platform.OS === 'android'
          ? insets.topPadding + ANDROIDSAFEAREA
          : insets.topPadding || ANDROIDSAFEAREA,
      bottomPadding:
        Platform.OS === 'android'
          ? insets.bottomPadding + ANDROIDSAFEAREA
          : insets.bottomPadding || ANDROIDSAFEAREA,
      leftPadding: insets.leftPadding,
      rightPadding: insets.rightPadding,
    };
  }, [insets]);

  return (
    <InsetsContext.Provider value={contextValues}>
      {children}
    </InsetsContext.Provider>
  );
}

// 4. Hook to use insets
export function useGlobalInsets() {
  const context = useContext(InsetsContext);
  if (context === null) {
    throw new Error('useGlobalInsets must be used within an InsetsProvider');
  }
  return context;
}
