import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import ViewShot from 'react-native-view-shot';
import * as FileSystem from 'expo-file-system/legacy';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../../../constants/motion';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { useToast } from '../../../../../context-store/toastManager';
import { copyToClipboard } from '../../../../functions';
import { useAccumulationAddresses } from '../../../../hooks/useAccumulationAddresses';
import {
  ACCUMULATION_CHAINS,
  classifyReindexResponse,
  classifyStandingDeposit,
  formatDepositAmount,
  formatMinimumUsd,
  getReindexThrottle,
  isStandingAddress,
  REINDEX_TIMES_KEY,
} from '../../../../constants/accumulationAddresses';
import {
  getLocalStorageItem,
  setLocalStorageItem,
} from '../../../../functions/localStorage';
import {
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  MAX_WEB_CONTENT_WIDTH,
  TYPE,
} from '../../../../constants';
import { createPdf } from 'react-native-pdf-from-image';
import { shareFile } from '../../../../functions/handleShare';
import FullLoadingScreen from '../../../../functions/CustomElements/loadingScreen';
import GetThemeColors from '../../../../hooks/themeColors';
import fetchBackend from '../../../../../db/handleBackend';
import { useKeysContext } from '../../../../../context-store/keys';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import QrCard from '../../../../functions/CustomElements/redesign/QrCard';
import Note from '../../../../functions/CustomElements/redesign/Note';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import { destinationLabel, shortenAddress } from './AccumulationAddressCard';
import useQrSize from '../../../../hooks/useQrSize';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import TextButton from '../../../../functions/CustomElements/redesign/TextButton';
import formatDate from '../../../../functions/formatDate';

const T = 'screens.accumulationAddresses';

function normalizeFileUri(uri) {
  return uri.startsWith('file://') ? uri : `file://${uri}`;
}

export default function AccumulationAddressDetail() {
  const reduced = useReducedMotion();
  const navigate = useNavigation();
  const route = useRoute();
  const { sourceChain, sourceAsset, destinationAsset } = route.params;
  const triple = { sourceChain, sourceAsset, destinationAsset };
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const { qrSize } = useQrSize();
  const { tokens } = GetThemeColors();
  const { addressesForOption, deleteAddress, createAddress, listDeposits } =
    useAccumulationAddresses();
  const viewShotRef = useRef(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isCheckingBalance, setIsCheckingBalance] = useState(false);
  const [selectedId, setSelectedId] = useState(
    route.params?.selectedId ?? null,
  );

  const groupAddresses = addressesForOption(triple);
  const selected =
    groupAddresses.find(a => a.accumulationAddressId === selectedId) ??
    groupAddresses.find(isStandingAddress) ??
    groupAddresses[0];

  // Leave the screen if the viewed option is emptied externally (e.g. another
  // device's masterInfoObject sync). Ref latch avoids firing on the transient
  // pre-hydration mount where addresses is briefly empty.
  const hasHadAddressesRef = useRef(false);
  useEffect(() => {
    if (groupAddresses.length > 0) hasHadAddressesRef.current = true;
    else if (hasHadAddressesRef.current && !isDeleting) navigate.goBack();
  }, [groupAddresses.length, isDeleting, navigate]);

  const isStanding = isStandingAddress(selected);
  const selectedKey = selected?.accumulationAddressId;
  const selectedChain = selected?.sourceChain;
  const selectedDestination = selected?.destinationAsset;
  const selectedAsset = selected?.sourceAsset;
  // null | 'route_unavailable' | 'paused': hides the address when the standing
  // route can't currently convert deposits.
  const [routeState, setRouteState] = useState(null);
  const [deposits, setDeposits] = useState({
    items: [],
    nextOffset: null,
    loading: false,
    loadingMore: false,
    error: false,
  });

  // Re-validate the route/minimum whenever a standing entry is shown.
  useEffect(() => {
    if (!isStanding) return;
    let cancelled = false;
    setRouteState(null);
    createAddress({
      sourceChain: selectedChain,
      sourceAsset: selectedAsset,
      destinationAsset: selectedDestination,
    }).then(result => {
      if (cancelled) return;
      if (result?.error === 'route_unavailable' || result?.error === 'paused')
        setRouteState(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [
    isStanding,
    selectedKey,
    selectedChain,
    selectedAsset,
    selectedDestination,
    createAddress,
  ]);

  const loadDeposits = useCallback(
    async (offset = 0) => {
      const more = offset > 0;
      setDeposits(prev => ({
        ...prev,
        loading: !more,
        loadingMore: more,
        error: false,
      }));
      const result = await listDeposits(selectedDestination, offset);
      if (result?.error || !Array.isArray(result?.deposits)) {
        setDeposits(prev => ({
          ...prev,
          loading: false,
          loadingMore: false,
          error: true,
        }));
        return;
      }
      setDeposits(prev => ({
        items: more ? [...prev.items, ...result.deposits] : result.deposits,
        nextOffset: result.nextOffset ?? null,
        loading: false,
        loadingMore: false,
        error: false,
      }));
    },
    [listDeposits, selectedDestination],
  );

  useEffect(() => {
    if (isStanding) loadDeposits(0);
  }, [isStanding, selectedKey, loadDeposits]);

  const chainDeposits = useMemo(
    () => deposits.items.filter(d => d?.chain === selectedChain),
    [deposits.items, selectedChain],
  );

  const handleRequestRefund = useCallback(
    d => {
      const amount = formatDepositAmount(d.amount, d.decimals);
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'accumulationRefund',
        sliderHight: 0.6,
        depositId: d.id,
        chain: d.chain,
        asset: d.asset ?? selectedAsset,
        destinationAsset: selectedDestination,
        amountLabel: amount ? `${amount} ${d.asset ?? selectedAsset}` : '',
        onDone: () => loadDeposits(0),
      });
    },
    [navigate, selectedAsset, selectedDestination, loadDeposits],
  );

  const minimum = isStanding ? formatMinimumUsd(selected?.effectiveMinimum) : null;

  const chainLabel =
    ACCUMULATION_CHAINS.find(c => c.id === selected?.sourceChain)?.label ??
    selected?.sourceChain;
  const depositAddress = selected?.depositAddress ?? '';
  const hasSeveral = groupAddresses.length > 1;

  const disclaimer =
    selected?.destinationAsset === 'BTC'
      ? t('wallet.halfModal.depositQRInstruction_accumulation_bitcoin', {
          asset: selected?.sourceAsset,
          chain: chainLabel,
        })
      : t('wallet.halfModal.depositQRInstruction_stablecoins', {
          asset: selected?.sourceAsset,
          chain: chainLabel,
        });

  const handleCopy = useCallback(() => {
    copyToClipboard(depositAddress, showToast);
  }, [depositAddress, showToast]);

  const handleSelectAddress = useCallback(() => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'accumulationAddressSelect',
      sliderHight: 0.5,
      addresses: groupAddresses,
      selectedId: selected.accumulationAddressId,
      onSelect: addr => setSelectedId(addr.accumulationAddressId),
    });
  }, [navigate, groupAddresses, selected]);

  const handlePrint = useCallback(async () => {
    if (Platform.OS === 'web') return;
    if (!viewShotRef.current?.capture) return;
    try {
      setIsPrinting(true);
      const imageURI = await viewShotRef.current.capture();
      const pdfName = `accumulation-address-${selected.accumulationAddressId}.pdf`;
      const response = await createPdf({
        imagePaths: [imageURI],
        name: pdfName,
      });
      const destinationPath = `${FileSystem.documentDirectory}${pdfName}`;
      await FileSystem.copyAsync({
        from: normalizeFileUri(response.filePath),
        to: destinationPath,
      });
      await shareFile(destinationPath, {
        mimeType: 'application/pdf',
        dialogTitle: t('screens.accumulationAddresses.detail.printQR'),
        UTI: 'com.adobe.pdf',
      });
    } catch (err) {
      console.log('print error', err);
    } finally {
      setIsPrinting(false);
    }
  }, [selected, t]);

  const handleAddressReindex = useCallback(async () => {
    if (!depositAddress) return;
    const showError = () =>
      navigate.navigate('ErrorScreen', {
        errorMessage: t('screens.accumulationAddresses.detail.reindexError'),
      });
    try {
      const now = Date.now();
      const map =
        JSON.parse(await getLocalStorageItem(REINDEX_TIMES_KEY)) || {};
      const { throttled, remainingMs } = getReindexThrottle(
        map,
        depositAddress,
        now,
      );
      if (throttled) {
        showToast({
          type: 'error',
          title: t('screens.accumulationAddresses.detail.reindexThrottled', {
            minutes: Math.ceil(remainingMs / 60000),
          }),
        });
        return;
      }

      setIsCheckingBalance(true);
      const reindexResponse = await fetchBackend(
        'reindexAccumulationAddress',
        {
          depositAddress,
          requsetTime: now,
        },
        contactsPrivateKey,
        publicKey,
      );

      const outcome = classifyReindexResponse(reindexResponse);

      if (outcome === 'error') {
        // Don't burn the 15m window on failure — allow immediate retry.
        showError();
        return;
      }

      map[depositAddress] = now;
      await setLocalStorageItem(REINDEX_TIMES_KEY, JSON.stringify(map));
      showToast({
        type: outcome === 'funds' ? 'success' : 'error',
        title: t(
          outcome === 'funds'
            ? 'screens.accumulationAddresses.detail.reindexFundsFound'
            : 'screens.accumulationAddresses.detail.reindexNoFunds',
        ),
      });
    } catch (err) {
      console.log('reindex error', err);
      showError();
    } finally {
      setIsCheckingBalance(false);
    }
  }, [depositAddress, t, contactsPrivateKey, publicKey, showToast, navigate]);

  const handleDelete = useCallback(() => {
    navigate.navigate('ConfirmDialog', {
      title: t('screens.accumulationAddresses.detail.deleteConfirmTitle'),
      message: t('screens.accumulationAddresses.detail.deleteConfirmBody'),
      cancelLabel: t('constants.cancel'),
      confirmLabel: t('constants.delete'),
      onConfirm: async () => {
        setIsDeleting(true);
        const ok = await deleteAddress(selected.accumulationAddressId);
        setIsDeleting(false);
        if (ok) {
          if (groupAddresses.length > 1) {
            const next = groupAddresses.find(
              a => a.accumulationAddressId !== selected.accumulationAddressId,
            );
            setSelectedId(next?.accumulationAddressId ?? null);
          }
        } else {
          navigate.navigate('ErrorScreen', {
            errorMessage: t(
              'screens.accumulationAddresses.errors.deleteFailed',
            ),
          });
        }
      },
    });
  }, [selected, groupAddresses, deleteAddress, navigate, t]);

  if (isDeleting || !selected) {
    return <FullLoadingScreen />;
  }

  return (
    <GlobalThemeView useStandardWidth>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          title={`${selected.sourceAsset} → ${destinationLabel(
            selected.destinationAsset,
            t,
          )}`}
          right={
            isStanding ? undefined : (
              <IconButton
                icon="Trash2"
                label="screens.accumulationAddresses.detail.deleteButton"
                onPress={handleDelete}
              />
            )
          }
        />
        <CustomScrollView contentContainerStyle={styles.scrollContent}>
          {routeState ? (
            <View style={styles.note}>
              <Note
                tone="warn"
                text={t(
                  routeState === 'paused'
                    ? `${T}.errors.paused`
                    : `${T}.errors.routeUnavailable`,
                )}
              />
            </View>
          ) : (
            <>
          {/* 200 ms cross-fade when another address in the group is picked */}
          <Animated.View
            key={selected.accumulationAddressId}
            entering={enterAnim(FadeIn.duration(200), reduced)}
          >
            <ViewShot
              ref={viewShotRef}
              options={{ format: 'jpg', quality: 0.9 }}
            >
              <QrCard value={depositAddress} size={qrSize}>
                <TouchableOpacity
                  disabled={!hasSeveral}
                  onPress={handleSelectAddress}
                  accessibilityRole={hasSeveral ? 'button' : undefined}
                  style={styles.addressRow}
                >
                  <ThemeText
                    styles={[styles.address, { color: tokens.muted }]}
                    content={shortenAddress(depositAddress)}
                  />
                  {hasSeveral && (
                    <ThemeIcon
                      redesign
                      iconName="ChevronDown"
                      size={16}
                      colorOverride={tokens.muted}
                    />
                  )}
                </TouchableOpacity>
              </QrCard>
            </ViewShot>
          </Animated.View>

          <View style={styles.note}>
            <Note tone="warn" text={disclaimer} />
          </View>

          <View style={styles.pillRow}>
            <CustomButton
              buttonStyles={styles.pill}
              size="regular"
              tone="secondary"
              icon="Copy"
              textContent={t('constants.copy')}
              actionFunction={handleCopy}
            />
            {Platform.OS !== 'web' && (
              <CustomButton
                buttonStyles={styles.pill}
                size="regular"
                tone="secondary"
                icon="Printer"
                textContent={t('constants.print')}
                actionFunction={handlePrint}
                useLoading={isPrinting}
              />
            )}
          </View>
            </>
          )}

          {minimum && !routeState && (
            <View style={styles.note}>
              <Note text={t(`${T}.detail.minimum`, { amount: minimum })} />
            </View>
          )}
          {!isStanding && (
            <View style={styles.note}>
              <Note text={t(`${T}.detail.legacyNote`)} />
            </View>
          )}

          {isStanding && (
            <View style={styles.deposits}>
              <ThemeText
                styles={styles.depositsTitle}
                content={t(`${T}.deposits.title`)}
              />
              {deposits.loading ? (
                <ThemeText
                  styles={{ color: tokens.muted }}
                  content={t('constants.loading')}
                />
              ) : deposits.error && !chainDeposits.length ? (
                <ThemeText
                  styles={{ color: tokens.muted }}
                  content={t(`${T}.deposits.loadError`)}
                />
              ) : !chainDeposits.length ? (
                <ThemeText
                  styles={{ color: tokens.muted }}
                  content={t(`${T}.deposits.empty`)}
                />
              ) : (
                <ListCard>
                  {chainDeposits.map(d => {
                    const status = classifyStandingDeposit(d);
                    const amount = formatDepositAmount(d.amount, d.decimals);
                    const unsupported =
                      d.code === 'standing_unsupported_asset' || amount == null;
                    const date = d.observedAt
                      ? formatDate(new Date(d.observedAt), 'dateTime')
                      : '';
                    return (
                      <ListRow
                        key={d.id}
                        title={
                          unsupported
                            ? t(`${T}.deposits.unsupportedToken`)
                            : `${amount} ${d.asset ?? ''}`.trim()
                        }
                        sub={[date, t(`${T}.deposits.status.${status}`)]
                          .filter(Boolean)
                          .join(' · ')}
                        trailing={
                          status === 'held' ? (
                            <TextButton
                              text={t(`${T}.deposits.requestRefund`)}
                              onPress={() => handleRequestRefund(d)}
                            />
                          ) : undefined
                        }
                      />
                    );
                  })}
                </ListCard>
              )}
              {deposits.nextOffset != null && (
                <TextButton
                  text={t(`${T}.deposits.loadMore`)}
                  onPress={() => loadDeposits(deposits.nextOffset)}
                  disabled={deposits.loadingMore}
                />
              )}
            </View>
          )}
        </CustomScrollView>
        <BottomActions>
          <CustomButton
            buttonStyles={styles.bottomButton}
            size="regular"
            textContent={
              isStanding
                ? t(`${T}.detail.refresh`)
                : t(`${T}.detail.reindex`)
            }
            actionFunction={
              isStanding ? () => loadDeposits(0) : handleAddressReindex
            }
            useLoading={isStanding ? deposits.loading : isCheckingBalance}
          />
        </BottomActions>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  scrollContent: {
    paddingTop: FADE_TOP,
    paddingBottom: FADE,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 12,
  },
  address: {
    ...TYPE.label,
    includeFontPadding: false,
  },
  note: { marginTop: 16 },
  deposits: { marginTop: 24, gap: 12 },
  depositsTitle: { ...TYPE.body },
  pillRow: { flexDirection: 'row', gap: 12, marginTop: 16 },
  pill: { flex: 1, width: 'auto' },
  bottomButton: { marginTop: CONTENT_KEYBOARD_OFFSET },
});
