# Audit: `@flashnet/sdk` → Orchestra swaps migration

Date: 2026-12-15. Written as a review-only audit. Afterwards the owner approved fixing H2–H4 and M1–M5; see **§6.7 Fix status** (uncommitted changes in both repos). Sections 6.1–6.6 describe the code as audited, before those fixes.

Scope:
- Mobile: `BlitzWallet` branch `fix_flashnet`, commit `1c1b483de` ("initial migration"), compared with `main` (`82be91ea1`).
- Backend: `blitz-vps-proxy` `main`, commits `233d0be`, `b6fd006` and `9597bbe` (`handlers/app-firebase-functions/swaps.js` plus route wiring in `index.js`).
- Orchestra docs (docs.flashnet.xyz, read 2026-12-15): create-quote, submit-deposit-proof, get-order-status, estimate, limits, overview, authentication, errors, rate-limits, orchestra/quotes and orchestra/status. Not read: pricing, fees, SSE and webhooks.
- Design spec: `docs/superpowers/specs/2026-12-15-flashnet-orchestra-swaps-design.md`.

How each claim was checked: **[X]** verified by running code (tests or a mocked script), **[S]** static code analysis, **[D]** supported by the Orchestra docs, **[I]** inferred but not verified (needs a live check).

---

## 6.1 Executive summary

- **Overall:** the migration is careful in its core money path. The mobile `runSwap` (`orchestraSwaps.js`) never auto-retries a deposit. It uses one idempotency key for all quote retries, checks the quote amount and remaining lifetime before sending funds, and reports "pending, funds safe" rather than failure once funds have left the wallet. The backend validates every input, restricts routes to an allowlist, never leaks provider errors, and logs codes only. Both test suites pass (details in §5).
- **Behavioral parity:** not fully kept. The biggest changes are: (1) the price used to **size** swaps is now a backend spot price that can be up to 1 h old, where before it was the live pool price; (2) the fee unit is assumed rather than read from the response; (3) execution changed from synchronous to asynchronous, and the code around it (auto-swap orphan recovery, spend-and-replace, swap-then-pay errors) was built for the synchronous model.
- **Security:** the new backend has no **per-user swap ownership**. Any authenticated user can read status for, or submit a deposit proof against, any quoteId under Blitz's partner key (verified by execution). Impact is limited because quoteIds are not guessable and Orchestra checks deposits. The device now also sends funds to a **backend-supplied deposit address without validating it**. That is a new trust in the VPS.
- **Financial integrity:** no path was found that loses funds outright. Several paths can **silently underpay a recipient**, **run a swap the user did not ask for**, or **leave a swap's final state unrecorded**.
- **Production-ready?** At audit time, **not yet**. **After the fixes in §6.7:** the code is complete for every HIGH and MEDIUM finding, and H1 is confirmed live. Release is gated only on owner-run steps: one small test-wallet BTC→USDB swap (M6, which the code already handles for any id format), device QA, and a joint backend and app deploy.
- **The backend deviates substantially from the approved design** (§6.4). The spec calls for Firestore swap records, uid ownership, a reconciler, resubmit-on-404 and `listSwaps`. The implementation is a stateless pass-through, and `swapId` is Orchestra's `quoteId`. Its header says this is deliberate (`swaps.js:6-7`), but the spec still reads "approved design".

| # | Severity | Title | Status |
|---|---|---|---|
| H1 | HIGH | Swap fee unit ignored (`fee.asset`); mobile and backend fixtures disagree | Potential [S][I] |
| H2 | HIGH | Swap sizing uses a ≤1 h-old spot price; drift silently underpays recipients | Confirmed path [S] |
| H3 | HIGH | Spend-and-replace permanently skips replacements when the price isn't loaded at effect setup | Confirmed [S] |
| H4 | HIGH | Auto-swap orphan recovery (2 min) can re-swap after an app restart → unrequested second swap | Confirmed path [S] |
| M1 | MEDIUM | Backend has no swap ownership; any user can query or submit any quoteId | Verified [X] |
| M2 | MEDIUM | Swap-then-pay "pending" shows as failed, with copy implying it will complete; resend is allowed | Confirmed [S] |
| M3 | MEDIUM | Auto-swap retries after `failed` / `expired` even though funds already left the wallet | Confirmed path [S], outcome [I] |
| M4 | MEDIUM | Swap rows display as Failed after 21 failed checks (~40 min of errors); no resubmit on 404 | Confirmed [S] |
| M5 | MEDIUM | `deposit_unknown` writes no local row, so the swap is untracked | Confirmed [S] |
| M6 | MEDIUM | USDB payout detection depends on an undocumented `sparkTxHash` format | Unknown [I][D] |
| M7 | MEDIUM | Device sends funds to a backend-supplied deposit address without validating it | Confirmed [S] |
| M8 | MEDIUM | The shared partner quote limit can be drained with cheap accounts | Potential [S][D] |
| M9 | MEDIUM | SDK-era funds stuck in an AMM pool are no longer clawed back by new builds | Confirmed (documented limit) [S] |
| L1–L8 | LOW | See §6.2 | |
| N1 | HIGH | Found while fixing: a successful `runSwap` returned the `getSwap` payload, which has no `amountIn` | Verified [X], fixed |

---

## 1. Migration map

### 1.1 Files

**Mobile (50 files changed):** new `app/functions/spark/orchestraSwaps.js`. Rewritten: `app/functions/spark/flashnet.js` and `context-store/flashnetContext.js`. Deleted: `app/functions/spark/breezFlashnetWallet.js`, plus `initializeFlashnet` and `getFlashnetClient` in `spark/index.js`. Call sites changed: `payments.js`, `bulkPaymentFunctions.js`, `spendAndReplace.js`, `restore.js`, `transactions.js`, `swapAmountUtils.js`, `swapFlowHalfModal.js`, `createGiftDuration.js`, `AddMoneyToSavingsHalfModal.js`, `AccountTransferHalfModal.js`, `paymentValidation.js`, `useSendPaymentDetails.js`, `addressGeneration.js`, `expandedTxPage.js`, `keys.js` and `sparkContext.js` (where `didConnectToFlashnet` was removed). Also 9 locale files, and `package.json` / `yarn.lock` (SDK removed). Tests: 16 files, 2 of them new (`orchestraSwaps.test.js`, `flashnetSwapShims.test.js`). No test file was deleted. Leftover SDK references (`@flashnet/sdk`, `getFlashnetClient`, `findBestPool`, clawback helpers, `isSwapInFlight`, `togglePoolInfo`): **none** [S]. `metro.config.js`, `web-shims/` and `patches/` hold no SDK shims [S].

**Backend:** new `swaps.js` (382 lines) and `swaps.test.js`. `index.js` adds 5 owner routes. `flashnet.js` is unchanged apart from exporting `flashnet`, `flashnetErr` and `SPARK_ADDR_RE`. Configuration: `FLASHNET_API_KEY` (a server key) and `FLASHNET_SWAP_APP_FEE_BPS` (default 50).

### 1.2 Operation map

| Operation | Previous (SDK, on device) | New mobile | New backend → Orchestra |
|---|---|---|---|
| Price | `findBestPool` → `pool.currentPriceAInB`, polled every 30 s (`main:flashnetContext`) | `getSwapRoutes().btcUsdPrice / 100` → `poolInfo.currentPriceAInB`, refreshed every 10 min (`flashnetContext.js:582,609`) | `deps.getBtcPrice('usd')`: Coinbase → Kraken → Bitfinex, cached 1 h (`btcPriceCache.js:14`) |
| Limits | `getMinAmountsMap()` | `getSwapRoutes().routes[].minAmountIn` | `GET /v1/orchestration/limits` (cached 5 min) ∩ `SWAP_ROUTES` |
| Simulate | `client.simulateSwap` (amountOut, priceImpact, feePaidAssetIn) | `simulateSwap` → `estimateSwap` (`flashnet.js:189-227`); `priceImpact: '0'` | `GET /estimate` (exact_in, slippage 50); `estimatedOut` reduced by `appFeeBps` |
| Execute | `client.executeSwap`: synchronous, `minAmountOut` from a fresh simulation, slippage 100 bps (modal: user value, default 5 %), integrator fee 50 bps to `BLITZ_SPARK_PUBLICKEY` | `executeSwap` → `runSwap`: createSwap ×3 → validate → deposit once → pending row → submit (best effort) → poll getSwap every 3 s for 90 s → `waitForSwapCompletion` (60 s) | `POST /quote` (key `blitz-swap:sha256(uid:key)`, affiliate `mobile_send` / `dynamic_fee`, slippage 50) |
| Submit | n/a (inside the SDK) | `submitSwapDeposit` (fire and forget) | `POST /submit` (key `blitz-submit:<quoteId>:<tx>`); 503 `xchain_deposit_pending` treated as OK |
| Status | n/a (synchronous) | `getSwap` in `runSwap` and in the `restore.js` poller | `GET /status?quoteId=`; 404 → `awaiting_deposit` |
| History | `client.getUserSwaps` (server-side, per identity) | Local SQLite: completed rows with `swapId` and `orchestraCompleted` (`transactions.js:459`) | none (spec's `listSwaps` not built) |
| Refund / recovery | SDK auto-clawback on error, plus a clawback monitor every 25 s (`listClawbackableTransfers` / `requestManualClawback`) | Removed. Relies on Orchestra's automatic refund to `refundAddress` | none |
| Errors | `FlashnetError` metadata + i18n | Code → i18n key map (`flashnet.js:99-147`) | In-band `{error:{code,message,retryable}}` |

---

## 2. Behavioral parity matrix

| Area | Previous SDK | New | Assessment |
|---|---|---|---|
| Request construction | Pool id from `findBestPool`; amounts as strings | Route id; amounts as integer strings, re-validated on the backend (`normAmount`) | Equivalent |
| Parameter validation | SDK + AMM | Backend: route allowlist, amount regex, Spark address regex, recipient == refund, live bounds | Intentional change (stricter) |
| Amount handling | `amountIn` exact | `amountIn` exact; `snapToFullUsdBalance` spends the whole balance when within 1¢ | Intentional (L6) |
| Price for sizing / display | Live pool price (30 s) | Spot price, ≤1 h old on the backend + 10 min app refresh + cache on disk | **Unintentional regression (H2)** |
| Fee calculation | `feePaidAssetIn` (call sites treat it as micros) | Orchestra `fee.amount` treated as micros whatever `fee.asset` says; app fee assumed at 50 bps | **Potential issue (H1, L4)** |
| Slippage | 100 bps (modal: user-set, default 5 %) | 50 bps fixed on the backend; the modal's slippage state is unused | Intentional change; more refunds expected |
| Price impact warning | Real `priceImpactPct`; warn >3 %, confirm >5 % | Always `'0'` (`flashnet.js:213`) | Regression (L1) |
| Transaction creation | One synchronous SDK call | Quote → deposit → async order | Intentional (architecture) |
| Status | Synchronous result | Poll 3 s / 90 s, then the restore poller with backoff | Intentional, but see M4, M6 |
| Error handling | SDK error metadata + clawback flags | Code map; "pending" is a distinct state | Mostly equivalent (M2, L2) |
| Retries | None on execute | Quote retried ×3 with the same key; deposit never retried | Equivalent / improved |
| Timeouts | SDK internal; 60 s completion wait | 60 s per backend call; createSwap up to ~3 min; poll 90 s + wait 60 s | Changed (L7) |
| Cancellation | n/a | n/a (no cancel API) | Equivalent |
| Persistence | Server-side swap history | Local rows only; restore from seed loses swap labels | Intentional (spec §7) |
| Recovery | Auto-clawback + monitor | Orchestra auto-refund; app polls about 40 min | **Changed (M4, M9)** |
| Auto-swap (LN→USD) | Synchronous; retry monitor | Async; 2-min orphan reset now shorter than swap duration | **Regression (H4, M3)** |
| Swap-then-pay | Swap → wait → pay | Swap → wait for `completed` → pay; pending = not paid | Intentional (spec decision 4); UX gap M2 |
| Spend-and-replace | Pool price, or `findBestPool` fallback | Context price only; missing price → terminal skip | **Regression (H3)** |
| Readiness flag | `didConnectToFlashnet` | `!!poolInfo.currentPriceAInB` | Intentional; deviates from spec (§6.4) |
| User experience | Seconds | Tens of seconds up to minutes; "pending" outcomes | Changed |

---

## 3. Security and trust model

### 3.1 Boundaries

| Boundary | Authenticates | Authorizes | Trusted data | Compromise impact |
|---|---|---|---|---|
| Device → VPS (`POST /app/<name>`) | Firebase ID token, revocation checked (`appCallable.js`) | `auth:"owner"`: uid == `uidFor(publicKey)`; per-IP and per-uid limits; ban check | Encrypted envelope (secp256k1 + AES); body is client-controlled | VPS compromise → it can return any `depositAddress` and the device pays it (M7) |
| VPS → Orchestra | Bearer `FLASHNET_API_KEY` (server key, all of Blitz) | Orchestra: partner scope | Orchestra responses (fields mostly passed through) | Key leak → an attacker can quote/read as Blitz and collect affiliate attribution; cannot move user funds |
| Per-user swap ownership | **none**: `getSwap` / `submitSwapDeposit` ignore uid (`swaps.js:321-382`) | none | Client-supplied `swapId` | Cross-user status read (M1) |
| Device → Orchestra deposit | Spark transfer signed by the user | Device decides | `depositAddress`, `amountIn` and `expiresAt` from the VPS | Funds go wherever the VPS says |

**Before:** the device trusted Flashnet's AMM API directly (pool from `listPools`, identity-key auth via the SDK). Blitz's servers were not in the swap path.
**Now:** the device trusts the Blitz VPS and Orchestra. The VPS holds a single partner key for all users and passes through Orchestra's deposit address. Pricing for sizing moved from Flashnet's pool to public spot exchanges via the VPS.

### 3.2 Authentication and authorization

- Every swap route is `owner`, so the uid must match the envelope public key [S] (`index.js:208-242`, `appCallable.js`). Client-supplied identifiers are never used for identity.
- `createSwap` binds its Orchestra idempotency key to the uid (`swaps.js:271`), so one user cannot replay or collide with another user's quote [S].
- **Missing:** after creation, nothing ties a quoteId to its creator (M1).
- `recipientAddress === refundAddress` is enforced (`swaps.js:262`), but neither address is checked against the caller's wallet. The caller funds the swap themselves, so this is not exploitable [S].

### 3.3 Financial integrity

- **Amount manipulation:** the client sets `amountIn`; the backend checks bounds; the device checks the quote's `amountIn` matches (`orchestraSwaps.js:234`) [S]. OK.
- **Quote substitution:** the device checks status, id, address, amount and remaining lifetime ≥15 s. The `expectedOut` price check (`:241-246`) is **never exercised**: no production caller passes `minAmountOut` (grep shows none) [S]. Price protection is therefore only Orchestra's 50 bps applied to a fresh quote. That matches the old SDK (which also re-simulated at execution), but the spec's "within 1 % of the shown estimate" is not implemented.
- **Duplicate submissions:** quote retries are idempotent; the deposit is never retried [S]. Duplicates *across app restarts* remain possible through the auto-swap monitor (H4).
- **Status spoofing:** status comes only from the VPS over an encrypted envelope [S]. A false "success" can't come from Orchestra alone, because `runSwap` also waits for the payout to land in the wallet (`waitForSwapCompletion`) before `didWork` (`:309-327`).
- **Ambiguous states:** see M2–M6.

### 3.4 Sensitive data

- The backend logs only the operation name and error code (`swaps.js:70`, `:100`) [S]. No addresses, uids or ids are logged.
- Provider ids are not exposed beyond the quoteId (which is the swapId).
- Mobile `console.log('Execute swap response', result)` (`swapFlowHalfModal.js`) logs swap ids. This predates the migration and holds no secrets.

### 3.5 Abuse scenarios

| Scenario | Supported by the code? |
|---|---|
| Call the handlers without the app | Needs a Firebase account whose uid matches the key. Anonymous accounts are cheap (`index.js:61`) → M8 |
| Modify request parameters | Validated; route allowlist; bounds; recipient == refund |
| Replay a successful createSwap | Returns the same quote (idempotent) — harmless |
| Read another user's swap | **Yes, if the quoteId is known** (M1, verified) |
| Submit a deposit proof for another user's quote | Accepted by the VPS. Orchestra requires a deposit that actually pays that quote (`xchain_deposit_mismatch`) [D], so funds can't be hijacked |
| Manipulate fees | `slippageBps` and affiliate are pinned server-side; the client can't change them |
| Excessive API use | Per-uid limits 20–120/min; the partner-wide quote limit is the weak point (M8) |

---

## 6.2 Findings

### H1 — Swap fee unit ignored; mobile and backend fixtures disagree
- **Severity:** HIGH (potential). **Repos:** both.
- **Evidence:**
  - Mobile treats every Orchestra fee as USDB micro-dollars: `flashnet.js:164-173` (`swapFeeMicros`), `:215-220`, `:267-274`. Call sites convert it with `microsToSats` in both directions: `processSparkAddress.js:246-247, 308-309`, `createGiftDuration.js:291-301, 511-525`, `payments.js:573-590`, `swapFlowHalfModal.js:642-644, 810-816`, `flashnet.js:729-731` (`completeSwapConfirmation`).
  - Backend fixtures say the BTC→USDB fee is in **BTC**: `swaps.test.js:109` and `:358` (`feeAsset: "BTC"`).
  - Mobile fixtures say it is in **USDB**: `flashnetSwapShims.test.js:43, 67`.
  - `fee.asset` is passed through by the backend (`swaps.js:242-245`) and never read by the mobile app.
- **Previous:** SDK `feePaidAssetIn` was consumed as micros at the same call sites.
- **Current:** if Orchestra reports the BTC→USDB fee in sats, a 250-sat fee is read as 250 micros ($0.00025). The fee then shows as roughly 1000× too small at $100k/BTC, and fee-padded swap inputs are undersized (`createGiftDuration.js:511-519`, `processSparkAddress.js:308-310`). Undersized inputs feed into the silent-underpay logic in H2.
- **Scenario:** a BTC-balance user pays a USDB-receiving Spark address. `satFee` ignores the Orchestra fee, so the swap input only covers amount + 0.5 %, and `payments.js:469-473` then sends `amountOut` < requested to the recipient.
- **Fix:** read `fee.asset` and convert by asset in `swapFeeMicros`. Make one repo's fixture authoritative after a live `/estimate` + `/quote` per route. Consider having the backend return the fee in a declared, normalized unit.

### H2 — Swap sizing uses a ≤1 h-old spot price; drift silently underpays recipients
- **Severity:** HIGH. **Repos:** both.
- **Evidence:**
  - Backend price cache rotation is 1 h (`btcPriceCache.js:14`); `getSwapRoutes` returns it (`swaps.js:188, 209`).
  - The app refreshes every 10 min (`flashnetContext.js:59, 609`) and reloads a price from disk at startup with no age limit (`:114-130`).
  - Swap-then-pay sizes the USD input from that price: `processSparkAddress.js:165-170` → `usdToBtcSwapAmountIn` (`swapAmountUtils.js:167-183`, with only a 0.45 % buffer `EXPLICIT_FEE_SEND_BUFFER`).
  - The send then caps at what the swap produced: `payments.js:493-497` (`finalSatAmount = amountOut >= amountSats ? amountSats : amountOut`), and the same for USDB at `:469-473`.
- **Previous:** sizing used the AMM's own price, polled every 30 s, which matched the price the swap executed at.
- **Current:** sizing uses Coinbase/Kraken spot (a different source than Orchestra's execution) that can be up to ~70 min old. A drift above ~0.45 % (plus 0.5 % slippage) yields `amountOut < amountSats`. The recipient is underpaid with no error. The same price also sizes spend-and-replace (`spendAndReplace.js:131+`), gifts, savings, pools and USDB sends priced in sats (`usdbSendMicros`).
- **Scenario:** BTC rises 1 % within the cache hour. A user pays 100,000 sats from USD. The swap returns about 99,400 sats, the recipient receives 99,400, and the tx shows success.
- **Fix:** size from the live `estimateSwap.estimatedOut` (solve amountIn for the target out, or pad by the estimate ratio); or fail the send when `amountOut < amountSats` instead of capping; or shorten the backend USD TTL for swap use (≤60 s). At minimum, put an age limit on the disk-cached price.

### H3 — Spend-and-replace permanently skips replacements when the price isn't loaded at effect setup
- **Severity:** HIGH. **Repo:** mobile.
- **Evidence:**
  - `spendAndReplaceContext.js:23` reads `poolInfoRef` (now the `poolInfo` *value*, `flashnetContext.js:648`) and captures it in the effect closure (`:105-113`). The effect deps (`:137-143`) do not include it.
  - `spendAndReplace.js:126-131` returns `{status:'skipped', reason:'no_price'}` when `currentPriceAInB` is missing; `:294-300` resolves 'skipped' as **terminal, never reprocessed**.
- **Previous:** the closure was also stale, but `runSpendAndReplace` fell back to `findBestPool` (`main:spendAndReplace.js`), so later events still got a live price.
- **Current:** if the SAR effect is set up before a price exists (fresh install, restore, sign-in with no `swapPoolInfo` on disk, backend slow), every SAR intent in that session is terminally skipped.
- **Scenario:** the user restores a wallet with SAR enabled and spends BTC within the first seconds or minutes. The replacement never happens and is never retried.
- **Fix:** read the price through a real ref or getter (e.g. `getSwapMarketPrice()` from `orchestraSwaps.js`). Treat `no_price` as `retry` (release the claim), not as terminal.

### H4 — Auto-swap orphan recovery can re-swap after an app restart
- **Severity:** HIGH. **Repo:** mobile.
- **Evidence:**
  - `flashnetContext.js:455-486`: a row with `swapExecuting` older than `EXECUTION_TIMEOUT = 2 min` (`:458`) is reset and `handleAutoSwap` runs again (`:500`).
  - `runSwap` can legitimately run createSwap (3 × up to 60 s, `handleBackend.js:8`) + poll 90 s + payout wait 60 s (`orchestraSwaps.js:186`, `waitForSwapCompletion.js:4`).
  - The in-session guard `triggeredSwapsRef` is memory only.
  - The lightning-request row never records the swapId or deposit tx, so the monitor can't tell "already deposited".
- **Previous:** `executeSwap` finished in seconds, so the window between deposit and `completedSwaptoUSD: true` was tiny.
- **Current:** if the app is killed or the OS suspends it during the ~90–330 s window after the deposit, then on next launch (after 2 min) `handleAutoSwap` swaps `txDetails.totalValue` sats **again**, from whatever BTC the wallet holds.
- **Scenario:** a Lightning receive with auto-convert. The user backgrounds the app and it is killed mid-poll. On reopen, the monitor converts a second equal amount of the user's BTC to USD (fees ~0.5 % or more).
- **Fix:** persist `swapId` / `depositTxId` on the lightning-request row before or right after the deposit (`updateSparkTransactionDetails`), and have the monitor consult `getSwap` instead of re-executing. Set `EXECUTION_TIMEOUT` above the worst-case runtime.

### M1 — Backend has no swap ownership
- **Severity:** MEDIUM. **Repo:** backend. **Status:** verified by execution.
- **Evidence:**
  - `swaps.js:366-382` (`getSwap`) and `:321-346` (`submitSwapDeposit`) never read `uid`.
  - The Orchestra server key reads any order of the Blitz partner (docs: errors.md, `not_found` = "different partner's resource"; status.md "Server-key reads do not require a read token").
  - Spec §4 requires "The record under the caller's uid (anything else is `not_found`)".
  - Mocked execution: as uid `attacker`, `getSwap({swapId:'victim_quote_id'})` returned the victim's `status`, `amountOut` and `destinationTxId`, and `submitSwapDeposit` forwarded a submit upstream.
- **Impact:** information disclosure (amounts, tx ids) and unsolicited submits, *if* a quoteId leaks (logs, support screenshots — the tx details sheet shows `quoteId`, `expandedTxPage.js:76-82`). No fund theft, because Orchestra validates the deposit.
- **Fix:** store `quoteId → uid` at createSwap (a single Firestore doc, or an HMAC-signed swap token returned to the client) and check it in getSwap and submit. Or implement the spec's `blitzSwaps/{uid}` records.

<details><summary>Repro (mocked; no network)</summary>

```js
process.env.FLASHNET_API_KEY = 'test';
const { getSwap, submitSwapDeposit } = await import('<blitz-vps-proxy>/handlers/app-firebase-functions/swaps.js');
const res = (s, b) => ({ ok: s < 300, status: s, json: async () => b, text: async () => JSON.stringify(b) });
const deps = { getBtcPrice: async () => ({ value: 1e5 }),
  fetchWithTimeout: async url => url.includes('/status')
    ? res(200, { order: { status: 'completed', amountOut: '29800000', sparkTxHash: 'victim-payout' } })
    : res(200, { orderId: 'o1', status: 'processing' }) };
console.log(await getSwap({ swapId: 'victim_quote_id' }, { uid: 'attacker', deps }));
// → { swapId:'victim_quote_id', status:'completed', destinationTxId:'victim-payout', amountOut:'29800000', ... }
```
</details>

### M2 — Swap-then-pay "pending" shows as failed, with copy implying it will complete
- **Severity:** MEDIUM. **Repo:** mobile.
- **Evidence:** `payments.js:432-439` rewrites `pending` to `outcome:'failed'`. `sendReviewScreen.js:600-623` then shows a final failure with resend allowed. The message is `swapPendingMessage` ("Your swap is still processing… it should complete shortly").
- **Current:** the payment is **never sent** (spec decision 4), but the copy reads as if it will be, and the user's funds are left converted to the other asset.
- **Scenario:** a user paying a merchant reads "should complete shortly", waits, the merchant is never paid, and the user's USD is now BTC. Resending starts a second swap.
- **Fix:** add a dedicated message ("Payment not sent. Your $X is being converted to BTC and will appear in your balance"), and don't offer a one-tap resend until the swap resolves.

### M3 — Auto-swap retries after `failed` / `expired` although funds left the wallet
- **Severity:** MEDIUM. **Repo:** mobile.
- **Evidence:**
  - `runSwap` returns `didWork:false, fundsMoved:true` for `refunded|failed|expired` (`orchestraSwaps.js:329-339`).
  - `flashnetContext.js:356-367` treats it as retryable (`swapExecuting:false`, triggered id cleared), and the monitor re-runs it.
  - Docs: `expired` means "expired without deposit" and "Eligible late funding for variable quotes uses refreshed pricing" [D]. `failed` may need operator recovery (`refund_address_missing`) [D].
- **Impact:** a second conversion of other BTC while the first deposit's refund or late execution is still outstanding [I].
- **Fix:** only retry when `fundsMoved` is false, or after a refund is observed (`refundTxId` present / `refunded`). Mark `failed` / `expired` with funds moved like `pending`.

### M4 — Swap rows stop polling after ~40 min, display as Failed, and are never resubmitted
- **Severity:** MEDIUM. **Repo:** both.
- **Evidence:**
  - `restore.js:121-134` and `:178-196`: runcount only goes up when a check **errors** (a non-terminal status returns `null`, so nothing is written). After 21 failed checks (about 40 min of errors with backoff) the row is forced to `completed` without `orchestraCompleted`. `isOrchestraSwapFailed` (`orchestraLightning.js:92-105`) then renders it as **Failed**, and polling stops. *(Corrected after the first draft, which said 40 min of any polling.)*
  - The other side of the same code: a swap that stays non-terminal (`processing`, `awaiting_approval`) is never written, so it is polled on every 10 s tick for as long as it lasts.
  - The swap branch (`restore.js:154-171`) has no resubmit on 404. The legacy stablecoin path did (`flashnet.js:207-219` on the backend), and the spec required it (§4 getSwap).
  - The mobile submits once, fire-and-forget (`orchestraSwaps.js:289-295`).
- **Impact:** a slow or held swap (screening review, `awaiting_approval`, `refunding`) is shown as Failed, and its later completion or refund is never recorded. If Spark auto-detection missed the deposit and the single submit failed, nothing retries.
- **Fix:** keep polling swap rows at a low rate until a terminal status. Resubmit on `awaiting_deposit` when the row holds `depositTxId` / `sourceSparkAddress` (both are on the row).

### M5 — `deposit_unknown` writes no local row
- **Severity:** MEDIUM. **Repo:** mobile.
- **Evidence:** `orchestraSwaps.js:261-275` returns `pendingResult` before `writeDepositLeg` (`:281-288`).
- **Impact:** if the deposit actually went out, there's no row with `swapId`. The poller never tracks it, it's missing from SwapHistory, and the outgoing transfer and payout show unlabelled.
- **Fix:** write the pending row with the intent id or a placeholder before or regardless of the send result, keyed so Breez ingest can merge it.

### M6 — USDB payout detection depends on an undocumented `sparkTxHash` format
- **Severity:** MEDIUM (unknown). **Repo:** mobile.
- **Evidence:** `waitForSwapCompletion.js` matches non-UUID ids against `listPayments(...).details.txHash` from the last 600 s. Orchestra documents only the BTC format ("lowercase hyphenated UUID") [D]. Mobile tests mock this.
- **Impact if it differs:** every BTC→USDB swap returns `incoming_pending` after 60 s. Gifts and swap-then-pay then fail, and auto-swap confirmation linking never runs.
- **Fix:** run one live BTC→USDB swap, record the format, and add a fixture test.

### M7 — Device trusts the backend's deposit address without validation
- **Severity:** MEDIUM (architecture). **Repos:** both.
- **Evidence:** `orchestraSwaps.js:231-237` checks only that it's truthy. The backend checks only `!!q.depositAddress` (`swaps.js:294-299`).
- **Impact:** a compromised VPS (or a bug) can redirect every swap deposit. The same trust already existed for stablecoin sends, but swaps used to bypass the VPS.
- **Fix:** validate a mainnet Spark address format on both sides. Longer term, have Orchestra sign quotes, or verify the deposit address against an Orchestra read token on the device.

### M8 — The shared partner quote limit can be drained
- **Severity:** MEDIUM (operational). **Repo:** backend.
- **Evidence:** per-uid createSwap 20/min, per-IP 30/min (`index.js:223-228`). Anonymous accounts are free (`index.js:61`). Orchestra's per-key quote limit is 600/min shared across all Blitz users [D: rate-limits.md].
- **Impact:** about 30 IPs can starve all Blitz quotes, including stablecoin and Lightning sends.
- **Fix:** a global token bucket in front of `/quote`, and require a non-anonymous or funded wallet for swaps.

### M9 — SDK-era stuck transfers no longer clawed back
- **Severity:** MEDIUM. **Repo:** mobile. Documented in spec §7.
- **Evidence:** the clawback monitor was removed (`main:flashnetContext.js` `runRefundMonitor`).
- **Impact:** a user who upgrades while an SDK swap is stuck in a pool won't be refunded by the new build.
- **Fix:** ship one release that keeps a one-shot clawback sweep, or document a support procedure.

### LOW
- **L1:** `priceImpact` is always `'0'` (`flashnet.js:213`), so the >3 % / >5 % warnings in `swapFlowHalfModal.js:332, 545, 584` and `processSparkAddress.js` never fire. `slippagePercent` state (`swapFlowHalfModal.js:111`) is dead. Fix: remove the dead UI, or derive impact from the estimate against the market price.
- **L2:** `failed` / `expired` show "Swap failed" (`flashnet.js:131-133`) without saying the funds left the wallet or that a refund is pending.
- **L3:** the backend invents `expiresAt = now+120 s` when Orchestra's is unparsable (`swaps.js:313`). This fails open; it should fail closed.
- **L4:** the app fee is assumed: backend env 50 (`swaps.js:176-180`) and mobile `INTEGRATOR_FEE_BPS` (`flashnet.js:272`). Neither reads the real affiliate config, and `dynamic_fee` users get the same estimate.
- **L5:** `transformTxToPayment.js:156` still matches `FLASHNET_POOL_IDENTITY_KEY`. That is dead for new swaps; deposits go to per-quote addresses.
- **L6:** `snapToFullUsdBalance` (`swapAmountUtils.js:93-104`) makes USDB sends deliver up to 0.9999¢ more than typed. Intentional, but user-visible.
- **L7:** latency. The worst case before failure or pending is about 5.5 min (3×60 s create + 90 s + 60 s), compared with seconds before.
- **L8:** the design spec is out of date (§6.4).

### INFORMATIONAL
- Fee revenue moved from SDK integrator fees to `BLITZ_SPARK_PUBLICKEY` to Orchestra affiliate attribution (`mobile_send` / `dynamic_fee`).
- Slippage went from 100 bps to 50 bps (`9597bbe`, `swapAmountUtils.js:11`). Expect more `slippage_exceeded` refunds on large swaps.
- `didConnectToFlashnet` was removed and readiness is now "price known" (`paymentValidation.js:303`, `useSendPaymentDetails.js:164`). A cached disk price makes swaps "ready" before the backend answers.
- Old app builds keep using the SDK directly (spec §7).

---

## 6.3 Behavioral parity report
- **Preserved:** route coverage (BTC↔USDB), exact-in amounts, no deposit retry, error-to-i18n mapping for the main codes, swap rows and their links in the tx list, auto-swap trigger and its limits, USD→LN and spend-and-replace quotes (unchanged backend paths).
- **Changed intentionally:** asynchronous execution with pending states; a pay-only-after-completion rule; slippage 50 bps; price source; local swap history; balance snapping; readiness flag.
- **Changed unintentionally:** sizing price freshness (H2); fee units (H1, potential); SAR fallback (H3); orphan-recovery timing (H4); price-impact warnings (L1); final state of long-running swaps (M4).
- **Removed:** clawback monitor and manual clawback; server-side swap history; `findBestPool`, `getPoolDetails`, `listAllPools`, `checkSwapViability`, `calculateMinOutput`; user-set slippage.
- **New behaviors:** "pending, funds safe" outcomes; swap ids on payment details (`expandedTxPage.js:72-82`); backend bounds checks.
- **Not verifiable without live calls:** fee asset per route (H1), USDB `sparkTxHash` format (M6), whether `totalFeeAmount` includes `appFeeAmount`, behavior on late or expired deposits, overpayment handling.

## 6.4 Design vs implementation (spec `2026-12-15-flashnet-orchestra-swaps-design.md`)

| Spec | Implemented |
|---|---|
| Firestore `blitzSwaps/{uid}/swaps/{swapId}`, `swapId = sw_+sha256` | No storage; `swapId = quoteId` |
| uid ownership on getSwap | None (M1) |
| getSwap: 3 s refresh throttle, resubmit on 404, mark expired | Plain pass-through; 404 → `awaiting_deposit` forever |
| `listSwaps` | Not built (history is local) |
| Reconciler (60 s) | Not built |
| Slippage 100 bps | 50 bps |
| Price from `bitcoinPriceData` / `useMarketRate` | From `getSwapRoutes.btcUsdPrice` (same backend cache) |
| Device checks `estimatedOut` within 1 % of the shown estimate | Code exists, no caller passes it |
| `didConnectToFlashnet` stays | Removed (consumers updated) |

Either update the spec to the stateless design (and accept M1/M4), or build its server-side state, which closes M1 and M4 and most of H4.

## 6.5 Testing

**Run (2026-12-15):**
- Mobile swap/spark suites: `yarn test __tests__/functions/spark __tests__/accountTransferHalfModal.test.js __tests__/receiveBtcPage` → 39 suites, **395/395 pass**.
- Full `yarn test` → 234 suites pass, **3 fail** (`accumulationAddressLimit`, `useAccumulationAddressesCreate`, `db/handleBackend`). All three are in files this migration did not touch (`git diff --name-only main..HEAD`): missing exports in `accumulationAddresses` and a Babel parse error in the handleBackend test.
- `yarn lint` → 0 errors, 139 warnings (none checked against the migration).
- Backend: `node --test swaps.test.js flashnet.test.js index.test.js` → **76/76 pass**.

**Gaps (prioritized):**
1. A live sandbox / test-key run of `/estimate`, `/quote` and `/status` per route, to pin `feeAsset`, the `sparkTxHash` format and whether `totalFeeAmount` includes the app fee. This would turn H1 and M6 into fixtures.
2. `flashnetContext` auto-swap: orphaned `swapExecuting` after restart with a deposit already sent (H4); terminal `failed` with funds moved (M3).
3. `spendAndReplaceContext`: SAR fires before the price loads (H3).
4. Swap-then-pay with price drift → assert the send never delivers less than requested, or fails explicitly (H2).
5. Backend: a getSwap / submit ownership test (M1); unparsable `expiresAt` (L3); quote missing `depositAddress` or with an invalid address (M7).
6. `restore.js` swap branch: long `processing` → never shown as Failed while non-terminal (M4); resubmit on `awaiting_deposit` with a known deposit.
7. `runSwap` `deposit_unknown` writes a trackable row (M5).
8. Fee conversion per asset in `swapFeeMicros` for both directions (H1).

Existing new tests (`orchestraSwaps.test.js`, `flashnetSwapShims.test.js`, `swaps.test.js`) mostly check mocked shapes. They don't exercise the flows above, and the two repos' fixtures contradict each other on `feeAsset`.

## 6.6 Remediation roadmap

1. **Must fix before production**
   - H1: verify the fee asset live, then make `swapFeeMicros` asset-aware (`app/functions/spark/flashnet.js`).
   - H2: size swaps from `estimatedOut`, or fail rather than cap the send (`processSparkAddress.js`, `swapAmountUtils.js`, `payments.js:469-497`). Shorten the swap price TTL (`btcPriceCache.js` or a swap-specific fetch). Put an age limit on the disk price (`flashnetContext.js:114-130`).
   - H3: use a live price getter; make `no_price` a retry (`spendAndReplaceContext.js`, `spendAndReplace.js:126-131`).
   - H4: persist swapId on the lightning-request row; have the monitor check `getSwap` and raise `EXECUTION_TIMEOUT` (`flashnetContext.js:455-500`).
   - M6: verify the USDB payout id format live.
2. **Immediately after**
   - M1: store quoteId→uid and check it (`swaps.js`).
   - M2: correct the copy and block resend while pending (`payments.js`, `sendReviewScreen.js`, locales).
   - M3: don't retry when funds moved (`flashnetContext.js:356-367`).
   - M4: non-terminal polling plus resubmit (`restore.js`).
   - M5: write the row before / despite an unknown send (`orchestraSwaps.js`).
   - L3: fail closed on `expiresAt`.
3. **Recommended:** M7 address validation; M8 global quote budget; L1 remove the dead slippage and impact UI or reimplement it; L2 refund-aware copy; L4 read the real affiliate fee; L5 remove the dead pool-key matching.
4. **Future architecture:** move swap state server-side as the spec intended (records + reconciler + webhooks/SSE instead of polling). Orchestra's docs recommend webhooks in production. Consider client keys plus quote read tokens, so the device can verify status and deposit address directly with Orchestra instead of trusting the VPS.

## Review checklist
- [x] Both repos inventoried; diff reconstructed from `main..1c1b483de` and backend history
- [x] Old SDK behavior reconstructed from `main:app/functions/spark/flashnet.js` and `main:context-store/flashnetContext.js` (the SDK's own source at github.com/flashnetxyz/ts-sdk was not read; behavior was inferred from how the app used it)
- [x] Every migrated operation mapped (§1.2)
- [x] Paths traced: swap modal, swap-then-pay, bulk/split, gifts, auto-swap, spend-and-replace, restore poller, savings/pools estimates, receive padding
- [x] Backend handlers + auth wrapper + rate limits reviewed
- [x] Checked against Orchestra docs (pages listed in Scope)
- [x] Tests run; one ownership claim verified by mocked execution
- [ ] Open: live confirmation of fee asset, USDB payout id format, late-deposit and overpayment behavior

---

## 6.7 Fix status (after the audit)

The owner chose "fix HIGH + MEDIUM, with tests, without committing". Every change below is **uncommitted**: BlitzWallet `fix_flashnet` and `blitz-vps-proxy` `main`. Nothing ran against production Orchestra and no funds moved.

| # | Status | What changed |
|---|---|---|
| H1 | **Resolved; checked live** | The fee is converted by its asset everywhere: `orchestraFeeMicros` in `flashnet.js` treats a BTC or sats label as sats × price and anything else as USDB micros. It is used in `simulateSwap`, `executeSwap` and swap history, and `swapFeeAsset` is now stored on the rows. **Live check (2026-12-15, read-only `GET /v1/orchestration/estimate`, no key needed):** both routes report `feeAsset: "USDB"` with 6 decimals. BTC→USDB at 50,000 sats: `totalFeeAmount` 32169, which is $0.032169. USDB→BTC at $30: `totalFeeAmount` 30000, which is $0.03. Fees are therefore USDB micro-dollars in both directions, which the app handles correctly. The backend test fixture's `asset: "BTC"` is unrealistic but harmless. |
| H2 | Fixed | Backend: `getSwapRoutes` reads a price at most 60 s old (`getBtcPrice(..., { maxAgeMs })`). App: routes and price refresh every 60 s (was 10 min), and a saved price older than 1 h is ignored at startup. `runSwap` gains `requiredOut` / `maxAmountIn`: if the quote's guaranteed minimum can't cover what must be sent onward, it re-sizes the quote once (up to the balance). If it still can't, it sends nothing (`price_changed`). This is wired into swap-then-pay (both directions, unless the balance already caps the amount) and gift creation. |
| H3 | Fixed | Spend-and-replace uses the live swap price first. With no price at all it now returns `retry` and releases the claim; before, it was a terminal skip. |
| H4 | Fixed | The auto-swap records `autoSwapId` / `autoSwapExpiresAt` on the request **before** the deposit. If that write fails, nothing is sent. `autoSwapDepositTxId` is recorded after the deposit. Any request that already has a recorded quote is resolved through `getSwap` before any retry (`resolveRecordedAutoSwap`): completed or failed means done and never swapped again; refunded, expired, or no deposit 10 min past expiry means the quote is cleared and a retry is allowed; anything else waits. |
| M1 | Fixed | `swapId` is now `<quoteId>.<tag>`, where tag = HMAC-SHA256(uid:quoteId), 132 bits. `getSwap` / `submitSwapDeposit` reject another user's id or a tampered or bare one (`not_found` / `invalid_request`) without calling Orchestra. The key is the new optional env var `SWAP_ID_SECRET`, falling back to `FLASHNET_API_KEY`; rotating it orphans in-flight swapIds. |
| M2 | Fixed | A pending swap in swap-then-pay now says plainly that the payment was not sent and the funds are safe (`swapPendingPaymentNotSent`; English only, other locales fall back). |
| M3 | Fixed (with H4) | A failure after funds moved keeps `autoSwapId`, so the monitor asks Orchestra before any retry. |
| M4 | Fixed | Swap rows are tracked for 7 days from `createdAt`, not 21 checks. Each non-terminal check is recorded, so polling backs off to every 5 min after 10 checks; it no longer polls every tick. While the status is `awaiting_deposit` and the row knows the deposit, the app resubmits it (at most every 5 min per swap). A 7-day timeout is stamped with the Failed marker. |
| M5 | Fixed | A `deposit_unknown` send is remembered locally (`unknownSwapDeposits`, keyed by send intent). Each status pass checks the intent: once a payment exists, the swap row is written and the poller takes over. A provably failed intent, or one older than 7 days, is dropped. |
| M7 | Fixed | The backend rejects a quote whose deposit address isn't a Spark address, or whose `expiresAt` doesn't parse (no more 120 s fallback). |
| L3 | Fixed | (Covered by the `expiresAt` change above.) |
| N1 | Fixed | A successful swap's result is now the quote merged with the order status, so `amountIn`, `estimatedOut` and the fee are no longer lost before the swap modal and realized-price code read them. |
| M6 | **Fixed for any id format; live check recommended** | `waitForSwapCompletion` takes the payout as landed if it matches any of: a Spark transfer id, a token `txHash`, a payment id `{hash}:{vout}`, or a payment of exactly `amountOut` received since the deposit. It works whichever format Orchestra uses. One live BTC→USDB order would confirm the direct match, so the amount fallback isn't the path in use. |
| N2 | Fixed | Found in the Orchestra fee docs: a quote's `totalFeeAmount` already includes `appFeeAmount`, yet `executeSwap` added the 0.5% app fee again for USDB→BTC. This only affected the fee shown and recorded. The executed fee no longer adds it; `/estimate`, which omits the affiliate fee, still does. |
| M8 | Fixed | The backend gives swaps at most 300 quotes a minute across all users, half the shared 600/min key, so createSwap abuse can't starve Lightning/POS invoices or stablecoin sends. Swaps over budget are `unavailable` (retryable). The counter is in-memory, which suits the single PM2 process. Not done: making swaps require a non-anonymous account. |
| M9 | Documented | The new build can't do a clawback, which needs the SDK and the user's key. The spec §7 now gives a support procedure. |
| L2 | Fixed | A `failed` swap now says that funds which already left the wallet can be recovered through support (`swapFailedFundsHeld`). `refunded` already says the funds were recovered, and `expired` means no deposit was made. |
| L8 (spec) | Fixed | The spec now describes the stateless design that was built: HMAC-bound swapIds, the quote budget, the device-side poller and the auto-swap recording, and lists what wasn't built. |
| L1 | Won't fix now | The `priceImpact` warnings stay off. A market-vs-quote impact would include fees, and the fee unit isn't live-confirmed yet (H1), so it could block small swaps by mistake. The real protection is the `minAmountOut` / `requiredOut` guard. |
| L4–L7 | Accepted | Design and latency notes, with no safety impact. L5's legacy pool-key match still labels old rows. |

**New backend env (optional):** `SWAP_ID_SECRET`.

**Deploy order:** the swapId format changed. Deploy the backend and the app together. A swapId issued by the old backend fails the new validation, and old-format ids from an earlier build of this unreleased branch would stop resolving.

**Checks run (2026-12-15):**
- Mobile `yarn test`: 236 suites passed (5620 tests), 3 failed: `accumulationAddressLimit`, `useAccumulationAddressesCreate` and `db/handleBackend`. Running those 3 suites on `main` gives the same 11 failing tests, so they predate the migration and are unrelated to it.
- Mobile `yarn lint`: 0 errors, 139 warnings (same as before the fixes).
- Backend `npm test` (`node --test`): 435/438 pass. The same 3 tests fail on clean `HEAD` and at `233d0be~1`, before the first migration commit (customToken IP limit, invoice in-memory lock, tips-pool "No pool exists"). They are unrelated to swaps.
- New tests:
  - mobile `resolveRecordedAutoSwap.test.js`;
  - `runSwap` resize, onQuote, onDeposit and unknown-deposit tests;
  - fee-asset conversion;
  - poller tests for tick backoff, the 7-day timeout and throttled resubmit;
  - spend-and-replace live price and retry;
  - payout matching for each id format, including the amount fallback and its time and amount guards;
  - the backend global quote budget;
  - backend ownership, tamper and secret tests, junk address or expiry tests, and price max-age tests.
- Not run: device or E2E (Maestro) flows, and anything against live Orchestra.

**Orchestra docs checked after the fixes** (fees.md, pricing.md, status.md, create-quote, estimate, get-order-status, all read 2026-12-15):
- The docs say fees are in `feeAsset`, a plain string; the only example is the destination asset ("USDC"). Nothing pins the value for Spark routes. The app treats exactly `BTC` / `sat` / `sats` as sats and anything else, including a token id, as USDB micros.
- `sparkTxHash` is documented only for BTC (a UUID). For token payouts the docs give no format and don't say it's filled in. The app now matches the payout by amount when no id comes back, instead of returning `destination_unknown`.
- `minimumAmountOut` is the "enforced net recipient minimum when supplied by this route". It's optional. When it's missing, `requiredOut` falls back to `estimatedOut`, which isn't guaranteed, so the post-swap amount check in gifts and the balance check before sending stay as backstops.

**Release verdict (after fixes):** every HIGH and MEDIUM finding is fixed or documented. The code handles both possible answers to the two open Orchestra questions (H1 fee asset, M6 payout id), so neither can lose funds or block a swap. Three things remain, and none needs a code change:
1. ~~Read-only `/estimate` per route~~. Done: `feeAsset` is USDB on both routes (H1).
2. One small BTC→USDB swap with a test wallet, to confirm the payout id matches directly.
3. Device QA of manual swap, swap-then-pay (both directions), gift creation and the LN→USD auto-swap, including an app kill during a swap. Then deploy the backend and the app together.
