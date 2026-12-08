# Dust rounding consistency audit (2026-12-07)

This audit covers the working tree as it is today, including the uncommitted dust changes to `displayCorrectDenomination`, `formatSendText`, `paymentValidation`, `confirmTxPage` and the savings and split screens. No code was changed. Every finding comes from reading the code. Findings marked **[probe]** were also checked by running the real formatter modules in a scratch Jest file outside the repo (BTC price set to $100,000, so 1 sat = $0.001). The existing suites all pass (7 suites, 89 tests: displayCorrectDenominationDust, dollarBalance, formatSendText, backgroundNotificationDust, money, formatTypedAmount, txFiatValue).

---

## 1. Executive summary

Most screens show sats correctly: whole numbers with grouping. Typed keypad amounts and Lightning paid amounts (`msatToPaidSats`, which rounds up) are also handled correctly. The problems are in **fiat, USDB and token** display. The causes are a few shared formatters that disagree with each other, not individual screens.

The most important findings:

1. **Small token amounts show as `0.00`.** Non-USDB token amounts are cut to 2 decimals almost everywhere: history rows, the transaction detail hero, the toast, home token rows and the token balance on the send screen. The send review, however, shows full token precision. **[probe]** `0.00012345 ABC` displays as `0.00 ABC`.
2. **Two formatters, two answers for the same USDB amount.** `formatDollarBalance` and `FormattedSatText` cut to cents (floor). `displayCorrectDenomination`'s USDB path rounds, but only when the user's thousands separator is set to `local`. The home Dollars card can read `$1.99` while the home total reads `$2.00`, and the toast can read `$1.5` while the history row reads `$1.50`. **[probe]**
3. **Rounding depends on the thousands-separator setting.** `formatBalanceAmount` cuts decimals in `space` mode (the default) and rounds in `local` mode. **[probe]** `0.009` gives `0.00` in space mode and `0.01` in local mode. Contact push notifications are affected: a $0.009 USD payment reads `$0.00`.
4. **Two dust thresholds.** `isFiatDustAmount` uses `< 0.008`. `isDollarDust`, the home total, the account total and USDB tokens use `< 0.01`. **[probe]** $0.007 of BTC shows `<$0.01`, $0.008 shows `$0.01`, and $0.009 of USDB shows `<$0.01`.
5. **"Raw" fiat strings skip formatting.** `convertAmount: false` returns the input unformatted, and `formatCurrency` then groups digits with spaces, including digits after the decimal point. **[probe]** The swap rate reads `$0.000 971`, the spending legend reads `$1 234.5`, and "Value when sent" in sats mode reads `₿123456`. These strings also ignore the user's separator setting and locale.
6. **Million abbreviation on receipts.** `useMillionDenomination` is on for the transaction detail hero, history rows, the toast and contact rows. **[probe]** 1,234,567 sats shows as `₿1.2M`, a 34,567-sat difference on the screen that is supposed to be the exact receipt.
7. **A past payment's fiat value changes over time.** History rows and the detail hero convert at today's market rate. "Value when sent" on the same sheet uses the stored rate. `resolveTxFiatDisplay`, which was written for exactly this case, has no callers.

No finding moves funds incorrectly. The closest is savings: the microdollar amount is a non-integer float (§4, F-13), but `Math.ceil` at send time protects the transfer.

---

## 2. Complete display inventory

Key:

- Denomination: **S** = sats only; **F** = fiat converted from sats; **U** = USDB dollars (forced USD); **T** = other token; **D** = follows the user's setting (sats, fiat or hidden); **R** = rate or price.
- Rounding: **conv** = the standard path `numberConverter(...).toFixed(2 or 0)`, then `formatBalanceAmount` (fiat rounds half-up to 2 decimals, sats round to whole numbers); **dust8** = `<0.01` below $0.008 (`isFiatDustAmount`); **dust1** = `<0.01` below $0.01 (`isDollarDust` and similar); **floor** = `truncateToTwoDecimals`; **raw** = `convertAmount:false` with no `formatBalanceAmount` (no locale, space grouping, no forced decimals); **M** = million abbreviation.

### 2.1 Shared building blocks (used by everything below)

| Component / helper | File | Denom | Formatting | Rounding |
|---|---|---|---|---|
| `displayCorrectDenomination` (convert path) | [displayCorrectDenomination.js:94-110](app/functions/displayCorrectDenomination.js:94) | D | symbol/`SAT`, currency symbol | conv; dust8 → `<0.01` (default) or `0.01` (`roundUpDust:true`) |
| `displayCorrectDenomination` (`convertAmount:false`) | same, L108 | caller's | caller's string passed through | **raw**: no rounding, no locale |
| `displayCorrectDenomination` (`useCustomLabel`, USDB) | same, L49-79 | U | `formatBalanceAmount` (max 2 decimals, M if asked) | space mode cuts, local mode rounds; dust1 |
| `displayCorrectDenomination` (`useCustomLabel`, other token) | same, L82-83 | T | `formatBalanceAmount` max 2 decimals | **cuts or rounds to 2 decimals** |
| `displayDenominationWithDust` | same, L148 | D | as the convert path plus an `isDust` flag | dust8 |
| `FormattedSatText` | [satTextDisplay.js](app/functions/CustomElements/satTextDisplay.js) | D | as above | conv; dust8; USDB: **floor** + **M always on** (L158-166); other token: 2 decimals |
| `AmountHero` | [AmountHero.js:52-74](app/functions/CustomElements/redesign/AmountHero.js:52) | D | the `displayCorrectDenomination` output with `roundUpDust:true`, then `withDustPrefix` | conv + dust8, or as typed (`typedIn`), or the caller's string |
| `formatDollarBalance` | [dollarBalance.js:15-40](app/functions/dollarBalance.js:15) | U | always 2 decimals | **floor**; dust1 shows `0.01` and the caller must add `<` |
| `formatTypedAmount` | [formatTypedAmount.js](app/functions/formatTypedAmount.js) | typed unit | as typed (`0.`, `0.0`) | none (correct for input) |
| `formatSendText.formatAmountText / Fee / Secondary` | [formatSendText.js](app/components/admin/homeComponents/sendBitcoin/functions/formatSendText.js) | D/T | tokens: `formatBalanceAmount(..., tokenDecimals)` | tokens: **full precision**; fiat: dust8 → `<0.01` |
| `formatBalanceAmount` | [formatNumber.js](app/functions/formatNumber.js) | any | `space`: ASCII grouping; `local`: `Intl` | **space: cuts decimals (L61); local: rounds** |
| `formatCurrency` | [formatCurrency.js:14-21](app/functions/formatCurrency.js:14) | F/U | symbol table, groups with `(\d)(?=(\d{3})+(?!\d))` | groups digits **after the decimal point too** for raw input |
| `numberConverter` | [numberConverter.js](app/functions/numberConverter.js) | F/S | `toFixed(2)` fiat, `toFixed(0)` sats | half-up (binary float) |
| `truncateToTwoDecimals` | [truncateNumber.js](app/functions/truncateNumber.js) | U | pads to 2 decimals | floor |
| `formatTokensNumber` | [formatTokensBalance.js](app/functions/lrc20/formatTokensBalance.js) | T/U | `toFixed(decimals)`, trailing zeros removed | exact, but `1.500000` becomes `1.5` |
| `isFiatDustAmount` | [isFiatDustAmount.js:24](app/functions/isFiatDustAmount.js:24) | F | | `0 < v < 0.008` |
| `isDollarDust` | [dollarBalance.js:7](app/functions/dollarBalance.js:7) | U | | `0 < v < 0.01` |
| `DustText` / `withDustPrefix`, `ListRow valueDust/subDust`, `KeyValueRow valueDust`, `CircularProgress fundedDust` | [DustChevron.js](app/functions/CustomElements/redesign/DustChevron.js) | | puts `<` before the amount | none (caller decides) |
| `satsToFiat` / `fiatToSats` / `homeTotalFiat` | [money.js](app/functions/money.js) | | | fiatToSats uses `Math.round` |
| `satsToDollars` / `dollarsToSats` / `convertToDecimals` | [swapAmountUtils.js](app/functions/spark/swapAmountUtils.js) | pool price | | no rounding / `Math.round` to n decimals |
| `msatToPaidSats` | [msatToPaidSats.js](app/functions/msatToPaidSats.js) | S | | ceil (matches Breez) |

### 2.2 Screens and contexts

| Area | Location | Value | Denom | Formatting / rounding | Source |
|---|---|---|---|---|---|
| **Home** | [homeLightning.js:166-193](app/components/admin/homeComponents/homeLightning.js:166) | Total balance hero + navbar | D | fiat: `homeTotalFiat().toFixed(2)` (half-up), **dust1**; sats: conv | BTC × market rate + USDB × (rate/USD rate) |
| | [balanceCard.js:22-44](app/components/admin/homeComponents/homeLightning/balanceCard.js:22) via homeLightning | Bitcoin card | S | conv | `bitcoinBalance` |
| | same | Dollars card | U | **floor**, dust1 `<` | `dollarBalanceToken` |
| | [tokenRow.js:41](app/components/admin/homeComponents/homeLightning/tokenRow.js:41), [viewAllTokensHalfModal.js:72-85](app/components/admin/homeComponents/homeLightning/viewAllTokensHalfModal.js:72) | Token balance / max supply | T | **2 decimals + M** | token balance (base units) |
| | [balancePage.js:65](app/components/admin/homeComponents/homeLightning/balancePage.js:65) | Asset balance page hero | S/U | `roundUpDust:true` + `<` | |
| | [activityRow.js:178-210](app/components/admin/homeComponents/viewAllComponents/activityRow.js:178) (home, view-all, contact, managed-account lists) | Tx amount ±, swap estimate ≈ | D/U/T | conv dust8 **at today's rate**, **M**; USDB **floor**; token **2 decimals** | `details.amount` |
| **Money tab** | [moneyTab.js:165-177](app/screens/inAccount/moneyTab.js:165) | "Spent in <month>" headline | D | conv dust8 at **market** rate | `aggregated.total` (sats, USD converted at **pool** price) |
| | [spendingChart.js:27-37](app/functions/analytics/spendingChart.js:27) | Dollars legend | U | **raw**: `$1 234.5` | `usdTotal` = `convertToDecimals` (round to 2) |
| | spendingChart.js:44-54 | Bitcoin legend | S | conv | `btcTotal` |
| | [moneyTab.js:243-262](app/screens/inAccount/moneyTab.js:243) | Savings row | U | floor, dust1 | savings micros |
| **Analytics** | [analyticsPage.js:71](app/screens/inAccount/analyticsPage.js:71) | Period total, previous, left to spend, budget | D | conv dust8 | sats |
| | [analyticsBudgetPage.js:61-217](app/components/admin/homeComponents/analytics/analyticsBudgetPage.js:61) | Budget, spent, left | D | conv dust8 | sats |
| | [analyticsKinds.js:41](app/components/admin/homeComponents/analytics/analyticsKinds.js:41), [cumulativeLineChartHelpers.js:56](app/components/admin/homeComponents/analytics/cumulativeLineChartHelpers.js:56) | Kind breakdown, line chart | D/U | USD `convertToDecimals`, sats `Math.round` | |
| | analyticsPage.js:304 | % remaining | % | `Math.round` | |
| | [analyticsCreateBudgetPage.js:161](app/components/admin/homeComponents/analytics/analyticsCreateBudgetPage.js:161) | Budget keypad | typed | as typed | |
| **Tx detail** | [expandedTxPage.js:742-763](app/screens/inAccount/expandedTxPage.js:742) | Hero + secondary line | D / T | conv dust8 at **today's** rate, **M**; USDB floor; token 2 decimals | `details.amount` |
| | expandedTxPage.js:315-330, 669-680 | "Value when sent/received" | F | `toFixed(2)` + dust1; **sats mode: raw `₿123456`** | stored `fiatValue.rate` |
| | [expandedTxPage.js:681-688](app/screens/inAccount/expandedTxPage.js:681) | "Rate at time" (1 BTC) | R | `toFixed(2)` + `formatBalanceAmount` | stored rate |
| | [expandedTxPage.js:333-337](app/screens/inAccount/expandedTxPage.js:333), 796-801 | Fee | D | conv dust8 | `details.fee` |
| | expandedTxPage.js:813-834 | Swap conversion rate | R (USD) | `toFixed(2)` + `formatBalanceAmount` | `currentPriceAInB` |
| **Toast** | [toast.js:143-170](app/screens/toast.js:143) | Received amount | D/U/T | conv dust8 + **M**; USDB dust via `formatDollarBalance`, otherwise the custom-label path (**rounds in local mode, `$1.5`**); token 2 decimals | toast payload |
| **Push notif.** | [index.background.js:59-112](index.background.js:59) | Contact USD amount | U | `formatBalanceAmount(amountDollars)` **space mode cuts → `$0.00` at $0.009**; dust8 | FCM payload |
| | same | Sats/fiat amount | D | conv dust8 (cached rate) | FCM payload |
| **Send** | [sendAmountScreen.js:446-466](app/components/admin/homeComponents/sendBitcoin/sendAmountScreen.js:446) | Hero (typed), token balance | typed / T | as typed; token balance **2 decimals** | keypad |
| | [sendDescriptionScreen.js:179](app/components/admin/homeComponents/sendBitcoin/sendDescriptionScreen.js:179) | Hero | D/T | `formatAmountText` | |
| | [sendReviewScreen.js:720-753](app/components/admin/homeComponents/sendBitcoin/sendReviewScreen.js:720) | Amount, other-unit line, fee, speed-sheet fees | D/T | dust8 `<`, tokens full precision | `convertedSendAmount`, fee quote |
| | [confirmTxPage.js:480-598](app/screens/inAccount/confirmTxPage.js:480) | Success/failed hero | D/T | the review string, or `FormattedSatText` fallback (**M**, token 2 decimals) | route params |
| | [PaymentMethod.js:33-75](app/functions/CustomElements/redesign/PaymentMethod.js:33), [selectPaymentMethod.js:89](app/components/admin/homeComponents/sendBitcoin/components/selectPaymentMethod.js:89) | "Pay with" balance | S/U | conv / floor + dust1 | balances |
| | [selectLRC20Token.js:132](app/components/admin/homeComponents/sendBitcoin/components/selectLRC20Token.js:132) | Token picker balances | T | 2 decimals | |
| | [paymentValidation.js:357-446](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:357) | Min/max errors | D | conv; 10-sat and LNURL min use `roundUpDust:true` (`0.01`, no `<`) | constants / LNURL |
| | [stablecoinSendScreen.js:678-721](app/components/admin/homeComponents/sendBitcoin/stablecoinSendScreen.js:678) | Estimated receive, fee, BTC/USD rows | U/S | `formatStablecoinAmount` + `formatBalanceAmount`; conv | quote |
| | [nearBudgetLimitWarning.js](app/components/admin/homeComponents/sendBitcoin/components/nearBudgetLimitWarning.js) | Budget warning | D | conv dust8 | |
| | [confirmSplitPayment.js:195-418](app/components/admin/homeComponents/sendBitcoin/confirmSplitPayment.js:195) | Split shares, total, fee | U/D | `(cents/100).toFixed(2)` + `formatBalanceAmount` (exact cents) | integer cents |
| **Contacts** | [createSplitBill.js:203-243](app/components/admin/homeComponents/contacts/createSplitBill.js:203) | Split share, errors | U/S | exact cents | |
| | [useContactPayment.js:517-553](app/components/admin/homeComponents/contacts/hooks/useContactPayment.js:517) | Swap minimum, fee errors | U/S | `toFixed(2)` + raw | |
| | [contactsTransactions.js:132-216](app/components/admin/homeComponents/contacts/internalComponents/contactsTransactions.js:132) | Contact tx rows | D/U | conv dust8 + **M**; USD **floor**; LNURL `amountMsat/1000` may be fractional → `toFixed(0)` half-up | message payload |
| | [sendAndRequestPage.js](app/components/admin/homeComponents/contacts/sendAndRequestPage.js) | Keypad hero | typed | as typed | |
| | [giftCardTxItem.js](app/components/admin/homeComponents/contacts/internalComponents/giftCardTxItem.js), [viewAllGiftCards.js](app/components/admin/homeComponents/contacts/viewAllGiftCards.js), [viewGiftCardCode.js](app/components/admin/homeComponents/contacts/viewGiftCardCode.js) | Gift card amounts | D | conv dust8 | |
| **Receive** | [receiveBtcPage.js:318-545](app/screens/inAccount/receiveBtcPage.js:318) | Requested amount, other units, USD min notice | D/U | conv dust8; typed fiat goes through the `{value: SATSPERBITCOIN}` identity rate (toFixed 2) | entered amount |
| | [receiveAddressPage.js:139-148](app/screens/inAccount/receiveAddressPage.js:139) | USD amounts on address page | U | `toFixed(2)` **raw** (space grouping, ignores setting) | |
| | [editPaymentInformation.js:179,305](app/components/admin/homeComponents/receiveBitcoin/editPaymentInformation.js:179) | Keypad hero, USD min error | typed/U | as typed; conv | |
| | [lnurlReceiveCurrencySelect.js:152](app/components/admin/homeComponents/receiveBitcoin/lnurlReceiveCurrencySelect.js:152) | 2,000-sat warning | S | conv | constant |
| **Savings** | [SavingsHome.js:84-216](app/components/admin/homeComponents/savings/SavingsHome.js:84), [SavingsGoalDetails.js:117-122](app/components/admin/homeComponents/savings/SavingsGoalDetails.js:117), [transactionContainer.js:34](app/components/admin/homeComponents/savings/transactionContainer.js:34) | Balances, goals, history | U | **floor**, dust1 | micros ÷ 1e6 |
| | [AddMoneyToSavingsHalfModal.js:192-816](app/components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal.js:192) | Deposit hero, available, loading, success | U/S | floor; loading/success use `toFixed(2)` → **raw** on success | `fiatMicros` (float) |
| | [WithdrawFromSavingsHalfModal.js:772-1095](app/components/admin/homeComponents/savings/WithdrawFromSavingsHalfModal.js:772) | Withdraw amounts, interest earned | U / D | floor + dust1; interest conv dust8 | |
| **Swaps** | [SwapChooseCurrency.js:139-170](app/components/admin/homeComponents/swaps/SwapChooseCurrency.js:139) | Available balances, minimums | S/U | conv; floor (above the minimum, so never dust) | |
| | [SwapAmount.js:153](app/components/admin/homeComponents/swaps/SwapAmount.js:153) | Keypad hero | typed | as typed | |
| | [SwapReview.js:52-80](app/components/admin/homeComponents/swaps/SwapReview.js:52) | "You'll receive" (USD), "converting" | U/S | **raw** `toFixed(2)` / raw typed (`$12.5`) | `toAmount`, `fromAmount` strings |
| | [swapFlowHalfModal.js:874-934](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:874) | Exchange rate, BTC price, fee | R/U/S | **raw**: `$0.000 971`, `$97 123.45`; fee `toFixed(3)` USD / `toFixed(0)` sats ungrouped | pool price |
| | [SwapHistory.js:118-127](app/components/admin/homeComponents/swaps/SwapHistory.js:118) | Swap history in/out | U/S | `formatBalanceAmount(micros/1e6)` (cuts or rounds by setting) | |
| | [liquidSwapsPage.js](app/components/admin/homeComponents/settingsContent/swapsComponents/liquidSwapsPage.js), [rootstockSwaps.js](app/components/admin/homeComponents/settingsContent/swapsComponents/rootstockSwaps.js), [rootstockSwapInfo.js](app/components/admin/homeComponents/settingsContent/swapsComponents/rootstockSwapInfo.js) | Legacy swap balances | D | conv dust8 | |
| **Pools** | [poolCard.js](app/components/admin/homeComponents/pools/poolCard.js), [poolDetailScreen.js:379-516](app/components/admin/homeComponents/pools/poolDetailScreen.js:379), [viewContributors.js:79](app/components/admin/homeComponents/pools/viewContributors.js:79), [closePoolConfirmation.js](app/components/admin/homeComponents/pools/closePoolConfirmation.js) | Raised/goal/contributions | D | conv dust8 | sats |
| | [circularProgress.js:64](app/components/admin/homeComponents/pools/circularProgress.js:64) | % funded | % | `Math.round` (99.5% shows `100%`) | |
| | [presetAmountGrid.js:36-111](app/components/admin/homeComponents/pools/presetAmountGrid.js:36) | Preset buttons | F/S | fiat **raw** whole numbers (`€5`); sats from `Math.round` | `PRESET_AMOUNTS_USD` × the user's fiat price |
| | [poolAmountKeypad.js:97](app/components/admin/homeComponents/pools/components/poolAmountKeypad.js:97), [contributeToPoolHalfModal.js:136](app/components/admin/homeComponents/pools/contributeToPoolHalfModal.js:136), [createPoolFlow.js:131](app/components/admin/homeComponents/pools/createPoolFlow.js:131) | Min/available/goal | D | conv dust8 | |
| **Gifts** | [giftDisplay.js:15-27](app/components/admin/homeComponents/gifts/giftDisplay.js:15) (cards, rows, sheets) | Gift amount | U/S | USD **raw** `dollarAmount` (`$5`, `$1 234.5`) + dust; sats conv | gift record |
| | [addGiftQuantityHalfModal.js:69](app/components/admin/homeComponents/gifts/addGiftQuantityHalfModal.js:69), [createGiftDuration.js:334](app/components/admin/homeComponents/gifts/createGiftDuration.js:334), [createGift.js](app/components/admin/homeComponents/gifts/createGift.js), [claimGiftScreen.js](app/components/admin/homeComponents/gifts/claimGiftScreen.js) | Minimums, heroes | D | conv | |
| **Accounts** | [accountCard.js:48-64](app/components/admin/homeComponents/accounts/accountCard.js:48) | Account balance | D | conv dust8 + `<` | sats |
| | [editAccountPage.js:489-530](app/components/admin/homeComponents/settingsContent/accountComponents/editAccountPage.js:489) | Account total hero | D | same as the home total (**dust1**, `toFixed(2)`) | |
| | [AccountTransferHalfModal.js:834](app/components/admin/homeComponents/settingsContent/accountComponents/AccountTransferHalfModal.js:834), [childSpendingLimit.js](app/components/admin/homeComponents/settingsContent/accountComponents/childAccounts/childSpendingLimit.js) | Transfer amount, child limit | D | conv dust8 | |
| **NWC** | [nwc.js:73-111](app/components/admin/homeComponents/settingsContent/nwc.js:73), [nwcAccountPage.js:54](app/components/admin/homeComponents/settingsContent/nwc/nwcAccountPage.js:54), [nwcAuthApproval.js](app/components/admin/homeComponents/settingsContent/nwc/nwcAuthApproval.js), [createNWCAmount.js](app/components/admin/homeComponents/settingsContent/nwc/createNWCAmount.js) | Balance, budgets | D | conv dust8 | sats |
| **Exit** | [unilateralExit/home.js:82](app/components/admin/homeComponents/settingsContent/leaves/unilateralExit/home.js:82), [review.js:73-185](app/components/admin/homeComponents/settingsContent/leaves/unilateralExit/review.js:73), feeSheet.js, payFee.js, tracker.js | Exit amounts, fees | D | conv dust8 | sats |
| **POS** | [totalTipsScreen.js:118](app/components/admin/homeComponents/settingsContent/posPath/totalTipsScreen.js:118), [tipTx.js:32](app/components/admin/homeComponents/settingsContent/posPath/internalComponents/tipTx.js:32), [transactions.js](app/components/admin/homeComponents/settingsContent/posPath/transactions.js) | Tips | D | conv dust8 | sats |
| | [addPOSItemsPage.js:62](app/components/admin/homeComponents/settingsContent/posPath/items/addPOSItemsPage.js:62), [addItemHalfModal.js:175](app/components/admin/homeComponents/settingsContent/posPath/items/addItemHalfModal.js:175) | Item prices | F | `toFixed(2)` | item price |
| **Settings** | [fiatCurrency.js:108-118](app/components/admin/homeComponents/settingsContent/fiatCurrency.js:108) | "1 BTC ≈" | R | `Math.round` + **raw** (`$97 123`) | fiatStats |
| | [displayOptions.js:102](app/components/admin/homeComponents/settingsContent/displayOptions.js:102) | Preview | D | conv | constant |
| | [fastPay.js:164](app/components/admin/homeComponents/settingsContent/fastPay.js:164), [spendAndReplace.js:53-111](app/components/admin/homeComponents/settingsContent/spendAndReplace.js:53) | Threshold, explainer | S/U | conv; raw constant | |
| | [feeInformation.js:34](app/components/admin/homeComponents/settingsContent/feeInformation.js:34) | Fee % | % | `formatBalanceAmount` | constant |
| **Apps** | [sms4sats/*](app/components/admin/homeComponents/apps/sms4sats), [chatGPT confirmationPage.js:140](app/components/admin/homeComponents/apps/chatGPT/components/confirmationPage.js:140), [chatGPTHome.js:465](app/components/admin/homeComponents/apps/chatGPT/chatGPTHome.js:465), [switchModel.js:17](app/components/admin/homeComponents/apps/chatGPT/components/switchModel.js:17), [bitrefillModal.js:418](app/components/admin/homeComponents/store/bitrefillModal.js:418) | Prices, credits | D/S | conv; credits/prices `toFixed(2)` | |
| **Export** | [exportTracker.js:56-57](app/components/admin/homeComponents/exportTransactions/exportTracker.js:56) | CSV fee/amount | S/T | `formatBalanceAmount` with **display grouping**, token rows in **base units, no unit column** | `details.amount` |
| **Explore** | [explorePage.js:202-305](app/screens/inAccount/explorePage.js:202) | User counts, % | count | `toFixed(1)` / `Math.floor` | not monetary |

---

## 3. Existing rounding logic: centralised vs duplicated

**Centralised (good):**

- Converting sats to user fiat goes through `numberConverter` (`toFixed(2)`) inside `displayCorrectDenomination` and `FormattedSatText`. The send pages build their strings from the same function (`formatSendText`), so the review and the success hero match character for character.
- Dust detection for converted fiat is one helper, `isFiatDustAmount`.
- Market-rate validity is one gate, `isUsableRate`, so a fiat label never sits on another currency's number.

**Duplicated or conflicting:**

| Concern | Implementations | Behaviours |
|---|---|---|
| USDB to 2 decimals | `formatDollarBalance` (floor), `FormattedSatText` custom label (floor + M), `displayCorrectDenomination` custom label (setting-dependent cut or round, no forced `.00`), `homeLightning`/`editAccountPage` (`toFixed` half-up), `expandedTxPage.fiatText` (`toFixed`) | 3 different results |
| Dust threshold | `isFiatDustAmount` `<0.008`; `isDollarDust` `<0.01`; inline `totalFiat < 0.01` (home, edit account); token dust `<0.01` in both custom-label paths | 2 thresholds |
| Grouping and decimals | `formatBalanceAmount` (`space` vs `local`) and `formatCurrency`'s own regex for raw strings | 3 outputs for one number |
| Token amounts | `formatTokensNumber` (exact) then `formatBalanceAmount(…, maxDecimals=2)` (most screens) or `maxDecimals=tokenDecimals` (send pages) | 2 precisions |
| Sats ↔ USD | `money.satsToFiat` (market rate), `swapAmountUtils.satsToDollars` (pool price), `usePaymentInputDisplay` and `useCurrencyDisplay` (two near-identical hooks) | two prices by design (D3), plus duplicated hooks |
| Cents → micros | `Math.round(x.toFixed(2) * 1e6)` (send review) vs `x.toFixed(2) * 1e6` with no rounding (savings add/withdraw, contact validation) | non-integer micros in the second form |
| Tx fiat value | `resolveTxFiatDisplay` (stored rate, **no callers**) vs `FormattedSatText` at today's rate (list, hero) vs `txFiatAmount` (detail row only) | 2 answers on the same sheet |

---

## 4. Inconsistencies and issues

Severity: **High** = a user is likely to be misled about money; **Medium** = a visible wrong or contradictory number; **Low** = cosmetic or a rare edge case.
Status: **Confirmed** = traced in code (and probed where marked); **Potential** = plausible, not reproduced end to end.

### F-1 Small token amounts display as `0.00` (High, Confirmed [probe])
- **Where:** the `displayCorrectDenomination` custom-label non-USD path ([L82-83](app/functions/displayCorrectDenomination.js:82)), `FormattedSatText` custom label ([satTextDisplay.js:170-185](app/functions/CustomElements/satTextDisplay.js:170)), [tokenRow.js:41](app/components/admin/homeComponents/homeLightning/tokenRow.js:41), [viewAllTokensHalfModal.js:72](app/components/admin/homeComponents/homeLightning/viewAllTokensHalfModal.js:72), [sendAmountScreen.js:453](app/components/admin/homeComponents/sendBitcoin/sendAmountScreen.js:453), [activityRow.js:203-208](app/components/admin/homeComponents/viewAllComponents/activityRow.js:203), the [expandedTxPage.js:742](app/screens/inAccount/expandedTxPage.js:742) hero, [toast.js:163](app/screens/toast.js:163), [selectLRC20Token.js:132](app/components/admin/homeComponents/sendBitcoin/components/selectLRC20Token.js:132).
- **Behaviour:** `formatTokensNumber` returns the exact value, then `formatBalanceAmount` keeps at most 2 decimals.
- **Example:** a token with 8 decimals and a balance of 12,345 base units (0.00012345) shows **`0.00 ABC`** on home, in history and in the toast. Meanwhile `formatAmountText` on the send review and success screens shows `0.00012345 ABC`.
- **Impact:** a non-zero holding reads as empty, and the same payment shows different amounts on the review and in history.

### F-2 Same USDB amount, different rounding by screen and by setting (Medium, Confirmed [probe])
- **Behaviour:** floor in `formatDollarBalance` and `FormattedSatText`. In the custom-label path: round in `local` mode, cut in `space` mode, and no forced decimals (`formatTokensNumber` strips trailing zeros). The home total uses `toFixed(2)` (round).
- **Examples:**
  - USDB balance 1.999 with no BTC: the Dollars card reads `$1.99` and the total hero reads `$2.00`.
  - A received USDB payment of 1.5: the toast reads `$1.5`; the history row and detail hero read `$1.50`.
  - In `local` mode, USDB 1.999 in the toast or token balance reads `$2.00`, but in history it reads `$1.99`.
- **Impact:** amounts visibly disagree across screens, and the total is not the sum of the cards.

### F-3 Rounding depends on the thousands-separator setting (Medium, Confirmed [probe])
- **Where:** the [formatNumber.js:57-68](app/functions/formatNumber.js:57) space branch uses `decRaw.slice(0, maxDecimals)`; the locale branch uses `Intl` (rounds). The default is `space` ([initializeUserSettingsHelpers/index.js:70](app/functions/initializeUserSettingsHelpers/index.js:70)).
- **Matters wherever the input is not already rounded:**
  - contact USD push notifications ([index.background.js:68-72](index.background.js:68));
  - [SwapHistory.js:121](app/components/admin/homeComponents/swaps/SwapHistory.js:121) (micros/1e6 has 6 decimals);
  - the USDB custom-label path;
  - stablecoin estimated receive.
- **Example:** a $0.009 USD contact payment. It is not dust under the 0.008 threshold, so the notification reads **`$0.00`** with the space setting and `$0.01` with the local setting.
- **Impact:** a display preference changes the number shown, and dust can read as zero.

### F-4 Two dust thresholds, and 0.008 matches neither rounding rule (Medium, Confirmed [probe])
- **Where:** [isFiatDustAmount.js:24](app/functions/isFiatDustAmount.js:24) uses `< 0.008` (changed from `< 0.01` in f44064322 "improve gift ux"). `isDollarDust`, [homeLightning.js:186](app/components/admin/homeComponents/homeLightning.js:186), [editAccountPage.js:490](app/components/admin/homeComponents/settingsContent/accountComponents/editAccountPage.js:490) and token dust all use `< 0.01`.
- **Examples (BTC converted to fiat):**

  | Value | Shows |
  |---|---|
  | $0.004 | `<$0.01` |
  | $0.007 | `<$0.01` (but `toFixed(2)` would round it to 0.01) |
  | $0.008 | `$0.01` |
  | $0.009 | `$0.01` |

  A USDB $0.009 shows `<$0.01`. A fiat-mode total of $0.009 shows `<$0.01` on the home hero, while the same account's card ([accountCard.js](app/components/admin/homeComponents/accounts/accountCard.js:48)) shows `$0.01`.
- **Why it's wrong:** `<` should mean "this would otherwise read 0.00". With half-up rounding, that is `< 0.005`. With floor, it is `< 0.01`. `0.008` matches neither rule.

### F-5 `convertAmount:false` raw strings: wrong grouping, setting and locale ignored, uneven decimals (Medium, Confirmed [probe])
- **Mechanism:** [displayCorrectDenomination.js:108](app/functions/displayCorrectDenomination.js:108) passes the string through unchanged, and [formatCurrency.js:14](app/functions/formatCurrency.js:14) groups every run of 3 or more digits, including digits after the decimal point. Sats strings get no grouping at all.

| Screen | Output |
|---|---|
| Swap review exchange rate, [swapFlowHalfModal.js:884-893](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:884) | `1 SAT ≈ $0.000 971` |
| Swap review BTC price, [L914-922](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:914) | `$97 123.45` even with the `local` setting |
| Swap fee in sats, [L924-934](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:924) | `1030 SAT` (no grouping) |
| Swap review "converting" USD, [SwapReview.js:69](app/components/admin/homeComponents/swaps/SwapReview.js:69) | typed `12.5` shows as `$12.5` |
| Spending legend, [spendingChart.js:29](app/functions/analytics/spendingChart.js:29) | `$1 234.5` |
| Gift USD amounts, [giftDisplay.js:18](app/components/admin/homeComponents/gifts/giftDisplay.js:18) | `$5` |
| Settings "1 BTC ≈", [fiatCurrency.js:109](app/components/admin/homeComponents/settingsContent/fiatCurrency.js:109) | `$97 123` |
| Receive address page USD, [receiveAddressPage.js:139](app/screens/inAccount/receiveAddressPage.js:139) | space grouping regardless of setting |
| Savings success, [AddMoneyToSavingsHalfModal.js:816](app/components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal.js:816) | `$1 234.50` |
| Pool presets in fiat mode, [presetAmountGrid.js:108](app/components/admin/homeComponents/pools/presetAmountGrid.js:108) | `€5` beside `€5.00` elsewhere |
| "Value when sent" in sats mode, [expandedTxPage.js:326-330](app/screens/inAccount/expandedTxPage.js:326) | `₿123456` |

- **Impact:** formatting and readability. The `$0.000 971` rate looks broken.

### F-6 Million abbreviation where exact amounts are expected (Medium, Confirmed [probe])
- **Where:** `useMillionDenomination` is on in [expandedTxPage.js:749](app/screens/inAccount/expandedTxPage.js:749) (receipt hero), the [confirmTxPage.js:584](app/screens/inAccount/confirmTxPage.js:584) fallback hero, [activityRow.js:189,209](app/components/admin/homeComponents/viewAllComponents/activityRow.js:189), [toast.js:168](app/screens/toast.js:168), [contactsTransactions.js:213](app/components/admin/homeComponents/contacts/internalComponents/contactsTransactions.js:213), and always for USDB in `FormattedSatText` ([L162](app/functions/CustomElements/satTextDisplay.js:162)).
- **Example:** 1,234,567 sats reads `₿1.2M`, which hides up to ±50,000 sats (about $50 at $100k/BTC). A $1,234,567.89 USDB balance reads `$1.2M` in history but `$1,234,567.89` on the Dollars card.
- **Impact:** the transaction detail is the one place a user checks the exact amount. The abbreviation is acceptable in dense lists, not on receipts.

### F-7 Historical fiat drifts with today's rate and disagrees with "Value when sent" (Medium, Confirmed)
- **Where:** history rows ([activityRow.js:192](app/components/admin/homeComponents/viewAllComponents/activityRow.js:192)) and the detail hero ([expandedTxPage.js:742-763](app/screens/inAccount/expandedTxPage.js:742)) use the global `fiatStats`. "Value when sent" on the same sheet uses `fiatValue.rate`. [`resolveTxFiatDisplay`](app/functions/txFiatValue.js:75) exists to drive history rows from the stored rate, but it has no callers.
- **Example:** a $10.00 payment sent yesterday reads `-$10.40` in history and on the hero after a 4% price move, while "Value when sent" still reads `$10.00`.
- **Impact:** two different fiat amounts for one payment on one sheet. Some users will read the larger number as an overcharge.

### F-8 Spending headline ≠ the sum of its legend (Low-Medium, Confirmed)
- **Where:** the [moneyTab.js:172](app/screens/inAccount/moneyTab.js:172) headline is `total` (sats), where USD spending is converted to sats at the **pool** price ([periods.js:424](app/functions/analytics/periods.js:424)) and then shown at the **market** rate. The legend shows USD as-is.
- **Example:** $10.00 spent in USDB with pool $99,800 and market $100,000 → headline `$10.02`, legend `$10.00`. In addition, USD spending under $0.005 rounds to 0 and its legend entry disappears.

### F-9 CSV export amounts (Medium, Confirmed by code)
- **Where:** [exportTracker.js:56-57](app/components/admin/homeComponents/exportTransactions/exportTracker.js:56).
- **Behaviour:**
  - amounts use the display grouping (`"1 234"` or `"1,234"`), so spreadsheets read them as text;
  - USDB and token rows export `details.amount` in **base units** (a $1.50 USDB payment exports as `1 500 000`) with no unit or token column.
- **Impact:** wrong figures in accounting exports.

### F-10 Zero- and three-decimal currencies always get 2 decimals (Low-Medium, Confirmed by code)
- `numberConverter` always uses `toFixed(2)`, and `formatCurrency` has no minor-unit table.
  - JPY, KRW, VND, CLP and ISK show `¥15,000.00`, and the dust prefix reads `<¥0.01` although 1 sat ≈ ¥0.15. One sat is already "less than one yen", so the dust rule never fires where it should.
  - BHD and KWD (3 decimals) lose precision.

### F-11 BTC price shown three ways (Low, Confirmed)
- Settings: `Math.round`, raw → `$97 123`.
- Transaction detail "Rate at time": `$97,123.45`.
- Swap review: `$97 123.45`.
- Choose one precision (2 decimals) and one formatting path.

### F-12 Pool progress rounds to 100% before the goal is met (Low, Confirmed)
- [circularProgress.js:64](app/components/admin/homeComponents/pools/circularProgress.js:64): `Math.round(99.5)` gives `100%`, and 0.4% shows `0%` even though the pool has money.
- Use floor for progress (show 100% only when the goal is reached) and show `<1%` when 0 < pct < 1.

### F-13 Non-integer microdollar amounts (Low, Potential)
- [AddMoneyToSavingsHalfModal.js:192-194](app/components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal.js:192) and [WithdrawFromSavingsHalfModal.js:308-310](app/components/admin/homeComponents/savings/WithdrawFromSavingsHalfModal.js:308) compute `(x).toFixed(2) * 1_000_000`. 2,384 of the first 100,000 cent values are not integers (for example $2.01 → `2009999.9999999998`).
- The transfer is protected by `Math.ceil` ([payments.js:464](app/functions/spark/payments.js:464)).
- What is not protected: `tx.details.amount` ([payments.js:581](app/functions/spark/payments.js:581)) and the savings `addMoney` dollar value store the float.
- Display masks it (`formatTokensNumber` uses `toFixed(6)`), but any future floor/truncate display would show `$2.00`.
- The same pattern appears in [useContactPayment.js:620-623](app/components/admin/homeComponents/contacts/hooks/useContactPayment.js:620), but only for validation.

### F-14 Savings deposit button dims at exactly the full balance (Low, Confirmed by code)
- [AddMoneyToSavingsHalfModal.js:563](app/components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal.js:563) dims the button when `fiatMicros >= balance`.
- The submit check at L636 uses `>`, so depositing exactly $5.00 of a $5.00 balance works, but the button looks disabled.

### F-15 Fractional sats in contact LNURL rows (Low, Potential)
- [contactsTransactions.js:138](app/components/admin/homeComponents/contacts/internalComponents/contactsTransactions.js:138) shows `amountMsat / 1000`, which can be fractional. `toFixed(0)` rounds half-up, so 1,200 msat shows `1` even though the paid amount was 2 sats (ceil).
- Displays should use `msatToPaidSats` for outgoing payments.

### F-16 NWC `make_invoice` rounds msat down (Informational)
- JS ([backgroundNofifications.js:393](app/functions/nwc/backgroundNofifications.js:393)) and Android ([NwcHandler.kt:266](android/app/src/main/java/com/blitzwallet/nwc/NwcHandler.kt:266)) both floor msat to sats, so a 1,500-msat request creates a 1-sat invoice. The pay path rounds up.
- This is consistent between the two platforms. It is a protocol rounding choice, not a display issue; it is recorded only because it rounds money.

### Behaviour that is correct and should stay as it is
- Sats everywhere on the conv path: whole numbers, grouped per the setting, never abbreviated outside the M call sites.
- `formatTypedAmount`: keypad input shows exactly what was typed.
- `formatSendText`: the review, description and success hero share one string, and dust reads `<$0.01` consistently there.
- Minimum/maximum error messages use `roundUpDust:true` (shows `0.01`, never `<0.01`). This is right for a limit, though see S-7 below for rounding the limit up.
- Split bills and confirmed splits work in integer cents, then `toFixed(2)`. Exact.
- `msatToPaidSats` rounds up, matching Breez.
- Savings deposits convert both ways at the pool price, so the typed $X round-trips through sats with an error under $0.0005, which `toFixed(2)` absorbs.
- `SwapChooseCurrency` shows the USD balance with `formatDollarBalance` and no `<`. This is safe because it only renders when the balance is above the swap minimum.
- `isUsableRate` gating, so no mislabelled currency.

---

## 5. Recommended rounding standards

| # | Category | Rule | Why |
|---|---|---|---|
| S-1 | **Sats** (balances, amounts, fees) | Exact integer, grouped per the setting. No M/B abbreviation on detail, review, confirm, toast or receipt screens. In dense lists, either drop it or only abbreviate ≥ 10M and keep the exact value one tap away. | Sats are the unit of account. Any rounding loses real money. |
| S-2 | **USDB holdings** (balances, "available", savings) | Floor to the cent, always 2 decimals, `<$0.01` when 0 < v < 0.01. | Never overstate what can be spent. Floor makes "<" exactly mean "renders 0.00". |
| S-3 | **USDB transaction amounts** (sent/received) | Exact cents (amounts are cents already, or micros: show floor to the cent consistently with S-2). Same function in the toast, history, detail and notification. | One payment, one string. |
| S-4 | **Fiat estimates of sats** | Round half-up to the currency's minor units (JPY/KRW 0, most 2, BHD/KWD 3). `<` + the smallest unit when 0 < v < half a unit (that is, when it would render as zero). | An estimate should be the nearest value. Dust only appears where it would otherwise read zero. |
| S-5 | **Totals** | Compute from unrounded components and round once with the same rule as their parts. Where parts are floored holdings (S-2), floor the total too, or show the total at estimate precision with `≈`. | The total should never visibly exceed the sum of the cards. |
| S-6 | **Historical tx fiat** | Use the stored rate (`resolveTxFiatDisplay`). `≈` for snapshot and live-rate fallbacks. Today's value, if shown at all, is a separate labelled line. | A receipt shouldn't change. |
| S-7 | **Limits and minimums in fiat** | Round **up** to the minor unit (ceil) and never add `<`. | A user who types the shown minimum must pass validation. |
| S-8 | **Rates and prices** | BTC price: 2 decimals (0 for zero-decimal currencies), grouped by the setting. Per-sat price: 2–3 significant digits, no grouping after the decimal point (`$0.000971`, or show the inverse "$1 ≈ 1,030 sats"). Fee percentages: as configured. | Prices need precision but must stay readable. |
| S-9 | **Tokens (non-USDB)** | Exact `formatTokensNumber` value with trailing zeros trimmed, grouped. Cap at the token's decimals, never at 2. If space is tight, use significant digits, but never show `0` for a non-zero amount. | Token decimals are arbitrary. A 2-decimal cap erases real holdings. |
| S-10 | **Typed input** | As typed (current behaviour). | The user's own keystrokes. |
| S-11 | **Formatting pipeline** | Every visible number goes through one formatter that applies the separator setting and locale. Rounding happens before formatting and never depends on the separator choice. `convertAmount:false` callers pass numbers, not pre-built strings. | Removes F-3 and F-5 as a class. |
| S-12 | **Exports** | Machine numbers (no grouping, `.` decimal), sats as integers, tokens as decimal amounts, plus a unit/asset column. | CSV is data, not display. |

---

## 6. Prioritised recommendations

### Bugs / incorrect rounding
1. **F-1** Token amounts: pass `tokenDecimals` (or significant-digit formatting) through the custom-label paths in `displayCorrectDenomination` and `FormattedSatText`, the home token rows and the send-screen token balance.
2. **F-3** Make `formatBalanceAmount`'s space branch round like the locale branch (or round in callers before formatting), so the setting only changes separators. This also fixes the `$0.00` contact notification.
3. **F-4** One dust predicate per rounding mode: `< 0.005` for half-up estimates, `< 0.01` for floored USDB. Route home total, edit-account total, `isFiatDustAmount` and token dust through it.
4. **F-9** CSV export: raw numbers plus unit/asset, and convert token rows out of base units.
5. **F-13** Wrap the savings and contact micros in `Math.round` (as the send review already does) so stored tx amounts are integers.

### Inconsistencies to standardise
6. **F-2** One USDB formatter (`formatDollarBalance` semantics) used by `FormattedSatText`, the toast, the custom-label path and the home total, or derive the home total from the displayed parts per S-5.
7. **F-7** Wire `resolveTxFiatDisplay` into `activityRow` and the `expandedTxPage` hero so the receipt uses the stored rate.
8. **F-6** Turn off `useMillionDenomination` on `expandedTxPage`, `confirmTxPage` and the toast. Decide on lists separately.
9. **F-8** Compute the spending headline in USD from the same rounded parts as the legend, or label it `≈`.
10. **F-11** A single BTC-price formatter.

### Formatting improvements
11. **F-5** Replace the raw `convertAmount:false` strings with numbers through `formatBalanceAmount`: swap rate, price and fee; SwapReview; spending legend; gifts; fiat settings; receive address; savings success; pool presets; sats-mode "Value when sent".
12. **F-10** Add a minor-unit table (0 / 2 / 3 decimals) used by `numberConverter`, the dust predicate and `formatCurrency`.
13. **F-12** Progress: floor plus `<1%`.
14. **F-14, F-15** Align the savings button dimming with the submit check; use `msatToPaidSats` for outgoing contact rows.

### Keep unchanged
- Sats on the conv path, `formatTypedAmount`, `formatSendText`'s shared hero string, the `roundUpDust:true` minimum messages, cent-integer split math, `msatToPaidSats`, the `isUsableRate` gating, and pool-price round-trips in savings.

---

## 7. Limitations

- **Static review.** Nothing was rendered on iOS, Android or web. `adjustsFontSizeToFit` truncation, RNW `Intl` differences, and the dust hand-off visuals were not checked on a device.
- **Probe scope.** It covered `displayCorrectDenomination`, `formatBalanceAmount`, `formatDollarBalance` and `formatTokensNumber` in `en` with USD/EUR. `FormattedSatText` (a component) was traced but not rendered. Other languages were reasoned from the code (`Intl` decimal separator plus `toCommaDecimal`).
- **Call sites.** Roughly 250 call sites were enumerated by grep (`displayCorrectDenomination` 72, `displayDenominationWithDust` 30, `formatDollarBalance` 16, `FormattedSatText` 16, `AmountHero` 37, `DustText` 36, `formatBalanceAmount` 30, `toFixed` 65). Repeated uses of a shared component were grouped by screen. A few small app screens (sms4sats, chatGPT, bitrefill) were classified by their helper, not read line by line.
- **Native notification code.** iOS NSE and Android NWC show no amount text; only their msat handling (F-16) was checked.
- **Server-side values** (Flashnet quotes, the LNURL `min/maxSendable`, the rewards API) were taken as given.
