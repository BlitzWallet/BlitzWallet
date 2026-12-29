import React, {
  useCallback,
  useState,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { View, StyleSheet } from 'react-native';
import { useGlobalContextProvider } from '../../../../../../context-store/context';
import { useNavigation } from '@react-navigation/native';
import FormattedSatText from '../../../../../functions/CustomElements/satTextDisplay';
import GetThemeColors from '../../../../../hooks/themeColors';
import {
  sendRequestPaid,
  sendRequestUpdate,
} from '../../../../../functions/messaging/publishMessage';
import { markRequestPaid } from '../../../../../functions/messaging/cachedMessages';
import {
  declineContactRequest,
  isDeclining,
  payContactRequest,
  subscribeToDeclines,
} from '../../../../../functions/messaging/payContactRequest';
import { useGlobalThemeContext } from '../../../../../../context-store/theme';
import { useKeysContext } from '../../../../../../context-store/keys';
import CustomButton from '../../../../../functions/CustomElements/button';
import { useTranslation } from 'react-i18next';
import GiftCardTxItem from './giftCardTxItem';
import { getTimeDisplay } from '../../../../../functions/contacts';
import getReceiveAddressAndContactForContactsPayment from './getReceiveAddressAndKindForPayment';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import { getTransactionContent } from '../contactsPageComponents/transactionText';
import { PARENT_ACCOUNT_TRANSFER_MARKER } from '../../../../../functions/messaging/parentAccountTransferMessage';
import {
  formatFiat,
  formatSats,
  formatUsd,
} from '../../../../../functions/displayAmount';
import {
  getRequestedFiat,
  loadRequestRate,
} from '../../../../../functions/contacts/requestedFiat';
import { fiatToSats } from '../../../../../functions/money';
import useDisplayUsdRate from '../../../../../hooks/useDisplayUsdRate';
import ThemeText from '../../../../../functions/CustomElements/textTheme';
import { useNodeContext } from '../../../../../../context-store/nodeContext';
import ListRow from '../../../../../functions/CustomElements/redesign/ListRow';
import Disc from '../../../../../functions/CustomElements/redesign/Disc';
import AdaptiveButtonRow from '../../../../../functions/CustomElements/adaptiveButtonRow';
import formatDate from '../../../../../functions/formatDate';
import { msatToPaidSats } from '../../../../../functions/msatToPaidSats';
import { TYPE } from '../../../../../constants';

// An unpaid request from the contact that is waiting on me. Same condition the
// old render used for "not a completed transaction".
export const isAwaitingMyPayment = message =>
  !!message &&
  !message.didSend &&
  !!message.isRequest &&
  message.isRedeemed == null;

// A payment the contact says they sent me, on its own or for my request. The
// message alone proves nothing: anyone can write one, so its amount is only
// shown from my wallet's own record of the matching incoming payment.
export const isIncomingPaymentClaim = message =>
  !!message &&
  (message.isRequest
    ? !!message.didSend && !!message.isRedeemed
    : !message.didSend) &&
  !message.giftCardInfo &&
  !message[PARENT_ACCOUNT_TRANSFER_MARKER];

// What my wallet actually received for a claim: { sats } or { dollars },
// or null while not (yet) received.
export const receivedAmount = payment =>
  payment?.status !== 'completed'
    ? null
    : payment.isToken
    ? { dollars: payment.amount / Math.pow(10, payment.decimals) }
    : { sats: payment.amount };

// The wallet's payment for the claim at `index` (messages are newest first).
// One payment settles one request: not a request when it was already a payment
// of its own, or already settled an older request.
export const findReceivedPayment = (messages, index, received) => {
  const { message } = messages[index];
  const payment = received?.get(message?.txid);
  const isReused =
    !!payment &&
    message.isRequest &&
    messages.some(
      ({ message: other }, i) =>
        isIncomingPaymentClaim(other) &&
        (!other.isRequest || i > index) &&
        // Not by txid: a token payment is known by more than one.
        received.get(other.txid) === payment,
    );
  return isReused ? undefined : payment;
};

const ConfirmedOrSentTransaction = React.memo(
  ({
    txParsed,
    paymentDescription,
    timestamp,
    timeDisplay,
    navigate,
    masterInfoObject,
    isPendingRequest,
    contactName,
    onPress,
    claim,
    fiatText,
  }) => {
    const { t } = useTranslation();
    const { tokens, backgroundOffset } = GetThemeColors();
    const { theme, darkModeType } = useGlobalThemeContext();

    const didDeclinePayment =
      txParsed.isRedeemed != null && !txParsed.isRedeemed;
    // claim: undefined = not a claim; { checking } / { received } otherwise.
    const isUnreceivedClaim = !!claim && !claim.checking && !claim.received;
    const isUSD = claim
      ? claim.received?.dollars != null
      : txParsed?.paymentDenomination === 'USD';
    const isOutgoingPayment = useMemo(() => {
      if (txParsed?.[PARENT_ACCOUNT_TRANSFER_MARKER]) {
        if (typeof txParsed.isDeposit === 'boolean') {
          // didSend is stamped per viewer when the message is cached (true on the
          // parent's device, false on the child's), so the direction is opposite
          // of the deposit flag for the recipient.
          return txParsed.didSend ? !!txParsed.isDeposit : !txParsed.isDeposit;
        }
      }
      return (
        (txParsed.didSend && !txParsed.isRequest) ||
        (txParsed.isRequest && txParsed.isRedeemed && !txParsed.didSend)
      );
    }, [
      txParsed.didSend,
      txParsed.isRequest,
      txParsed.isRedeemed,
      txParsed.isDeposit,
    ]);

    // The description moves to the sub line; plain payments read "X sent you" /
    // "You paid X", requests and transfers keep their existing labels.
    const title = useMemo(() => {
      const isTransfer =
        txParsed?.[PARENT_ACCOUNT_TRANSFER_MARKER] &&
        typeof txParsed.isDeposit === 'boolean';
      if (isUnreceivedClaim) {
        return txParsed.isRequest
          ? t('transactionLabelText.requestSent')
          : t('contacts.internalComponents.contactsTransactions.paymentFrom', {
              name: contactName,
            });
      }
      if (!isTransfer && !txParsed.isRequest) {
        return t(
          txParsed.didSend
            ? 'contacts.internalComponents.contactsTransactions.youPaid'
            : 'contacts.internalComponents.contactsTransactions.theySentYou',
          { name: contactName },
        );
      }
      return getTransactionContent({
        paymentDescription: '',
        didDeclinePayment,
        txParsed,
        t,
      });
    }, [didDeclinePayment, txParsed, t, contactName, isUnreceivedClaim]);

    const timeText = useMemo(() => formatDate(timestamp, 'time'), [timestamp]);

    const balanceValue = useMemo(
      () =>
        claim
          ? claim.received?.dollars ?? claim.received?.sats ?? 0
          : txParsed?.paymentDenomination === 'USD'
          ? parseFloat(txParsed.amountDollars || 0)
          : isOutgoingPayment
          ? // What Breez actually paid: a sub-sat invoice rounds up.
            msatToPaidSats(txParsed.amountMsat)
          : txParsed.amountMsat / 1000,
      [
        claim,
        isOutgoingPayment,
        txParsed?.paymentDenomination,
        txParsed?.amountDollars,
        txParsed?.amountMsat,
        masterInfoObject,
      ],
    );

    const sign =
      didDeclinePayment ||
      isPendingRequest ||
      masterInfoObject.userBalanceDenomination === 'hidden'
        ? ''
        : isOutgoingPayment
        ? '-'
        : '+';
    const amountStyle = {
      ...styles.amount,
      ...(didDeclinePayment && { color: tokens.danger }),
    };

    if (txParsed.giftCardInfo) {
      return (
        <GiftCardTxItem
          txParsed={txParsed}
          isOutgoingPayment={isOutgoingPayment}
          theme={theme}
          darkModeType={darkModeType}
          backgroundOffset={backgroundOffset}
          timeDifference={timeDisplay}
          isFromProfile={false}
          t={t}
          navigate={navigate}
          masterInfoObject={masterInfoObject}
        />
      );
    }

    return (
      <ListRow
        onPress={onPress}
        minHeight={64}
        titleStyle={styles.title}
        titleLines={2}
        subLines={2}
        lead={
          <Disc
            size={40}
            tone={didDeclinePayment ? 'danger' : 'default'}
            icon={
              didDeclinePayment
                ? 'CircleX'
                : isPendingRequest || isUnreceivedClaim
                ? 'Clock'
                : isOutgoingPayment
                ? 'ArrowUp'
                : 'ArrowDown'
            }
          />
        }
        title={title}
        sub={[
          paymentDescription,
          isUnreceivedClaim &&
            t(
              'contacts.internalComponents.contactsTransactions.waitingToArrive',
            ),
          timeText,
        ]
          .filter(Boolean)
          .join(' · ')}
        trailing={
          claim && !claim.received ? null : fiatText ? (
            <ThemeText
              styles={{ ...amountStyle, paddingHorizontal: 5 }}
              content={`${sign}${fiatText}`}
            />
          ) : (
            <FormattedSatText
              frontText={sign}
              styles={amountStyle}
              balance={balanceValue}
              neverHideBalance={true}
              useMillionDenomination
              useCustomLabel={isUSD}
              customLabel={isUSD ? 'USDB' : null}
            />
          )
        }
      />
    );
  },
);

ConfirmedOrSentTransaction.displayName = 'ConfirmedOrSentTransaction';

export default function ContactsTransactionItem(props) {
  const {
    selectedContact,
    transaction,
    currentTime,
    imageData,
    receivedPayment,
    isCheckingPayments,
  } = props;

  const { t } = useTranslation();
  const { fiatStats } = useNodeContext();
  const usdRate = useDisplayUsdRate();
  const { masterInfoObject } = useGlobalContextProvider();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const { tokens } = GetThemeColors();
  const navigate = useNavigation();
  const { globalContactsInformation } = useGlobalContactsInfo();

  const [isPayLoading, setIsPayLoading] = useState(false);
  const isDeclineLoading = useSyncExternalStore(subscribeToDeclines, () =>
    isDeclining(transaction.message?.uuid),
  );

  const timeCalculations = useMemo(() => {
    const timeDifferenceMs = Math.abs(currentTime - transaction.timestamp);

    return {
      timeDifferenceMinutes: timeDifferenceMs / (1000 * 60),
      timeDifferenceHours: timeDifferenceMs / (1000 * 60 * 60),
      timeDifferenceDays: timeDifferenceMs / (1000 * 60 * 60 * 24),
      timeDifferenceYears: timeDifferenceMs / (1000 * 60 * 60 * 24 * 365),
    };
  }, [currentTime, transaction.timestamp]);

  const txParsed = transaction.message;
  const paymentDescription = txParsed?.description || '';
  const requestedFiat = useMemo(
    () => (txParsed?.isRequest ? getRequestedFiat(txParsed) : null),
    [txParsed],
  );

  // Memoized computed values
  const isCompletedTransaction = useMemo(
    () =>
      txParsed?.didSend ||
      !txParsed?.isRequest ||
      (txParsed?.isRequest && txParsed.isRedeemed != null),
    [txParsed?.didSend, txParsed?.isRequest, txParsed?.isRedeemed],
  );

  const isPendingRequest = txParsed?.isRequest && txParsed.isRedeemed === null;

  const claim = useMemo(
    () =>
      isIncomingPaymentClaim(txParsed)
        ? {
            // A request never reads "paid" before the wallet confirms it.
            checking: !!isCheckingPayments && !txParsed.isRequest,
            received: receivedAmount(receivedPayment),
          }
        : undefined,
    [txParsed, isCheckingPayments, receivedPayment],
  );

  // Finished text. Sats show (not masked) when balances are hidden: this is
  // what was sent or requested, not a balance.
  const requestAmount = useMemo(() => {
    const ctx = { masterInfoObject, fiatStats };
    const sats = value =>
      formatSats(value, ctx, { compact: true, reveal: true });
    // A request's sheet says what was requested, paid or not.
    if (claim && !txParsed.isRequest) {
      const { dollars, sats: claimSats } = claim.received || {};
      if (dollars != null) return formatUsd(dollars, ctx);
      if (claimSats == null) return '';
      return sats(claimSats);
    }
    if (requestedFiat) {
      return formatFiat(requestedFiat.amount, requestedFiat.currency, ctx);
    }
    if (txParsed?.paymentDenomination === 'USD') {
      return formatUsd(parseFloat(txParsed?.amountDollars || 0), ctx);
    }
    return sats(txParsed?.amountMsat / 1000);
  }, [
    claim,
    requestedFiat,
    txParsed?.isRequest,
    txParsed?.paymentDenomination,
    txParsed?.amountDollars,
    txParsed?.amountMsat,
    masterInfoObject,
    fiatStats,
  ]);

  const timeDisplay = useMemo(
    () =>
      getTimeDisplay(
        timeCalculations.timeDifferenceMinutes,
        timeCalculations.timeDifferenceHours,
        timeCalculations.timeDifferenceDays,
        timeCalculations.timeDifferenceYears,
      ),
    [timeCalculations],
  );

  const requestSender = useMemo(
    () => ({
      myProfile: globalContactsInformation.myProfile,
      publicKey,
      privateKey: contactsPrivateKey,
    }),
    [globalContactsInformation.myProfile, publicKey, contactsPrivateKey],
  );

  const declineRequest = useCallback(
    async request => {
      try {
        const didUpdateMessage = await declineContactRequest(request, () =>
          sendRequestUpdate({ ...requestSender, request, didPay: false }),
        );
        if (!didUpdateMessage) {
          navigate.navigate('ErrorScreen', {
            errorMessage: t('errormessages.updateContactMessageError'),
          });
        }
      } catch (err) {
        console.error('Update payment status error:', err);
        navigate.navigate('ErrorScreen', {
          errorMessage: t('errormessages.declinePaymentError'),
        });
      }
    },
    [requestSender, navigate, t],
  );

  const acceptPayRequest = useCallback(
    async (transaction, selectedContact) => {
      setIsPayLoading(true);

      // Fiat requests pay that fiat at today's rate. Without a rate nothing is
      // sent: the message's sats are from the day the request was made.
      let sendingAmount = transaction.message.amountMsat / 1000;
      let requestRate = null;
      if (requestedFiat) {
        requestRate = await loadRequestRate(
          requestedFiat.currency,
          usdRate,
          contactsPrivateKey,
          publicKey,
          masterInfoObject,
        );
        if (!requestRate) {
          setIsPayLoading(false);
          navigate.navigate('ErrorScreen', {
            errorMessage: t('contacts.sendAndRequestPage.fiatRateLoadFailed'),
          });
          return;
        }
        // At least 1: with no amount the send page would ask for one.
        sendingAmount = Math.max(
          fiatToSats(requestedFiat.amount, requestRate),
          1,
        );
      }
      const myProfileMessage = t(
        'contacts.internalComponents.contactsTransactions.acceptProfileMessage',
        {
          name: selectedContact.name || selectedContact.uniqueName,
        },
      );
      const payingContactMessage = t(
        'contacts.internalComponents.contactsTransactions.acceptPayingContactMessage',
        {
          name:
            globalContactsInformation.myProfile.name ||
            globalContactsInformation.myProfile.uniqueName,
        },
      );

      const {
        receiveAddress,
        didWork,
        error,
        formattedPayingContactMessage,
        retrivedContact,
      } = await getReceiveAddressAndContactForContactsPayment({
        sendingAmountSat: sendingAmount,
        selectedContact,
        myProfileMessage,
        payingContactMessage,
      });

      if (!didWork) {
        setIsPayLoading(false);
        navigate.navigate('ErrorScreen', {
          errorMessage: error,
          useTranslationString: true,
        });
        return;
      }

      setIsPayLoading(false);

      navigate.navigate('ConfirmPaymentScreen', {
        btcAdress: receiveAddress,
        comingFromAccept: true,
        ...(requestedFiat && {
          paymentDisplayCurrency: requestedFiat.currency,
          paymentDisplayFiatStats: requestRate,
        }),
        enteredPaymentInfo: {
          fromContacts: true,
          payingContactsRequest: true,
          amount: sendingAmount,
          ...(requestedFiat && {
            displayAmount: requestedFiat.amount,
            displayDenomination: 'fiat',
            displayCurrency: requestedFiat.currency,
          }),
          description: myProfileMessage,
          inputCurrency: transaction.message.paymentDenomination || 'BTC',
          endReceiveType: transaction.message.paymentDenomination || 'BTC',
        },
        contactInfo: {
          imageData,
          name: selectedContact.name || selectedContact.uniqueName,
          payingContactMessage: formattedPayingContactMessage, //handles remote tx description
          uniqueName: retrivedContact?.contacts?.myProfile?.uniqueName,
          uuid: retrivedContact?.uuid,
        },
        fromPage: 'contacts',
        payRequestFunc: send => payContactRequest(transaction, send),
        publishMessageFunc: txid => {
          // Saved first: if the post fails, Pay must still be gone.
          // globalContacts retries the post until the contact is told.
          markRequestPaid({ request: transaction, txid, myPubKey: publicKey });
          return sendRequestPaid({
            ...requestSender,
            request: transaction,
            txid,
          });
        },
      });
    },
    [
      navigate,
      requestSender,
      publicKey,
      contactsPrivateKey,
      masterInfoObject,
      requestedFiat,
      usdRate,
      globalContactsInformation,
      imageData,
      t,
    ],
  );

  const handlePress = useCallback(() => {
    if (txParsed?.[PARENT_ACCOUNT_TRANSFER_MARKER]) return;
    if (paymentDescription) {
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'expandedContactMessage',
        sliderHight: 0.4,
        message: paymentDescription,
        selectedContact,
        txParsed,
        amount: requestAmount,
        isWaitingToArrive: !!claim && !claim.checking && !claim.received,
        timestamp: transaction.timestamp,
      });
    }
  }, [
    paymentDescription,
    navigate,
    txParsed,
    selectedContact,
    requestAmount,
    claim,
    transaction.timestamp,
  ]);

  if (!txParsed) return null;

  const contactName = selectedContact.name || selectedContact.uniqueName;

  if (isCompletedTransaction) {
    return (
      <ConfirmedOrSentTransaction
        txParsed={txParsed}
        paymentDescription={paymentDescription}
        timestamp={transaction.timestamp}
        timeDisplay={timeDisplay}
        navigate={navigate}
        masterInfoObject={masterInfoObject}
        isPendingRequest={isPendingRequest}
        contactName={contactName}
        claim={claim}
        fiatText={requestedFiat && !claim ? requestAmount : ''}
        onPress={
          paymentDescription && !txParsed?.[PARENT_ACCOUNT_TRANSFER_MARKER]
            ? handlePress
            : undefined
        }
      />
    );
  }

  // A payment may already be on its way: no Pay, and no Decline either.
  const isPayUnknown = !!transaction.payIntentId;
  const payText = t('constants.pay');
  const declineText = t('constants.decline');

  return (
    <View style={styles.waitingItem}>
      <ListRow
        onPress={paymentDescription ? handlePress : undefined}
        minHeight={40}
        paddingVertical={0}
        titleStyle={styles.title}
        titleLines={2}
        subLines={2}
        lead={<Disc icon="ArrowDown" size={40} />}
        title={t(
          'contacts.internalComponents.contactsTransactions.requestedAmount',
          { name: contactName, amount: requestAmount },
        )}
        sub={[
          paymentDescription,
          isPayUnknown && t('screens.inAccount.confirmTxPage.statusUnknown'),
          timeDisplay,
        ]
          .filter(Boolean)
          .join(' · ')}
      />
      {!isPayUnknown && (
        <AdaptiveButtonRow
          pill
          labels={[declineText, payText]}
          containerStyle={styles.waitingButtons}
        >
          {({ buttonStyle }) => (
            <>
              <CustomButton
                useLoading={isDeclineLoading}
                disabled={isPayLoading}
                loadingColor={tokens.ink}
                actionFunction={() => declineRequest(transaction)}
                buttonStyles={[buttonStyle, { backgroundColor: tokens.ground }]}
                enableElipsis={false}
                textContent={declineText}
                size={'compact'}
                tone={'secondary'}
              />
              <CustomButton
                useLoading={isPayLoading}
                disabled={isDeclineLoading}
                loadingColor={tokens.onAccent}
                actionFunction={() =>
                  acceptPayRequest(transaction, selectedContact)
                }
                buttonStyles={buttonStyle}
                enableElipsis={false}
                textContent={payText}
                size={'compact'}
              />
            </>
          )}
        </AdaptiveButtonRow>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { ...TYPE.body },
  amount: { fontSize: 15, includeFontPadding: false },
  waitingItem: { paddingVertical: 16 },
  waitingButtons: { width: '100%', marginTop: 14 },
});
