import React, { useCallback } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ToastHost } from '../app/screens/toast';
import PaymentToastContent from '../app/screens/toast/PaymentToastContent';

export const ToastContainer = () => {
  const renderContent = useCallback(
    (toast, opts) => <PaymentToastContent toast={toast} {...opts} />,
    [],
  );
  const host = <ToastHost renderContent={renderContent} />;

  // iOS: FullWindowOverlay draws above native modals (e.g. the Bitrefill sheet).
  // It is a separate native window, so it needs its own gesture root.
  if (Platform.OS === 'ios') {
    return (
      <FullWindowOverlay>
        <GestureHandlerRootView pointerEvents="box-none" style={styles.fill}>
          {host}
        </GestureHandlerRootView>
      </FullWindowOverlay>
    );
  }
  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      {host}
    </View>
  );
};

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  overlay: { ...StyleSheet.absoluteFill, zIndex: 1000 },
});
