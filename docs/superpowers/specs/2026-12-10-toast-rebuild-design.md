# Toast system rebuild — design

Date: 2026-12-10 · Status: draft for owner approval
Prototypes: `audit/toast-proto/index.html` (payment card, compact toasts, themes), `audit/toast-proto/burst.html` (overlap + gestures). Served by the `fidelity` launch config at `http://127.0.0.1:8795/toast-proto/`.

## Intent

Replace Blitz's single white banner toast with one cohesive notification object: a theme-surface shape that springs out from a small pill, either into a large **Payment Received card** (modelled on the supplied screen recording) or into a **compact pill** for copy/success/error. One toast on screen at a time; a newer toast morphs the visible one into itself. The owner makes all UX calls; every decision below was made by the owner unless marked *(builder call)*.

## Goals / non-goals / anti-goals

- Goals: Payment Received card faithful to the recording's layout and motion minus Dynamic Island; one family of toasts across iOS, Android, web; correct overlap handling; exit animation on every dismissal (today auto-dismiss pops out with no animation).
- Non-goals: new toast triggers, notification history/inbox, haptics, tap actions, push notifications.
- Anti-goals: anything that animates into/out of the Dynamic Island; a number count-up; per-platform look differences; changing any trigger's business logic or suppression rules.

## Audit summary (today)

- `context-store/toastManager.js` (state, 1 timer per toast), `context-store/toastContainer.js` (maps every toast to `<Toast>`, mounted once at `App.tsx:1017` before the navigator), `app/screens/toast.js` (white card, 25px icon, swipe-up > 20pt).
- Triggers (all via `useToast().showToast`), 53 sites:
  - Payment received: `sparkContext.js:522` (Spark/LN/token, 7s, SAR variant "Bitcoin balance refilled"), `sparkContext.js:1060` (claimed on-chain deposit). Suppressed on send screens, deduped by tx id, tokens hidden in Bitcoin-only mode, pending/failed/swap/refund/pre-session filtered.
  - Copy: `app/functions/copyToClipboard.js` (37 calls in 30 files), 2s, "Copied to clipboard" / "Failed to copy".
  - Success: password changed / switched (`loginSecurity.js`), refund requested (`AccumulationRefundHalfModal.js`), reindex found funds (`AccumulationAddressDetail.js`).
  - Error: fee estimate / amount-over-balance ×2 (`useContactPayment.js`), fiat rate (`useDisplayCurrencyController.js`), balance load (`AccountTransferHalfModal.js`), Rootstock refund (`rootstockSwapInfo.js`), PDF/share (`posInstructionsPath(.web).js`, `profilePrintPage.js`), reindex throttled / no funds.
  - Account: passkey created (`loginSecurity.js:237`, wrongly uses the copy icon).
- Problems: no exit animation on timeout; all toasts stack at the same `top` and cover each other; dead `handleSwap`/`warning`/`info`/`position`/`clearToasts`; `posInstructionsPath.js:94` passes a bare string (blank success toast); toasts render under native iOS modals (Bitrefill sheet).

## Required toast types

| Type (`showToast` `type`) | Shape | Icon | Text | Hold |
|---|---|---|---|---|
| `confirmTx` (payment received) | Payment card | contact avatar / BTC coin / USD coin / token icon | label + amount + "✓ Received" | 4s |
| `confirmTx` + `isSARPayment` | Payment card | BTC coin | "Bitcoin balance refilled" + amount + "✓ Received" | 4s |
| `clipboard` | Compact pill | copy glyph (ink) | title | 2s |
| `success` | Compact pill | filled check (`tokens.accent`) | title | 3s |
| `error` | Compact pill (wraps to 2 lines) | filled alert (`tokens.danger`) | title | 4s +1s per extra line, max 6s |

Removed: `handleSwap`, `warning`, `info` (no callers), `position`, the per-caller `duration` (durations now come from type). `clearToasts` kept only if a caller appears (none today → removed).

## Owner decisions

1. **Entry: morph from our own pill**, not the Dynamic Island. A pill (120×36, r18) appears just below the status-bar safe area and springs into the target shape; exit is the reverse (content fades in the first 45%, shape shrinks back to the pill with ease-in over 260ms, pill fades in the last 25%).
2. **Payment card sits over the status bar** (top 8pt), like the recording.
3. **No count-up animation.** Amount shows its final value.
4. **Card colour: theme surface** — `tokens.surface` background, `tokens.ink` text, `tokens.muted` secondary, shadow (Light: `0 14 34 rgba(21,22,26,.14)` + `0 2 8 rgba(21,22,26,.08)`; Dim/Lights out: `0 14 34 rgba(0,0,0,.45)`). Owner accepted that the island shows on top of a light card.
5. **Icon and label from tx metadata**, mirroring `expandedTxPage.js` `renderHeroIcon`:
   - Blitz contact (`sendingUUID` matching a contact, or `remoteContactPayment`) → `ContactAvatar` (photo from image cache, else initials on pastel) + contact name.
   - Bitcoin → `CurrencyIcon isBitcoin` + "Bitcoin". Dollar (USDB) → `CurrencyIcon` dollar + "Dollars". Other token → `getTokenIcon` + token ticker/name.
   - Reading order is "amount, then who": icon, amount, then the status line. Contact → "✓ Received from {name}" (`settings.accountComponents.transferModal.receivedFrom`); asset payments → "✓ Received" (icon + amount already name the asset, so no Bitcoin/Dollars/ticker label); SAR → "✓ Bitcoin balance refilled". Card height 220.
6. **Late contact metadata: wait 1.5s, contacts-capable payments only.** Breez exposes no sender identity on incoming Spark payments (`senderIdentityPublicKey` is always `''`, `breezNormalize.js:137`), so "contacts only" = incoming `spark`-type payments (BTC or token) that have no `sendingUUID` yet **and** the user has ≥1 contact. Those wait 1.5s, then re-read the tx (`getSingleSparkTransaction`) and use its merged details. Lightning, LNURL, on-chain deposits, already-tagged payments, and users with no contacts show immediately. Suppression checks (send screen, Bitcoin-only) are re-run after the wait.
7. **Non-payment toasts: compact pill with the same morph.** Height 52, radius 26, width = content (max card width); long errors wrap (min height 76, radius 26). Sits just below the status-bar safe area.
8. **Overlap: morph-replace.** One toast on screen. A new toast retargets the visible shape (spring from current size/position to new), old content fades out over 120ms while new content reveals, hold timer restarts. A non-payment toast never replaces a visible payment card: it waits and shows after the card exits. A second payment replaces the first.
9. **Gesture: swipe up only.** Drag follows upward; downward drag rubber-bands (`dy^0.7`); release with dy < −24pt or upward velocity > 500pt/s flings it off the top and fades; otherwise springs back. The hold timer keeps running while held. No horizontal dismissal.
10. **No taps.** Tapping a toast does nothing.
11. **Durations:** payment 4s, copy 2s, success 3s, error 4s (+1s per line beyond the first, max 6s). Measured from fully open to exit start.
12. **No blur.** Content reveals with opacity + 6pt rise, staggered: icon 110ms, label 170ms, amount 220ms, status 360ms (each 200ms, ease-out cubic). Compact content reveals as one unit at 110ms.

## Builder calls (owner may override)

- Spring for every morph: stiffness 500, damping 32, mass 1 (~4% overshoot, settles ~350ms).
- Payment card: width `min(screenWidth − 16, 440)`, height 290, radius 48, top 8 (web: 8). Layout inside (pt from card top): icon 44 at y51, label 15/20 at +18, amount Poppins-Medium 36/46 at +4, status 13pt at +20. Weights follow redesign rule (500 for amount, 400 elsewhere).
- Pill origin and compact top: `topPadding` (safe-area top) + 2; on web `topPadding` is 0 → 8.
- Reduced motion: fade in/out in place over `fadeMs` (150ms), no morph, spring, rise or fling animation (fling = fade).
- Accessibility: announce the toast text (`AccessibilityInfo.announceForAccessibility`; Android `accessibilityLiveRegion="polite"`). Payment announcement: "Payment received, {amount}, from {name}".
- iOS: host renders inside `FullWindowOverlay` (react-native-screens, already installed) so it shows above native modals.
- Lights out: coins use `tokens.disc` + ink glyph (existing `CurrencyIcon` behaviour); success/danger are white per the monochrome rule — told apart by glyph.
- Strings: reuse existing translated keys only — `constants.bitcoin_upper` ("Bitcoin"), `constants.dollars_upper` ("Dollars"), `constants.received` ("Received"), `screens.inAccount.sendAndReplace.toastMessageTitle` ("Bitcoin balance refilled", SAR label), `pushNotifications.paymentReceived.title` (accessibility). No new locale keys, so no pt-BR/de-DE translation is owed.
- Amount formatting: unchanged from today's toast — `formatSats(amount, ctx, { reveal: true })` for BTC (follows the user's sats/fiat denomination), `formatUsd` for USDB, `formatToken` for other tokens, token decimals via `formatTokensNumber`. On-chain deposit trigger passes sats only, as today.
- The 1.5s contact wait runs detached from `enqueueUiLane` (fire-and-forget async after the lane's checks), so other lane work is not delayed; send-screen and Bitcoin-only checks re-run after the wait.
- Contact tagging source (no new tagging path): at ingest `paymentIngest.js:178` tags `sendingUUID` when the contact message arrived first; otherwise `cachedMessages.js:155-180` merges `sendingUUID` + `isBlitzContactPayment` into the saved tx when the message lands via the Firestore listener. The wait covers the second path; messages slower than 1.5s show as Bitcoin/Dollars (owner accepted).
- App backgrounded mid-hold: the timer keeps running; the toast may already be gone on return.
- Per-caller `duration`/`position` are ignored (only copy 2000 and payment 7000 were passed; both superseded by decision 11).
- `posInstructionsPath.js:94` fixed to `{ type: 'error', title: 'errormessages.genericError' }`; passkey created → `success`.

## Architecture

- **`context-store/toastManager.js`** — state only. `{ current, pending[] }`. `showToast(spec)` keeps its signature and return value (id); normalizes spec (type → kind, hold). Rules: no current → current; current is payment and new is not → append to pending (drop if an identical title is already pending); otherwise replace current (host morphs). `hideToast(id)` → host plays exit; `removeToast(id)` (internal, called by host after exit) clears current and promotes the first pending. `useToast` / `useToastActions` unchanged for callers.
- **`app/screens/toast.js`** → `ToastHost`: one `Animated.View` whose width/height/borderRadius/top are Reanimated shared values driven by `withSpring`/`withTiming` on the UI thread; content layers keyed by toast id crossfade on replace. Owns the hold timer (starts when the open spring is triggered, restarts on replace) and the RNGH `Gesture.Pan`. Subcomponents: `PaymentToastContent`, `CompactToastContent`.
- **`context-store/toastContainer.js`** — mounts `ToastHost`, supplies `fiatStats`, `sparkInformation`, `masterInfoObject`, contacts + image cache; wraps in `FullWindowOverlay` on iOS.
- **`context-store/sparkContext.js`** — payment trigger passes the extra metadata (`sendingUUID`, `remoteContactPayment`) and performs the 1.5s contact wait. No other trigger changes.

## Verification

Every trigger family exercised on iOS sim, Android emulator and web (`yarn export:web` + `web-dist`), Light/Dim/Lights out, reduced motion on/off, small (SE) and large screens; overlap scenarios from `burst.html`; swipe on each platform; payment with contact / BTC / USD / SAR; screen reader announcement. Real payments use small mainnet amounts per project rule (no regtest). Unit test for the manager's replace/pending rules.
