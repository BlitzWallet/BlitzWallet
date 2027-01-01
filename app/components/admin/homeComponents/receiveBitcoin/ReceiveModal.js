import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { SHADOWS } from '../../../../constants';
import {
  useReducedMotion,
  ReduceMotion,
  fadeMs,
  LEAVE_MS,
} from '../../../../constants/motion';
import { useTheme } from '../../../../../context-store/theme';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import Disc from '../../../../functions/CustomElements/redesign/Disc';
import { SheetSurface } from '../../../../functions/CustomElements/redesign/sheetSurface';
import BottomFade from '../../../../functions/CustomElements/redesign/BottomFade';
import useHandleBackPressNew from '../../../../hooks/useHandleBackPressNew';
import { QrBadge } from './receiveParts';
import {
  ASSET_ICON_DENSE,
  assetDividerInset,
} from '../../../../functions/CustomElements/redesign/CurrencyIcon';
import ReceiveAssetSheet from './ReceiveAssetSheet';
import { PEER_PAY_ENABLED } from '../../../../functions/peer/constants';

const DURATION = 250;

// "Receive from another wallet or exchange" panel docked under the contact
// list (Receive.dc.html). It sits in the page flow so the contact list keeps
// its own scroll; Bitcoin and Dollars float the panel over the page and grow
// it upwards into the Receive sheet (an in-page copy of halfModal.js).
// Closing shrinks it back into the dock. Tokens goes straight to the token QR.
export default function ReceiveModal({ contentWidth }) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { tokens, mode } = useTheme();
  const { bottomPadding } = useGlobalInsets();
  const { showTokensInformation } = useSparkWallet();
  const { masterInfoObject } = useGlobalContextProvider();

  // Asset whose sheet is open; null while docked.
  const [asset, setAsset] = useState(null);
  const [dockedHeight, setDockedHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const fade = useSharedValue(1);
  const openHeight = useSharedValue(0);
  const isClosing = useRef(false);
  const assetRef = useRef(null);
  assetRef.current = asset;

  useEffect(() => {
    if (!asset || !contentHeight) return;
    openHeight.value = Math.max(contentHeight, dockedHeight);
    if (reduced) {
      if (progress.value < 1) fade.value = 0;
      progress.value = 1;
      fade.value = withTiming(1, {
        duration: fadeMs,
        reduceMotion: ReduceMotion.Never,
      });
      return;
    }
    progress.value = withTiming(1, { duration: DURATION });
  }, [asset, contentHeight]);

  const finishClose = useCallback(() => {
    isClosing.current = false;
    setAsset(null);
    setContentHeight(0);
  }, []);

  // A drag on the grab can interrupt the close; without this the sheet would
  // spring back open and ignore every later close.
  const cancelClose = useCallback(() => {
    isClosing.current = false;
  }, []);

  // Same contract as halfModal's handleBackPressFunction: shrink back into
  // the dock, then run the optional follow-up (opening the next screen).
  const close = useCallback(
    next => {
      if (!assetRef.current || isClosing.current) return true;
      isClosing.current = true;
      if (reduced) {
        if (typeof next === 'function') {
          // Leaving the page: the next screen fades in over the open sheet,
          // so fading it out too would flash the dock. Reset once covered.
          // ponytail: timed because Android native-stack sends the covered
          // screen no transitionEnd; LEAVE_MS outlasts its fade.
          next();
          setTimeout(() => {
            progress.value = 0;
            finishClose();
          }, LEAVE_MS);
          return true;
        }
        fade.value = withTiming(
          0,
          { duration: fadeMs, reduceMotion: ReduceMotion.Never },
          finished => {
            if (finished) progress.value = 0;
            fade.value = 1;
            scheduleOnRN(finished ? finishClose : cancelClose);
          },
        );
        return true;
      }
      progress.value = withTiming(0, { duration: DURATION }, finished => {
        scheduleOnRN(finished ? finishClose : cancelClose);
      });
      if (typeof next === 'function') next();
      return true;
    },
    [finishClose, cancelClose, reduced],
  );

  // Stable identity keeps this under the sheet's own "networks → options"
  // back handler on the LIFO BackHandler stack.
  useHandleBackPressNew(
    useCallback(() => (assetRef.current ? close() : false), [close]),
  );

  const panGesture = Gesture.Pan()
    .onUpdate(e => {
      const range = openHeight.value - dockedHeight;
      if (e.translationY > 0 && range > 0) {
        progress.value = Math.max(0, 1 - e.translationY / range);
      }
    })
    .onEnd(e => {
      if (e.translationY > 100) {
        scheduleOnRN(close);
      } else {
        progress.value = reduced ? 1 : withSpring(1);
      }
    });

  const panelStyle = useAnimatedStyle(() => ({
    height: interpolate(
      progress.value,
      [0, 1],
      [dockedHeight, openHeight.value],
    ),
    opacity: fade.value,
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.value * fade.value,
  }));
  const dockStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <>
      {/* Docked only: the expanded sheet floats over the page under a scrim. */}
      {!asset && dockedHeight > 0 && (
        <BottomFade height={dockedHeight} blockTouches={false} />
      )}
      {!!asset && (
        <>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.scrim,
              { backgroundColor: tokens.scrim },
              scrimStyle,
            ]}
          >
            <Pressable style={styles.fill} onPress={() => close()} />
          </Animated.View>
          {/* Holds the dock's place so the contact list doesn't jump. */}
          <View style={{ height: dockedHeight }} />
        </>
      )}
      <Animated.View
        onLayout={
          asset ? undefined : e => setDockedHeight(e.nativeEvent.layout.height)
        }
        style={[
          styles.panel,
          { backgroundColor: tokens.surface, paddingBottom: bottomPadding },
          !!asset && [styles.floating, panelStyle],
        ]}
      >
        <Animated.View
          pointerEvents={asset ? 'none' : 'auto'}
          style={[{ width: contentWidth }, dockStyle]}
        >
          <SectionHeader first title={t('receive.fromAnotherWallet')} />
          <ListCard
            forceSheetColor
            dividerInset={assetDividerInset(ASSET_ICON_DENSE)}
          >
            {/* Bitcoin only: the Receive Bitcoin sheet's options, docked.
                ponytail: no "Other networks" row while BTC_ACCUMULATION_TOGGLE
                is off; add it here when that turns on. */}
            {masterInfoObject.bitcoinOnlyMode
              ? [
                  <ListRow
                    key="invoice"
                    onPress={() =>
                      navigate.navigate('EditReceivePaymentInformation', {
                        from: 'homepage',
                        receiveType: 'Lightning',
                        endReceiveType: 'BTC',
                        userReceiveAmount: 0,
                      })
                    }
                    lead={<QrBadge kind="lightning" size={ASSET_ICON_DENSE} />}
                    title={t('receive.createInvoice')}
                    showChevron
                  />,
                  <ListRow
                    key="address"
                    onPress={() =>
                      navigate.navigate('ReceiveAddressPage', {
                        selectedRecieveOption: 'Bitcoin',
                      })
                    }
                    lead={<QrBadge kind="bitcoin" size={ASSET_ICON_DENSE} />}
                    title={t('receive.bitcoinAddress')}
                    showChevron
                  />,
                ]
              : [
                  <ListRow
                    key="bitcoin"
                    onPress={() => setAsset('bitcoin')}
                    lead={<QrBadge kind="bitcoin" size={ASSET_ICON_DENSE} />}
                    title={t('constants.bitcoin_upper')}
                    showChevron
                  />,
                  <ListRow
                    key="dollars"
                    onPress={() => setAsset('dollars')}
                    lead={<QrBadge kind="dollar" size={ASSET_ICON_DENSE} />}
                    title={t('constants.dollars_upper')}
                    showChevron
                  />,
                ]}
            {PEER_PAY_ENABLED && (
              <ListRow
                onPress={() =>
                  navigate.navigate('CustomHalfModal', {
                    wantedContent: 'paymentApps',
                    mode: 'buy',
                    sliderHight: 0.64,
                  })
                }
                lead={
                  <Disc
                    icon="LayoutGrid"
                    tone={mode === 'lightsOut' ? 'default' : 'white'}
                  />
                }
                title={t('paymentApps.title')}
                sub={t('paymentApps.titleSub')}
                showChevron
              />
            )}
            {showTokensInformation && (
              <ListRow
                onPress={() =>
                  navigate.navigate('ReceiveAddressPage', {
                    selectedRecieveOption: 'spark',
                    fromTokens: true,
                  })
                }
                lead={
                  <Disc
                    icon="Layers"
                    tone={mode === 'lightsOut' ? 'default' : 'white'}
                  />
                }
                title={t('constants.tokens')}
                showChevron
              />
            )}
          </ListCard>
        </Animated.View>

        {!!asset && (
          <Animated.View style={[styles.sheet, sheetStyle]}>
            <GestureDetector gesture={panGesture}>
              <View style={styles.grabArea}>
                <View style={[styles.grab, { backgroundColor: tokens.grab }]} />
              </View>
            </GestureDetector>
            <SheetSurface>
              <ReceiveAssetSheet
                asset={asset}
                setContentHeight={setContentHeight}
                handleBackPressFunction={close}
              />
            </SheetSurface>
          </Animated.View>
        )}
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Above TopHeader/TopFade (zIndex 10) so the scrim dims the top bar too.
  scrim: { zIndex: 20 },
  panel: {
    width: '100%',
    alignItems: 'center',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    ...SHADOWS.small,
    zIndex: 30,
  },
  floating: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  // Matches halfModal's redesign sheet: grab on top, 34 below the content.
  sheet: { ...StyleSheet.absoluteFill, paddingBottom: 34 },
  grabArea: { paddingTop: 10, alignItems: 'center' },
  grab: { width: 36, height: 5, borderRadius: 999 },
});
