# `displayCorrectDenomination` calls: should sub-cent fiat be rounded up?

"Rounded" means a non-zero fiat amount under one cent shows as 0.01 instead of 0.00. "Done by default" relies on the uncommitted change to the formatter. Line numbers are from before the last four fixes; row 35 now calls `formatAmountText` instead.

| # | Call | Shows | Round up? | Now |
|---|---|---|---|---|
| 1 | [accountCard.js:52](app/components/admin/homeComponents/accounts/accountCard.js:52) | Account balance on a card | Yes: screen adds `<` | Done |
| 2 | [confirmationPage.js:140](app/components/admin/homeComponents/apps/chatGPT/components/confirmationPage.js:140) | ChatGPT credit price | No: sats | - |
| 3 | [createSplitBill.js:203](app/components/admin/homeComponents/contacts/createSplitBill.js:203) | Split share in dollars | No: cannot be sub-cent | Whole cents |
| 4 | [createSplitBill.js:243](app/components/admin/homeComponents/contacts/createSplitBill.js:243) | Split balance error | No: sats | - |
| 5 | [useContactPayment.js:517](app/components/admin/homeComponents/contacts/hooks/useContactPayment.js:517) | Dollars needed for a Lightning swap | No: cannot be sub-cent | Above the swap minimum |
| 6 | [useContactPayment.js:553](app/components/admin/homeComponents/contacts/hooks/useContactPayment.js:553) | Lightning fee error | No: sats | - |
| 7 | [addGiftQuantityHalfModal.js:69](app/components/admin/homeComponents/gifts/addGiftQuantityHalfModal.js:69) | Gift minimum | No: cannot be sub-cent | Fixed minimum |
| 8 | [createGiftDuration.js:334](app/components/admin/homeComponents/gifts/createGiftDuration.js:334) | Gift swap minimum | No: cannot be sub-cent | Fixed minimum |
| 9 | [balanceCard.js:30](app/components/admin/homeComponents/homeLightning/balanceCard.js:30) | Bitcoin balance card | No: sats | - |
| 10 | [poolAmountKeypad.js:97](app/components/admin/homeComponents/pools/components/poolAmountKeypad.js:97) | Pool keypad minimum / available | Yes: `<0.01` | Done by default |
| 11 | [contributeToPoolHalfModal.js:136](app/components/admin/homeComponents/pools/contributeToPoolHalfModal.js:136) | Pool contribution amount | Yes: `<0.01` | Done by default |
| 12 | [createPoolFlow.js:131](app/components/admin/homeComponents/pools/createPoolFlow.js:131) | Pool goal while creating | Yes: `<0.01` | Done by default |
| 13 | [presetAmountGrid.js:107](app/components/admin/homeComponents/pools/presetAmountGrid.js:107) | Pool preset buttons | No: cannot be sub-cent | Fixed presets |
| 14 | [viewContributors.js:79](app/components/admin/homeComponents/pools/viewContributors.js:79) | Pool goal on contributors list | Yes: `<0.01` | Done by default |
| 15 | [editPaymentInformation.js:179](app/components/admin/homeComponents/receiveBitcoin/editPaymentInformation.js:179) | USD receive minimum error | No: cannot be sub-cent | Fixed minimum |
| 16 | [lnurlReceiveCurrencySelect.js:152](app/components/admin/homeComponents/receiveBitcoin/lnurlReceiveCurrencySelect.js:152) | 2,000 sat warning | No: sats | - |
| 17 | [AddMoneyToSavingsHalfModal.js:283](app/components/admin/homeComponents/savings/AddMoneyToSavingsHalfModal.js:283) | Savings deposit, sats line | No: sats | - |
| 18 | [SavingsGoalSuccess.js:57](app/components/admin/homeComponents/savings/SavingsGoalSuccess.js:57) | Savings goal reached/set message | No: cannot be sub-cent | A zero goal is not saved |
| 19 | [WithdrawFromSavingsHalfModal.js:779](app/components/admin/homeComponents/savings/WithdrawFromSavingsHalfModal.js:779) | Savings withdraw, sats line | No: sats | - |
| 20 | [WithdrawFromSavingsHalfModal.js:903](app/components/admin/homeComponents/savings/WithdrawFromSavingsHalfModal.js:903) | Interest earned on withdraw sheet | Yes: `<0.01` | Done by default |
| 21 | [transactionContainer.js:34](app/components/admin/homeComponents/savings/transactionContainer.js:34) | Savings history, sats rows | No: sats | - |
| 22 | [selectPaymentMethod.js:89](app/components/admin/homeComponents/sendBitcoin/components/selectPaymentMethod.js:89) | Bitcoin balance in method picker | No: sats | - |
| 23 | [confirmSplitPayment.js:195](app/components/admin/homeComponents/sendBitcoin/confirmSplitPayment.js:195) | Split review, dollar amounts | No: cannot be sub-cent | Whole cents |
| 24 | [confirmSplitPayment.js:216](app/components/admin/homeComponents/sendBitcoin/confirmSplitPayment.js:216) | Split review balance error | No: sats | - |
| 25 | [formatSendText.js:57](app/components/admin/homeComponents/sendBitcoin/functions/formatSendText.js:57) | Send review fiat row | Yes: `<0.01` | Done by default |
| 26 | [formatSendText.js:68](app/components/admin/homeComponents/sendBitcoin/functions/formatSendText.js:68) | Send fee (also speed sheet, large amount) | Yes: `<0.01` | Done by default |
| 27 | [paymentValidation.js:357](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:357) | "Need at least" 10 sats for token fee | `0.01`, no `<` | Done |
| 28 | [paymentValidation.js:372](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:372) | Lightning swap minimum error | No: cannot be sub-cent | Fixed minimum |
| 29 | [paymentValidation.js:386](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:386) | On-chain minimum error | No: cannot be sub-cent | Fixed minimum |
| 30 | [paymentValidation.js:401](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:401) | LNURL minimum error (often 1 sat) | `0.01`, no `<` | Done |
| 31 | [paymentValidation.js:413](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:413) | LNURL maximum error | Yes: `<0.01` | Done by default |
| 32 | [paymentValidation.js:426](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:426) | USD swap minimum error | No: cannot be sub-cent | Fixed minimum |
| 33 | [paymentValidation.js:442](app/components/admin/homeComponents/sendBitcoin/functions/paymentValidation.js:442) | BTC swap minimum error | No: cannot be sub-cent | Fixed minimum |
| 34 | [sendAmountScreen.js:454](app/components/admin/homeComponents/sendBitcoin/sendAmountScreen.js:454) | Token balance on amount screen (includes USDB) | Yes: `<0.01` | Done |
| 35 | [sendDescriptionScreen.js:180](app/components/admin/homeComponents/sendBitcoin/sendDescriptionScreen.js:180) | Amount on the send note screen | Yes: `<0.01` | Done |
| 36 | [stablecoinSendScreen.js:716](app/components/admin/homeComponents/sendBitcoin/stablecoinSendScreen.js:716) | Stablecoin send, bitcoin row | No: sats | - |
| 37 | [stablecoinSendScreen.js:721](app/components/admin/homeComponents/sendBitcoin/stablecoinSendScreen.js:721) | Stablecoin send, USD row | No: cannot be sub-cent | Above the swap minimum; default covers it |
| 38 | [AccountTransferHalfModal.js:834](app/components/admin/homeComponents/settingsContent/accountComponents/AccountTransferHalfModal.js:834) | Account transfer "sending" line | Yes: `<0.01` | Done |
| 39 | [displayOptions.js:102](app/components/admin/homeComponents/settingsContent/displayOptions.js:102) | Display settings preview (50,000 sats) | No: cannot be sub-cent | Fixed sample |
| 40 | [fastPay.js:164](app/components/admin/homeComponents/settingsContent/fastPay.js:164) | Fast pay threshold | No: sats | - |
| 41 | [fiatCurrency.js:109](app/components/admin/homeComponents/settingsContent/fiatCurrency.js:109) | 1 BTC price | No: exact rate/price | - |
| 42 | [home.js:82](app/components/admin/homeComponents/settingsContent/leaves/unilateralExit/home.js:82) | Unilateral exit amounts | Yes: `<0.01` | Done by default |
| 43 | [spendAndReplace.js:103](app/components/admin/homeComponents/settingsContent/spendAndReplace.js:103) | Spend and replace "$1" explainer | No: cannot be sub-cent | Constant |
| 44 | [bitrefillModal.js:418](app/components/admin/homeComponents/store/bitrefillModal.js:418) | Bitrefill payment amount | No: sats | - |
| 45 | [swapFlowHalfModal.js:177](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:177) | Swap BTC balance | No: sats | - |
| 46 | [swapFlowHalfModal.js:483](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:483) | Swap BTC minimum error | No: sats | - |
| 47 | [swapFlowHalfModal.js:499](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:499) | Swap USD minimum error | No: cannot be sub-cent | Fixed minimum |
| 48 | [swapFlowHalfModal.js:878](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:878) | Exchange rate, sats side | No: sats | - |
| 49 | [swapFlowHalfModal.js:884](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:884) | Exchange rate: 1 sat in USD (6 decimals) | No: exact rate/price | Keeps 6 decimals |
| 50 | [swapFlowHalfModal.js:895](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:895) | Exchange rate: $1 side | No: cannot be sub-cent | Constant |
| 51 | [swapFlowHalfModal.js:903](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:903) | Exchange rate: $1 in sats | No: sats | - |
| 52 | [swapFlowHalfModal.js:914](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:914) | Bitcoin price on swap review | No: exact rate/price | - |
| 53 | [swapFlowHalfModal.js:924](app/components/admin/homeComponents/swaps/swapFlowHalfModal.js:924) | Swap fee (3 decimals for USD) | No: exact rate/price | Keeps 3 decimals |
| 54 | [swapParts.js:51](app/components/admin/homeComponents/swaps/swapParts.js:51) | Swap screens, sats formatter | No: sats | - |
| 55 | [swapParts.js:60](app/components/admin/homeComponents/swaps/swapParts.js:60) | Swap screens, dollar formatter | No: cannot be sub-cent | Swap amounts are above the minimum |
| 56 | [AmountHero.js:55](app/functions/CustomElements/redesign/AmountHero.js:55) | `AmountHero` component | Yes: screen adds `<` | Done |
| 57 | [PaymentMethod.js:35](app/functions/CustomElements/redesign/PaymentMethod.js:35) | Bitcoin balance in payment method | No: sats | - |
| 58 | [spendingChart.js:28](app/functions/analytics/spendingChart.js:28) | Spending chart dollar total | No: cannot be sub-cent | Rounded to cents before it arrives |
| 59 | [spendingChart.js:48](app/functions/analytics/spendingChart.js:48) | Spending chart bitcoin total | No: sats | - |
| 60 | [displayCorrectDenomination.js:138](app/functions/displayCorrectDenomination.js:138) | `displayDenominationWithDust` helper | Yes: screen adds `<` | Done |
| 61 | [dollarBalance.js:30](app/functions/dollarBalance.js:30) | `formatDollarBalance` helper | Yes: screen adds `<` | Done |
| 62 | [formatTypedAmount.js:9](app/functions/formatTypedAmount.js:9) | `formatTypedAmount` (what the user typed) | No: cannot be sub-cent | Never alter typed input |
| 63 | [expandedTxPage.js:299](app/screens/inAccount/expandedTxPage.js:299) | Transaction value and BTC rate | Yes: screen adds `<` | Done |
| 64 | [expandedTxPage.js:326](app/screens/inAccount/expandedTxPage.js:326) | Transaction value, sats mode | No: sats | - |
| 65 | [expandedTxPage.js:816](app/screens/inAccount/expandedTxPage.js:816) | Transaction swap rate | No: exact rate/price | - |
| 66 | [moneyTab.js:172](app/screens/inAccount/moneyTab.js:172) | Spent total on Money tab | Yes: `<0.01` | Done by default |
| 67 | [receiveAddressPage.js:139](app/screens/inAccount/receiveAddressPage.js:139) | $1 / $50 deposit notices | No: cannot be sub-cent | Constants |
| 68 | [receiveBtcPage.js:318](app/screens/inAccount/receiveBtcPage.js:318) | USD receive minimum notice | No: cannot be sub-cent | Fixed minimum |
| 69 | [receiveBtcPage.js:399](app/screens/inAccount/receiveBtcPage.js:399) | Receive page sats line | No: sats | - |
| 70 | [receiveBtcPage.js:538](app/screens/inAccount/receiveBtcPage.js:538) | Receive page amount lines | Yes: `<0.01` | Done by default |
| 71 | [index.background.js:67](index.background.js:67) | Background notification amount | Yes: screen adds `<` | Done |
