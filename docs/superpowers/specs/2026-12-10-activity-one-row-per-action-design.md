# Activity list: one row per action — design

Date: 2026-12-10 · Status: owner questions answered; awaiting approval

## Intent

The activity list should answer **"what did I do?"**, not "what moved through
my wallet?". A swap is usually plumbing behind a user action (receive into USD,
pay an invoice from USD, fund a gift). Today those plumbing rows leak into the
list inconsistently: some carry a ⇄ swap icon, some look like plain sends, some
are hidden. The ⇄ icon adds little because the inputs are visible anyway.

Target: every user action is **one row**. Its steps (the swap legs) are shown
as a short timeline in the payment detail sheet.

```
List                                   Detail sheet → "Steps"
↓ Received        +$3.12   2:14        ↓ Received 5,000 sats   Lightning  2:14
                                       ⇄ Converted to $3.12    Flashnet   2:14
```

## Goals

- One row per action on the full list (`viewAllTxPage`) **and** the homepage.
- Same grouping/skip rules on both (today they diverge — see "Current state").
- Swap legs reachable from their action's detail sheet; nothing silently lost.
- Linking survives the race between our own writes and Breez ingest.
- After a restore/reinstall, swap legs re-collapse (rebuilt from Flashnet).

## Non-goals

- Orchestra USD→LN sends, Rootstock and Liquid swaps — already one row each.
- Split/bulk payments (`breez_bulk_groups`) — separate grouping, untouched.
- Syncing links to any server.
- Redesigning the detail sheet beyond adding the Steps section.

## Anti-goals (failure even if it "works")

- A leg whose lead row is missing disappears. **Orphan legs must render as
  their own row.**
- Analytics counts swap legs as spending (double count).
- A real external payment gets folded into someone else's action.

## Current state (recon 2026-12-10)

Storage: one `SPARK_TRANSACTIONS` table (`sparkID, paymentStatus, paymentType,
accountId, details JSON`). No relation column. Swap linkage is spread over:

| Mechanism | Where | Effect |
|---|---|---|
| `isFlashnetTransfer` set | **localStorage** (`savedFlashnetTransferIds`), `handleFlashnetTransferIds.js` | `paymentMapper.js:43` **drops the row at ingest** if the id is already in the set; homepage filter hides it. Full list does not check it. |
| `showSwapLabel` | `details` | ⇄ icon (`activityRow.js:145`), Swaps filter (`transactions.js:713`) |
| `ln_funding_id`, `performSwaptoUSD`, `completedSwaptoUSD` | `details` + lightning requests table | LN→USD auto-convert pairing, clock icon + ≈USDB estimate |
| `isFlashnetStablecoin`, `isRootstockSwap`, `isLiquidSwap`, `isSARIncoming`, `sarFundingTx` | `details` | per-flow labels, no ⇄ |

Why rows leak today:
1. Ingest drops a leg only if `setFlashnetTransfer(id)` ran **before** Breez
   delivered it. Race losers get stored and show as plain "Sent"/"Received".
2. Restore/reinstall empties localStorage → every historical leg is stored.
3. `buildActivitySections` (full list) does not check `isFlashnetTransfer`;
   `filterDisplayableTransactions` (homepage) does. The two copies of the skip
   rules have also drifted in other ways (full list shows `failed`).

4. Analytics (`deriveAnalytics.js`) has no swap awareness: any stored outgoing
   swap leg (e.g. manual swap's outgoing leg, race losers) counts as spending.
5. `loadSavedTransferIds()` is not awaited (`flashnetContext.js:621`), so the
   sync `isFlashnetTransfer` can read an empty set during early ingest.

Swap-producing call sites (all but flow 1 call `setFlashnetTransfer`):

| # | Flow | File | Ids known | Lead row |
|---|---|---|---|---|
| 1 | Manual swap | `swapFlowHalfModal.js:~680-800` — **no** `setFlashnetTransfer`; writes both legs itself as visible rows with `showSwapLabel` | inbound + outbound | the **incoming (result) leg**; outgoing leg becomes its step. Kind `swap`, groupId `outboundTransferId` |
| 2 | LN receive → USD auto-convert | `flashnet.js:971-1050` (`completeSwapConfirmation`), `flashnetContext.js` | LN receive id (`txDetails.id`), inbound, outbound | the **synthetic USDB row** (already the visible row on the homepage; carries `ln_funding_id`). The LN receive (normally stored before the swap runs) and the pool leg (if stored) become steps |
| 3 | Pay with swap (BTC↔USD before send) | `payments.js:~420-450` | inbound + outbound, then the payment row | the payment row |
| 4 | Gift funding swap | `createGiftDuration.js:~547-560` | inbound + outbound, then gift row | the gift row |
| 5 | Split payment swap | `bulkPaymentFunctions.js:~810-820` | inbound + outbound | none (bulk; stays hidden) |
| 6 | executeSwap failure refund | `flashnet.js:448` | refund id | none (stays hidden) |
| 7 | Legacy pool-match | `transformTxToPayment.js:156-185` | tx id | none — **verify if still reachable post-Breez; if dead, leave it** |
| 8 | Spend-and-replace | `spendAndReplace.js:~66-95`, `spendAndReplaceCorrelation.js:~170` | funding leg id + correlated incoming id, `quoteId` | the funding leg (kind `sar`) |

## Approaches considered

1. **SQLite link table** *(picked by owner)* — `tx_links` keyed by `sparkID`;
   order-independent, joinable, same DB as the txs.
2. `groupId` in each row's `details` — loses the ingest race (leg can arrive
   before we know its group); needs a pending-links side store = approach 1.
3. Infer groups at render (time proximity + `ln_funding_id`) — no storage, but
   fragile and can merge unrelated payments.

Note: SQLite is wiped on restore/reinstall like localStorage. Durability across
restore comes from rebuilding links out of Flashnet swap history (below), not
from the table itself.

## Design

### Data

```sql
CREATE TABLE IF NOT EXISTS tx_links (
  sparkID   TEXT PRIMARY KEY,   -- baseId(): token "hash:vout" → "hash"
  accountId TEXT NOT NULL,
  groupId   TEXT NOT NULL,      -- outboundTransferId, or quoteId for SAR
  kind      TEXT NOT NULL,      -- swap | autoConvert | paySwap | giftSwap | sar | hidden
  role      TEXT NOT NULL       -- lead | leg
);
CREATE INDEX IF NOT EXISTS idx_tx_links_group ON tx_links (groupId);
```

Added in the same init block as the other tables in `transactions.js`.

### Module

`handleFlashnetTransferIds.js` becomes the link module (same file, keeps
callers' imports short):

- `linkTxs({ accountId, groupId, kind, lead, legs })` — upserts rows; updates
  an in-memory `Set` of leg ids.
- `isFlashnetTransfer(id)` — kept, **sync**, now means "is a linked leg";
  backed by the in-memory set loaded from `tx_links` at startup (replaces
  `loadSavedTransferIds`). **The load must be awaited before the first ingest
  pass** (today it is fire-and-forget, `flashnetContext.js:621`).
- Keys: `baseId()` on write **and** on lookup, so token `hash:vout` rows match. All existing readers keep working unchanged
  (`paymentMapper` ingest drop, `sparkContext` toast skip, `flashnetContext`
  monitor, activity indicator, homepage filter).
- `getLinksForIds(ids)` / `getGroupMembers(groupIds)` — async, for render.

`setFlashnetTransfer` callers (table above) switch to `linkTxs` with the group
context they already hold; flow 1 gains a `linkTxs` call where it writes its two
legs. Flows 5/6/7 use `kind: 'hidden'`, `groupId = id`.

Readers that must ignore linked legs (one helper, `isActionLeg(tx)`):
activity list + homepage (via the grouping pass), analytics, activity indicator
(already via `isFlashnetTransfer`), confirm-toast skip in `sparkContext`. CSV
export is untouched (owner decision).

### Ingest

Unchanged: linked legs that are already known are still dropped at ingest
(`paymentMapper.js:43`). Smallest blast radius — analytics, export and balance
code never see those rows. Legs that win the race and get stored are handled at
render.

### Render — one shared grouping pass

Extract the skip rules + grouping into one function used by **both**
`buildActivitySections` (full list) and `filterDisplayableTransactions`
(homepage), so they cannot drift again:

1. Read rows (existing queries).
2. `getLinksForIds(rowIds)`.
3. For each row:
   - linked `leg` whose `lead` row is present → attach to lead's `item.steps`,
     skip as its own row;
   - linked `leg` with **no lead row** (orphan) → render as its own row, labelled
     by kind (e.g. "Converted"), never dropped;
   - `kind: 'hidden'` → skip (today's behaviour);
   - lead → one row, `item.steps` = its legs sorted by time.
4. Filtered queries (type/date) can return a leg without its lead: fetch missing
   leads by id (one `IN` query) before step 3.

Existing `ln_funding_id` / `showSwapConversion` pending logic stays as is for
the in-flight auto-convert (clock + ≈ amount).

### Row look

- Icon from the lead's direction (↓ / ↑); ⇄ **only** for kind `swap` (the user's
  action *is* a swap). `showSwapLabel` no longer drives the icon.
- Amount: the lead row's amount = what landed (owner decision).

### Detail sheet

`expandedTxPage` gets a **Steps** section when `item.steps` is non-empty: the
lead plus each step, one line each (icon, label, amount, time, status), sorted by
time. Steps render **from stored rows only**; legs dropped at ingest simply
don't appear (the pool leg repeats the receive amount, so nothing is lost). No
stored steps → no Steps section (today's sheet). Tapping a step is not required
(YAGNI).

### Filters

Filter matches on the **lead** row (what the user sees). "Swaps" = actions with
kind `swap`/`autoConvert`/`paySwap`/`giftSwap`/`sar`, replacing the
`showSwapLabel` SQL clause.

### Migration (one-time, on upgrade)

Guarded by a local flag. **Link only unambiguous matches** (exactly one
candidate pair); anything else stays as it is today. A missed pair is a cosmetic
extra row; a wrong merge hides a real payment (anti-goal).
1. localStorage `savedFlashnetTransferIds` → `kind: 'hidden'` rows.
2. `ln_funding_id` pairs → `autoConvert` group (lead = LN receive, leg = USDB row).
3. Manual swap pairs: two `showSwapLabel` rows, opposite directions, same
   `currentPriceAInB`, `time` within 5 s → `swap` group.
4. SAR: `sarFundingTx` + `isSARIncoming` with matching `quoteId` → `sar` group.
Keep the localStorage key (don't delete) for one release as a fallback read.

### Restore / reinstall

After full-history ingest on a fresh DB, page through
`getUserSwapHistory(mnemonic, 50, offset)` and `linkTxs` each swap (inbound +
outbound) as kind `swap`. Known limitation: the swap can no longer be tied back
to the LN receive / payment / gift that caused it, so after restore it shows as
its own "Converted" action next to that row (2 rows instead of 3+ today).
Accepted (designer's call): visible beats hidden for restored history.

Flashnet `UserSwapEvent` gives `inboundTransferId`, `outboundTransferId`,
`amountIn`, `amountOut`, `assetInAddress`/`assetOutAddress`, `timestamp`; the
two transfer ids are the Breez payment ids of the legs. Lead = the leg whose
asset matches `assetOutAddress` (the payout).

**Rejected by owner (2026-12-10):** a heuristic to re-attach a restored LN
receive to its auto-convert swap (exact `amountIn` match within minutes). Restored
auto-converts stay as two rows. Orchestra USD→LN and SAR deposits are not in
Flashnet swap history and show as plain USDB sends after restore (unchanged
from today).

## Testing

- Unit (`__tests__`): grouping pass with fixtures — manual swap, auto-convert,
  pay-with-swap, orphan leg, hidden id, filtered query missing lead, homepage
  and full list produce the same actions.
- Unit: migration pairing (steps 2–4).
- Render on iOS sim + web (per project rule: tests aren't proof): full list,
  homepage, detail sheet Steps, one fresh auto-convert receive.

## Owner decisions (2026-12-10)

- **Row amount for a converted action: what landed** (e.g. `+$3.12` for an LN
  receive auto-converted to USD) — the lead row's own amount.
- **CSV export: one line per transaction** (unchanged; no grouping, no
  link-aware filtering).

## Left to the builder

Exact Steps-section layout (reuse `ListRow`/`Disc`), i18n keys for step labels
and kinds, migration flag name, whether flow 7 is dead code.
