# Flashnet SDK → backend Orchestra swaps

Status: approved design, 2026-12-15; **revised the same day to the stateless design that was built** (see the audit `docs/audits/2026-12-15-orchestra-swaps-migration-audit.md`). The first version planned Firestore swap records, a reconciler and `listSwaps`; none were built. Backend: `blitz-vps-proxy/handlers/app-firebase-functions/swaps.js`.

## 1. What exists today (audit)

`@flashnet/sdk` 0.5.7 is imported in two files: `app/functions/spark/flashnet.js`
(error helpers) and `app/functions/spark/index.js` (`FlashnetClient`, built on a
Breez adapter in `breezFlashnetWallet.js`, authenticated with the user's Spark
identity key). It talks to the Flashnet AMM directly from the device.

| SDK call (flashnet.js) | Used by |
|---|---|
| `executeSwap` / `swapBitcoinToToken` / `swapTokenToBitcoin` | manual swap (`swaps/swapFlowHalfModal`), swap-then-pay (`spark/payments.js`), bulk pay (`spark/bulkPaymentFunctions.js`), gifts (`gifts/createGiftDuration.js`), LN→USD auto-swap (`context-store/flashnetContext.js`) |
| `simulateSwap` | estimates: swap modal, `processSparkAddress`, `AddMoneyToSavingsHalfModal`, `contributeToPoolHalfModal`, `createGiftDuration`, `receiveBitcoin/addressGeneration` |
| `findBestPool` | pool price poll every 30s (`flashnetContext`), swap modal, `spendAndReplace` |
| `minFlashnetSwapAmounts` | `swapLimits` in `flashnetContext` |
| `getUserSwapHistory` | `SwapHistory` screen, leg linking after swaps (payments, bulk, gifts, swap modal), restore labelling (`transformTxToPayment`), confirmation retry |
| `listClawbackableTransfers` / `requestManualClawback` | refund monitor (`flashnetContext`) |
| `handleFlashnetError` | swap modal error text |

Execution: `executeSwap` transfers the input to the pool and returns `amountOut`
and `outboundTransferId` synchronously. Fees: pool LP fee plus 50 bps integrator
fee to `BLITZ_SPARK_PUBLICKEY`; slippage 100 bps (`DEFAULT_SLIPPAGE_BPS`).
Price: ~30 components read `poolInfo.currentPriceAInB` (micro-dollars per sat).
Recovery is all client-side: `pendingSwapConfirmations` in local storage,
`swapExecuting/swapRetryCount` flags on SQLite rows (auto-swap monitor), and the
clawback monitor for transfers stuck in a pool.

Already on Orchestra via the backend (unchanged by this work): USDB→Lightning
sends (`createFlashnetStablecoinQuoteV2` + `submitFlashnetStablecoinOrder`),
spend-and-replace (`createSpendAndReplaceQuote`), polled through
`checkFlashnetStablecoinStatus` by `restore.js` for rows marked
`isFlashnetStablecoin`.

## 2. Orchestra facts this design relies on (verified 2026-12-15)

- Live `/v1/orchestration/limits`: `spark:BTC → spark:USDB` and
  `spark:USDB → spark:BTC` both exist, **exact_in only**. BTC source min 1200 sats;
  both routes have a USD notional min of 80 cents and a max (~$75k–$90k).
- Flow: `POST /quote` (firm ~2 min, per-quote Spark deposit address) → client
  sends the deposit → Spark deposits are auto-detected; `POST /submit`
  (`sparkTxHash`, `sourceSparkAddress`) is the fallback → `GET /status?quoteId=`.
  Status 404 `not_found` until an order exists.
- `X-Idempotency-Key` required on quote/submit; same key + same body replays;
  same key + different body → 409 `idempotency_conflict`; retry 5xx/408/timeouts
  with the same key.
- Order statuses: processing, confirming, awaiting_approval, swapping, bridging,
  delivering, refunding, completed, fallback_delivered, refunded, failed,
  expired, unfulfilled. Failures refund automatically to `refundAddress`; there is
  no refund-request API for orders.
- `/estimate` is public and does not take `affiliateId`, so its fee excludes
  Blitz's affiliate fee. Poll status no faster than every 3 s per order.
- No spot-price endpoint.

## 3. Decisions (chosen by the owner)

1. Blitz fee: `affiliateId: "mobile_send"` (`"dynamic_fee"` for
   `WHITELISTED_VOLUME_IDS`), same as stablecoin sends.
2. USD display price: the app's existing USD market rate (`bitcoinPriceData` /
   `useMarketRate`), exposed as `poolInfo.currentPriceAInB = usdPerBtc / 100` so
   consumers don't change.
3. Status: stateless pass-through. The backend stores nothing; every `getSwap`
   reads Orchestra. The device owns swap state (its local tx rows) and polls.
4. Swap-then-pay: swap to the user's own wallet, wait for `completed`, then pay
   the exact amount. If the swap isn't completed in time, the payment is not sent.

## 4. Backend API (owner callables, `POST /app/<name>`)

Existing envelope, auth (verified Firebase uid == contacts public key), per-IP +
per-uid limits and in-band `{ error: { code, message } }` errors. All amounts are
integer strings in the asset's smallest unit (sats; USDB micro-dollars).

Route ids: `"spark:BTC->spark:USDB"`, `"spark:USDB->spark:BTC"`. The supported set
is a server allowlist (`SWAP_ROUTES`) intersected with Orchestra's live limits;
anything else is `unsupported_route`. Recipient policy for both: `self`
(recipientAddress must equal refundAddress).

### getSwapRoutes `{}` →
`{ routes: [{ id, source:{chain,asset,decimals}, destination:{…}, minAmountIn, maxAmountIn }] }`
`minAmountIn/maxAmountIn` are effective source-unit bounds: max/min of the
route's `minAmountSmallest` and its USD-cents bound converted at the backend BTC
price (USDB: cents × 10⁴). Cached 5 min.

### estimateSwap `{ routeId, amountIn }` →
`{ routeId, amountIn, estimatedOut, fee:{ amount, asset }, appFeeBps }`
Orchestra `/estimate` (exact_in, slippage 100); `estimatedOut` reduced by
`appFeeBps` (env `FLASHNET_SWAP_APP_FEE_BPS`, default 50) because the estimate
omits the affiliate fee. Indicative only; creates nothing.

### createSwap `{ idempotencyKey, routeId, amountIn, recipientAddress, refundAddress }` → `Swap`
- Validates every input, then calls `/quote` with
  `X-Idempotency-Key: blitz-swap:<sha256(uid:idempotencyKey)[0..32]>`, the same
  key on every retry, so a timeout never creates a second quote.
- Global budget: at most 300 swap quotes a minute across all users, half of
  Orchestra's 600/min per-key limit, which Lightning/POS invoices and stablecoin
  sends share. Over budget is `unavailable` (retryable). The counter is in-memory,
  which is enough for the single PM2 process.
- Fails closed: a quote without a valid Spark `depositAddress` or a parseable
  `expiresAt` is `unavailable`.
- `swapId = <quoteId>.<tag>`, where `tag = base64url(HMAC-SHA256(key, uid + ":" + quoteId))[0..22]`.
  The key is `blitz-swap-id:` + `SWAP_ID_SECRET`, falling back to
  `FLASHNET_API_KEY`. The swapId binds the swap to its creator, because
  Orchestra's server key reads every Blitz order. Rotating the key orphans swaps
  that are in flight.

### submitSwapDeposit `{ swapId, depositTxId, sourceAddress }` → `Swap`
Checks swap ownership first: another user's id, or a tampered one, is
`not_found`; a malformed one is `invalid_request`. Neither reaches Orchestra. Then
it calls `/submit` with key `blitz-submit:<quoteId>:<depositTxId>`. A 503
`xchain_deposit_pending` is not an error (the swap stays pending). This call is
optional, because Spark deposits are auto-detected.

### getSwap `{ swapId }` → `Swap`
Same ownership check, then `/status?quoteId=`. A 404 means no order exists yet,
returned as `awaiting_deposit`. The device resubmits a deposit it knows about
(see §5).

### Swap model
```
{ swapId, routeId, status, amountIn, estimatedOut, minAmountOut, amountOut,
  fee:{amount,asset}, depositAddress, expiresAt, recipientAddress,
  destinationTxId, refundTxId, refundAmount, errorCode }
```
`getSwap` returns only the order's live fields, so the device merges them over
the quote it holds. `status` ∈ `awaiting_deposit | processing | refunding |
completed | refunded | failed | expired`. Mapping: processing, confirming,
awaiting_approval, swapping, bridging, delivering and unfulfilled →
`processing`; completed and fallback_delivered → `completed`.

### Not built (from the first version)
`listSwaps`, Firestore records and the reconciler. Swap history comes from local
rows, and the device's status poller does the reconciler's job for its own swaps.

## 5. Mobile

- New `app/functions/spark/orchestraSwaps.js`: thin `fetchBackend` wrappers plus
  `runSwap()`. It calls createSwap (retrying network failures with the same
  idempotencyKey), checks the quote (not expired, `estimatedOut` within 1% of the
  shown estimate), sends the deposit once (never auto-retried), writes a pending
  local row (`isFlashnetStablecoin: true, swapId`), calls submitSwapDeposit
  (best-effort), then polls getSwap every 3 s up to a deadline.
- Backend calls always use the main account's contacts keys. Deposit and refund
  go to the active wallet's Spark address (sub-accounts included).
- `runSwap` options:
  - `requiredOut` / `maxAmountIn` (swap-then-pay, gifts): if the quote's
    guaranteed minimum can't cover the output, the quote is re-sized once, up to
    the balance; otherwise nothing is sent (`price_changed`).
  - `onQuote` runs before the deposit, and nothing is sent if it throws.
  - `onDeposit` runs after the deposit.
  - A deposit whose send outcome is unknown is remembered by send intent
    (`unknownSwapDeposits`). Its row is written once the intent resolves.
  - The payout is detected by transfer id, by token txHash or payment id, or by
    a payment of the exact amount received since the deposit. This works
    whichever id format Orchestra reports.
- `restore.js` `checkFlashnetStablecoinStatusLogic`: rows with `swapId` use
  `getSwap`, and the existing finalize/refund-row logic is reused.
  - Every check is recorded. A row is polled every tick for its first 10 checks,
    then every 5 min.
  - A row is tracked for 7 days before it is marked failed.
  - A known deposit is resubmitted while the status is `awaiting_deposit`, at
    most every 5 min.
- Price: routes and price refresh every 60 s, and the backend price is at most
  60 s old. A saved price older than 1 h is not used at startup.
- LN→USD auto-swap: the quote is recorded on the request (`autoSwapId`,
  `autoSwapExpiresAt`, then `autoSwapDepositTxId`) before any funds move. A
  request with a recorded quote is retried only after `getSwap` shows its deposit
  never landed or was refunded.
- `flashnetContext`: no SDK init, pool poll or clawback monitor. Price comes from
  the USD market rate, and limits from getSwapRoutes. The auto-swap uses
  `runSwap`.
- `flashnet.js`: the SDK-backed functions are replaced by backend-backed ones with
  the same names and return shapes where call sites depend on them
  (`simulateSwap`, `executeSwap`, `swapBitcoinToToken`, `swapTokenToBitcoin`,
  `getUserSwapHistory`). The SDK-only helpers are deleted.
- Remove `@flashnet/sdk`, `breezFlashnetWallet.js`, `initializeFlashnet`,
  `getFlashnetClient` and the `jest.mock('@flashnet/sdk')` lines.
  `sparkInformation.didConnectToFlashnet` stays so its consumers don't change; it
  now means "swap service ready" (market price available).

## 6. Future Spark-to-Spark routes

A new route is one `SWAP_ROUTES` entry (`id`, Orchestra chain/asset pair,
`provider`, `recipientPolicy`). It appears to the app only if Orchestra's live
limits list it. Swap-and-send to another Spark address is the same contract with
`recipientPolicy: "any"`. A non-Orchestra provider adds a branch where swaps.js
calls Flashnet. The app contract (route id, Swap model, statuses) does not change.

## 7. Known limits

- SDK-era swaps don't appear in the new SwapHistory (still in the tx list), and
  a restore from seed no longer labels SDK-era swap legs.
- Funds stuck in an AMM pool by an old SDK swap can no longer be clawed back from
  new builds (old builds still can). **Support procedure:** the new build can't
  reclaim these funds, and a clawback needs the user's own identity key. When a
  user reports a missing pre-upgrade swap, escalate it to Flashnet with the
  transfer id from the user's transaction list.
- Unconfirmed until a live order is seen:
  - the fee asset Orchestra reports per route (the app converts either);
  - the USDB payout `sparkTxHash` format (the app matches it either way).
- Old app builds keep using the SDK directly until Flashnet turns it off.
