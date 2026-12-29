import { sendSparkPayment, batchSendTokens } from './index';
import { publishBulkMessages } from '../messaging/publishMessage';
import { bulkUpdateSparkTransactions } from './transactions';
import getReceiveAddressAndContactForContactsPayment from '../../components/admin/homeComponents/contacts/internalComponents/getReceiveAddressAndKindForPayment';
import customUUID from '../customUUID';
import { USDB_TOKEN_ID } from '../../constants';

const MAX_RECIPIENTS = 10;

/**
 * Send BTC to multiple Spark contacts sequentially.
 * One Spark address send per recipient. Failures are captured individually —
 * one failure does NOT abort the batch. There is no retry or resume: every call
 * is a new split that pays every recipient.
 *
 * @param {string} mnemonic - Active wallet mnemonic
 * @param {Array<{contact: object, amountSats: number}>} recipients
 * @param {string} memo - Description to store with each transaction
 * @param {string} accountId - Sender's identity pubkey for SQLite storage
 * @param {object} [notifyParams] - Optional: { globalContactsInformation, privateKey, masterInfoObject, currentTime }
 * @returns {Promise<{successful: Array, failed: Array, totalPaid: number}>}
 */
export async function bulkSparkPayment(
  mnemonic,
  recipients,
  memo,
  accountId,
  notifyParams,
  paymentCurrency,
  swapFee,
) {
  // ── Validation ────────────────────────────────────────────────────────────
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return {
      successful: [],
      failed: [],
      totalPaid: 0,
      error: 'No recipients provided',
    };
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return {
      successful: [],
      failed: [],
      totalPaid: 0,
      error: `Maximum ${MAX_RECIPIENTS} recipients per split`,
    };
  }

  // The split currency picks the asset sent. Never default an unknown value
  // to either branch, and never send a share priced in the other currency.
  if (paymentCurrency !== 'BTC' && paymentCurrency !== 'USD') {
    return {
      successful: [],
      failed: [],
      totalPaid: 0,
      error: `Unsupported split currency: ${paymentCurrency}`,
    };
  }

  for (let i = 0; i < recipients.length; i++) {
    const { contact, amountSats, amountCents, currency } = recipients[i];
    if (currency !== paymentCurrency) {
      return {
        successful: [],
        failed: [],
        totalPaid: 0,
        error: `recipients[${i}] is priced in ${currency}, split is ${paymentCurrency}`,
      };
    }
    if (!contact?.receiveAddress) {
      return {
        successful: [],
        failed: [],
        totalPaid: 0,
        error: `recipients[${i}] has no Spark address`,
      };
    }

    if (paymentCurrency === 'USD') {
      if (
        typeof amountCents !== 'number' ||
        !Number.isInteger(amountCents) ||
        amountCents <= 0
      ) {
        return {
          successful: [],
          failed: [],
          totalPaid: 0,
          error: `recipients[${i}].amountCents must be a positive integer for USD`,
        };
      }
    }

    if (paymentCurrency === 'BTC') {
      if (
        typeof amountSats !== 'number' ||
        !Number.isInteger(amountSats) ||
        amountSats <= 0 ||
        !Number.isSafeInteger(amountSats)
      ) {
        return {
          successful: [],
          failed: [],
          totalPaid: 0,
          error: `recipients[${i}].amountSats must be a positive safe integer`,
        };
      }
    }
  }

  const failed = [];
  const successful = [];
  let sparkFeesTotal = 0;
  let groupId;
  let transaction;

  if (paymentCurrency === 'BTC') {
    // ── Phase 1: Sequential address sends ─────────────────────────────────────
    for (const {
      contact,
      amountSats,
      contactFull,
      amountCents,
      currency,
    } of recipients) {
      const base = {
        contact,
        amountSats,
        contactFull,
        amountCents: amountCents ?? null,
        currency: currency ?? 'BTC',
      };

      try {
        const res = await sendSparkPayment({
          receiverSparkAddress: contact.receiveAddress,
          amountSats,
          mnemonic,
        });

        if (res.didWork) {
          const transferId = res.response?.id ?? res.payment?.id;
          const feeSats = Number(res.payment?.fees ?? 0);
          sparkFeesTotal += feeSats;
          successful.push({
            ...base,
            transferId,
            feeSats,
            transfer: { id: transferId },
          });
        } else {
          failed.push({
            ...base,
            error: res.error || 'Payment failed',
            outcome: res.outcome,
            intentId: res.intentId,
          });
        }
      } catch (err) {
        console.log(
          'bulkSparkPayment: send failed for',
          contact?.uniqueName,
          err,
        );
        failed.push({ ...base, error: err.message });
      }
    }

    if (successful.length === 0) {
      return {
        successful: [],
        failed,
        totalPaid: 0,
        error: failed[0]?.error,
      };
    }

    // ── Phase 4: Notify contacts ───────────────────────────────────────────────
    if (notifyParams && successful.length > 0) {
      const {
        globalContactsInformation,
        privateKey,
        masterInfoObject,
        currentTime,
      } = notifyParams;

      const pushNotifications = successful.map(
        ({
          contact,
          amountSats,
          transferId,
          transfer,
          contactFull,
          currency,
          amountCents,
        }) => {
          return {
            toPubKey: contact.uuid,
            fromPubKey: globalContactsInformation.myProfile.uuid,
            data: {
              uuid: transferId,
              amountMsat: amountSats * 1000,
              description: memo || '',
              isRequest: false,
              didSend: true,
              wasSeen: null,
              paymentDenomination: currency === 'USD' ? 'USD' : 'BTC',
              amountDollars:
                currency === 'USD' && amountCents != null
                  ? (amountCents / 100).toFixed(2)
                  : null,
              txid: transferId,
            },
            globalContactsInformation,
            selectedContact: contact,
            isLNURLPayment: false,
            privateKey,
            retrivedContact: contactFull,
            currentTime,
            masterInfoObject,
          };
        },
      );

      await publishBulkMessages(
        pushNotifications,
        privateKey,
        globalContactsInformation,
      );
    }

    // ── Phase 5: Persist to SQLite ─────────────────────────────────────────────
    groupId = customUUID();
    if (accountId) {
      const allBTCRecipients = [
        ...successful.map(s => ({
          contactUUID: s.contact.uuid,
          amountSats: s.amountSats,
          transferId: s.transferId,
          status: 'success',
        })),
        ...failed.map(f => ({
          contactUUID: f.contact.uuid,
          amountSats: f.amountSats ?? 0,
          status: 'failed',
          error: f.error,
        })),
      ];

      const btcGroupRecord = {
        id: groupId,
        paymentStatus: 'completed',
        paymentType: 'spark',
        accountId,
        details: {
          isBulkPayment: true,
          direction: 'OUTGOING',
          amount: successful.reduce((sum, s) => sum + s.amountSats, 0),
          fee: swapFee + sparkFeesTotal,
          totalFee: swapFee + sparkFeesTotal,
          time: Date.now(),
          description: memo || '',
          isLRC20Payment: false,
          LRC20Token: '',
          bulkPaymentGroup: allBTCRecipients,
          sparkTransferIds: successful.map(s => s.transferId),
        },
      };
      transaction = btcGroupRecord;
      await bulkUpdateSparkTransactions(
        [btcGroupRecord],
        'paymentWrapperTx',
        0,
      ).catch(err =>
        console.log('bulkSparkPayment: failed to store BTC group record', err),
      );
    }
  } else {
    // ── Phase 1: Generate all invoices sequentially ───────────────────────────
    // Each entry: { contact, amountSats, invoice } — or gets pushed to failed
    const invoiceBatch = []; // [{ contact, amountSats, invoice }]

    for (const {
      contact,
      amountSats,
      contactFull,
      amountCents,
      currency,
    } of recipients) {
      invoiceBatch.push({
        contact,
        amountSats,
        invoice: contact.receiveAddress,
        contactFull,
        amountCents,
        currency: currency ?? 'BTC',
      });
    }

    // Nothing to fulfill if every invoice failed to generate
    if (invoiceBatch.length === 0) {
      return { successful: [], failed, totalPaid: 0 };
    }

    // ── Phase 2: ONE token batch (never retried) ──────────────────────────────
    let fulfillResult;
    try {
      const invoices = invoiceBatch.map(({ invoice, amountCents }) => ({
        tokenIdentifier: USDB_TOKEN_ID,
        receiverSparkAddress: invoice,
        tokenAmount: BigInt(amountCents) * 10_000n, //not 1_000_000 since value is in cents an 100c = $1
      }));
      fulfillResult = await batchSendTokens({ mnemonic, invoices });
    } catch (err) {
      console.log('bulkSparkPayment: batchSendTokens threw', err);
      // Thrown after the call started: outcome unknown.
      for (const entry of invoiceBatch) {
        failed.push({
          contact: entry.contact,
          amountSats: entry.amountSats,
          error: err.message,
          outcome: 'unknown',
        });
      }
      return { successful: [], failed, totalPaid: 0 };
    }

    if (!fulfillResult?.didWork) {
      return {
        successful: [],
        failed: invoiceBatch.map(e => ({
          ...e,
          error: fulfillResult?.error,
          outcome: fulfillResult?.outcome,
          intentId: fulfillResult?.intentId,
        })),
        totalPaid: 0,
        error: fulfillResult?.error,
      };
    }

    const txHash = fulfillResult.invoice;
    if (!txHash) {
      console.log(
        'bulkSparkPayment: no txHash in batchSendTokens response',
        fulfillResult,
      );
      return { successful: [], failed, totalPaid: 0 };
    }
    groupId = txHash;

    for (const {
      contact,
      amountSats,
      contactFull,
      amountCents,
      currency,
    } of invoiceBatch) {
      successful.push({
        contact,
        amountSats,
        amountCents: amountCents ?? null,
        currency: currency ?? 'BTC',
        contactFull,
        txHash,
      });
    }

    console.log(fulfillResult, 'fufil resullt', invoiceBatch, successful);
    // ── Phase 4: Notify contacts ───────────────────────────────────────────────
    if (notifyParams) {
      const {
        globalContactsInformation,
        privateKey,
        masterInfoObject,
        currentTime,
      } = notifyParams;

      const pushNotifications = successful.map(
        ({
          contact,
          amountSats,
          amountCents,
          currency,
          txHash: entryTxHash,
          contactFull,
        }) => {
          return {
            toPubKey: contact.uuid,
            fromPubKey: globalContactsInformation.myProfile.uuid,
            data: {
              uuid: customUUID(),
              amountMsat: Math.round((amountSats ?? 0) * 1000),
              description: memo || '',
              isRequest: false,
              didSend: true,
              wasSeen: null,
              paymentDenomination: currency === 'USD' ? 'USD' : 'BTC',
              amountDollars:
                amountCents != null ? (amountCents / 100).toFixed(2) : null,
              txid: entryTxHash,
            },
            globalContactsInformation,
            selectedContact: contact,
            isLNURLPayment: false,
            privateKey,
            retrivedContact: contactFull,
            currentTime,
            masterInfoObject,
          };
        },
      );

      await publishBulkMessages(
        pushNotifications,
        privateKey,
        globalContactsInformation,
      );
    }

    // ── Phase 5: Persist to SQLite ─────────────────────────────────────────────
    if (accountId) {
      const allUSDRecipients = [
        ...successful.map(s => ({
          contactUUID: s.contact.uuid,
          amountCents: s.amountCents,
          status: 'success',
        })),
        ...failed.map(f => ({
          contactUUID: f.contact.uuid,
          amountCents: f.amountCents ?? 0,
          status: 'failed',
          error: f.error,
        })),
      ];

      const usdGroupRecord = {
        id: groupId, // groupId === txHash; must match getLRC20Transactions sparkID
        paymentStatus: 'completed',
        paymentType: 'spark',
        accountId,
        details: {
          isBulkPayment: true,
          direction: 'OUTGOING',
          // micros: 1 cent = 10_000 base units (USDB has 6 decimals)
          amount:
            successful.reduce((sum, s) => sum + (s.amountCents ?? 0), 0) *
            10_000,
          fee: swapFee,
          totalFee: swapFee,
          time: Date.now(),
          description: memo || '',
          isLRC20Payment: true,
          LRC20Token: USDB_TOKEN_ID,
          bulkPaymentGroup: allUSDRecipients,
        },
      };
      transaction = usdGroupRecord;
      await bulkUpdateSparkTransactions(
        [usdGroupRecord],
        'paymentWrapperTx',
        0,
      ).catch(err =>
        console.log('bulkSparkPayment: failed to store USD group record', err),
      );
    }
  }

  const totalPaid =
    paymentCurrency === 'BTC'
      ? successful.reduce((sum, s) => sum + s.amountSats, 0)
      : successful.reduce((sum, s) => sum + (s.amountCents ?? 0), 0);

  return { successful, failed, totalPaid, transaction };
}

/**
 * Send payment requests to multiple contacts sequentially.
 * No wallet ops — pure Firestore/notification calls per contact.
 *
 * @param {Array<{contact: object, amountSats: number}>} recipients
 * @param {string} memo
 * @param {{ globalContactsInformation: object, privateKey: string, masterInfoObject: object, currentTime: number }} senderInfo
 * @returns {Promise<{successful: Array, failed: Array}>}
 */
export async function bulkPaymentRequest(recipients, memo, senderInfo) {
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return { successful: [], failed: [] };
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return {
      successful: [],
      failed: recipients.map(r => ({
        contact: r.contact,
        amountSats: r.amountSats,
        error: `Maximum ${MAX_RECIPIENTS} recipients per split`,
      })),
    };
  }

  const {
    globalContactsInformation,
    privateKey,
    masterInfoObject,
    currentTime,
  } = senderInfo;
  const payloads = [];
  const failed = [];

  for (const {
    contact,
    amountSats,
    amountCents,
    currency,
    requestedFiat,
  } of recipients) {
    if (!contact?.uuid) {
      failed.push({ contact, amountSats, error: 'Contact has no UUID' });
      continue;
    }

    try {
      const { retrivedContact } =
        await getReceiveAddressAndContactForContactsPayment({
          selectedContact: contact,
          onlyGetContact: true,
        });

      payloads.push({
        toPubKey: contact.uuid,
        fromPubKey: globalContactsInformation.myProfile.uuid,
        data: {
          uuid: customUUID(),
          amountMsat: amountSats * 1000,
          description: memo || '',
          isRequest: true,
          didSend: null,
          wasSeen: null,
          isRedeemed: null,
          paymentDenomination: currency === 'USD' ? 'USD' : 'BTC',
          amountDollars:
            currency === 'USD' && amountCents != null
              ? (amountCents / 100).toFixed(2)
              : null,
          ...(requestedFiat && { requestedFiat }),
        },
        globalContactsInformation,
        selectedContact: contact,
        isLNURLPayment: false,
        privateKey,
        retrivedContact,
        currentTime,
        masterInfoObject,
      });
    } catch (err) {
      console.log(
        'bulkPaymentRequest: contact lookup failed for',
        contact?.uniqueName,
        err,
      );
      failed.push({ contact, amountSats, error: err.message });
    }
  }

  if (payloads.length === 0) {
    return { successful: [], failed };
  }

  const success = await publishBulkMessages(
    payloads,
    privateKey,
    globalContactsInformation,
  );

  if (!success) {
    return {
      successful: [],
      failed: [
        ...failed,
        ...payloads.map(p => ({
          contact: p.selectedContact,
          amountSats: p.data.amountMsat / 1000,
          error: 'Atomic message write failed',
        })),
      ],
    };
  }

  const successful = payloads.map(p => ({
    contact: p.selectedContact,
    amountSats:
      p.data.paymentDenomination === 'BTC' ? p.data.amountMsat / 1000 : null,
    amountCents:
      p.data.amountDollars != null
        ? Math.round(parseFloat(p.data.amountDollars) * 100)
        : null,
    currency: p.data.paymentDenomination,
  }));

  return { successful, failed };
}
