import {
  getNWCData,
  getSupportedMethods,
  getSupportedNotifications,
  isWithinNWCBalanceTimeFrame,
} from '.';
import i18next from 'i18next';
import { publishToSingleRelay } from './publishResponse';
import { nwcEventLedger, NWC_READ_METHODS } from './eventLedger';
import bolt11 from '../decodeBolt11';
import { msatToPaidSats } from '../msatToPaidSats';
import { pushInstantNotification } from '../notifications';
import NWCInvoiceManager from './cachedNWCTxs';
import { NOSTR_RELAY_URL } from '../../constants';
import { finalizeEvent, verifyEvent, nip44 } from 'nostr-tools';
import sha256Hash from '../hash';
import {
  decryptMessage,
  encriptMessage,
} from '../messaging/encodingAndDecodingMessages';
import { getLocalStorageItem } from '../localStorage';
import { writeNativeNWCConfig } from './sharedStorage';

let walletInitializationPromise = null;
let viewerInitializationPromise = null;
let walletModule = null;

// Serializes concurrent background invocations so budget accounting and the
// storage read-modify-write cannot interleave across simultaneous pushes.
// ponytail: single global lock; fine for low-frequency NWC pushes. Move to a
// per-account lock only if throughput ever matters.
let processingLock = Promise.resolve();

const RELAY_URL = NOSTR_RELAY_URL;
const MAX_EVENT_AGE_SECONDS = 300;
// A handed-off pay_invoice runs only when the user opens the app, by which
// point the client has likely timed out and may have retried elsewhere. Past
// this age (and without a client-set expiration) it is answered, not paid.
const MAX_HANDOFF_PAYMENT_AGE_SECONDS = 60;
// Status checks (1s apart) after a pay_invoice send before giving up on
// learning its outcome. NIP-47 has no "pending" result, so wait it out.
const PAYMENT_STATUS_POLLS = 10;
const DEFAULT_INVOICE_EXPIRY_SECONDS = 60 * 60 * 12;
// Bounds per-push work from authorized clients: NIP-47 clients page with small
// limits, so these caps never reject legitimate traffic.
const MAX_EVENTS_PER_BATCH = 25;
const MAX_TRANSACTION_LIMIT = 100;
const MAX_TRANSACTION_OFFSET = 10000;

const ERROR_CODES = {
  INTERNAL: 'INTERNAL',
  RESTRICTED: 'RESTRICTED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  NOT_FOUND: 'NOT_FOUND',
  OTHER: 'OTHER',
};

// User-facing push fired only after an event was successfully handled and its
// response published, describing what was actually done. Values are i18next
// keys under pushNotifications.nwc.* so the push shows in the user's language.
const EVENT_SUCCESS_NOTIFICATIONS = {
  get_info: 'pushNotifications.nwc.get_info',
  get_balance: 'pushNotifications.nwc.get_balance',
  list_transactions: 'pushNotifications.nwc.list_transactions',
  make_invoice: 'pushNotifications.nwc.make_invoice',
  lookup_invoice: 'pushNotifications.nwc.lookup_invoice',
  pay_invoice: 'pushNotifications.nwc.pay_invoice',
};

const createErrorResponse = (method, code, message) => ({
  result_type: method,
  error: { code, message },
});

// Publishes an NWC notification (NWC-02) to the client. The tester and other
// legacy clients listen for kind 23196 with legacy encryption, while NIP-44
// capable clients listen for kind 23197.
const publishNWCNotification = async ({
  clientPubKey,
  accountPrivateKey,
  notificationPayload,
}) => {
  const now = Math.floor(Date.now() / 1000);
  const serializedContent = JSON.stringify(notificationPayload);
  const events = [];

  const legacyContent = encriptMessage(
    accountPrivateKey,
    clientPubKey,
    serializedContent,
  );
  if (legacyContent) {
    events.push(
      finalizeEvent(
        {
          kind: 23196,
          created_at: now,
          tags: [['p', clientPubKey]],
          content: legacyContent,
        },
        Buffer.from(accountPrivateKey, 'hex'),
      ),
    );
  }

  try {
    const nip44Content = nip44.encrypt(
      serializedContent,
      nip44.getConversationKey(
        Buffer.from(accountPrivateKey, 'hex'),
        clientPubKey,
      ),
    );
    events.push(
      finalizeEvent(
        {
          kind: 23197,
          created_at: now,
          tags: [['p', clientPubKey]],
          content: nip44Content,
        },
        Buffer.from(accountPrivateKey, 'hex'),
      ),
    );
  } catch (err) {
    console.error('Error encrypting NIP-44 notification', err);
  }

  if (events.length > 0) {
    await publishToSingleRelay(events, RELAY_URL);
  }
};

// The Spark SDK is heavy; it is only required on demand by methods that need a
// live wallet (make_invoice, pay_invoice, pending lookup). get_info and cached
// lookups never load it, and get_balance / list_transactions only need the
// watch-only (readonly) viewer.
const getWalletModule = () => {
  if (!walletModule) {
    walletModule = require('./wallet');
  }
  return walletModule;
};

const getSparkModule = () => require('../spark');

const ensureWalletConnection = async () => {
  const wallet = getWalletModule();

  if (wallet.nwcWallet) {
    return { isConnected: true };
  }

  if (walletInitializationPromise) {
    console.log('Wallet initialization already in progress, waiting...');
    return await walletInitializationPromise;
  }

  walletInitializationPromise = wallet.initializeNWCWallet();

  try {
    const result = await walletInitializationPromise;
    // Clear the promise on successful completion
    walletInitializationPromise = null;
    return result;
  } catch (error) {
    // Clear the promise on error so retry is possible
    walletInitializationPromise = null;
    throw error;
  }
};

// Same as ensureWalletConnection, but for the watch-only (readonly) viewer used
// by get_balance and list_transactions.
const ensureWalletViewerConnection = async () => {
  const wallet = getWalletModule();

  if (viewerInitializationPromise) {
    console.log('Wallet viewer initialization already in progress, waiting...');
    return await viewerInitializationPromise;
  }

  viewerInitializationPromise = wallet.initializeNWCWalletViewer();

  try {
    const result = await viewerInitializationPromise;
    // Clear the promise on successful completion
    viewerInitializationPromise = null;
    return result;
  } catch (error) {
    // Clear the promise on error so retry is possible
    viewerInitializationPromise = null;
    throw error;
  }
};

const handleGetInfo = selectedNWCAccount => ({
  result_type: 'get_info',
  result: {
    alias: 'N/A',
    color: 'N/A',
    pubkey: 'N/A',
    network: 'mainnet',
    block_height: 1,
    block_hash: 'N/A',
    methods: getSupportedMethods(selectedNWCAccount.permissions),
    notifications: getSupportedNotifications(selectedNWCAccount.permissions),
  },
});

const handleGetTransactions = async requestParams => {
  const connectResponse = await ensureWalletConnection();
  if (!connectResponse.isConnected) {
    return createErrorResponse(
      'list_transactions',
      ERROR_CODES.INTERNAL,
      'Unable to connect to wallet',
    );
  }

  // Clamp pagination to bound work: an uncapped offset would make the loop
  // below page through the whole transfer history (holding the processing
  // lock), and an uncapped limit could overflow chunkSize to unsafe integers.
  // Numeric strings are accepted because clients send them; the old code
  // string-concatenated those into the offset and returned the wrong rows.
  const { from, until, type } = requestParams;
  let limit = Math.floor(Number(requestParams.limit));
  let offset = Math.floor(Number(requestParams.offset));
  if (!Number.isFinite(limit) || limit <= 0) limit = 20;
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  limit = Math.min(limit, MAX_TRANSACTION_LIMIT);
  // Past the ceiling the page is reported as exhausted rather than clamped:
  // clamping would hand a client paging to the end the same rows forever.
  if (offset > MAX_TRANSACTION_OFFSET) {
    return {
      result_type: 'list_transactions',
      result: {
        transactions: [],
      },
    };
  }
  const chunkSize = limit * 2;

  let allTransactions = [];
  let currentOffset = 0;
  let hasMore = true;

  const wallet = getWalletModule();
  const spark = getSparkModule();

  while (hasMore) {
    const chunk = await wallet.getNWCSparkTransactions(
      chunkSize,
      currentOffset,
    );

    if (!chunk || chunk.transfers.length === 0) {
      hasMore = false;
      break;
    }

    allTransactions = allTransactions.concat(chunk.transfers);
    currentOffset += chunkSize;

    // Stop fetching if we have enough for this request (with buffer for filtering)
    if (allTransactions.length >= offset + limit) {
      break;
    }

    // Stop if we got less than requested (end of data)
    if (chunk.transfers.length < chunkSize) {
      hasMore = false;
    }
  }

  const filteredTransactions = allTransactions.filter(tx => {
    // Drop internal spark transfers (not lightning invoices)
    const txType = spark.sparkPaymentType(tx);
    if (txType === 'spark') return false;

    // Filter by timestamp range if provided
    if (from || until) {
      const txTime = tx.createdTime
        ? new Date(tx.createdTime).getTime() / 1000
        : null;
      if (!txTime) return false;

      if (from && txTime < from) return false;
      if (until && txTime > until) return false;
    }

    // Filter by transaction type if specified
    if (type) {
      const isIncoming = tx.transferDirection === 'INCOMING';
      const isOutgoing = tx.transferDirection === 'OUTGOING';

      if (type === 'incoming' && !isIncoming) return false;
      if (type === 'outgoing' && !isOutgoing) return false;
    }

    return true;
  });

  const paginatedTransactions = filteredTransactions.slice(
    offset,
    offset + limit,
  );

  const {
    transformTxToPaymentObject,
  } = require('../spark/transformTxToPayment');

  const formatted = await Promise.all(
    paginatedTransactions.map(async tx => {
      const transformedObjct = await transformTxToPaymentObject(
        tx,
        undefined,
        undefined,
        false,
        [],
        undefined,
        1,
      );

      const { address, preimage, fee, description } = transformedObjct.details;
      const state =
        transformedObjct.paymentStatus === 'completed'
          ? 'settled'
          : transformedObjct.paymentStatus === 'failed'
          ? 'failed'
          : 'pending';

      let paymentHash = null;
      try {
        paymentHash =
          bolt11
            .decode(address)
            .tags.find(tag => tag.tagName === 'payment_hash')?.data || null;
      } catch (err) {}
      if (!paymentHash && preimage) {
        paymentHash = sha256Hash(Buffer.from(preimage, 'hex')) || null;
      }

      return {
        type: tx.transferDirection?.toLowerCase(),
        state,
        invoice: address,
        description,
        description_hash: null,
        preimage,
        payment_hash: paymentHash,
        amount: tx.totalValue * 1000,
        fees_paid: Math.round(fee * 1000),
        created_at: tx.createdTime
          ? Math.floor(new Date(tx.createdTime).getTime() / 1000)
          : null,
        settled_at:
          state === 'settled' && tx.updatedTime
            ? Math.floor(new Date(tx.updatedTime).getTime() / 1000)
            : null,
        metadata: {},
      };
    }),
  );

  return {
    result_type: 'list_transactions',
    result: {
      transactions: formatted,
    },
  };
};

const handleMakeInvoice = async (requestParams, selectedNWCAccount) => {
  const connectResponse = await ensureWalletConnection();
  if (!connectResponse.isConnected) {
    return createErrorResponse(
      'make_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to connect to wallet',
    );
  }

  const amountMsat = requestParams.amount;
  if (!Number.isInteger(amountMsat) || amountMsat <= 0) {
    return createErrorResponse(
      'make_invoice',
      ERROR_CODES.INTERNAL,
      'Invalid amount',
    );
  }

  const amountSats = (amountMsat - (amountMsat % 1000)) / 1000;
  const expirySeconds =
    Number.isInteger(requestParams.expiry) && requestParams.expiry > 0
      ? requestParams.expiry
      : DEFAULT_INVOICE_EXPIRY_SECONDS;

  const wallet = getWalletModule();
  const receive = await wallet.receiveNWCSparkLightningPayment({
    amountSats,
    memo: requestParams.description,
    expirySeconds,
  });

  if (!receive.didWork || !receive.response) {
    return createErrorResponse(
      'make_invoice',
      ERROR_CODES.INTERNAL,
      receive.error || 'Unable to create invoice',
    );
  }

  const response = receive.response;
  const encodedInvoice = response.invoice?.encodedInvoice;
  if (!encodedInvoice) {
    return createErrorResponse(
      'make_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to create invoice',
    );
  }

  try {
    await NWCInvoiceManager.storeCreatedInvoice({
      payment_hash: response.invoice.paymentHash,
      invoice: encodedInvoice,
      amount: amountSats,
      description: requestParams.description || null,
      created_at: response.invoice.createdAt,
      expires_at: response.invoice.expiresAt,
      sparkID: response.id,
      type: 'INCOMING',
      fee: 0,
      preimage: '',
    });
  } catch (err) {
    console.error('Failed to store created invoice', err);
  }

  return {
    result_type: 'make_invoice',
    result: toNip47Transaction({
      type: 'INCOMING',
      status: 'pending',
      invoice: encodedInvoice,
      description: requestParams.description,
      payment_hash: response.invoice.paymentHash,
      amount: amountSats,
      created_at: new Date(response.invoice.createdAt).getTime(),
      expires_at: new Date(response.invoice.expiresAt).getTime(),
    }),
  };
};

// The invoice cache stores an internal shape (uppercase `type`, sat amounts,
// millisecond timestamps, `status`). NIP-47 clients such as Alby Go do no
// normalization — they cast the response straight to their transaction type —
// so convert here: `state` ("settled" | "pending" | "failed"), lowercase
// `type`, msat amounts and second-based timestamps.
const toNip47Transaction = invoice => ({
  type: invoice.type?.toLowerCase(),
  state: invoice.status === 'completed' ? 'settled' : invoice.status,
  invoice: invoice.invoice,
  description: invoice.description || null,
  description_hash: null,
  preimage: invoice.preimage || '',
  payment_hash: invoice.payment_hash,
  amount: (invoice.amount || 0) * 1000,
  fees_paid: (invoice.fees_paid || 0) * 1000,
  created_at: invoice.created_at ? Math.floor(invoice.created_at / 1000) : null,
  expires_at: invoice.expires_at ? Math.floor(invoice.expires_at / 1000) : null,
  settled_at: invoice.settled_at ? Math.floor(invoice.settled_at / 1000) : null,
  metadata: {},
});

// Invoices created or paid by the native handler, and every OUTGOING marker,
// carry no Spark request id; resolve a pending one from the wallet's recent
// transfers and persist the outcome. Expects a connected wallet.
const resolvePendingFromTransfers = async record => {
  const transfers =
    (await getWalletModule().getNWCSparkTransactions(50, 0, { fresh: true }))
      ?.transfers || [];
  const match = transfers.find(tx => {
    const request = tx.userRequest;
    const encoded =
      request?.typename === 'LightningSendRequest'
        ? request.encodedInvoice
        : request?.invoice?.encodedInvoice;
    return encoded === record.invoice;
  });
  const status = match
    ? getSparkModule().getSparkPaymentStatus(match.status)
    : 'pending';
  if (status === 'pending') return record;
  const preimage = match.userRequest?.paymentPreimage || '';
  await NWCInvoiceManager.markInvoiceAsNotPending(
    record.payment_hash,
    status,
    preimage,
  );
  return { ...record, status, preimage, settled_at: Date.now() };
};

const handleLookupInvoice = async (requestParams, selectedNWCAccount) => {
  let foundInvoice = null;
  try {
    foundInvoice = await NWCInvoiceManager.handleLookupInvoice(requestParams);
  } catch (err) {
    console.log('Error handling lookup', err);
    return createErrorResponse(
      'lookup_invoice',
      ERROR_CODES.INTERNAL,
      err.message,
    );
  }

  if (foundInvoice) {
    const { sparkID, ...invoiceWithoutSparkID } = foundInvoice;
    if (invoiceWithoutSparkID.status !== 'pending') {
      return {
        result_type: 'lookup_invoice',
        result: toNip47Transaction(invoiceWithoutSparkID),
      };
    }

    const connectResponse = await ensureWalletConnection();
    if (!connectResponse.isConnected) {
      return createErrorResponse(
        'lookup_invoice',
        ERROR_CODES.INTERNAL,
        'Unable to connect to wallet',
      );
    }

    const wallet = getWalletModule();
    const spark = getSparkModule();

    if (!sparkID) {
      return {
        result_type: 'lookup_invoice',
        result: toNip47Transaction(
          await resolvePendingFromTransfers(invoiceWithoutSparkID),
        ),
      };
    }

    let sparkPaymentResponse;
    if (invoiceWithoutSparkID.type === 'INCOMING') {
      sparkPaymentResponse = await wallet.getNWCLightningReceiveRequest(
        sparkID,
        invoiceWithoutSparkID.created_at,
        invoiceWithoutSparkID.payment_hash,
      );
    } else {
      sparkPaymentResponse = await wallet.NWCSparkLightningPaymentStatus(
        sparkID,
        invoiceWithoutSparkID.payment_hash,
      );
    }

    if (!sparkPaymentResponse.didWork)
      return createErrorResponse(
        'lookup_invoice',
        ERROR_CODES.INTERNAL,
        'Unable to lookup invoice.',
      );
    const data = sparkPaymentResponse.paymentResponse;
    const status = spark.getSparkPaymentStatus(data.status);
    const trueStatus = status === 'completed' ? 'settled' : status;

    if (trueStatus !== 'pending') {
      await NWCInvoiceManager.markInvoiceAsNotPending(
        invoiceWithoutSparkID.payment_hash,
        trueStatus,
        data.paymentPreimage,
      );
      return {
        result_type: 'lookup_invoice',
        result: toNip47Transaction({
          ...invoiceWithoutSparkID,
          status: trueStatus,
          preimage: data.paymentPreimage || '',
          settled_at: Date.now(),
        }),
      };
    }
    return {
      result_type: 'lookup_invoice',
      result: toNip47Transaction(invoiceWithoutSparkID),
    };
  }

  return createErrorResponse(
    'lookup_invoice',
    ERROR_CODES.NOT_FOUND,
    'Invoice not found',
  );
};

// Payments that ended without a clear outcome keep their budget reserved and
// their invoice blocked. Clients rarely retry the same invoice (a zap always
// asks for a new one), so without this the budget would leak away until every
// payment is refused. The operators are the authority on what really happened.
const UNSENT_AFTER_MS = 10 * 60 * 1000;
const settleOpenPayments = async holds => {
  for (const { payment_hash, invoice, created_at } of holds) {
    try {
      const { outcome, preimage } = await getWalletModule().getNWCSendOutcome(
        invoice,
      );
      if (outcome === 'pending') continue;
      // Not started, as far as the operators know: believed only once no send
      // could still be on its way to them.
      if (outcome === 'none' && Date.now() - created_at < UNSENT_AFTER_MS) {
        continue;
      }
      const paid = outcome === 'completed';
      await NWCInvoiceManager.markInvoiceAsNotPending(
        payment_hash,
        paid ? 'completed' : 'failed',
        preimage || '',
      );
      await nwcEventLedger.settleBudget(payment_hash, paid ? null : 0);
    } catch (err) {
      console.error('Unable to settle an open NWC payment', err);
      return; // the operators are unreachable; the next payment tries again
    }
  }
};

const handlePayInvoice = async (
  requestParams,
  selectedNWCAccount,
  clientPubKey,
  { stale = false } = {},
) => {
  const decoded = bolt11.decode(requestParams.invoice);
  const amountMsat = Number(decoded.millisatoshis);

  if (!Number.isInteger(amountMsat) || amountMsat <= 0) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Invalid invoice amount',
    );
  }

  // Idempotency: never pay the same invoice twice. A prior attempt — including
  // a stale-processing reclaim of the same event — leaves a durable OUTGOING
  // record keyed by payment_hash. If one exists, short-circuit instead of
  // re-sending (defense in depth on top of Lightning's payment_hash uniqueness).
  const paymentHash = (decoded.tags || []).find(
    tag => tag.tagName === 'payment_hash',
  )?.data;
  // Every valid BOLT11 has one; without it the payment can't be claimed below.
  if (!paymentHash) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Invalid invoice',
    );
  }
  let existing = null;
  try {
    existing = await NWCInvoiceManager.handleLookupInvoice({
      payment_hash: paymentHash,
    });
  } catch (err) {
    // Fail closed: without the lookup we can't rule out an earlier send of
    // this invoice. The client may retry once storage is readable.
    console.error('Idempotency lookup failed', err);
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to verify payment state',
    );
  }
  if (existing?.type === 'OUTGOING' && existing.status === 'pending') {
    // An earlier attempt (possibly a native run that was killed mid-send) may
    // have finished since. Ask the wallet before answering.
    const connectResponse = await ensureWalletConnection();
    if (connectResponse.isConnected) {
      try {
        existing = await resolvePendingFromTransfers(existing);
        if (existing.status !== 'pending') {
          await nwcEventLedger.settleBudget(
            paymentHash,
            existing.status === 'completed' ? null : 0,
          );
        } else {
          const holds = await nwcEventLedger.getOpenHolds(Date.now());
          const hold = holds.find(h => h.payment_hash === paymentHash);
          if (hold) {
            await settleOpenPayments([hold]);
            existing = await NWCInvoiceManager.handleLookupInvoice({
              payment_hash: paymentHash,
            });
          }
        }
      } catch (err) {
        console.error('Pending payment lookup failed', err);
      }
    }
  }
  if (
    existing &&
    existing.type === 'OUTGOING' &&
    existing.status !== 'failed'
  ) {
    // 'completed' → return the known preimage; 'pending' → an earlier send is
    // still in flight, so refuse rather than risk a second send. A 'failed'
    // record falls through and is allowed to retry.
    if (existing.status === 'completed') {
      return {
        result_type: 'pay_invoice',
        result: { preimage: existing.preimage || '' },
      };
    }
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Payment already in progress',
    );
  }

  // A handed-off request past the cap that was never sent (or failed): the
  // client has given up on it, so never pay it late.
  if (stale) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.OTHER,
      'Request expired',
    );
  }

  const renewalSettings = selectedNWCAccount.budgetRenewalSettings || {};
  const now = Date.now();
  // What actually leaves the wallet: the budget and records use this, while NIP-47
  // replies keep the invoice's own msat amount.
  const amountSats = msatToPaidSats(amountMsat);

  const connectResponse = await ensureWalletConnection();
  if (!connectResponse.isConnected) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to connect to wallet',
    );
  }

  const wallet = getWalletModule();

  // The routing fee is charged to the same budget as the amount, so estimate it
  // before reserving. Native handlers reserve amount + estimated fee; without
  // this a payment at the cap would settle above it by the fee.
  const feeEstimate = await wallet.getNWCSparkLightningPaymentFeeEstimate(
    requestParams.invoice,
    amountSats,
  );
  if (!feeEstimate.didWork || !Number.isFinite(feeEstimate.response)) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to estimate payment fee',
    );
  }
  const reservedMsat = (amountSats + feeEstimate.response) * 1000;

  const budgetLimitMsat =
    renewalSettings.amount === 'Unlimited'
      ? null
      : (renewalSettings.amount || 0) * 1000;

  // Reserve BEFORE sending, in the ledger the native handlers (Android :nwc
  // process, iOS extension) also pay from. Check and increment are one SQL
  // statement, so a concurrent payer can never pass on a stale total, and a
  // crash mid-payment cannot under-count the budget.
  let windowStart;
  const reserve = () =>
    nwcEventLedger.reserveSpend({
      accountPubkey: selectedNWCAccount.publicKey,
      amountMsat: reservedMsat,
      limitMsat: budgetLimitMsat,
      fallbackSentMsat: (selectedNWCAccount.totalSent || 0) * 1000,
      fallbackWindowStart: selectedNWCAccount.lastRotated ?? now,
      now,
      isWindowCurrent: start =>
        isWithinNWCBalanceTimeFrame(renewalSettings.option, start),
    });
  try {
    windowStart = await reserve();
    if (windowStart === null) {
      // Over the limit: first give back what unfinished payments still hold.
      const holds = await nwcEventLedger.getOpenHolds(now);
      if (holds.length) {
        await settleOpenPayments(holds);
        windowStart = await reserve();
      }
    }
  } catch (err) {
    console.error('Error reserving spend', err);
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to reserve budget',
    );
  }
  if (windowStart === null) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.QUOTA_EXCEEDED,
      'The wallet has exceeded its spending quota.',
    );
  }

  // Mirrors the ledger (the source of truth) into the stored accounts for
  // display. getNWCData re-reads storage: writing back the accounts read when
  // this request started would undo a connection deleted or edited since.
  const syncDisplayedSpend = async () => {
    try {
      await getNWCData();
    } catch (err) {
      console.error('Failed to store spend state', err);
    }
  };

  // Settles this payment's reservation only, so it never erases spend a
  // concurrent payer added in the meantime.
  const settleBudget = async actualMsat => {
    try {
      await nwcEventLedger.settleBudget(paymentHash, actualMsat);
    } catch (err) {
      console.error('Failed to adjust spend state', err);
    }
    await syncDisplayedSpend();
  };

  // The lookup above only filters. The native handlers pay from their own
  // processes, so a marker can appear after it; only the attempt that takes the
  // payment_hash here may send.
  let claimed;
  try {
    claimed = await NWCInvoiceManager.claimOutgoingPayment({
      payment_hash: paymentHash,
      invoice: requestParams.invoice,
      amount: amountSats,
    });
  } catch (err) {
    console.error('Failed to claim outgoing payment', err);
  }
  if (!claimed) {
    try {
      await nwcEventLedger.adjustSpend(
        selectedNWCAccount.publicKey,
        windowStart,
        -reservedMsat,
      );
    } catch (err) {
      console.error('Failed to adjust spend state', err);
    }
    await syncDisplayedSpend();
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      claimed === false
        ? 'Payment already in progress'
        : 'Unable to send payment',
    );
  }
  try {
    await nwcEventLedger.holdBudget({
      paymentHash,
      invoice: requestParams.invoice,
      accountPubkey: selectedNWCAccount.publicKey,
      windowStart,
      heldMsat: reservedMsat,
      now,
    });
  } catch (err) {
    // The payment is still safe; its budget just cannot be settled later.
    console.error('Failed to record budget hold', err);
  }
  await syncDisplayedSpend();

  const invoice = await wallet.sendNWCSparkLightningPayment({
    invoice: requestParams.invoice,
  });

  if (!invoice.didWork && invoice.outcome === 'unknown') {
    // It may have paid: keep the reservation and the pending marker for the
    // retry reconcile. Never release budget here.
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Payment status unknown',
    );
  }
  if (!invoice.didWork) {
    // Payment never left — release the reservation and mark the attempt failed.
    await settleBudget(0);
    try {
      await NWCInvoiceManager.markInvoiceAsNotPending(
        paymentHash,
        'failed',
        '',
      );
    } catch (err) {
      console.error('Failed to mark outgoing marker failed', err);
    }
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to send payment',
    );
  }

  const response = invoice.paymentResponse;
  const spark = getSparkModule();

  // The send waits for completion itself, so usually it already has the answer.
  let status = invoice;
  let paymentStatus =
    response.status && response.paymentPreimage
      ? spark.getSparkPaymentStatus(response.status)
      : 'pending';
  for (
    let attempt = 0;
    paymentStatus !== 'completed' && attempt < PAYMENT_STATUS_POLLS;
    attempt++
  ) {
    await new Promise(res => setTimeout(res, 1000));
    status = await wallet.NWCSparkLightningPaymentStatus(response.id);
    paymentStatus = spark.getSparkPaymentStatus(
      status?.paymentResponse?.status,
    );
    if (paymentStatus !== 'pending') break;
  }
  const paymentPreimage = status?.paymentResponse?.paymentPreimage || '';

  const feeMsat =
    (response.fee?.originalValue || 0) *
    (response.fee?.originalUnit === 'MILLISATOSHI' ? 1 : 1000);

  // Release the reservation if the send failed, settle it to the actual amount
  // + fee if it completed. A pending one stays held until its outcome is known.
  if (paymentStatus !== 'pending') {
    await settleBudget(
      paymentStatus === 'failed' ? 0 : amountSats * 1000 + feeMsat,
    );
  }

  try {
    await NWCInvoiceManager.markInvoiceAsNotPending(
      paymentHash,
      paymentStatus,
      paymentPreimage,
      (feeMsat - (feeMsat % 1000)) / 1000,
    );
  } catch (err) {
    console.error('Failed to update outgoing marker', err);
  }

  if (!status.didWork) {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      'Unable to retrieve payment status',
    );
  }

  // Only a completed payment is a success. A pending one keeps its marker and
  // reservation; a retry or lookup_invoice resolves it later.
  if (paymentStatus !== 'completed') {
    return createErrorResponse(
      'pay_invoice',
      ERROR_CODES.INTERNAL,
      paymentStatus === 'failed' ? 'Unable to send payment' : 'Payment pending',
    );
  }

  const paid = {
    result_type: 'pay_invoice',
    result: { preimage: paymentPreimage },
  };
  try {
    const decodedTags = decoded.tags || [];
    const descriptionTag = decodedTags.find(
      tag => tag.tagName === 'description',
    );
    const descriptionHashTag = decodedTags.find(
      tag => tag.tagName === 'description_hash',
    );
    const paymentHashTag = decodedTags.find(
      tag => tag.tagName === 'payment_hash',
    );
    const timestampTag = decodedTags.find(tag => tag.tagName === 'timestamp');
    const expiryTag = decodedTags.find(tag => tag.tagName === 'expiry');

    const invoiceCreatedAt =
      Number(timestampTag?.data) || Math.floor(Date.now() / 1000);
    const invoiceExpiry = Number(expiryTag?.data) || 0;

    // Published by the caller, after the response the client is waiting for.
    paid.notification = {
      clientPubKey,
      accountPrivateKey: selectedNWCAccount.privateKey,
      notificationPayload: {
        notification_type: 'payment_sent',
        notification: {
          type: 'outgoing',
          state: paymentStatus === 'completed' ? 'settled' : paymentStatus,
          invoice: requestParams.invoice,
          description: descriptionTag?.data || null,
          description_hash: descriptionHashTag?.data || null,
          preimage: paymentPreimage,
          payment_hash: paymentHashTag?.data || sha256Hash(paymentPreimage),
          amount: amountMsat,
          fees_paid: feeMsat,
          created_at: invoiceCreatedAt,
          expires_at: expiryTag ? invoiceCreatedAt + invoiceExpiry : null,
          settled_at: Math.floor(Date.now() / 1000),
          metadata: {},
        },
      },
    };
  } catch (err) {
    console.error('Error building payment_sent notification', err);
  }

  return paid;
};

const handleGetBalance = async selectedNWCAccount => {
  const connectResponse = await ensureWalletViewerConnection();
  if (!connectResponse.isConnected) {
    return createErrorResponse(
      'get_balance',
      ERROR_CODES.INTERNAL,
      'Unable to connect to wallet',
    );
  }

  const balance = await getWalletModule().getNWCSparkViewerBalance();
  if (!balance || balance.balance === undefined) {
    return createErrorResponse(
      'get_balance',
      ERROR_CODES.INTERNAL,
      'Unable to retrieve balance',
    );
  }

  return {
    result_type: 'get_balance',
    result: {
      balance: Number(balance.balance) * 1000,
    },
  };
};

const processEvent = async (
  event,
  selectedNWCAccount,
  { stale = false } = {},
) => {
  const { requestMethod, requestParams } = event;

  // Params, invoices and results are payment data: never log them.
  console.log('NWC request', requestMethod);

  let returnObject;

  switch (requestMethod) {
    case 'get_info':
      returnObject = handleGetInfo(selectedNWCAccount);
      break;

    case 'list_transactions':
      if (!selectedNWCAccount.permissions.transactionHistory) {
        returnObject = createErrorResponse(
          requestMethod,
          ERROR_CODES.RESTRICTED,
          'Requested service is not authorized',
        );
        break;
      }
      returnObject = await handleGetTransactions(requestParams);
      break;
    case 'make_invoice':
      if (!selectedNWCAccount.permissions.receivePayments) {
        returnObject = createErrorResponse(
          requestMethod,
          ERROR_CODES.RESTRICTED,
          'Requested service is not authorized',
        );
        break;
      }
      returnObject = await handleMakeInvoice(requestParams, selectedNWCAccount);
      break;
    case 'lookup_invoice':
      if (!selectedNWCAccount.permissions.lookupInvoice) {
        returnObject = createErrorResponse(
          requestMethod,
          ERROR_CODES.RESTRICTED,
          'Requested service is not authorized',
        );
        break;
      }
      returnObject = await handleLookupInvoice(
        requestParams,
        selectedNWCAccount,
      );
      break;
    case 'pay_invoice':
      if (!selectedNWCAccount.permissions.sendPayments) {
        returnObject = createErrorResponse(
          requestMethod,
          ERROR_CODES.RESTRICTED,
          'Requested service is not authorized',
        );
        break;
      }
      returnObject = await handlePayInvoice(
        requestParams,
        selectedNWCAccount,
        event.clientPubKey,
        { stale },
      );
      break;

    case 'get_balance':
      if (!selectedNWCAccount.permissions.getBalance) {
        returnObject = createErrorResponse(
          requestMethod,
          ERROR_CODES.RESTRICTED,
          'Requested service is not authorized',
        );
        break;
      }
      returnObject = await handleGetBalance(selectedNWCAccount);
      break;

    default:
      returnObject = createErrorResponse(
        requestMethod,
        ERROR_CODES.RESTRICTED,
        'Requested service is not authorized',
      );
  }

  if (typeof returnObject !== 'object' || returnObject === null) {
    console.log('Invalid return object from event handler:', requestMethod);
    return;
  }

  return returnObject;
};

function decryptEventMessage(selectedNWCAccount, event) {
  let decryptedContent = null;
  let encryptionScheme = 'legacy';

  try {
    decryptedContent = nip44.decrypt(
      event.content,
      nip44.getConversationKey(
        Buffer.from(selectedNWCAccount.privateKey, 'hex'),
        event.clientPubKey,
      ),
    );
    encryptionScheme = 'nip44';
  } catch (e) {
    decryptedContent = decryptMessage(
      selectedNWCAccount.privateKey,
      event.clientPubKey,
      event.content,
    );
  }

  if (!decryptedContent) {
    throw new Error('Unable to decrypt NWC event content');
  }

  const data = JSON.parse(decryptedContent);
  return { data, encryptionScheme };
}

// Phase 1 of event verification: structural checks and freshness. These are
// cheap and depend only on the raw event, so they run before any expensive
// cryptography while the storage read is still in flight.
function validateEventStructureAndFreshness(rawEvent) {
  if (
    !rawEvent ||
    typeof rawEvent !== 'object' ||
    typeof rawEvent.id !== 'string' ||
    typeof rawEvent.pubkey !== 'string' ||
    typeof rawEvent.created_at !== 'number' ||
    typeof rawEvent.content !== 'string' ||
    !Array.isArray(rawEvent.tags) ||
    typeof rawEvent.sig !== 'string'
  ) {
    console.error(
      'Rejected NWC event: missing raw event fields (backend must forward the signed kind 23194 event verbatim)',
      rawEvent?.id,
    );
    return null;
  }

  if (rawEvent.kind !== 23194) {
    console.error(
      'Rejected NWC event: unexpected kind',
      rawEvent.id,
      rawEvent.kind,
    );
    return null;
  }

  const now = Math.floor(Date.now() / 1000);

  if (Math.abs(rawEvent.created_at - now) > MAX_EVENT_AGE_SECONDS) {
    console.error('Rejected NWC event: outside freshness window', rawEvent.id);
    return null;
  }

  const expirationTag = rawEvent.tags.find(tag => tag[0] === 'expiration');
  if (expirationTag) {
    const expiration = Number(expirationTag[1]);
    if (Number.isFinite(expiration) && expiration <= now) {
      console.error('Rejected NWC event: expired', rawEvent.id);
      return null;
    }
  }

  return rawEvent;
}

// Phase 3 of event verification: signature verification. This is the most
// expensive check (Schnorr verify), so it only runs once an event has passed
// the cheap structural and account checks — forged pushes then cost little
// per rejected event.
function verifyEventSignature(rawEvent) {
  try {
    let newEvent = JSON.parse(JSON.stringify(rawEvent));
    if (!verifyEvent({ ...newEvent, pubkey: newEvent.clientPubKey })) {
      console.error('Rejected NWC event: invalid signature', rawEvent.id);
      return false;
    }
  } catch (e) {
    console.error('Rejected NWC event: verification error', rawEvent.id, e);
    return false;
  }
  return true;
}

// Phase 2 of event verification: resolve the target account and confirm the
// signer is the authorized NWC client for it. Needs the account data from
// storage, so it runs once the storage read resolves.
function normalizeAccountForEvent(rawEvent, accounts) {
  const accountPubkey =
    rawEvent.tags.find(tag => tag[0] === 'p')?.[1] || rawEvent.pubkey;
  const selectedNWCAccount = accounts[accountPubkey];

  if (!selectedNWCAccount) {
    console.error(
      'Rejected NWC event: no matching account',
      rawEvent.id,
      accountPubkey,
    );
    return null;
  }

  if (
    !selectedNWCAccount.clientPubkey ||
    rawEvent.clientPubKey !== selectedNWCAccount.clientPubkey
  ) {
    console.error(
      'Rejected NWC event: signer is not the authorized NWC client',
      rawEvent.id,
      rawEvent.clientPubKey,
    );
    return null;
  }

  return {
    ...rawEvent,
    accountPubkey,
    selectedNWCAccount,
  };
}

// Opens (and on iOS migrates into the App Group) both shared NWC databases
// before the native handlers get a config, so an extension can never create a
// fresh ledger ahead of the migration and strand the old one. Returns whether
// the config snapshot was written.
export async function prepareNativeNWCHandler(nwcData) {
  try {
    await Promise.all([
      nwcEventLedger.ensureInitialized(),
      NWCInvoiceManager.getDatabase().ensureInitialized(),
    ]);
    return writeNativeNWCConfig(nwcData);
  } catch (err) {
    console.error('Error preparing native NWC handler', err);
    return false;
  }
}

// Runs events a native handler (iOS NSE / Android :nwc service) handed off or
// abandoned through the normal JS path. The ledger claim makes this safe to call
// from every app start / foreground: each event is processed at most once.
export async function drainNativeNWCHandoffs() {
  try {
    const now = Date.now();
    const handoffs = await nwcEventLedger.getNativeHandoffs(now);
    const events = handoffs
      .map(row => {
        try {
          return JSON.parse(row.payload);
        } catch (err) {
          return null;
        }
      })
      .filter(Boolean);
    if (events.length) {
      console.log('Draining native NWC handoffs', events.length);
      await handleNWCBackgroundEvent(
        { data: { body: JSON.stringify({ events }) } },
        { fromHandoff: true },
      );
    }
    await nwcEventLedger.pruneNativeHandoffs(
      Date.now(),
      MAX_EVENT_AGE_SECONDS * 1000,
    );
  } catch (err) {
    console.error('Error draining native NWC handoffs', err);
  }
}

function isStaleHandoffPayment(event) {
  if (event.requestMethod !== 'pay_invoice') return false;
  // An unexpired client expiration (checked during validation) is the
  // client's own deadline, so honor it instead of the default.
  if (event.tags.some(tag => tag[0] === 'expiration')) return false;
  return (
    Math.floor(Date.now() / 1000) - event.created_at >
    MAX_HANDOFF_PAYMENT_AGE_SECONDS
  );
}

// Delivers a finished request's response. It is stored first, so a failed publish
// or a killed process leads to a republish, never to running the request again.
async function deliverResponse(eventId, response, saved) {
  const published = await publishToSingleRelay([response], RELAY_URL);
  if (published?.failed && saved) {
    await nwcEventLedger.markUndelivered(eventId, Date.now());
    return false;
  }
  await nwcEventLedger.markDone(eventId, Date.now());
  return !published?.failed;
}

export default async function handleNWCBackgroundEvent(
  notificationData,
  { fromHandoff = false } = {},
) {
  try {
    let {
      data: { body: nwcEvent },
    } = notificationData;
    if (!nwcEvent) return;

    try {
      nwcEvent = JSON.parse(nwcEvent);
    } catch (err) {}

    const allEvents = nwcEvent?.events;
    if (!Array.isArray(allEvents) || allEvents.length === 0) return;
    // Bound the work without dropping the push: an oversized batch is trimmed
    // rather than rejected, because the push is the only delivery path (there
    // is no relay subscription and no retry) so a whole-batch drop would
    // silently lose a legitimate pay_invoice.
    if (allEvents.length > MAX_EVENTS_PER_BATCH) {
      console.error(
        'Trimming NWC push: batch exceeds max event count',
        allEvents.length,
      );
    }
    const newEvents = allEvents.slice(0, MAX_EVENTS_PER_BATCH);

    // Serialize with any concurrent background invocation. Everything that
    // reads-modifies-writes account state or the spend ledger runs inside this
    // lock, so simultaneous pushes cannot interleave (no lost storage writes,
    // no budget TOCTOU). Each invocation reads fresh storage after the prior
    // one has finished writing.
    const previous = processingLock;
    let releaseLock;
    processingLock = new Promise(resolve => (releaseLock = resolve));
    await previous;
    // Best-effort publishes that must hold up neither a response nor the lock.
    const notifications = [];

    try {
      // Start the storage read immediately so its I/O overlaps with the cheap
      // structural checks below; the full object is needed once we reach
      // account resolution and pay_invoice budget persistence.
      const fullStoragePromise = getNWCData();

      const structurallyValidEvents = newEvents
        .map(rawEvent => validateEventStructureAndFreshness(rawEvent))
        .filter(Boolean);

      const fullStorageObject = await fullStoragePromise;
      const nwcAccounts = fullStorageObject.accounts || {};

      // Account resolution is a cheap map lookup; run it (phase 2) before the
      // costly Schnorr verification (phase 3) so forged events are dropped
      // before any signature work is spent on them.
      const resolvedEvents = structurallyValidEvents
        .map(rawEvent => normalizeAccountForEvent(rawEvent, nwcAccounts))
        .filter(Boolean);

      // Verify on the raw event only: verifyEventSignature deep-clones what it
      // is given, and the normalized event carries the account's private key.
      const verifiedEvents = resolvedEvents.filter(
        ({ selectedNWCAccount, ...event }) => verifyEventSignature(event),
      );

      const nowMs = Date.now();

      for (const event of verifiedEvents) {
        const selectedNWCAccount = event.selectedNWCAccount;

        try {
          const claim = await nwcEventLedger.claimEvent(
            event.id,
            event.accountPubkey,
            event.created_at,
            nowMs,
          );

          if (claim !== 'claimed') {
            console.log('Skipping already-handled event:', event.id, claim);
            continue;
          }

          // This request already ran, but its response never got out.
          const undelivered = await nwcEventLedger.getSavedResponse(event.id);
          if (undelivered) {
            await deliverResponse(event.id, undelivered, true);
            continue;
          }

          let parsedData;
          try {
            const parsed = decryptEventMessage(selectedNWCAccount, event);
            parsedData = parsed.data;
            event.encryptionScheme = parsed.encryptionScheme;
          } catch (e) {
            console.error('Error decrypting event:', event.id, e);
            await nwcEventLedger.markFailed(event.id, Date.now());
            continue;
          }

          if (!parsedData || typeof parsedData !== 'object') {
            console.error('Error parsing event content:', event.id);
            await nwcEventLedger.markFailed(event.id, Date.now());
            continue;
          }

          event.requestMethod = parsedData.method;
          event.requestParams = parsedData.params;
          await nwcEventLedger.setMethod(event.id, parsedData.method);

          // A stale handoff still runs the payment_hash lookup first: a
          // native run may have paid it before being killed.
          const processed = await processEvent(event, selectedNWCAccount, {
            stale: fromHandoff && isStaleHandoffPayment(event),
          });
          if (!processed) {
            await nwcEventLedger.markDone(event.id, Date.now());
            continue;
          }
          const { notification, ...returnObject } = processed;

          const serializedResponse = JSON.stringify(returnObject);
          const content =
            event.encryptionScheme === 'nip44'
              ? nip44.encrypt(
                  serializedResponse,
                  nip44.getConversationKey(
                    Buffer.from(selectedNWCAccount.privateKey, 'hex'),
                    event.clientPubKey,
                  ),
                )
              : encriptMessage(
                  selectedNWCAccount.privateKey,
                  event.clientPubKey,
                  serializedResponse,
                );

          const eventTemplate = {
            kind: 23195,
            created_at: Math.floor(Date.now() / 1000),
            tags: [
              ['p', event.clientPubKey],
              ['e', event.id],
            ],
            content,
          };

          const finalizedEvent = finalizeEvent(
            eventTemplate,
            Buffer.from(selectedNWCAccount.privateKey, 'hex'),
          );

          // The raw event only: `event` also holds the account's private key and
          // the decrypted request.
          const saved = await nwcEventLedger.saveResponse(
            newEvents.find(raw => raw?.id === event.id),
            finalizedEvent,
            Date.now(),
          );
          const delivered = await deliverResponse(
            event.id,
            finalizedEvent,
            saved,
          );
          if (notification) {
            notifications.push(publishNWCNotification(notification));
          }
          if (!delivered) continue;

          // Only notify once the event was actually handled and its response
          // published; error responses stay silent.
          if (returnObject.result) {
            const successMessage =
              EVENT_SUCCESS_NOTIFICATIONS[event.requestMethod];
            if (successMessage) {
              const selectedLanguage = await getLocalStorageItem(
                'userSelectedLanguage',
              ).then(data => JSON.parse(data) || 'en');
              if (selectedLanguage !== i18next.language) {
                await i18next.changeLanguage(selectedLanguage);
              }
              const title = i18next.t('pushNotifications.nwc.title');
              if (NWC_READ_METHODS.includes(event.requestMethod)) {
                // Read requests collapse into one silent, per-connection
                // notification: count this connection's reads in the burst
                // window and update the message in place. A count failure
                // falls back to today's plain notification.
                let count;
                try {
                  count = await nwcEventLedger.countRecentReads(
                    selectedNWCAccount.publicKey,
                    Date.now(),
                  );
                } catch (error) {
                  console.error('Error counting recent NWC reads:', error);
                }
                if (count > 0) {
                  pushInstantNotification(
                    count > 1
                      ? i18next.t('pushNotifications.nwc.readBurst', { count })
                      : i18next.t(successMessage),
                    title,
                    {
                      identifier: `nwc-read-${selectedNWCAccount.publicKey}`,
                      silent: true,
                    },
                  );
                } else {
                  pushInstantNotification(i18next.t(successMessage), title);
                }
              } else {
                // Payments and invoices keep their own notification and sound.
                pushInstantNotification(i18next.t(successMessage), title);
              }
            }
          }
        } catch (error) {
          console.error('Error processing event:', event.id, error);
          await nwcEventLedger.markFailed(event.id, Date.now());
        }
      }
    } finally {
      releaseLock();
    }
    await Promise.allSettled(notifications);
  } catch (err) {
    console.error('Error handling background nwc event', err);
  }
}
