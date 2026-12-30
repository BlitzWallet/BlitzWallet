import { AppState } from 'react-native';
import { documentDirectory, deleteAsync } from 'expo-file-system/legacy';
import {
  connect,
  getSparkStatus,
  ServiceStatus,
  defaultConfig,
  defaultServerConfig,
  defaultExternalSigners,
  Network,
  Seed,
  Fee,
  FeePolicy,
  MaxOnchainFee,
  PaymentRequest,
  PaymentStatus,
  PaymentType,
  OnchainConfirmationSpeed,
  SendPaymentOptions,
  ReceivePaymentMethod,
  Bolt11InvoiceDescription,
  ListPaymentsRequest,
  AssetFilter,
  CpfpFundingKind,
  ExitLeafSelection,
  CpfpInput,
  singleKeyCpfpSigner,
  initLogging,
} from '@breeztech/breez-sdk-spark-react-native';

import sha256Hash from '../hash';
import { getSparkIdentityPublicKey } from '../gift/deriveGiftWallet';
import { applyBlitzConfig, storageRootFromDocumentDir } from './breezConfig';
import { hasActiveExit } from '../unilateralExit/exitStore';
import { classifyBreezError, isMissingPaymentError } from './breezErrors';
import {
  normalizeClaimOutcome,
  normalizeClaimQuote,
  normalizeDeposits,
  normalizeEvent,
  normalizeInfo,
  normalizePayment,
} from './breezNormalize';
import { sdkLogger } from './sdkLogs';

const CONNECT_TIMEOUT_MS = 30000;
const READ_TIMEOUT_MS = 5000;
const DISCONNECT_TIMEOUT_MS = 10000;
const DERIVED_TTL_MS = 60000;

// initLogging may be called once per process.
let loggingStarted = false;
function startLogging() {
  if (loggingStarted) return;
  loggingStarted = true;
  try {
    initLogging(undefined, sdkLogger, 'info');
  } catch (err) {
    console.log('breez initLogging error', err);
  }
}

const SPEEDS = {
  fast: OnchainConfirmationSpeed.Fast,
  medium: OnchainConfirmationSpeed.Medium,
  slow: OnchainConfirmationSpeed.Slow,
};
const TYPES = { send: PaymentType.Send, receive: PaymentType.Receive };
const STATUSES = {
  completed: PaymentStatus.Completed,
  pending: PaymentStatus.Pending,
  failed: PaymentStatus.Failed,
};

const handles = new Map();
const acquiring = new Map();
const disposing = new Map(); // identity -> in-flight close promise
const activeApp = { value: AppState.currentState === 'active' };

AppState.addEventListener('change', state => {
  activeApp.value = state === 'active';
});

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Object.assign(new Error(`${label} timed out`), { kind: 'timeout' }),
          ),
        ms,
      );
    }),
  ]);
}

// Errors from prepare() happen before anything is sent (see withSendIntent).
const tagPreSend = e => {
  if (e && typeof e === 'object') e.preSend = true;
  throw e;
};

const delay = ms => new Promise(r => setTimeout(r, ms));

async function identityFor(mnemonic) {
  // Cached public half: every acquire (including the borrow path every facade
  // call takes) would otherwise re-run the PBKDF2 + HDKey derivation.
  const d = await getSparkIdentityPublicKey(mnemonic, 1);
  if (!d?.publicKeyHex) throw new Error('Unable to derive Spark identity');
  return d.publicKeyHex;
}

function storageDirFor(identity) {
  return `${storageRootFromDocumentDir(documentDirectory)}${identity}`;
}

async function disconnectQuietly(sdk) {
  try {
    await Promise.race([sdk.disconnect(), delay(DISCONNECT_TIMEOUT_MS)]);
  } catch {}
}

// Owner-less TTL close. Borrowing re-arms it, so an in-use wallet isn't cut.
function armRelease(entry, ms, opts) {
  clearTimeout(entry.releaseTimer);
  entry.releaseTimer = setTimeout(() => disposeEntry(entry, opts), ms);
  entry.rearmRelease = () => armRelease(entry, ms, opts);
}

// Drop the JS refs to Rust objects (seed-derived signers, SDK) now, not at GC.
// ExternalSigners is a plain record, so it has no free() of its own.
function destroyNative(...objs) {
  for (const o of objs) {
    try {
      o?.uniffiDestroy?.();
    } catch {}
  }
}

function attach(sdk, entry) {
  const listener = {
    onEvent: async event => {
      try {
        const normalized = normalizeEvent(event, true);
        if (!normalized) return;
        if (
          normalized.type === 'synced' ||
          normalized.type === 'paymentSucceeded' ||
          normalized.type === 'claimedDeposits'
        ) {
          entry.lastVerifiedAt = Date.now();
        }
        for (const cb of entry.listeners) cb(normalized);
      } catch (err) {
        console.log('Breez event handler error', err);
      }
    },
  };
  return sdk.addEventListener(listener).then(id => {
    entry.listenerId = id;
  });
}

// Breez does not replay events, so a first Synced that lands before attach()
// is lost. getInfo({ ensureSynced }) resolves after the initial Full sync (at
// once if it already ran); lastSyncError says it could not reach the network.
function watchInitialSync(sdk, entry) {
  const onFailed = () => {
    if (entry.disposed) return;
    entry.initialSyncFailed = true;
    for (const cb of entry.listeners) cb({ type: 'syncFailed' });
  };
  sdk.getInfo({ ensureSynced: true }).then(
    info => {
      if (entry.disposed) return;
      if (info?.lastSyncError) return onFailed();
      entry.lastVerifiedAt = Date.now();
      for (const cb of entry.listeners) cb({ type: 'synced' });
    },
    err => {
      console.log('Breez initial sync error', err);
      onFailed();
    },
  );
}

function makeHandle(entry) {
  const sdk = entry.sdk;
  return {
    _entry: entry,
    identity: entry.identity,
    mode: entry.mode,
    async getInfo() {
      const info = await withTimeout(
        sdk.getInfo({ ensureSynced: undefined }),
        READ_TIMEOUT_MS,
        'getInfo',
      );
      return normalizeInfo(info);
    },
    async sync(timeoutMs = 15000) {
      try {
        const res = await withTimeout(
          sdk.syncWallet({}),
          timeoutMs,
          'syncWallet',
        );
        // Server mode has no background processor, so the SDK never emits
        // Synced: emit it here so balance subscribers re-read after a sync.
        if (entry.mode === 'server') {
          for (const cb of entry.listeners) cb({ type: 'synced' });
        }
        // Breez resolves even when the wallet sync failed; this says so.
        return { timedOut: false, syncError: res?.lastSyncError };
      } catch (e) {
        return {
          timedOut: e?.kind === 'timeout',
          error: classifyBreezError(e),
        };
      }
    },
    async receive(spec) {
      const method =
        spec.type === 'sparkAddress'
          ? new ReceivePaymentMethod.SparkAddress()
          : spec.type === 'sparkInvoice'
          ? new ReceivePaymentMethod.SparkInvoice({
              amount: spec.amount != null ? BigInt(spec.amount) : undefined,
              tokenIdentifier: spec.tokenIdentifier,
              expiryTime:
                spec.expiryTime != null ? BigInt(spec.expiryTime) : undefined,
              description: spec.description,
              senderPublicKey: spec.senderPublicKey,
            })
          : spec.type === 'bitcoinAddress'
          ? new ReceivePaymentMethod.BitcoinAddress({
              newAddress: !!spec.newAddress,
            })
          : new ReceivePaymentMethod.Bolt11Invoice({
              description: new Bolt11InvoiceDescription.Memo({
                memo: spec.description || '',
              }),
              amountSats:
                spec.amountSats != null ? BigInt(spec.amountSats) : undefined,
              expirySecs: spec.expirySecs,
              paymentHash: spec.paymentHash,
              receiverIdentityPublicKey: spec.receiverIdentityPublicKey,
              preimage: spec.preimage,
            });
      const res = await sdk.receivePayment({ paymentMethod: method });
      return { request: res.paymentRequest, feeSats: BigInt(res.fee) };
    },
    async prepare(input, opts = {}) {
      // Built inside .then so a bad amount (BigInt throws) is tagged preSend too.
      return Promise.resolve()
        .then(() =>
          sdk.prepareSendPayment({
            paymentRequest: new PaymentRequest.Input({ input }),
            amount: opts.amount != null ? BigInt(opts.amount) : undefined,
            tokenIdentifier: opts.tokenIdentifier,
            conversionOptions: undefined,
            feePolicy: opts.feesIncluded ? FeePolicy.FeesIncluded : undefined,
          }),
        )
        .catch(tagPreSend);
    },
    async send(prepared, opts = {}) {
      let options;
      if (opts.bolt11) {
        options = new SendPaymentOptions.Bolt11Invoice({
          preferSpark: !!opts.bolt11.preferSpark,
          completionTimeoutSecs: opts.bolt11.completionTimeoutSecs,
        });
      } else if (opts.onchainSpeed) {
        options = new SendPaymentOptions.BitcoinAddress({
          confirmationSpeed: SPEEDS[opts.onchainSpeed] ?? SPEEDS.fast,
        });
      } else if (prepared?.paymentMethod?.tag === 'SparkAddress') {
        options = new SendPaymentOptions.SparkAddress({
          htlcOptions: undefined,
        });
      }
      const res = await sdk.sendPayment({
        prepareResponse: prepared,
        options,
        idempotencyKey: opts.intentId,
      });
      entry.lastVerifiedAt = Date.now();
      return normalizePayment(res.payment, true);
    },
    async sendTokenBatch(recipients) {
      const prep = await sdk.prepareSendBatch({
        recipients: recipients.map(r => ({
          paymentRequest: r.destination,
          amount: BigInt(r.amount),
          tokenIdentifier: r.tokenIdentifier,
        })),
      });
      const res = await sdk.sendBatch({ prepareResponse: prep });
      return (res.payments || []).map(p => normalizePayment(p, true));
    },
    // typeFilter / statusFilter take plain strings ('send', 'completed', ...).
    async listPayments(q = {}) {
      const req = ListPaymentsRequest.create({
        typeFilter: q.typeFilter?.map(t => TYPES[t]),
        statusFilter: q.statusFilter?.map(s => STATUSES[s]),
        // { type: 'bitcoin' } | { type: 'token', tokenIdentifier } (WASM form)
        assetFilter: q.assetFilter
          ? q.assetFilter.type === 'bitcoin'
            ? new AssetFilter.Bitcoin()
            : new AssetFilter.Token({
                tokenIdentifier: q.assetFilter.tokenIdentifier,
              })
          : undefined,
        paymentDetailsFilter: q.paymentDetailsFilter,
        fromTimestamp:
          q.fromTimestamp != null ? BigInt(q.fromTimestamp) : undefined,
        toTimestamp: q.toTimestamp != null ? BigInt(q.toTimestamp) : undefined,
        offset: q.offset,
        limit: q.limit,
        sortAscending: q.sortAscending,
      });
      const res = await sdk.listPayments(req);
      return (res.payments || []).map(p => normalizePayment(p, true));
    },
    // Asks the Spark operators, so it needs no sync. 'none' = this wallet never
    // started a Lightning payment of the invoice (Breez leaves status unset).
    async lightningSendOutcome(invoice) {
      const res = await sdk.fetchLightningSendStatus({ invoice });
      const known = Object.keys(STATUSES).find(s => STATUSES[s] === res.status);
      if (!known && res.status != null) throw new Error('Unknown send status');
      return { outcome: known ?? 'none', preimage: res.preimage };
    },
    async getPayment(id) {
      try {
        const res = await sdk.getPayment({ paymentId: id });
        return normalizePayment(res.payment, true);
      } catch (e) {
        if (isMissingPaymentError(e)) return null;
        throw e;
      }
    },
    async signMessage(message, compact) {
      return (await sdk.signMessage({ message, compact: !!compact })).signature;
    },
    // Raw 32-byte digest, NOT hashed again (identity key, path 'm').
    async signDigest(digest) {
      if (!(digest instanceof Uint8Array) || digest.length !== 32) {
        throw new Error('signDigest expects a 32-byte Uint8Array');
      }
      const out = await entry.signers.breezSigner.signEcdsa(
        { bytes: digest.slice().buffer },
        'm',
      );
      return new Uint8Array(out.bytes);
    },
    async exportExitState() {
      return (await sdk.exportUnilateralExitState()).exitState;
    },
    async importExitState(exitState) {
      return sdk.importUnilateralExitState({ exitState });
    },
    async prepareRecoverFunds(request) {
      return sdk.prepareRecoverFunds(request);
    },
    async recoverFunds(request, signer) {
      return sdk.recoverFunds(request, signer);
    },
    async checkRecoverFunds(request) {
      return sdk.checkRecoverFunds(request);
    },
    async quoteExit({ destination, feeRate, leafIds, selection }) {
      return sdk.prepareRecoverFunds({
        feeRateSatPerVbyte: BigInt(feeRate),
        fundingKind: new CpfpFundingKind.P2wpkh(),
        fundingStrategy: undefined,
        destination,
        selection:
          selection === 'recoverableOnly'
            ? new ExitLeafSelection.RecoverableOnly()
            : leafIds
            ? new ExitLeafSelection.Specific({ leafIds })
            : new ExitLeafSelection.All(),
      });
    },
    async buildExit(prepared, fundingInputs, secretKey) {
      return sdk.recoverFunds(
        {
          prepared,
          fundingInputs: fundingInputs.map(
            i =>
              new CpfpInput.P2wpkh({
                txid: i.txid,
                vout: i.vout,
                valueSats: BigInt(i.valueSats),
                pubkey: i.pubkey,
              }),
          ),
        },
        singleKeyCpfpSigner(secretKey.slice().buffer),
      );
    },
    async checkExit(recovery) {
      return sdk.checkRecoverFunds({ recovery });
    },
    async recommendedFees() {
      const f = await sdk.recommendedFees();
      return {
        fastestFee: Number(f.fastestFee),
        halfHourFee: Number(f.halfHourFee),
        hourFee: Number(f.hourFee),
      };
    },
    // Deposits: normalized (see breezNormalize) so callers see one shape.
    async listUnclaimedDeposits() {
      return normalizeDeposits(await sdk.listUnclaimedDeposits({}), true);
    },
    async fetchClaimDepositQuote(txid, vout) {
      return normalizeClaimQuote(
        await sdk.fetchClaimDepositQuote({ txid, vout }),
        true,
      );
    },
    // maxFee: undefined or { type: 'fixed', amount } | { type: 'rate', satPerVbyte }
    async claimDeposit(txid, vout, maxFee) {
      const res = await sdk.claimDeposit({
        txid,
        vout,
        maxFee: maxFee
          ? { onchain: toNativeFee(maxFee, MaxOnchainFee) }
          : undefined,
      });
      return normalizeClaimOutcome(res, true);
    },
    // fee: { type: 'fixed', amount } | { type: 'rate', satPerVbyte }
    async refundDeposit(txid, vout, destinationAddress, fee) {
      return sdk.refundDeposit({
        txid,
        vout,
        destinationAddress,
        fee: toNativeFee(fee, Fee),
      });
    },
    async claimHtlcPayment(preimage) {
      const res = await sdk.claimHtlcPayment({ preimage });
      entry.lastVerifiedAt = Date.now();
      return normalizePayment(res.payment, true);
    },
    async getUserSettings() {
      return sdk.getUserSettings();
    },
    async updateUserSettings(settings) {
      return sdk.updateUserSettings({
        sparkPrivateModeEnabled: settings.sparkPrivateModeEnabled,
        stableBalanceActiveLabel: undefined,
        sparkMasterIdentityPublicKey: undefined,
      });
    },
    on(cb) {
      entry.listeners.add(cb);
      return () => entry.listeners.delete(cb);
    },
    lastVerifiedAt() {
      return entry.lastVerifiedAt || null;
    },
    initialSyncFailed() {
      return !!entry.initialSyncFailed;
    },
    async dispose({ wipe = false } = {}) {
      await disposeEntry(entry, { wipe });
    },
  };
}

// Fee (refund) and MaxOnchainFee (claim) share the Fixed / Rate variants.
function toNativeFee(fee, Variant) {
  return fee.type === 'fixed'
    ? new Variant.Fixed({ amount: BigInt(fee.amount) })
    : new Variant.Rate({ satPerVbyte: BigInt(fee.satPerVbyte) });
}

async function createEntry(
  mnemonic,
  mode,
  expectedIdentity,
  storageDirOverride,
) {
  const identity = await identityFor(mnemonic);
  if (expectedIdentity && identity !== expectedIdentity) {
    const err = new Error('IdentityMismatch');
    err.code = 'IdentityMismatch';
    throw err;
  }

  const base =
    mode === 'server'
      ? defaultServerConfig(Network.Mainnet)
      : defaultConfig(Network.Mainnet);
  const config = applyBlitzConfig(base, mode, {
    exitActive: await hasActiveExit(identity).catch(() => false),
  });
  const storageDir = storageDirOverride || storageDirFor(identity);

  startLogging();
  const connectPromise = connect({
    config,
    seed: new Seed.Mnemonic({ mnemonic, passphrase: undefined }),
    storageDir,
  });
  let sdk;
  try {
    sdk = await withTimeout(
      connectPromise,
      CONNECT_TIMEOUT_MS,
      'breez connect',
    );
  } catch (e) {
    // A late-resolving connect must not leak a live SDK.
    connectPromise.then(
      late => disconnectQuietly(late).then(() => destroyNative(late)),
      () => {},
    );
    throw e;
  }

  let signers;
  try {
    const info = await withTimeout(
      sdk.getInfo({ ensureSynced: undefined }),
      READ_TIMEOUT_MS,
      'identity gate',
    );
    if (info.identityPubkey !== identity) {
      const err = new Error('IdentityMismatch');
      err.code = 'IdentityMismatch';
      throw err;
    }

    signers = defaultExternalSigners(
      mnemonic,
      undefined,
      Network.Mainnet,
      undefined,
    );
    const entry = {
      mnemonicHash: sha256Hash(mnemonic),
      identity,
      mode,
      storageDir,
      sdk,
      signers,
      listenerId: null,
      refs: 1,
      listeners: new Set(),
      lastVerifiedAt: 0,
      initialSyncFailed: false,
      releaseTimer: null,
      disposed: false,
    };
    await attach(sdk, entry);
    // Server mode has no background sync (ensureSynced is rejected there).
    if (mode === 'client') watchInitialSync(sdk, entry);
    return entry;
  } catch (e) {
    await disconnectQuietly(sdk);
    destroyNative(signers?.breezSigner, signers?.sparkSigner, sdk);
    throw e;
  }
}

export async function acquire(mnemonic, opts = {}) {
  const mode = opts.mode || 'client';
  const identity = opts.expectedIdentity || (await identityFor(mnemonic));
  const key = `${mode}:${identity}`;

  // borrow: reuse whatever live instance a flow opened (any mode), without
  // taking a reference. Facade calls use this; owners acquire/release.
  if (opts.borrow) {
    const liveHandle = () => {
      for (const m of ['client', 'server']) {
        const e = handles.get(`${m}:${identity}`);
        if (e && !e.disposed) {
          if (!e.refs && e.releaseTimer) e.rearmRelease?.();
          return e.handle;
        }
      }
    };
    const live = liveHandle();
    if (live) return live;
    // An acquire in flight (either mode) will produce the live instance.
    const pending = ['client', 'server']
      .map(m => acquiring.get(`${m}:${identity}`))
      .filter(Boolean);
    if (pending.length) {
      await Promise.all(pending.map(p => p.catch(() => {})));
      const afterWait = liveHandle();
      if (afterWait) return afterWait;
    }
  }

  // One live instance per identity per process (the two modes share storage).
  const other = handles.get(
    `${mode === 'client' ? 'server' : 'client'}:${identity}`,
  );
  if (other && !other.disposed) {
    if (other.refs > 0) {
      throw new Error('Spark identity is already open in a different mode');
    }
    // Only a pending TTL release holds it: close it now.
    await disposeEntry(other);
  }
  // Never connect to a storage dir whose previous instance is still closing.
  if (disposing.has(identity)) await disposing.get(identity);

  const existing = handles.get(key);
  if (existing && !existing.disposed) {
    existing.refs += 1;
    if (existing.releaseTimer) {
      clearTimeout(existing.releaseTimer);
      existing.releaseTimer = null;
    }
    return existing.handle;
  }

  if (acquiring.has(key)) {
    const inFlight = acquiring.get(key);
    if (!inFlight.borrowed || opts.borrow) return inFlight;
    // Joining a borrow-opened instance as an owner: take a real reference.
    await inFlight.catch(() => {});
    return acquire(mnemonic, opts);
  }

  // Other mode still connecting: wait, then re-run the cross-mode check.
  const otherPending = acquiring.get(
    `${mode === 'client' ? 'server' : 'client'}:${identity}`,
  );
  if (otherPending) {
    await otherPending.catch(() => {});
    return acquire(mnemonic, opts);
  }

  const p = createEntry(mnemonic, mode, identity, opts.storageDir)
    .then(entry => {
      entry.handle = makeHandle(entry);
      handles.set(key, entry);
      if (opts.borrow) {
        // Unowned: close by itself unless an owner acquires it meanwhile.
        entry.refs = 0;
        armRelease(entry, DERIVED_TTL_MS);
      }
      return entry.handle;
    })
    .finally(() => acquiring.delete(key));
  p.borrowed = !!opts.borrow;
  acquiring.set(key, p);
  return p;
}

function disposeEntry(entry, opts = {}) {
  if (!entry || entry.disposed) return disposing.get(entry?.identity);
  entry.disposed = true;
  const p = closeEntry(entry, opts).finally(() => {
    if (disposing.get(entry.identity) === p) disposing.delete(entry.identity);
  });
  disposing.set(entry.identity, p);
  return p;
}

async function closeEntry(entry, { wipe = false } = {}) {
  entry.listeners.clear();
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  try {
    if (entry.listenerId) {
      await withTimeout(
        entry.sdk.removeEventListener(entry.listenerId),
        DISCONNECT_TIMEOUT_MS,
        'breez removeEventListener',
      );
    }
  } catch {}
  await disconnectQuietly(entry.sdk);
  destroyNative(
    entry.signers?.breezSigner,
    entry.signers?.sparkSigner,
    entry.sdk,
  );
  if (wipe) {
    try {
      await deleteAsync(entry.storageDir, { idempotent: true });
    } catch (e) {
      console.log('Breez storage delete failed', e);
    }
  }
  const key = `${entry.mode}:${entry.identity}`;
  if (handles.get(key) === entry) handles.delete(key);
}

export async function release(handle, opts = {}) {
  const entry = handle?._entry;
  if (!entry || entry.disposed) return;
  entry.refs -= 1;
  if (entry.refs > 0) return;
  if (opts.immediate) return disposeEntry(entry, opts);
  armRelease(entry, opts.ttlMs ?? DERIVED_TTL_MS, opts);
}

export async function disposeIdentity(mnemonic, opts = {}) {
  const identity = await identityFor(mnemonic);
  for (const mode of ['client', 'server']) {
    await acquiring.get(`${mode}:${identity}`)?.catch(() => {});
  }
  for (const mode of ['client', 'server']) {
    const entry = handles.get(`${mode}:${identity}`);
    if (entry) await disposeEntry(entry, opts);
  }
}

// Closes every live wallet (all identities and modes, in-flight connects too).
// Required before a same-process JS reload: an instance left running calls back
// into the new JS runtime with stale handles, and panic=abort kills the app.
export async function disposeAll() {
  await Promise.all([...acquiring.values()].map(p => p.catch(() => {})));
  await Promise.all([...handles.values()].map(e => disposeEntry(e)));
}

// Factory reset / wallet wipe: close everything, then delete every Breez store
// the JS runtime writes (main wallets and the JS NWC fallback).
export async function wipeAllBreezStorage() {
  await disposeAll();
  for (const dir of ['breez/', 'breez-nwc/']) {
    await deleteAsync(`${documentDirectory}${dir}`, { idempotent: true });
  }
}

// Live handle for an identity in any mode (no reference taken), else null.
export function peek(identity) {
  for (const m of ['client', 'server']) {
    const e = handles.get(`${m}:${identity}`);
    if (e && !e.disposed) return e.handle;
  }
  return null;
}

export function isAppActive() {
  return activeApp.value;
}

// Spark's public status page (Operators + SSP), not this device's connection.
export async function getSparkNetworkStatus() {
  const res = await withTimeout(
    getSparkStatus({ proxy: undefined }),
    READ_TIMEOUT_MS,
    'getSparkStatus',
  );
  switch (res?.status) {
    case ServiceStatus.Operational:
      return 'operational';
    case ServiceStatus.Degraded:
      return 'degraded';
    case ServiceStatus.Partial:
      return 'partial';
    case ServiceStatus.Major:
      return 'major';
    default:
      return 'unknown';
  }
}

export { withTimeout, identityFor, storageDirFor };
