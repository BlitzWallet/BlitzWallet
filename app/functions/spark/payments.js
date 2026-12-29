import {
  getSparkBitcoinPaymentFeeEstimate,
  getSparkLightningPaymentFeeEstimate,
  getSparkPaymentFeeEstimate,
  getSparkStaticBitcoinL1Address,
  receiveSparkLightningPayment,
  receiveSparkHodlLightningPayment,
  sendSparkBitcoinPayment,
  sendSparkLightningPayment,
  sendSparkPayment,
  getSparkAddress,
  sendSparkTokens,
} from '.';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
} from '../../../context-store/sparkContext';
import { SPEND_AND_REPLACE_STORAGE_KEY, USDB_TOKEN_ID } from '../../constants';
import {
  calculateFlashnetAmountIn,
  dollarsToMicros,
  executeSwap,
  microsToSats,
  payLightningWithToken,
  satsToDollars,
  USD_ASSET_ADDRESS,
} from './flashnet';
import {
  EXPLICIT_FEE_SEND_BUFFER,
  usdToBtcSwapAmountIn,
} from './swapAmountUtils';
import { linkTxs, unlinkTxs } from './handleFlashnetTransferIds';
import { getBitcoinBalance, getDollarBalanceToken } from './balanceStore';
import i18next from 'i18next';
import {
  addSingleUnpaidSparkLightningTransaction,
  bulkUpdateSparkTransactions,
} from './transactions';
import { getLocalStorageItem } from '../localStorage';

// Carries the send outcome ('failed' | 'unknown') and intent id from a facade
// result up to the catch below so the UI can tell an ambiguous failure apart.
const sendError = (response, fallback) =>
  Object.assign(new Error(response.error || fallback), {
    outcome: response.outcome,
    intentId: response.intentId,
  });

// Total on-chain fee (L1 broadcast + user fee) for one speed of a fee quote.
export const onchainFeeForSpeed = (feeQuote, speed = 'fast') => {
  const key = { fast: 'Fast', medium: 'Medium', slow: 'Slow' }[
    String(speed).toLowerCase()
  ];
  return (
    (feeQuote?.[`l1BroadcastFee${key}`]?.originalValue || 0) +
    (feeQuote?.[`userFee${key}`]?.originalValue || 0)
  );
};

export const sparkPaymenWrapper = async ({
  getFee = false,
  address = '',
  paymentType,
  amountSats = 0,
  exitSpeed = 'FAST',
  masterInfoObject,
  fee,
  memo = '',
  userBalance = 0,
  sparkInformation,
  feeQuote,
  usingZeroAmountInvoice = false,
  seletctedToken = 'Bitcoin',
  mnemonic,
  contactInfo,
  fromMainSendScreen = false,
  usablePaymentMethod = 'BTC',
  swapPaymentQuote = {},
  paymentInfo = {},
  fiatValueConvertedSendAmount,
  requestedUsdbMicros,
  poolInfoRef,
  extraDetails = {},
  intentId,
}) => {
  let fundsMoved = false;
  // Set when this send is funded by a BTC<->USD swap: the payment row becomes
  // the swap group's lead once its id is known.
  let swapOutboundTransferId = null;
  let swapLeadLinked = false;
  try {
    console.log('Begining spark payment');
    let sendIntentId = intentId;
    let isSpendAndReplaceEnabled;
    try {
      isSpendAndReplaceEnabled = JSON.parse(
        await getLocalStorageItem(SPEND_AND_REPLACE_STORAGE_KEY),
      ).isEnabled;
    } catch (err) {
      isSpendAndReplaceEnabled = false;
    }

    const sendingUUID =
      contactInfo?.uuid || paymentInfo?.blitzContactInfo?.uuid || '';

    // if (!sparkWallet[sha256Hash(mnemonic)])
    //   throw new Error('sparkWallet not initialized');
    const supportFee = 0;
    if (getFee) {
      console.log('Calculating spark payment fee');
      let calculatedFee = 0;
      let tempFeeQuote;
      if (paymentType === 'lightning') {
        const routingFee = await getSparkLightningPaymentFeeEstimate(
          address,
          amountSats,
          mnemonic,
        );

        if (!routingFee.didWork)
          throw new Error(routingFee.error || 'Unable to get routing fee');
        calculatedFee = routingFee.response; //Math.ceil(routingFee.response * 1.5); //addding 50% buffer so we dont undershoot it
      } else if (paymentType === 'bitcoin') {
        const feeResponse = await getSparkBitcoinPaymentFeeEstimate({
          amountSats,
          withdrawalAddress: address,
          mnemonic,
        });

        if (!feeResponse.didWork)
          throw new Error(
            feeResponse.error || 'Unable to get Bitcoin fee estimation',
          );
        console.log(feeResponse, 'onchain fee quote');
        const data = feeResponse.response;
        calculatedFee = onchainFeeForSpeed(data, 'fast');
        tempFeeQuote = data;
      } else if (paymentType === 'lrc20') {
        calculatedFee = 0;
      } else {
        // Spark payments
        const feeResponse = await getSparkPaymentFeeEstimate(
          address,
          amountSats,
          mnemonic,
        );
        if (!feeResponse.didWork)
          throw new Error(
            feeResponse.error || 'Unable to get Spark fee estimation',
          );
        calculatedFee = feeResponse.response;
      }
      return {
        didWork: true,
        fee: Math.round(calculatedFee),
        supportFee: Math.round(supportFee),
        feeQuote: tempFeeQuote,
      };
    }
    // Bitcoin only: the UI already forces BTC; this stops any path that slips
    // through from spending dollars or tokens.
    if (
      masterInfoObject?.bitcoinOnlyMode &&
      (usablePaymentMethod === 'USD' || paymentType === 'lrc20')
    ) {
      throw new Error('Bitcoin only mode: only bitcoin can be sent.');
    }
    let response;
    let amountOutSats = amountSats;
    let amountOutMicrodollars;
    // if (
    //   seletctedToken === 'Bitcoin' &&
    //   userBalance < amountSats + (paymentType === 'bitcoin' ? supportFee : fee)
    // )
    //   throw new Error('Insufficient funds');

    isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);

    if (paymentType === 'lightning') {
      if (usablePaymentMethod === 'USD') {
        const swapPaymentResponse = await payLightningWithToken(mnemonic, {
          invoice: address,
          tokenAddress: USD_ASSET_ADDRESS,
          quote: swapPaymentQuote,
          amountSats,
          refundAddress: sparkInformation?.sparkAddress,
        });

        if (!swapPaymentResponse.didWork)
          throw sendError(
            swapPaymentResponse,
            'Error when sending lightning payment from USD balance',
          );
        fundsMoved = true;

        const now = Date.now();
        const tx = {
          id: swapPaymentResponse.result.swapTransferId,
          paymentStatus: 'pending',
          paymentType: 'spark',
          accountId: sparkInformation.identityPubKey,
          details: {
            sendingUUID,
            fee: Math.round(
              microsToSats(
                swapPaymentResponse.result.ammFeePaid,
                poolInfoRef.currentPriceAInB,
              ),
            ),
            totalFee: Math.round(
              microsToSats(
                swapPaymentResponse.result.ammFeePaid,
                poolInfoRef.currentPriceAInB,
              ),
            ),
            supportFee: 0,
            amount:
              swapPaymentResponse.result.tokenAmountSpent -
              swapPaymentResponse.result.ammFeePaid,
            description: memo || '',
            address: swapPaymentResponse.result.depositAddress,
            sourceSparkAddress: swapPaymentResponse.result.sourceSparkAddress,
            time: now,
            createdAt: now,
            direction: 'OUTGOING',
            preimage: '',
            isLRC20Payment: true,
            LRC20Token: USDB_TOKEN_ID,
            isFlashnetStablecoin: true,
            quoteId: swapPaymentResponse.result.quoteId,
            destinationAddress: address,
            destinationChain: 'lightning',
            destinationAsset: 'BTC',
            sourceMethod: 'USD',
            ...(paymentInfo?.data?.successAction
              ? { successAction: paymentInfo.data.successAction }
              : {}),
            ...(paymentInfo.blitzContactInfo
              ? { remoteContactPayment: paymentInfo.blitzContactInfo }
              : {}),
          },
        };
        response = tx;
      } else {
        const initialFee = Math.round(fee - supportFee);

        // await handleSupportPayment(masterInfoObject, supportFee, mnemonic);

        const lightningPayResponse = await sendSparkLightningPayment({
          maxFeeSats: Math.max(initialFee, 1000),
          invoice: address,
          amountSats: usingZeroAmountInvoice ? Number(amountSats) : undefined,
          mnemonic,
          intentId,
        });

        if (!lightningPayResponse.didWork)
          throw sendError(
            lightningPayResponse,
            'Error when sending lightning payment',
          );

        fundsMoved = true;
        sendIntentId = lightningPayResponse.intentId || sendIntentId;
        const data = lightningPayResponse.paymentResponse;

        // check if lightning payment used LN or handled over spark
        const paymentType = !!data?.type ? 'spark' : 'lightning';
        const realPaymentFee = data?.fee?.originalValue
          ? data?.fee?.originalValue /
            (data?.fee?.originalUnit === 'MILLISATOSHI' ? 1000 : 1)
          : initialFee;

        if (paymentType === 'lightning') {
          const tx = {
            id: data.id,
            paymentStatus: 'pending',
            paymentType: 'lightning',
            accountId: sparkInformation.identityPubKey,
            details: {
              sendingUUID,
              fee: realPaymentFee,
              totalFee: supportFee + realPaymentFee,
              supportFee: supportFee,
              amount: amountSats,
              description: memo || '',
              address: address,
              time: new Date(data.updatedAt).getTime(),
              createdAt: new Date(data.createdAt).getTime(),
              direction: 'OUTGOING',
              preimage: '',
              ...(paymentInfo?.data?.successAction
                ? { successAction: paymentInfo.data.successAction }
                : {}),
              ...(paymentInfo.blitzContactInfo
                ? { remoteContactPayment: paymentInfo.blitzContactInfo }
                : {}),
              ...(isSpendAndReplaceEnabled
                ? {
                    isBitcoinFundedSend: true,
                  }
                : {}),
            },
          };
          response = tx;
        } else {
          const tx = {
            id: data.id,
            paymentStatus: 'completed',
            paymentType: 'spark',
            accountId: sparkInformation.identityPubKey,
            details: {
              sendingUUID,
              fee: realPaymentFee,
              totalFee: realPaymentFee + supportFee,
              supportFee: supportFee,
              amount: amountSats,
              address: address,
              time: new Date(data.updatedTime || data.updatedAt).getTime(),
              direction: 'OUTGOING',
              description: memo || '',
              senderIdentityPublicKey: data.receiverIdentityPublicKey,
              isLRC20Payment: false,
              LRC20Token: seletctedToken,
              ...(paymentInfo?.data?.successAction
                ? { successAction: paymentInfo.data.successAction }
                : {}),
              ...(paymentInfo.blitzContactInfo
                ? { remoteContactPayment: paymentInfo.blitzContactInfo }
                : {}),
              ...(isSpendAndReplaceEnabled
                ? {
                    isBitcoinFundedSend: true,
                  }
                : {}),
            },
          };
          response = tx;
        }
      }
    } else if (paymentType === 'bitcoin') {
      // make sure to import exist speed
      // await handleSupportPayment(masterInfoObject, supportFee, mnemonic);

      const feeFromQuote = onchainFeeForSpeed(feeQuote, exitSpeed);
      const deductFeeFromAmount =
        amountSats + Math.ceil(feeFromQuote * 1.1) > userBalance;

      const onChainPayResponse = await sendSparkBitcoinPayment({
        onchainAddress: address,
        exitSpeed,
        amountSats,
        feeQuote,
        deductFeeFromWithdrawalAmount: deductFeeFromAmount,
        mnemonic,
        intentId,
      });

      if (!onChainPayResponse.didWork)
        throw sendError(
          onChainPayResponse,
          'Error when sending bitcoin payment',
        );

      fundsMoved = true;
      sendIntentId = onChainPayResponse.intentId || sendIntentId;
      const data = onChainPayResponse.response;

      const tx = {
        id: data.id,
        paymentStatus: 'pending',
        paymentType: 'bitcoin',
        accountId: sparkInformation.identityPubKey,
        details: {
          fee: fee,
          totalFee: supportFee + fee,
          supportFee: supportFee,
          amount: amountSats,
          address: address,
          time: new Date(data.updatedAt).getTime(),
          direction: 'OUTGOING',
          description: memo || '',
          onChainTxid: data.coopExitTxid || '',
          ...(isSpendAndReplaceEnabled
            ? {
                isBitcoinFundedSend: true,
              }
            : {}),
        },
      };
      response = tx;
    } else {
      let executionResponse;

      const expectedReceiveType = paymentInfo?.data?.expectedReceive || 'sats';
      const needsSwap =
        ((usablePaymentMethod === 'USD' && expectedReceiveType === 'sats') ||
          (usablePaymentMethod === 'BTC' &&
            expectedReceiveType === 'tokens')) &&
        seletctedToken === 'Bitcoin';

      // USDB a bitcoin-funded send delivers: the dollars a contact asked for,
      // else the sats at the current price (which may have moved since Pay).
      const usdbToDeliver = () =>
        requestedUsdbMicros ??
        dollarsToMicros(
          satsToDollars(amountSats, poolInfoRef.currentPriceAInB).toFixed(3),
        );

      let isSwap = false;
      let usedUSDB = false;
      if (needsSwap) {
        if (usablePaymentMethod === 'USD') {
          // Same amount the review screen estimated from (#1068).
          const { amountIn: formatted, capped } = usdToBtcSwapAmountIn({
            swapPaymentQuote,
            currentPriceAInB: poolInfoRef.currentPriceAInB,
          });
          executionResponse = await executeSwap(mnemonic, {
            poolId: swapPaymentQuote.poolId,
            assetInAddress: swapPaymentQuote.assetInAddress,
            assetOutAddress: swapPaymentQuote.assetOutAddress,
            amountIn: formatted,
            ...(!capped && {
              requiredOut: amountSats,
              maxAmountIn: getDollarBalanceToken(),
            }),
          });
          usedUSDB = true;
        } else {
          const baseAmountIn =
            swapPaymentQuote.amountIn + swapPaymentQuote.satFee;
          const formatted = calculateFlashnetAmountIn({
            // satFee already holds the full 0.55% (pool + integrator), so only
            // a drift margin goes on top, same as the USD -> BTC path.
            baseAmountIn,
            isUsdAssetIn: false,
            maxBalance: swapPaymentQuote.bitcoinBalance,
            bufferMultiplier: EXPLICIT_FEE_SEND_BUFFER,
          });
          const capped =
            formatted < Math.round(baseAmountIn * EXPLICIT_FEE_SEND_BUFFER);
          executionResponse = await executeSwap(mnemonic, {
            poolId: swapPaymentQuote.poolId,
            assetInAddress: swapPaymentQuote.assetInAddress,
            assetOutAddress: swapPaymentQuote.assetOutAddress,
            amountIn: formatted,
            ...(!capped && {
              // The USDB the send below delivers (same expression).
              requiredOut: usdbToDeliver(),
              maxAmountIn:
                getBitcoinBalance() || swapPaymentQuote.bitcoinBalance,
            }),
          });
        }

        // A pending swap is still processing (funds are safe) and the payment is not sent.
        if (!executionResponse.didWork)
          throw sendError(
            executionResponse.pending
              ? {
                  ...executionResponse,
                  error: i18next.t(
                    'screens.inAccount.swapsPage.swapPendingPaymentNotSent',
                  ),
                  outcome: 'failed',
                }
              : executionResponse,
            executionResponse.error,
          );
        fundsMoved = true;

        const outboundTransferId = executionResponse.swap.outboundTransferId;
        swapOutboundTransferId = outboundTransferId;
        // executeSwap only resolves didWork once the payout has landed.
        linkTxs({
          groupId: outboundTransferId,
          kind: 'paySwap',
          legs: [
            outboundTransferId,
            executionResponse.swap.inboundTransferId,
          ].filter(Boolean),
        });

        isSwap = true;
      }

      let sparkPayResponse;
      let useLRC20Format = false;

      // Single-attempt dispatch (plan §3.1.2): KEEP-GUARD funds ops never
      // auto-retry. A lost-but-executed response must not re-send the payment —
      // the intent store + foreground reconcile own the retry decision.
      {
        if (expectedReceiveType === 'tokens' && seletctedToken === 'Bitcoin') {
          const originalSendAmount = usdbToDeliver();
          const usdbAmount = isSwap
            ? executionResponse.swap.amountOut >= originalSendAmount
              ? originalSendAmount
              : executionResponse.swap.amountOut
            : fiatValueConvertedSendAmount;
          amountOutMicrodollars = usdbAmount;
          useLRC20Format = true;
          sparkPayResponse = await sendSparkTokens({
            tokenIdentifier: USDB_TOKEN_ID,
            tokenAmount: Number(Math.ceil(usdbAmount)),
            receiverSparkAddress: address,
            mnemonic,
            intentId,
          });
        } else if (seletctedToken !== 'Bitcoin') {
          useLRC20Format = true;
          sparkPayResponse = await sendSparkTokens({
            tokenIdentifier: seletctedToken,
            tokenAmount: Number(amountSats),
            receiverSparkAddress: address,
            mnemonic,
            intentId,
          });
        } else {
          const finalSatAmount = Number(
            isSwap
              ? Math.min(executionResponse.swap.amountOut, amountSats)
              : amountSats,
          );
          amountOutSats = finalSatAmount;
          sparkPayResponse = await sendSparkPayment({
            receiverSparkAddress: address,
            amountSats: finalSatAmount,
            mnemonic,
            intentId,
            // After a swap `fee` is the swap fee, not the Spark fee.
            maxFeeSats:
              !isSwap && Number.isFinite(fee)
                ? Math.round(fee - supportFee)
                : undefined,
          });
        }

        if (!sparkPayResponse.didWork) {
          throw sendError(sparkPayResponse, 'Error when sending spark payment');
        }
      }

      // await handleSupportPayment(masterInfoObject, supportFee, mnemonic);

      fundsMoved = true;
      sendIntentId = sparkPayResponse.intentId || sendIntentId;
      const data = sparkPayResponse.response;

      const formattedToken =
        seletctedToken !== 'Bitcoin'
          ? seletctedToken
          : expectedReceiveType === 'tokens'
          ? USDB_TOKEN_ID
          : '';

      // Token fees are denominated in token base units, so this sats-denominated
      // row keeps 0 for them. Sats sends record what the SDK actually charged.
      const realSparkFee = useLRC20Format
        ? 0
        : Number(sparkPayResponse.payment?.fees ?? fee ?? 0);

      const tx = {
        id: useLRC20Format ? data : data.id,
        paymentStatus: 'completed',
        paymentType: 'spark',
        accountId: sparkInformation.identityPubKey,
        details: {
          sendingUUID,
          fee: realSparkFee,
          totalFee: realSparkFee + supportFee,
          supportFee: supportFee,
          amount: amountSats,
          address: address,
          time: useLRC20Format
            ? new Date().getTime()
            : new Date(data.updatedTime).getTime(),
          direction: 'OUTGOING',
          description: memo || '',
          senderIdentityPublicKey: useLRC20Format
            ? ''
            : data.receiverIdentityPublicKey,
          isLRC20Payment: useLRC20Format,
          LRC20Token: formattedToken,
          ...(paymentInfo.blitzContactInfo
            ? { remoteContactPayment: paymentInfo.blitzContactInfo }
            : {}),
        },
      };

      if (isSwap) {
        // The swap that funded this send, for the details sheet and support.
        // Not `swapId`: that key marks rows as swap-history entries.
        tx.details.quoteId = executionResponse.swap.swapId;
        tx.details.swapDepositTxId = executionResponse.swap.inboundTransferId;
        tx.details.swapPayoutTxId = executionResponse.swap.outboundTransferId;
        if (usedUSDB) {
          tx.details.isLRC20Payment = true;
          tx.details.LRC20Token = USDB_TOKEN_ID;
          tx.details.fee =
            tx.details.fee +
            microsToSats(
              executionResponse.swap.feeAmount,
              poolInfoRef.currentPriceAInB,
            );
          tx.details.totalFee = tx.details.fee;

          tx.details.amount = swapPaymentQuote.amountIn;
        } else {
          tx.details.isLRC20Payment = false;
          tx.details.LRC20Token = '';
          tx.details.fee =
            tx.details.fee +
            microsToSats(
              executionResponse.swap.feeAmount,
              poolInfoRef.currentPriceAInB,
            );
          tx.details.totalFee = tx.details.fee;
          tx.details.amount = amountSats;
        }
      } else if (
        expectedReceiveType === 'tokens' &&
        seletctedToken === 'Bitcoin'
      ) {
        const usdbAmount = isSwap
          ? executionResponse.swap.amountOut
          : fiatValueConvertedSendAmount;
        tx.details.amount = usdbAmount;
      }

      // Mark only plain Bitcoin-funded sats sends (not token sends)
      // as eligible for spend-and-replace.
      if (
        isSpendAndReplaceEnabled &&
        usablePaymentMethod === 'BTC' &&
        seletctedToken === 'Bitcoin'
      ) {
        tx.details.isBitcoinFundedSend = true;
      }
      response = tx;
    }

    if (sendIntentId) {
      response = {
        ...response,
        details: { ...response.details, intentId: sendIntentId },
      };
    }
    console.log(
      response,
      'resonse in send function',
      sparkInformation.identityPubKey,
    );
    // Only save immediately if we have identityPubKey (otherwise the tx will not show up)
    if (extraDetails && Object.keys(extraDetails).length > 0) {
      response = {
        ...response,
        details: { ...response.details, ...extraDetails },
      };
    }
    if (sparkInformation.identityPubKey) {
      await bulkUpdateSparkTransactions([response], 'paymentWrapperTx', 0);
      if (swapOutboundTransferId && response?.id) {
        linkTxs({
          groupId: swapOutboundTransferId,
          kind: 'paySwap',
          lead: response.id,
        });
        swapLeadLinked = true;
      }
    }

    return {
      didWork: true,
      response,
      shouldSave: !sparkInformation.identityPubKey,
      amountOutSats,
      amountOutMicrodollars,
    };
  } catch (err) {
    console.log('Send lightning payment error', err);
    // The swap ran but the payment row never became its lead: show the swap
    // legs so the user can see where their money went.
    if (swapOutboundTransferId && !swapLeadLinked) {
      unlinkTxs(swapOutboundTransferId);
    }
    return {
      didWork: false,
      error: err.message,
      outcome: err.outcome || (fundsMoved ? 'unknown' : 'failed'),
      intentId: err.intentId,
    };
  } finally {
    // Only emit if we processed a payment and have identityPubKey (will handle situation with no identiy pubkey on send screen)
    if (
      !getFee &&
      (!fromMainSendScreen || // not the main send screen → fire always
        sparkInformation?.identityPubKey) // on main send → only fire if identityPubKey exists
    ) {
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
    }
  }
};

export const sparkReceivePaymentWrapper = async ({
  amountSats,
  memo,
  paymentType,
  shouldNavigate,
  mnemoinc,
  performSwaptoUSD = false,
  includeSparkAddress = true,
  expirySeconds,
  isHoldInvoice = false,
  paymentHash,
  holdExpirySeconds,
  encryptedPreimage,
  extraDetails = {},
}) => {
  try {
    // if (!sparkWallet[sha256Hash(mnemoinc)])
    //   throw new Error('sparkWallet not initialized');

    if (paymentType === 'lightning') {
      if (isHoldInvoice) {
        const invoiceResponse = await receiveSparkHodlLightningPayment({
          amountSats,
          paymentHash,
          memo,
          expirySeconds: holdExpirySeconds,
          mnemonic: mnemoinc,
        });
        if (!invoiceResponse.didWork) throw new Error(invoiceResponse.error);
        const invoice = invoiceResponse.response;
        const tempTransaction = {
          id: invoice.id,
          amount: amountSats,
          expiration: invoice.invoice.expiresAt,
          description: memo || '',
          shouldNavigate,
          details: {
            createdTime: new Date(invoice.createdAt).getTime(),
            isLNURL: false,
            shouldNavigate: true,
            isBlitzContactPayment: false,
            performSwaptoUSD: false,
            isHoldInvoice: true,
            encryptedPreimage,
            paymentHash,
          },
        };
        await addSingleUnpaidSparkLightningTransaction(tempTransaction);
        return {
          didWork: true,
          data: invoice,
          invoice: invoice.invoice.encodedInvoice,
        };
      }

      const invoiceResponse = await receiveSparkLightningPayment({
        amountSats,
        memo,
        mnemonic: mnemoinc,
        includeSparkAddress,
        expirySeconds,
      });

      if (!invoiceResponse.didWork) throw new Error(invoiceResponse.error);
      const invoice = invoiceResponse.response;

      const tempTransaction = {
        id: invoice.id,
        amount: amountSats,
        expiration: invoice.invoice.expiresAt,
        description: memo || '',
        shouldNavigate,
        details: {
          createdTime: new Date(invoice.createdAt).getTime(),
          isLNURL: false,
          shouldNavigate: true,
          isBlitzContactPayment: false,
          performSwaptoUSD,
          ...extraDetails,
        },
      };
      await addSingleUnpaidSparkLightningTransaction(tempTransaction);
      return {
        didWork: true,
        data: invoice,
        invoice: invoice.invoice.encodedInvoice,
      };
    } else if (paymentType === 'bitcoin') {
      // Handle storage of tx when claiming in spark context
      const depositAddress = await getSparkStaticBitcoinL1Address(mnemoinc);
      if (!depositAddress)
        throw new Error('Not able to generate bitcoin address');
      return {
        didWork: true,
        invoice: depositAddress,
      };
    } else {
      // No need to save address since it is constant
      const sparkAddress = await getSparkAddress(mnemoinc);
      if (!sparkAddress.didWork) throw new Error(sparkAddress.error);

      const data = sparkAddress.response;

      return {
        didWork: true,
        invoice: data,
      };
    }
  } catch (err) {
    console.log('Receive spark payment error', err);
    return { didWork: false, error: err.message };
  }
};
