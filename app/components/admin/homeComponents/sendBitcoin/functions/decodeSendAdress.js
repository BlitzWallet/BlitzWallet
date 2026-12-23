import { getLNAddressForLiquidPayment } from './payments';
import processBitcoinAddress from './processBitcoinAddress';
import processBolt11Invoice from './processBolt11Invoice';
import processLNUrlAuth from './processLNUrlAuth';
import processLNUrlPay from './processLNUrlPay';
import processLNUrlWithdraw from './processLNUrlWithdrawl';
import { crashlyticsLogReport } from '../../../../../functions/crashlyticsLogs';
import processSparkAddress from './processSparkAddress';
import { decodeBip21Address } from '../../../../../functions/bip21AddressFormmating';
import {
  handleCryptoQRAddress,
  isSupportedPNPQR,
} from '../../../../../functions/sendBitcoin/getMerchantAddress';
import { parseInput, InputTypes } from 'bitcoin-address-parser';
import { decodeSparkInvoice } from '../../../../../functions/spark/decodeInvoices';
import { deriveSparkAddress } from '../../../../../functions/gift/deriveGiftWallet';
import buildSparkInvoiceDecode from './buildSparkInvoiceDecode';
import { getSingleContact } from '../../../../../../db';
import { getCachedProfileImage } from '../../../../../functions/cachedImage';

import { getPayLinkDoc, addDataToCollection } from '../../../../../../db';
import { receiveSparkLightningPayment } from '../../../../../functions/spark';
import { isBlitzLNURLAddress } from '../../../../../functions/lnurl';
import normalizeLNURLAddress from '../../../../../functions/lnurl/normalizeLNURLAddress';
import { isNWCAuthRequestURL } from '../../../../../functions/nwc/walletAuth';
import { handleBrantaVerification } from '../../../../../functions/branta/index';
import { brantaMatchCoversPayable } from '../../../../../functions/branta/matchCoversPayable';
import { Image as ExpoImage } from 'expo-image';
import getPhonePaymentAddress, {
  getPhonePaymentCandidates,
  getPhonePostProvider,
} from '../../../../../functions/sendBitcoin/getPhonePaymentAddress';
import {
  BTC_SUFFIX_REGEX,
  BTC_USD_SUFFIX_REGEX,
} from '../../../../../constants';

export default async function decodeSendAddress(props) {
  let {
    btcAdress,
    goBackFunction,
    setPaymentInfo,
    liquidNodeInformation,
    masterInfoObject,
    // webViewRef,
    navigate,
    // maxZeroConf,
    comingFromAccept,
    enteredPaymentInfo,
    setLoadingMessage,
    paymentInfo,
    parsedInvoice,
    fromPage,
    sparkInformation,
    seletctedToken,
    currentWalletMnemoinc,
    t,
    contactInfo,
    globalContactsInformation,
    accountMnemoinc,
    usablePaymentMethod,
    bitcoinBalance,
    dollarBalanceSat,
    convertedSendAmount,
    poolInfoRef,
    swapLimits,
    // usd_multiplier_coefiicent,
    min_usd_swap_amount,
    contactsPrivateKey,
    publicKey,
  } = props;

  let paylinkPublishFunc = null;
  let resolvedBlitzContact = null;

  try {
    console.log(btcAdress, 'scanned address');
    if (typeof btcAdress !== 'string')
      throw new Error(
        t('wallet.sendPages.handlingAddressErrors.invalidFormat'),
      );
    btcAdress = btcAdress.replace(/^mailto:/i, '');

    // A Wallet Connect pairing request (NWC-08), not a payment.
    if (isNWCAuthRequestURL(btcAdress)) {
      navigate.replace('CustomHalfModal', {
        wantedContent: 'nwcAuthApproval',
        url: btcAdress.trim(),
      });
      return;
    }

    if (btcAdress.toLowerCase().startsWith('paylink://')) {
      const payLinkId = btcAdress.slice('paylink://'.length);
      setLoadingMessage(t('wallet.payLinks.preparingPayment'));

      const result = await getPayLinkDoc(payLinkId);
      if (!result.didWork) {
        return goBackFunction(result.error || t('wallet.payLinks.notFound'));
      }

      const { amount, description, identityPubKey, isPaid } = result.data;
      if (isPaid) {
        return goBackFunction(t('wallet.payLinks.alreadyPaid'));
      }

      const lnInvoice = await receiveSparkLightningPayment({
        amountSats: amount,
        memo: description,
        mnemonic: accountMnemoinc,
        includeSparkAddress: false,
        receiverIdentityPubkey: identityPubKey,
      });

      if (!lnInvoice.didWork) {
        return goBackFunction(
          lnInvoice.error || t('wallet.payLinks.invoiceError'),
        );
      }

      btcAdress = lnInvoice.response.invoice.encodedInvoice;
      enteredPaymentInfo = {
        ...enteredPaymentInfo,
        fromContacts: true,
        amount,
        description,
      };
      paylinkPublishFunc = async () => {
        await addDataToCollection(
          { datePaid: Date.now(), isPaid: true },
          'blitzPaylinks',
          payLinkId,
        );
      };
    }

    // POST-based phone providers (e.g. Burundi) have no LNURL/lightning address;
    // they mint a BOLT11 invoice via a direct POST. Synthesize an LNURL_PAY-shaped
    // input so the rest of the pipeline (amount entry, fiat default, fee estimate,
    // send) is reused; the invoice fetch is overridden via data.postProvider.
    const postProvider = getPhonePostProvider(btcAdress);
    if (postProvider) {
      parsedInvoice = {
        type: InputTypes.LNURL_PAY,
        data: {
          address: `${postProvider.phone}@${postProvider.domain}`,
          minSendable: postProvider.minSendableSats * 1000,
          maxSendable: 100_000_000 * 1000, // effective cap is the user's balance
          postProvider,
        },
      };
    }

    // Phone-number payments (KE/ZM): convert the dialed number into a provider
    // lightning address. Use the preferred candidate (KE first) optimistically so
    // parseInput's own LNURL fetch validates it; probe further only if it fails.
    const phoneInput = btcAdress;
    const phoneCandidates = getPhonePaymentCandidates(phoneInput);
    const isPhonePayment = phoneCandidates.length > 0;
    if (isPhonePayment) btcAdress = phoneCandidates[0];

    // A bech32 LNURL pointing at a Blitz domain is a Blitz user — resolve it to
    // `user@domain` so the contact check below routes it over Spark.
    if (!isPhonePayment) {
      const stripped = btcAdress.trim().replace(/^lightning:/i, '');
      if (stripped.toLowerCase().startsWith('lnurl')) {
        const blitzAddress = normalizeLNURLAddress(stripped);
        if (blitzAddress) btcAdress = blitzAddress;
      }
    }

    if (
      !isPhonePayment &&
      (btcAdress.startsWith('@') || isBlitzLNURLAddress(btcAdress))
    ) {
      console.log('RUNNING HERE');
      let username = '';

      if (isBlitzLNURLAddress(btcAdress)) {
        username = btcAdress.split('@')[0].trim();
      } else {
        username = btcAdress.startsWith('@')
          ? btcAdress.slice(1).trim()
          : btcAdress.trim();
      }

      if (
        !BTC_USD_SUFFIX_REGEX.test(username) ||
        BTC_SUFFIX_REGEX.test(username)
      ) {
        if (!username) {
          return goBackFunction(
            t('wallet.sendPages.handlingAddressErrors.blitzUserNotFound'),
          );
        }
        // Unique names can't contain hyphens (VALID_USERNAME_REGEX), so a `-`
        // in the username means it's a sub-account LNURL of the form
        // `{parentUsername}-{lnurlId}` (lnurlId is a hex prefix of the
        // sub-account's identity pubkey, see assignLnurlId) — query the parent
        // contact directly. The sub-account entry's identity key then derives
        // its Spark address; all profile info comes from the parent account.
        const formatted = username.replace('-e40605', '');
        const lastDash = formatted.lastIndexOf('-');
        const isSubAccountLnurl = lastDash > 0;
        const parentUsername = isSubAccountLnurl
          ? formatted.slice(0, lastDash)
          : formatted;
        const lnurlId = isSubAccountLnurl ? formatted.slice(lastDash + 1) : '';

        const [results] = await getSingleContact(
          parentUsername,
          isSubAccountLnurl ? { lnurlId } : undefined,
        );

        const subAccountEntry =
          isSubAccountLnurl && results?.accountsLnurl?.[lnurlId]?.identityPubKey
            ? results.accountsLnurl[lnurlId]
            : null;

        if (!results || (isSubAccountLnurl && !subAccountEntry))
          return goBackFunction(
            t('wallet.sendPages.handlingAddressErrors.blitzUserNotFound'),
          );

        const profile = results?.contacts?.myProfile;
        const sparkAddress = subAccountEntry
          ? deriveSparkAddress(
              Buffer.from(subAccountEntry.identityPubKey, 'hex'),
            ).address
          : profile?.sparkAddress;
        const endReceiveType =
          (
            subAccountEntry?.receiveCurrency || results?.lnurlReceiveCurrency
          )?.toLowerCase() === 'usd'
            ? 'USD'
            : 'BTC';

        if (!sparkAddress && btcAdress.startsWith('@')) {
          return goBackFunction(t('errormessages.legacyContactError'));
        }
        if (sparkAddress) {
          btcAdress = sparkAddress;
          const imageData = await getCachedProfileImage(profile.uuid).catch(
            () => null,
          );
          comingFromAccept = true;
          enteredPaymentInfo = {
            ...enteredPaymentInfo,
            fromContacts: true,
            endReceiveType,
          };
          resolvedBlitzContact = {
            name: profile.name || profile.uniqueName || '',
            uniqueName: profile.uniqueName || '',
            bio: profile.bio || '',
            uuid: profile.uuid,
            imageData,
          };
        }
      }
    }

    if (isSupportedPNPQR(btcAdress)) {
      crashlyticsLogReport('Handling crypto qr code');
      const myUniqueName = globalContactsInformation?.myProfile?.uniqueName;
      btcAdress = await handleCryptoQRAddress(
        btcAdress,
        getLNAddressForLiquidPayment,
        myUniqueName ? `${myUniqueName}@blitzwalletapp.com` : undefined,
      );
    }

    crashlyticsLogReport('Parsing bitcoin address input');

    if (
      btcAdress?.toLowerCase()?.startsWith('spark:') ||
      btcAdress?.toLowerCase()?.startsWith('sp1p') ||
      btcAdress?.toLowerCase()?.startsWith('spark1')
    ) {
      let decodedAddress = btcAdress;
      let message;
      let label;
      let bip21Amount;

      if (btcAdress.startsWith('spark:')) {
        const processedAddress = decodeBip21Address(btcAdress, 'spark');
        decodedAddress = processedAddress.address;
        message = processedAddress.options.message;
        label = processedAddress.options.label;
        bip21Amount = processedAddress.options.amount;
      }

      const decodeResponse = await decodeSparkInvoice(decodedAddress);

      parsedInvoice = {
        type: 'Spark',
        address: buildSparkInvoiceDecode({
          decodeResponse,
          label,
          message,
          bip21Amount,
        }),
      };
    }

    console.log(btcAdress, 'bitcoin address');

    let input;
    try {
      const chosenPath = parsedInvoice
        ? Promise.resolve(parsedInvoice)
        : parseInput(btcAdress);
      input = await chosenPath;
      if (!input) throw new Error('Invalid address provided');
    } catch (err) {
      if (isPhonePayment && phoneCandidates.length > 1) {
        const resolved = await getPhonePaymentAddress(phoneInput);
        btcAdress = resolved;
        try {
          input = await parseInput(resolved);
        } catch (err) {
          return goBackFunction(
            t('wallet.sendPages.handlingAddressErrors.parseError'),
          );
        }
      } else {
        console.log(err, 'parse error');
        return goBackFunction(
          t('wallet.sendPages.handlingAddressErrors.parseError'),
        );
      }
    }

    let processedPaymentInfo;
    let brantaVerification;
    try {
      let shouldRunBrantaVerification = false;
      if (input.type === InputTypes.BOLT11) shouldRunBrantaVerification = true;
      if (input.type === InputTypes.BITCOIN_ADDRESS) {
        try {
          const url = new URL(btcAdress);
          shouldRunBrantaVerification =
            url.searchParams.has('branta_id') &&
            url.searchParams.has('branta_secret');
        } catch {
          shouldRunBrantaVerification = false;
        }
      }

      const brantaVerificationPromise = shouldRunBrantaVerification
        ? (() => {
            let timer;
            return Promise.race([
              handleBrantaVerification(btcAdress),
              new Promise(resolve => {
                timer = setTimeout(
                  () => resolve({ status: 'incomplete' }),
                  5000,
                );
              }),
            ]).finally(() => clearTimeout(timer));
          })()
        : Promise.resolve(null);

      if (shouldRunBrantaVerification) {
        brantaVerificationPromise.then(brantaResult => {
          if (
            brantaResult?.status === 'match' &&
            brantaResult.payments?.length
          ) {
            const [details] = brantaResult.payments;
            if (details.platformLogoUrl) {
              ExpoImage.prefetch(details.platformLogoUrl).catch(err =>
                console.log('Error prefetching branta merchant logo', err),
              );
            }
          }
        });
      }

      [processedPaymentInfo, brantaVerification] = await Promise.all([
        processInputType(input, {
          liquidNodeInformation,
          masterInfoObject,
          navigate,
          // maxZeroConf,
          comingFromAccept,
          enteredPaymentInfo,
          setPaymentInfo,
          // webViewRef,
          setLoadingMessage,
          paymentInfo,
          fromPage,
          seletctedToken,
          currentWalletMnemoinc,
          t,
          contactInfo,
          sparkInformation,
          globalContactsInformation,
          accountMnemoinc,
          usablePaymentMethod,
          bitcoinBalance,
          dollarBalanceSat,
          convertedSendAmount,
          poolInfoRef,
          swapLimits,
          // usd_multiplier_coefiicent,
          min_usd_swap_amount,
          contactsPrivateKey,
          publicKey,
        }),
        brantaVerificationPromise,
      ]);
    } catch (err) {
      return goBackFunction(
        err.message ||
          t('wallet.sendPages.handlingAddressErrors.paymentProcessingError'),
      );
    }

    if (paylinkPublishFunc && processedPaymentInfo) {
      processedPaymentInfo = {
        ...processedPaymentInfo,
        // Only set here: SendReview reads it as "this payment is a paylink".
        markPaylinkPaid: paylinkPublishFunc,
      };
    }

    const isHttpsUrl = val =>
      typeof val === 'string' && val.startsWith('https://');

    // BOLT11 and on-chain parses both keep the payee in `data.address`.
    // Entering an amount decodes the same request again: a second check that
    // fails or times out must not clear an earlier tampered result.
    if (
      paymentInfo?.brantaVerificationStatus === 'tampered' ||
      (brantaVerification?.status === 'match' &&
        !brantaMatchCoversPayable(brantaVerification, input.data?.address))
    ) {
      brantaVerification = { ...brantaVerification, status: 'tampered' };
    }

    if (
      brantaVerification?.status === 'match' &&
      brantaVerification.payments?.length
    ) {
      const [details] = brantaVerification.payments;
      // `brand` is the merchant the user recognizes; `platform`/`platformLogoUrl`
      // are the shared-key processor behind it.
      const brandName = details.brand?.name || details.platform;
      const brandLogo = details.brand?.logoUrl || details.platformLogoUrl;
      processedPaymentInfo = {
        ...processedPaymentInfo,
        isUsingBranta: true,
        brantaMerchantName: brandName,
        brantaMerchantLogo: isHttpsUrl(brandLogo) ? brandLogo : undefined,
        verificationURL: isHttpsUrl(brantaVerification.verifyUrl)
          ? brantaVerification.verifyUrl
          : undefined,
      };
    }

    const brantaStatus = brantaVerification?.status;
    const flaggedBrantaStatus =
      brantaStatus === 'tampered' || brantaStatus === 'incomplete'
        ? brantaStatus
        : null;

    if (processedPaymentInfo && flaggedBrantaStatus) {
      processedPaymentInfo = {
        ...processedPaymentInfo,
        brantaVerificationStatus: flaggedBrantaStatus,
        verificationURL: isHttpsUrl(brantaVerification.verifyUrl)
          ? brantaVerification.verifyUrl
          : undefined,
      };
    }

    if (processedPaymentInfo) {
      // const isLRC20 =
      //   seletctedToken?.tokenMetadata?.tokenTicker !== undefined &&
      //   seletctedToken?.tokenMetadata?.tokenTicker !== 'Bitcoin';
      // // We are moving to confirm screen and need to check if we can send the payment.
      // // sendAmount for non-editable invoices is always in sats.
      // if (
      //   comingFromAccept &&
      //   !processedPaymentInfo.canEditPayment &&
      //   !isLRC20
      // ) {
      //   const fixedAmountSats = Number(processedPaymentInfo.sendAmount);
      //   if (fixedAmountSats > 0) {
      //     const totalCost =
      //       fixedAmountSats +
      //       (processedPaymentInfo.paymentFee || 0) +
      //       (processedPaymentInfo.supportFee || 0);

      //     const canAffordWithBTC = bitcoinBalance >= totalCost;
      //     const canAffordWithUSD = dollarBalanceSat >= totalCost;

      //     const canAfford =
      //       usablePaymentMethod === 'USD' ? canAffordWithUSD : canAffordWithBTC;

      //     if (!canAfford) {
      //       navigate.navigate('ErrorScreen', {
      //         errorMessage: t(
      //           'wallet.sendPages.handlingAddressErrors.tooLowSendingAmount',
      //           {
      //             amount: displayCorrectDenomination({
      //               amount: Math.max(
      //                 ((usablePaymentMethod === 'USD'
      //                   ? dollarBalanceSat
      //                   : bitcoinBalance) -
      //                   (processedPaymentInfo.paymentFee || 0) -
      //                   (processedPaymentInfo.supportFee || 0)) *
      //                   0.999,
      //                 0,
      //               ),
      //               masterInfoObject: {
      //                 ...masterInfoObject,
      //                 userBalanceDenomination:
      //                   primaryDisplay?.denomination ||
      //                   masterInfoObject.userBalanceDenomination,
      //               },
      //               fiatStats: conversionFiatStats || fiatStats,
      //               forceCurrency: conversionFiatStats
      //                 ? usablePaymentMethod === 'USD'
      //                   ? conversionFiatStats.coin
      //                   : null
      //                 : null,
      //             }),
      //           },
      //         ),
      //       });
      //       if (fromPage !== 'contacts') return;
      //     }
      //   }
      // }
      setPaymentInfo({
        ...processedPaymentInfo,
        decodedInput: input,
        ...(resolvedBlitzContact
          ? { blitzContactInfo: resolvedBlitzContact }
          : {}),
      });
    } else {
      if (input.type === InputTypes.LNURL_AUTH) return;

      if (input.type === InputTypes.LNURL_WITHDRAWL) {
        navigate.navigate('ErrorScreen', {
          errorMessage: t(
            'wallet.sendPages.handlingAddressErrors.lnurlWithdrawlSuccess',
          ),
          customNavigator: () =>
            navigate.popTo('HomeAdmin', { screen: 'home' }),
        });
        return;
      }
      return goBackFunction(
        t('wallet.sendPages.handlingAddressErrors.processInputError'),
      );
    }
  } catch (err) {
    console.error('Decoding send address error:', err);
    goBackFunction(
      err.code === 'DUPLICATE_USERNAME'
        ? t('errormessages.duplicateUsernameError')
        : err.message ||
            t('wallet.sendPages.handlingAddressErrors.unkonwDecodeError'),
    );
    return;
  }
}

async function processInputType(input, context) {
  const { setLoadingMessage, t } = context;
  setLoadingMessage(t('wallet.sendPages.handlingAddressErrors.invoiceDetails'));
  crashlyticsLogReport('Getting invoice detials');

  switch (input.type) {
    case InputTypes.BITCOIN_ADDRESS:
      return await processBitcoinAddress(input, context);

    case InputTypes.BOLT11:
      return await withTimeout(processBolt11Invoice(input, context), t);

    case InputTypes.LNURL_AUTH:
      return await processLNUrlAuth(input, context);

    case InputTypes.LNURL_PAY:
      return await withTimeout(processLNUrlPay(input, context), t);

    case InputTypes.LNURL_WITHDRAWL:
      return await processLNUrlWithdraw(input, context);

    // case LiquidTypeVarient.LIQUID_ADDRESS:
    // return processLiquidAddress(input, context);

    case 'lnUrlError':
      throw new Error(input.data.reason);

    case 'Spark':
      return await withTimeout(processSparkAddress(input, context), t);

    default:
      throw new Error(
        t('wallet.sendPages.handlingAddressErrors.invalidInputType'),
      );
  }
}

function withTimeout(promise, t) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(t('wallet.sendPages.handlingAddressErrors.timeoutError')),
          ),
        60000,
      ),
    ),
  ]);
}
