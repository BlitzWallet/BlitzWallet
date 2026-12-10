import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import {
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  FONT,
  IS_SPARK_ID,
  MAX_WEB_CONTENT_WIDTH,
  STARTING_INDEX_FOR_GIFTS_DERIVE,
  USDB_TOKEN_ID,
  TYPE,
} from '../../../../constants';
import CustomButton from '../../../../functions/CustomElements/button';
import { formatSats } from '../../../../functions/displayAmount';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import useDisplayUsdRate from '../../../../hooks/useDisplayUsdRate';
import { useNavigation } from '@react-navigation/native';
import { v4 as uuidv4 } from 'uuid';
import {
  deriveSparkAddress,
  deriveSparkGiftMnemonic,
  deriveSparkIdentityKey,
} from '../../../../functions/gift/deriveGiftWallet';
import { useKeysContext } from '../../../../../context-store/keys';
import { randomBytes } from 'react-native-quick-crypto';
import { getPublicKey } from 'nostr-tools';
import { encriptMessage } from '../../../../functions/messaging/encodingAndDecodingMessages';
import { createGiftUrl } from '../../../../functions/gift/encodeDecodeSecret';
import { getGiftFundingError } from '../../../../functions/gift/giftFunding';
import FullLoadingScreen from '../../../../functions/CustomElements/loadingScreen';
import { sparkPaymenWrapper } from '../../../../functions/spark/payments';
import {
  sendSparkPayment,
  getSparkPaymentFeeEstimate,
  batchSendTokens,
  getSingleTxDetails,
  getSparkPaymentStatus,
} from '../../../../functions/spark/index';
import {
  beginBulkGroup,
  listBulkItems,
  setBulkItemState,
} from '../../../../functions/spark/sendIntents';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useActiveCustodyAccount } from '../../../../../context-store/activeAccount';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import { useGifts } from '../../../../../context-store/giftContext';
import { useTranslation } from 'react-i18next';
import {
  dollarsToMicros,
  microsToSats,
  BTC_ASSET_ADDRESS,
  calculateFlashnetAmountIn,
  convertToDecimals,
  dollarsToSats,
  executeSwap,
  getUserSwapHistory,
  INTEGRATOR_FEE,
  satsToDollars,
  simulateSwap,
  USD_ASSET_ADDRESS,
} from '../../../../functions/spark/flashnet';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { useTheme } from '../../../../../context-store/theme';
import {
  linkTxs,
  unlinkTxs,
} from '../../../../functions/spark/handleFlashnetTransferIds';
import customUUID from '../../../../functions/customUUID';
import { bulkUpdateSparkTransactions } from '../../../../functions/spark/transactions';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
} from '../../../../../context-store/sparkContext';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import PageHeader from '../../../../functions/CustomElements/redesign/PageHeader';
import Note from '../../../../functions/CustomElements/redesign/Note';

// Three equal columns (Gifts.dc.html "Gift length").
const PILL_GAP = 10;

export default function CreateGiftDuration(props) {
  const { bitcoinBalance, dollarBalanceSat, dollarBalanceToken } =
    useUserBalanceContext();
  const { poolInfoRef, swapLimits } = useFlashnet();
  const {
    saveGiftToCloud,
    bulkSaveGiftsToCloud,
    deleteGiftFromCloudAndLocal,
    bulkDeleteGiftsFromCloudAndLocal,
  } = useGifts();
  const [duration, setDuration] = useState({ label: '7 Days', value: '7' });
  const { sparkInformation, sparkInfoRef } = useSparkWallet();
  const navigate = useNavigation();
  const { accountMnemoinc } = useKeysContext();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { masterInfoObject, toggleMasterInfoObject } =
    useGlobalContextProvider();
  const usdFiatStats = useDisplayUsdRate();
  const { tokens } = useTheme();
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  // Latest swap simulation (resolves to the simulation or null). createGift
  // awaits it instead of reading state, which its closure would hold stale.
  const simulationPromiseRef = useRef(null);
  const [loadingMessage, setLoadingMessage] = useState('');

  const {
    amount: convertedSatAmount = 0,
    dollarAmount = 0,
    giftDenomination = 'BTC',
    // The balance the user chose to pay with; a swap covers a mismatch.
    paymentMethod: selectedPaymentMethod = giftDenomination,
    giftQuantity = 1,
    description = '',
  } = props.route.params || {};

  const trueFiatAmount = dollarsToMicros(dollarAmount);
  const totalSatAmount = convertedSatAmount * giftQuantity;
  const totalFiatAmount = trueFiatAmount * giftQuantity;
  const needsSwap = selectedPaymentMethod !== giftDenomination;

  // Re-checked on every render: balances are live and may have moved since
  // the quantity sheet ran the same check.
  const fundingError = getGiftFundingError({
    paymentMethod: selectedPaymentMethod,
    giftDenomination,
    totalSats: totalSatAmount,
    totalDollars: dollarAmount * giftQuantity,
    bitcoinBalance,
    dollarBalance: dollarBalanceToken,
    swapLimits,
  });
  const isGiftValid = !!totalSatAmount && !fundingError;
  const shouldSimulate = needsSwap && isGiftValid;

  const currentDerivedGiftIndex = masterInfoObject.currentDerivedGiftIndex || 1;

  const handleSelectProcess = useCallback(value => {
    setDuration(value);
  }, []);

  const GIFT_DURATIONS = useMemo(() => {
    return [
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 7,
        }),
        value: '7',
      },
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 14,
        }),
        value: '14',
      },
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 30,
        }),
        value: '30',
      },
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 60,
        }),
        value: '60',
      },
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 90,
        }),
        value: '90',
      },
      {
        label: t('screens.inAccount.giftPages.createGift.durationText', {
          numDays: 180,
        }),
        value: '180',
      },
    ];
  }, [t]);

  // Simulation inputs are fixed route params plus the pool, so balance
  // changes only matter when they flip shouldSimulate.
  useEffect(() => {
    if (!shouldSimulate) {
      simulationPromiseRef.current = null;
      return;
    }
    const paysWithBTC = selectedPaymentMethod === 'BTC';
    simulationPromiseRef.current = simulateSwap(currentWalletMnemoinc, {
      poolId: poolInfoRef.lpPublicKey,
      assetInAddress: paysWithBTC ? BTC_ASSET_ADDRESS : USD_ASSET_ADDRESS,
      assetOutAddress: paysWithBTC ? USD_ASSET_ADDRESS : BTC_ASSET_ADDRESS,
      amountIn: paysWithBTC ? totalSatAmount : totalFiatAmount,
    })
      .then(swap => (swap.didWork ? swap.simulation : null))
      .catch(err => {
        console.error('Swap simulation error:', err);
        return null;
      });
  }, [
    shouldSimulate,
    selectedPaymentMethod,
    totalSatAmount,
    totalFiatAmount,
    poolInfoRef.currentPriceAInB,
    currentWalletMnemoinc,
  ]);

  const buildGiftData = async deriveIndex => {
    const giftWalletMnemoinc = await deriveSparkGiftMnemonic(
      accountMnemoinc,
      deriveIndex,
    );

    const randomSecret = randomBytes(32);
    const randomPubkey = getPublicKey(randomSecret);
    const encryptedMnemonic = encriptMessage(
      randomSecret,
      randomPubkey,
      giftWalletMnemoinc.derivedMnemonic,
    );
    const giftId = uuidv4();
    const urls = createGiftUrl(giftId, randomSecret);

    const daysInMS = 1000 * 60 * 60 * 24;
    const addedMS = duration.value * daysInMS;

    const derivedIdentityPubKey = await deriveSparkIdentityKey(
      giftWalletMnemoinc.derivedMnemonic,
      1,
    );
    const derivedSparkAddress = deriveSparkAddress(
      derivedIdentityPubKey.publicKey,
    );

    if (!derivedSparkAddress.success)
      throw new Error(t('screens.inAccount.giftPages.createGift.addressError'));

    const storageObject = {
      uuid: giftId,
      createdTime: Date.now(),
      lastUpdated: Date.now(),
      expireTime: Date.now() + addedMS,
      encryptedText: encryptedMnemonic,
      amount: convertedSatAmount,
      // A USD gift is funded with exactly dollarAmount (trueFiatAmount), so
      // store that; re-deriving from sats would add the pool spread.
      dollarAmount:
        giftDenomination === 'USD'
          ? dollarAmount
          : convertToDecimals(
              satsToDollars(convertedSatAmount, poolInfoRef.currentPriceAInB),
            ),
      description: description || '',
      createdBy: masterInfoObject?.uuid,
      state: 'Unclaimed',
      giftNum: deriveIndex,
      claimURL: urls.webUrl,
      satDisplay: masterInfoObject.satDisplay,
      denomination: giftDenomination,
      identityPubKey: derivedIdentityPubKey.publicKeyHex,
    };

    return {
      storageObject,
      sparkAddress: derivedSparkAddress.address,
      giftSecret: randomSecret,
      webUrl: urls.webUrl,
      qrData: urls.qrData,
    };
  };

  const buildSwapQuote = simulation => {
    const satFee =
      selectedPaymentMethod === 'BTC'
        ? Math.round(
            microsToSats(
              simulation.feePaidAssetIn,
              poolInfoRef.currentPriceAInB,
            ) +
              convertedSatAmount * INTEGRATOR_FEE,
          )
        : microsToSats(simulation.feePaidAssetIn, poolInfoRef.currentPriceAInB);

    return {
      warn: parseFloat(simulation.priceImpact) > 3,
      poolId: poolInfoRef.lpPublicKey,
      assetInAddress:
        selectedPaymentMethod === 'BTC' ? BTC_ASSET_ADDRESS : USD_ASSET_ADDRESS,
      assetOutAddress:
        selectedPaymentMethod === 'BTC' ? USD_ASSET_ADDRESS : BTC_ASSET_ADDRESS,
      amountIn:
        selectedPaymentMethod === 'BTC' ? convertedSatAmount : trueFiatAmount,
      dollarBalanceSat,
      bitcoinBalance,
      satFee,
    };
  };

  const createGift = async () => {
    try {
      setLoadingMessage(
        t('screens.inAccount.giftPages.createGift.startProcess1'),
      );
      if (!convertedSatAmount)
        throw new Error(
          t('screens.inAccount.giftPages.createGift.noAmountError'),
        );

      // Final check at the execution boundary, on this render's balances.
      if (fundingError === 'balance') {
        throw new Error(t('wallet.sendPages.acceptButton.balanceError'));
      }

      if (fundingError === 'swapMinimum') {
        throw new Error(
          t('wallet.sendPages.acceptButton.swapMinimumError', {
            amount: formatSats(
              giftDenomination === 'USD'
                ? swapLimits.bitcoin
                : dollarsToSats(swapLimits.usd, poolInfoRef.currentPriceAInB),
              { masterInfoObject, fiatStats: usdFiatStats },
              {
                as: giftDenomination === 'USD' ? 'fiat' : 'sats',
                currency: 'USD',
              },
            ),
            currency1:
              giftDenomination === 'USD'
                ? t('constants.bitcoin_upper')
                : t('constants.dollars_upper'),
            currency2:
              giftDenomination === 'USD'
                ? t('constants.dollars_upper')
                : t('constants.bitcoin_upper'),
          }),
        );
      }

      // A swap needs its quote before anything is saved or reserved.
      const simulation = needsSwap ? await simulationPromiseRef.current : null;
      if (needsSwap && !simulation)
        throw new Error(t('screens.inAccount.giftPages.createGift.swapError'));

      if (selectedPaymentMethod === 'BTC' && giftDenomination === 'BTC') {
        // Each gift is its own Spark transfer, and Spark charges its fee on top.
        const feeResponse = await getSparkPaymentFeeEstimate(
          sparkInformation.sparkAddress,
          convertedSatAmount,
          currentWalletMnemoinc,
        );
        if (!feeResponse.didWork)
          throw new Error(
            feeResponse.error || 'Unable to get Spark fee estimation',
          );
        if (
          totalSatAmount + feeResponse.response * giftQuantity >
          bitcoinBalance
        )
          throw new Error(t('wallet.sendPages.acceptButton.balanceError'));
      }

      if (giftQuantity === 1) {
        await createSingleGift(simulation);
      } else {
        await createBulkGifts(simulation);
      }
    } catch (err) {
      console.log(err);
      setLoadingMessage('');
      navigate.navigate('ErrorScreen', { errorMessage: err.message });
    }
  };

  const createSingleGift = async simulation => {
    const currentDeriveIndex =
      STARTING_INDEX_FOR_GIFTS_DERIVE + currentDerivedGiftIndex;

    setLoadingMessage(
      t('screens.inAccount.giftPages.createGift.startProcess2'),
    );

    const giftData = await buildGiftData(currentDeriveIndex);

    setLoadingMessage(
      t('screens.inAccount.giftPages.createGift.startProcess3'),
    );

    const didSave = await saveGiftToCloud(giftData.storageObject);
    if (!didSave)
      throw new Error(t('screens.inAccount.giftPages.createGift.saveError'));

    const swapPaymentQuote = needsSwap ? buildSwapQuote(simulation) : undefined;

    const paymentResponse = await sparkPaymenWrapper({
      address: giftData.sparkAddress,
      paymentType: 'spark',
      amountSats: convertedSatAmount,
      masterInfoObject,
      memo: t('screens.inAccount.giftPages.fundGiftMessage'),
      userBalance: sparkInformation.userBalance,
      sparkInformation,
      mnemonic: currentWalletMnemoinc,
      usablePaymentMethod: selectedPaymentMethod,
      swapPaymentQuote,
      paymentInfo: {
        data: {
          expectedReceive: giftDenomination === 'BTC' ? 'sats' : 'tokens',
        },
      },
      fiatValueConvertedSendAmount: Math.min(
        trueFiatAmount,
        dollarsToMicros(dollarBalanceToken),
      ),
      poolInfoRef,
      extraDetails: {
        isGift: true,
      },
    });

    if (!paymentResponse.didWork) {
      await deleteGiftFromCloudAndLocal(giftData.storageObject.uuid);
      throw new Error(t('errormessages.paymentError'));
    }

    toggleMasterInfoObject({
      currentDerivedGiftIndex: currentDerivedGiftIndex + 1,
    });

    setLoadingMessage('');
    navigate.navigate('GiftConfirmation', {
      amount: convertedSatAmount,
      giftId: giftData.storageObject.uuid,
      isBulk: false,
    });
  };

  const createBulkGifts = async simulation => {
    const N = giftQuantity;
    const savedGiftIds = [];
    // Swap group id, hoisted so the gift row written below can become the
    // group's lead, and so a failure can surface the swap legs.
    let swapOutboundTransferId = null;
    let swapLeadLinked = false;
    const allGiftData = [];

    try {
      setLoadingMessage(
        t('screens.inAccount.giftPages.createGift.startProcess2'),
      );

      for (let i = 0; i < N; i++) {
        const deriveIndex =
          STARTING_INDEX_FOR_GIFTS_DERIVE + currentDerivedGiftIndex + i;
        const giftData = await buildGiftData(deriveIndex);
        allGiftData.push(giftData);
      }

      const didSave = await bulkSaveGiftsToCloud(
        allGiftData.map(g => g.storageObject),
      );
      if (!didSave)
        throw new Error(t('screens.inAccount.giftPages.createGift.saveError'));

      allGiftData.forEach(g => savedGiftIds.push(g.storageObject.uuid));

      // Reserve the derive-index range before any network call: docs that end
      // up funded (or unknown) must never have their index reused.
      toggleMasterInfoObject({
        currentDerivedGiftIndex: currentDerivedGiftIndex + N,
      });
      // Only docs still 'planned' (nothing sent) may be deleted on failure.
      const markSendStarted = id => {
        const idx = savedGiftIds.indexOf(id);
        if (idx !== -1) savedGiftIds.splice(idx, 1);
      };

      setLoadingMessage(
        t('screens.inAccount.giftPages.createGift.startProcess3'),
      );

      let swapFee = 0;
      let tx = {};
      // ── Block 1: Execute ONE swap for the total gift amount ───────────────────────
      if (needsSwap) {
        // Cap to available balance so we never submit more than we have.
        // If fees push amountIn over the balance, the swap output will fall short
        // and the amountOut guard below will catch it with a clean error.
        const totalAmountIn =
          selectedPaymentMethod === 'BTC'
            ? calculateFlashnetAmountIn({
                // base = target output + explicit pool fee; buffer adds the integrator margin
                baseAmountIn:
                  totalSatAmount +
                  Math.round(
                    microsToSats(
                      simulation.feePaidAssetIn,
                      poolInfoRef.currentPriceAInB,
                    ),
                  ),
                isUsdAssetIn: false,
                maxBalance: bitcoinBalance,
              })
            : calculateFlashnetAmountIn({
                // base = target output + explicit pool fee in microdollars
                baseAmountIn:
                  totalFiatAmount + Number(simulation.feePaidAssetIn),
                isUsdAssetIn: true,
                maxBalance: dollarsToMicros(dollarBalanceToken),
              });

        const executionResponse = await executeSwap(currentWalletMnemoinc, {
          poolId: poolInfoRef.lpPublicKey,
          assetInAddress:
            selectedPaymentMethod === 'BTC'
              ? BTC_ASSET_ADDRESS
              : USD_ASSET_ADDRESS,
          assetOutAddress:
            selectedPaymentMethod === 'BTC'
              ? USD_ASSET_ADDRESS
              : BTC_ASSET_ADDRESS,
          amountIn: totalAmountIn,
          maxSlippageBps: 50,
        });

        if (!executionResponse?.didWork)
          throw new Error(executionResponse?.error || 'Swap failed');

        // Poll the outbound transfer ID until the swap settles (max 60 s).
        // Mirrors confirmSplitPayment.js:886-912 — the outbound ID is what
        // transitions to 'completed' when the swap is settled.
        const { outboundTransferId } = executionResponse.swap;
        swapOutboundTransferId = outboundTransferId;
        linkTxs({
          groupId: outboundTransferId,
          kind: 'giftSwap',
          legs: [outboundTransferId],
        });
        const MAX_WAIT_TIME = 60000;
        const startTime = Date.now();

        const userSwaps = await getUserSwapHistory(currentWalletMnemoinc, 5);

        if (userSwaps.didWork) {
          const swap = userSwaps.swaps.find(
            savedSwap => savedSwap.outboundTransferId === outboundTransferId,
          );

          if (swap) {
            linkTxs({
              groupId: outboundTransferId,
              kind: 'giftSwap',
              legs: [swap.inboundTransferId],
            });
          }
        }

        while (true) {
          if (Date.now() - startTime > MAX_WAIT_TIME)
            throw new Error('Swap completion timeout');

          if (!IS_SPARK_ID.test(outboundTransferId)) {
            await new Promise(res => setTimeout(res, 2500));
            break;
          }

          const txResponse = await getSingleTxDetails(
            currentWalletMnemoinc,
            outboundTransferId,
          );

          if (getSparkPaymentStatus(txResponse?.status) === 'completed') break;

          await new Promise(res => setTimeout(res, 1500));
        }

        // Small buffer to let balance propagate
        await new Promise(res => setTimeout(res, 1500));

        // Verify the swap output covers all gifts.
        // executionResponse.swap.amountOut is the actual output field — confirmed
        // from executeSwap return shape in app/functions/spark/flashnet.js:499.
        const amountOut = Number(executionResponse.swap.amountOut);
        const totalNeeded =
          giftDenomination === 'BTC' ? totalSatAmount : totalFiatAmount;

        if (amountOut < totalNeeded)
          throw new Error('Swap output insufficient for all gifts');

        swapFee = microsToSats(
          executionResponse.swap.feeAmount,
          poolInfoRef.currentPriceAInB,
        );
      }

      // ── Block 2: Bulk payment ─────────────────
      // Hide per-child rows from ingest until the group record is written.
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);
      if (giftDenomination === 'BTC') {
        // Durable rows + per-item idempotency keys, then sequential address sends.
        const bulkGroupId = customUUID();
        await beginBulkGroup({
          groupId: bulkGroupId,
          accountId: sparkInfoRef.current.identityPubKey || '',
          kind: 'gift',
          asset: 'BTC',
          rows: allGiftData.map(g => ({
            recipient: g.sparkAddress,
            amount: convertedSatAmount,
            refId: g.storageObject.uuid,
          })),
        });
        const items = await listBulkItems(bulkGroupId);

        const successful = [];
        const fundedGiftData = [];
        const failedIds = [];
        let unknownCount = 0;
        let giftSparkFees = 0;
        for (let i = 0; i < allGiftData.length; i++) {
          const giftId = allGiftData[i].storageObject.uuid;
          markSendStarted(giftId);
          await setBulkItemState(bulkGroupId, i, 'sending');
          const res = await sendSparkPayment({
            receiverSparkAddress: items[i].recipient,
            amountSats: convertedSatAmount,
            mnemonic: currentWalletMnemoinc,
            intentId: items[i].idempotency_key,
          });
          if (res.didWork) {
            const transferId = res.response?.id ?? res.payment?.id;
            await setBulkItemState(bulkGroupId, i, 'sent', {
              paymentId: transferId,
            });
            successful.push(transferId);
            fundedGiftData.push(allGiftData[i]);
            giftSparkFees += Number(res.payment?.fees ?? 0);
          } else if (res.outcome === 'unknown') {
            // May have been sent: keep the gift doc.
            unknownCount += 1;
            await setBulkItemState(bulkGroupId, i, 'unknown', {
              error: res.error,
            });
          } else {
            await setBulkItemState(bulkGroupId, i, 'planned', {
              error: res.error,
            });
            failedIds.push(giftId);
          }
        }

        if (failedIds.length > 0) {
          await bulkDeleteGiftsFromCloudAndLocal(failedIds);
        }

        if (fundedGiftData.length === 0)
          throw new Error(
            unknownCount > 0
              ? t('errormessages.paymentError')
              : 'All batch payments failed',
          );

        allGiftData.length = 0;
        fundedGiftData.forEach(g => allGiftData.push(g));
        tx = {
          id: customUUID(),
          paymentStatus: 'completed',
          paymentType: 'spark',
          accountId: sparkInfoRef.current.identityPubKey,
          details: {
            isBulkPayment: true,
            direction: 'OUTGOING',
            amount: Math.round(convertedSatAmount * fundedGiftData.length),
            fee: swapFee + giftSparkFees,
            totalFee: swapFee + giftSparkFees,
            time: Date.now(),
            description: t('screens.inAccount.giftPages.fundGiftMessage'),
            isLRC20Payment: false,
            LRC20Token: '',
            sparkTransferIds: successful,
            isGift: true,
          },
        };
      } else {
        const tokenInvoices = allGiftData.map(giftData => ({
          tokenIdentifier: USDB_TOKEN_ID,
          receiverSparkAddress: giftData.sparkAddress,
          tokenAmount: BigInt(Math.round(trueFiatAmount)),
        }));

        // Rows are persisted as 'sending' before the one batch; never retried.
        const bulkGroupId = customUUID();
        await beginBulkGroup({
          groupId: bulkGroupId,
          accountId: sparkInfoRef.current.identityPubKey || '',
          kind: 'gift',
          asset: 'USD',
          rows: allGiftData.map(g => ({
            recipient: g.sparkAddress,
            amount: BigInt(Math.round(trueFiatAmount)),
            tokenId: USDB_TOKEN_ID,
            refId: g.storageObject.uuid,
          })),
        });
        const setAll = (state, patch) =>
          Promise.all(
            allGiftData.map((_, i) =>
              setBulkItemState(bulkGroupId, i, state, patch),
            ),
          );
        const plannedIds = allGiftData.map(g => g.storageObject.uuid);
        plannedIds.forEach(markSendStarted);
        await setAll('sending');

        const fulfillResult = await batchSendTokens({
          mnemonic: currentWalletMnemoinc,
          invoices: tokenInvoices,
        });
        if (!fulfillResult?.didWork) {
          if (fulfillResult?.outcome === 'unknown') {
            // May have been sent: keep the docs and the rows.
            await setAll('unknown', { error: fulfillResult.error });
          } else {
            await setAll('planned', { error: fulfillResult?.error });
            savedGiftIds.push(...plannedIds);
          }
          throw new Error(fulfillResult?.error || 'Batch token send failed');
        }

        const txHash = fulfillResult.invoice;
        await setAll('sent', { paymentId: txHash });
        if (!txHash) {
          console.log(
            'bulkSparkPayment: no txHash in batchSendTokens response',
            fulfillResult,
          );
          throw new Error(t('errormessages.paymentError'));
        }

        tx = {
          id: txHash,
          paymentStatus: 'completed',
          paymentType: 'spark',
          accountId: sparkInfoRef.current.identityPubKey,
          details: {
            isBulkPayment: true,
            direction: 'OUTGOING',
            amount: Math.round(trueFiatAmount * allGiftData.length),
            fee: swapFee,
            totalFee: swapFee,
            time: Date.now(),
            description: t('screens.inAccount.giftPages.fundGiftMessage'),
            isLRC20Payment: true,
            LRC20Token: USDB_TOKEN_ID,
            isGift: true,
          },
        };
      }

      await bulkUpdateSparkTransactions([tx], 'paymentWrapperTx', 0).catch(
        err =>
          console.log(
            'bulkSparkPayment: failed to store USD group record',
            err,
          ),
      );
      // The gift funding row is the action the user performed; the swap legs
      // stay hidden behind it.
      if (swapOutboundTransferId && tx?.id) {
        linkTxs({
          groupId: swapOutboundTransferId,
          kind: 'giftSwap',
          lead: tx.id,
        });
        swapLeadLinked = true;
      }

      setLoadingMessage('');
      navigate.navigate('GiftConfirmation', {
        isBulk: true,
        giftsUUIDs: allGiftData.map(g => g.storageObject.uuid),
      });
    } catch (err) {
      // The swap ran but no gift row became its lead: show the swap legs.
      if (swapOutboundTransferId && !swapLeadLinked) {
        unlinkTxs(swapOutboundTransferId);
      }
      if (savedGiftIds.length > 0) {
        await bulkDeleteGiftsFromCloudAndLocal(savedGiftIds);
      }
      throw err;
    } finally {
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
    }
  };

  if (loadingMessage) {
    return <FullLoadingScreen text={loadingMessage} />;
  }

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <View style={styles.container}>
          <TopBar title={t('screens.inAccount.giftPages.createGift.header')} />
          <PageHeader
            title={t('screens.inAccount.giftPages.createGift.durationTitle')}
            sub={t('screens.inAccount.giftPages.createGift.durationSubtitle')}
          />
          <View style={styles.pills}>
            {GIFT_DURATIONS.map(option => {
              const selected = option.value === duration.value;
              return (
                <TouchableOpacity
                  key={option.value}
                  activeOpacity={0.7}
                  onPress={() => handleSelectProcess(option)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: selected
                        ? tokens.accent
                        : tokens.surface,
                    },
                  ]}
                >
                  <ThemeText
                    content={option.label}
                    styles={[
                      styles.pillText,
                      { color: selected ? tokens.onAccent : tokens.ink },
                    ]}
                  />
                </TouchableOpacity>
              );
            })}
          </View>
          <Note
            text={t('screens.inAccount.giftPages.createGift.warningText', {
              numDays: duration.value,
            })}
          />
        </View>
        <CustomButton
          disabled={!isGiftValid}
          buttonStyles={{
            opacity: !isGiftValid ? HIDDEN_OPACITY : 1,
            marginTop: CONTENT_KEYBOARD_OFFSET,
          }}
          textContent={
            giftQuantity > 1
              ? t('screens.inAccount.giftPages.createGift.bulkButton', {
                  count: giftQuantity,
                })
              : t('screens.inAccount.giftPages.createGift.button')
          }
          actionFunction={createGift}
          size={'regular'}
        />
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: PILL_GAP,
    marginBottom: 24,
  },
  pill: {
    flexGrow: 1,
    flexBasis: '30%',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.body,
    includeFontPadding: false,
  },
});
