import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InputTypes, parseInput } from 'bitcoin-address-parser';

import { USDB_TOKEN_ID } from '../../../../../constants';
import { useGlobalContextProvider } from '../../../../../../context-store/context';
import { useUserBalanceContext } from '../../../../../../context-store/userBalanceContext';
import { useFlashnet } from '../../../../../../context-store/flashnetContext';
import { useSparkWallet } from '../../../../../../context-store/sparkContext';
import { useKeysContext } from '../../../../../../context-store/keys';
import { useAppStatus } from '../../../../../../context-store/appStatus';
import { useNodeContext } from '../../../../../../context-store/nodeContext';
import useDisplayUsdRate from '../../../../../hooks/useDisplayUsdRate';
import { useServerTimeOnly } from '../../../../../../context-store/serverTime';
import { useActiveCustodyAccount } from '../../../../../../context-store/activeAccount';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import { useToast } from '../../../../../../context-store/toastManager';
import { publishMessage } from '../../../../../functions/messaging/publishMessage';
import customUUID from '../../../../../functions/customUUID';
import { formatSats, formatUsd } from '../../../../../functions/displayAmount';
import {
  dollarsToMicros,
  dollarsToSats,
  microsToSats,
  getLightningPaymentQuote,
  satsToDollars,
  USD_ASSET_ADDRESS,
} from '../../../../../functions/spark/flashnet';
import { sparkPaymenWrapper } from '../../../../../functions/spark/payments';
import { getLNAddressForLiquidPayment } from '../../sendBitcoin/functions/payments';
import usePaymentValidation from '../../sendBitcoin/functions/paymentValidation';
import useCurrencyDisplay from '../../../../../hooks/useCurrencyDisplay';
import useAmountInputConversion from '../../../../../hooks/useAmountInputConversion';
import useDisplayCurrencyController from '../../../../../hooks/useDisplayCurrencyController';
import useDebounce from '../../../../../hooks/useDebounce';
import getReceiveAddressAndContactForContactsPayment from '../internalComponents/getReceiveAddressAndKindForPayment';
import { resolveContactPaymentDefault } from './resolveContactPaymentDefault';
import {
  getDefaultDisplayCurrency,
  normalizeDisplayCurrency,
} from '../../../../../functions/displayCurrency';
import {
  lnurlCurrencyToRate,
  normalizeLNURLCurrency,
} from '../../../../../functions/sendBitcoin/lnurlCurrencyRate';
import {
  getPhonePaymentCountry,
  PROVIDER_COUNTRY_CURRENCY,
} from '../../../../../functions/sendBitcoin/getPhonePaymentAddress';
import { fiatCurrencies } from '../../../../../functions/currencyOptions';
import { msatToPaidSats } from '../../../../../functions/msatToPaidSats';

// Minimum time the auto-resolve loading screen stays up once shown, so a fast
// (e.g. cached) rate resolution doesn't cause a jarring one-frame flash.
const AUTO_RESOLVE_MIN_LOADING_MS = 500;

export default function useContactPayment({
  selectedContact,
  paymentType,
  selectedPaymentMethod,
  selectedRequestMethod,
  endReceiveType,
  imageData,
  initialDescription = '',
  lockInitialPaymentMethod = false,
  t,
}) {
  const { dollarBalanceSat, dollarBalanceToken, bitcoinBalance } =
    useUserBalanceContext();
  const { poolInfoRef, swapLimits } = useFlashnet();
  const { masterInfoObject } = useGlobalContextProvider();
  const { sparkInformation } = useSparkWallet();
  const { contactsPrivateKey } = useKeysContext();
  const { isConnectedToTheInternet } = useAppStatus();
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const { globalContactsInformation, getContactReceiveOption } =
    useGlobalContactsInfo();
  const getServerTime = useServerTimeOnly();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { showToast } = useToast();

  const explicitPaymentMethod =
    paymentType === 'send' ? selectedPaymentMethod : selectedRequestMethod;
  const [chosenPaymentMethod, setPaymentMethod] = useState(
    explicitPaymentMethod || 'BTC',
  );
  // Bitcoin only: contacts are paid from, and requested in, bitcoin.
  const paymentMethod = masterInfoObject.bitcoinOnlyMode
    ? 'BTC'
    : chosenPaymentMethod;
  const [amountValue, setAmountValue] = useState('');
  const [descriptionValue, setDescriptionValue] = useState(initialDescription);
  const [isLoading, setIsLoading] = useState(false);
  const [lnFeeEstimate, setLnFeeEstimate] = useState(null);
  const [swapQuote, setSwapQuote] = useState({});
  const [lnInvoiceData, setLnInvoiceData] = useState(null);
  const [lnurlPayData, setLnurlPayData] = useState(null);
  const [isResolvingLnurlData, setIsResolvingLnurlData] = useState(
    () => paymentType === 'send' && !!selectedContact?.isLNURL,
  );
  const [prefetchedDoc, setPrefetchedDoc] = useState(null);
  const [contactReceiveOption, setContactReceiveOption] = useState(null);
  // True while an *automatic* fiat-rate fetch is in flight (phone-pay or
  // LNURL-advertised currency). Token-guarded + min-loading debounced below.
  // The bounds-fetch portion of the loading screen is folded into the derived
  // isAutoResolvingCurrency below, so this only tracks the rate fetch.
  const [isLoadingAutoCurrencyRate, setIsLoadingAutoCurrencyRate] =
    useState(false);
  const lnurlParsedRef = useRef(null);
  // What has already loaded, so a reconnect doesn't fetch it again.
  const fetchedContactUuidRef = useRef(null);
  const fetchedLnurlAddressRef = useRef(null);
  const appliedLocalCurrencyRef = useRef(null);
  // Phone pays: the internal-rate load started from the address domain, so the
  // provider's own LNURL rate can be seeded once it settles.
  const phoneRateLoadRef = useRef(null);
  // Monotonic token guarding the auto-resolve loading flag. The resolving fetch
  // itself mutates currencyRates/hasUserSelected mid-flight (re-running the
  // effects), so a per-run cancellation flag would wrongly suppress the final
  // clear; only the latest token clears the loading state.
  const autoResolveTokenRef = useRef(0);
  const quoteId = useRef(null);
  // The last request that wasn't confirmed as sent: { details, uuid }.
  const unsentRequestRef = useRef(null);
  const poolInfoRefSnapshotRef = useRef(poolInfoRef);
  const userChangedPaymentMethodRef = useRef(Boolean(explicitPaymentMethod));
  const previousExplicitMethodRef = useRef(explicitPaymentMethod);

  const requiresContactDoc =
    paymentType === 'send' &&
    Boolean(selectedContact) &&
    !selectedContact?.isLNURL;

  useEffect(() => {
    setDescriptionValue(initialDescription || '');
  }, [initialDescription]);

  useEffect(() => {
    if (previousExplicitMethodRef.current === explicitPaymentMethod) return;
    previousExplicitMethodRef.current = explicitPaymentMethod;
    if (explicitPaymentMethod) {
      userChangedPaymentMethodRef.current = true;
      setPaymentMethod(explicitPaymentMethod);
    }
  }, [explicitPaymentMethod]);

  useEffect(() => {
    if (explicitPaymentMethod && lockInitialPaymentMethod) {
      setPaymentMethod(explicitPaymentMethod);
      return;
    }

    const resolvedDefault = resolveContactPaymentDefault();

    if (!userChangedPaymentMethodRef.current) {
      // If the default flips while the user has already typed an amount,
      // useAmountInputConversion converts it so its meaning is kept.
      setPaymentMethod(resolvedDefault);
    }
  }, [explicitPaymentMethod, lockInitialPaymentMethod]);

  useEffect(() => {
    let isCurrent = true;

    if (!requiresContactDoc) {
      fetchedContactUuidRef.current = null;
      setPrefetchedDoc(null);
      setContactReceiveOption(null);
      return () => {
        isCurrent = false;
      };
    }

    if (fetchedContactUuidRef.current === selectedContact.uuid) return;

    fetchedContactUuidRef.current = null;
    setPrefetchedDoc(null);
    setContactReceiveOption(null);

    if (!isConnectedToTheInternet) return;

    const MAX_ATTEMPTS = 5;
    const BASE_DELAY_MS = 375;

    const fetchWithBackoff = async (attempt = 0) => {
      try {
        const result = await getContactReceiveOption(selectedContact.uuid);
        // getPublicUser swallows its errors and returns null, so a
        // missing doc is the only signal a read failed. Throw so the retry runs.
        if (!result.contactDoc) throw new Error('contact doc unavailable');
        if (isCurrent) {
          fetchedContactUuidRef.current = selectedContact.uuid;
          setContactReceiveOption(result.receiveOption);
          setPrefetchedDoc(result.contactDoc);
        }
      } catch {
        if (!isCurrent) return;

        if (attempt < MAX_ATTEMPTS - 1) {
          const delay = BASE_DELAY_MS * 2 ** attempt;
          await new Promise(resolve => setTimeout(resolve, delay));
          if (isCurrent) fetchWithBackoff(attempt + 1);
        } else {
          setPrefetchedDoc(null);
        }
      }
    };

    fetchWithBackoff();

    return () => {
      isCurrent = false;
    };
  }, [
    getContactReceiveOption,
    requiresContactDoc,
    selectedContact?.uuid,
    isConnectedToTheInternet,
  ]);

  // For LNURL contacts the receive address must be resolved against its
  // .well-known/lnurlp endpoint to learn the min/max sendable bounds. Fetch it
  // up front (not lazily during fee estimation) so usePaymentValidation can
  // enforce those bounds on the input screen instead of failing at confirm.
  useEffect(() => {
    let isCurrent = true;

    if (!selectedContact?.isLNURL || paymentType !== 'send') {
      fetchedLnurlAddressRef.current = null;
      setLnurlPayData(null);
      setIsResolvingLnurlData(false);
      return () => {
        isCurrent = false;
      };
    }

    if (fetchedLnurlAddressRef.current === selectedContact.receiveAddress) {
      return;
    }

    fetchedLnurlAddressRef.current = null;
    setLnurlPayData(null);

    if (!isConnectedToTheInternet) {
      setIsResolvingLnurlData(false);
      return;
    }

    setIsResolvingLnurlData(true);

    const MAX_ATTEMPTS = 3;
    const BASE_DELAY_MS = 375;

    const fetchWithBackoff = async (attempt = 0) => {
      try {
        const parsed = await parseInput(selectedContact.receiveAddress);
        if (!isCurrent) return;
        fetchedLnurlAddressRef.current = selectedContact.receiveAddress;
        setLnurlPayData(parsed);
        // Seed the ref so estimateLNURLFee reuses it instead of re-parsing.
        lnurlParsedRef.current = parsed;
        setIsResolvingLnurlData(false);
      } catch {
        if (!isCurrent) return;

        if (attempt < MAX_ATTEMPTS - 1) {
          const delay = BASE_DELAY_MS * 2 ** attempt;
          await new Promise(resolve => setTimeout(resolve, delay));
          if (isCurrent) fetchWithBackoff(attempt + 1);
        } else {
          // Leave lnurlPayData null — review stays blocked with an explanatory
          // message until bounds are known.
          setIsResolvingLnurlData(false);
        }
      }
    };

    fetchWithBackoff();

    return () => {
      isCurrent = false;
    };
  }, [
    paymentType,
    selectedContact?.isLNURL,
    selectedContact?.receiveAddress,
    isConnectedToTheInternet,
  ]);

  const minLNURLSatAmount = lnurlPayData
    ? msatToPaidSats(lnurlPayData.data.minSendable)
    : 0;
  const maxLNURLSatAmount = lnurlPayData
    ? Math.max(
        Math.floor(lnurlPayData.data.maxSendable / 1000),
        minLNURLSatAmount,
      )
    : Infinity;

  const resolvedEndReceiveType =
    paymentType === 'send'
      ? selectedContact?.isLNURL
        ? 'BTC'
        : requiresContactDoc
        ? contactReceiveOption ||
          (prefetchedDoc?.lnurlReceiveCurrency?.toLowerCase() === 'usd'
            ? 'USD'
            : 'BTC')
        : endReceiveType || 'BTC'
      : paymentMethod;

  const initialDisplayCurrency = useMemo(
    () =>
      getDefaultDisplayCurrency({
        paymentMode: paymentMethod,
        masterInfoObject,
        fiatStats,
      }),
    [paymentMethod, masterInfoObject, fiatStats],
  );
  const {
    displayCurrency,
    currencyRates,
    isLoadingRate,
    selectCurrency,
    injectRate,
    loadAndSetCurrency,
    hasUserSelectedDisplayCurrency,
  } = useDisplayCurrencyController({
    initialCurrency: initialDisplayCurrency,
    fiatStats,
    usdFiatStats,
    masterInfoObject,
  });

  // True while the external display rate is still being resolved: either an LNURL
  // payRequest is being parsed (currency not yet known) or a fiat rate is being
  // fetched. Drives the number-pad disabled state during the LNURL bounds parse.
  const isResolvingDisplayCurrency = isLoadingRate || isResolvingLnurlData;

  // Full-screen loader while auto-resolving an LNURL contact's display currency —
  // both the bounds fetch (currency not yet known) and any advertised-fiat rate
  // load — so LNURL and phone-LNURL behave identically instead of a dead keyboard.
  const isAutoResolvingCurrency =
    isLoadingAutoCurrencyRate ||
    (paymentType === 'send' &&
      !!selectedContact?.isLNURL &&
      isResolvingLnurlData);

  const {
    primaryDisplay,
    conversionFiatStats,
    convertDisplayToSats,
    convertSatsToDisplay,
    buildAmountSnapshot,
  } = useCurrencyDisplay({
    displayCurrency,
    fiatStats,
    usdFiatStats,
    currencyRates,
    masterInfoObject,
  });
  const { exactSats } = useAmountInputConversion({
    amount: amountValue,
    setAmount: setAmountValue,
    primaryDisplay,
    conversionFiatStats,
  });

  const convertedSendAmount = exactSats ?? convertDisplayToSats(amountValue);
  // Dollars as typed; USD amounts use these instead of a sats round trip.
  const typedUsdAmount =
    primaryDisplay.denomination === 'fiat' &&
    primaryDisplay.forceCurrency === 'USD' &&
    Number(amountValue) > 0
      ? Number(amountValue)
      : null;

  // Phone-number payments encode the destination currency in the address domain
  // (e.g. @bitcoin.co.ke → KES), so we can switch immediately without waiting for
  // the LNURL bounds fetch. Runs once per address, never overrides a manual pick.
  // Drives the loading screen (isAutoResolvingCurrency) while the rate loads.
  useEffect(() => {
    if (paymentType !== 'send' || hasUserSelectedDisplayCurrency) return;
    const address = selectedContact?.receiveAddress;
    if (!address || appliedLocalCurrencyRef.current === address) return;

    const country = getPhonePaymentCountry(address);
    const code = country
      ? (PROVIDER_COUNTRY_CURRENCY[country] || '').toUpperCase()
      : '';
    if (!code || !fiatCurrencies.some(c => c.id === code)) {
      setIsLoadingAutoCurrencyRate(false);
      return;
    }

    appliedLocalCurrencyRef.current = address;
    const token = ++autoResolveTokenRef.current;
    const startedAt = Date.now();
    setIsLoadingAutoCurrencyRate(true);
    phoneRateLoadRef.current = loadAndSetCurrency(code).finally(() => {
      const remaining = Math.max(
        0,
        AUTO_RESOLVE_MIN_LOADING_MS - (Date.now() - startedAt),
      );
      setTimeout(() => {
        if (autoResolveTokenRef.current === token) {
          setIsLoadingAutoCurrencyRate(false);
        }
      }, remaining);
    });
  }, [
    paymentType,
    selectedContact?.receiveAddress,
    hasUserSelectedDisplayCurrency,
    loadAndSetCurrency,
  ]);

  // Phone pays whose provider advertises its own rate (zapremit PHP, bitzed
  // ZMW): the provider credits at that rate, so swap it in for the internal
  // rate the effect above loaded, once that load settles (or it would
  // overwrite this). Same rate the main send flow uses.
  useEffect(() => {
    if (!lnurlPayData || paymentType !== 'send') return;
    const address = selectedContact?.receiveAddress;
    if (
      !phoneRateLoadRef.current ||
      appliedLocalCurrencyRef.current !== address
    )
      return;
    const descriptor = normalizeLNURLCurrency(lnurlPayData.data);
    const rate = lnurlCurrencyToRate(descriptor);
    if (!rate) return;
    const pending = phoneRateLoadRef.current;
    phoneRateLoadRef.current = null;
    pending.then(() =>
      injectRate(descriptor.code, rate, { setAsDisplay: true }),
    );
  }, [lnurlPayData, paymentType, selectedContact?.receiveAddress, injectRate]);

  // Once the LNURL payRequest resolves, if it advertises a fiat currency (LUD-21),
  // default the input to it. Phone-pay currencies are handled synchronously above.
  // Runs once per address, never overrides a manual pick.
  useEffect(() => {
    if (!lnurlPayData || paymentType !== 'send') return;
    if (hasUserSelectedDisplayCurrency) return;
    const address = selectedContact?.receiveAddress;
    if (!address || appliedLocalCurrencyRef.current === address) return;

    const descriptor = normalizeLNURLCurrency(lnurlPayData.data);
    if (!descriptor) return;

    const code = (descriptor.code || '').toUpperCase();
    if (!code || !fiatCurrencies.some(c => c.id === code)) return;

    appliedLocalCurrencyRef.current = address;

    const rate = lnurlCurrencyToRate(descriptor);
    if (rate) {
      // Advertised rate is known → switch instantly, no loading screen.
      injectRate(code, rate, { setAsDisplay: true });
      return;
    }

    const token = ++autoResolveTokenRef.current;
    const startedAt = Date.now();
    setIsLoadingAutoCurrencyRate(true);
    loadAndSetCurrency(code).finally(() => {
      const remaining = Math.max(
        0,
        AUTO_RESOLVE_MIN_LOADING_MS - (Date.now() - startedAt),
      );
      setTimeout(() => {
        if (autoResolveTokenRef.current === token) {
          setIsLoadingAutoCurrencyRate(false);
        }
      }, remaining);
    });
  }, [
    lnurlPayData,
    paymentType,
    selectedContact?.receiveAddress,
    hasUserSelectedDisplayCurrency,
    injectRate,
    loadAndSetCurrency,
  ]);

  const min_usd_swap_amount = useMemo(() => {
    return Math.round(
      dollarsToSats(
        swapLimits.usd,
        poolInfoRefSnapshotRef.current.currentPriceAInB,
      ),
    );
  }, [poolInfoRefSnapshotRef.current.currentPriceAInB, swapLimits]);

  const estimateLNURLFee = useCallback(
    async (amount, id) => {
      if (quoteId.current !== id) return;
      if (!selectedContact?.isLNURL || paymentType !== 'send' || !amount) {
        setIsLoading(false);
        return;
      }

      const balance =
        paymentMethod === 'USD' ? dollarBalanceSat : bitcoinBalance;
      const bufferAmount = amount * 1.1;

      if (bufferAmount < balance || amount > balance) {
        setIsLoading(false);
        return;
      }

      try {
        if (!lnurlParsedRef.current) {
          lnurlParsedRef.current = await parseInput(
            selectedContact.receiveAddress,
          );
        }
        const lnurlInput = lnurlParsedRef.current;

        const invoiceResponse = await getLNAddressForLiquidPayment(
          lnurlInput,
          amount,
          '',
        );
        if (quoteId.current !== id) return;
        if (!invoiceResponse.pr) throw new Error('No invoice received');
        setLnInvoiceData(invoiceResponse);

        if (paymentMethod === 'USD') {
          const quote = await getLightningPaymentQuote(
            currentWalletMnemoinc,
            invoiceResponse.pr,
            USD_ASSET_ADDRESS,
            undefined,
            undefined,
            { amountSats: amount },
          );
          if (!quote.didWork)
            throw new Error(quote.error || 'Fee quote failed');

          if (quoteId.current !== id) return;
          const estimatedAmmFeeSat = Math.round(
            microsToSats(
              quote.quote.estimatedAmmFee,
              poolInfoRef.currentPriceAInB,
            ),
          );
          const dollarAmountRequired = quote.quote.tokenAmountRequired;
          const userDollarBalance = dollarsToMicros(dollarBalanceToken);
          const fee = quote.quote.estimatedLightningFee + estimatedAmmFeeSat;
          if (dollarAmountRequired > userDollarBalance) {
            showToast({
              type: 'error',
              title: t('errormessages.lightningAmountRequiredWarning', {
                // A requirement rounds up to the cent, never under it.
                // Micros -> cents, up: a requirement never reads under itself.
                amount: formatUsd(
                  Math.ceil(Number(quote.quote.tokenAmountRequired) / 10_000) /
                    100,
                  { masterInfoObject },
                ),
              }),
              duration: 6000,
            });
          }

          setSwapQuote(quote.quote);
          setLnFeeEstimate(fee);
        } else {
          const feeResult = await sparkPaymenWrapper({
            getFee: true,
            paymentType: 'lightning',
            address: invoiceResponse.pr,
            amountSats: amount,
            masterInfoObject,
            sparkInformation,
            mnemonic: currentWalletMnemoinc,
          });
          if (!feeResult.didWork) throw new Error('Fee estimation failed');
          const fee = feeResult.fee;
          if (quoteId.current !== id) return;
          if (fee + amount > bitcoinBalance) {
            showToast({
              type: 'error',
              title: t('errormessages.lightningAmountFeeWarning', {
                amount: formatSats(
                  fee,
                  { masterInfoObject, fiatStats },
                  { as: 'sats' },
                ),
              }),
              duration: 6000,
            });
          }
          setLnFeeEstimate(fee);
        }
      } catch {
        showToast({
          type: 'error',
          title: t('wallet.sendPages.sendPaymentScreen.feeEstimateError'),
        });
      } finally {
        if (quoteId.current === id) {
          setIsLoading(false);
        }
      }
    },
    [
      bitcoinBalance,
      currentWalletMnemoinc,
      dollarBalanceSat,
      dollarBalanceToken,
      fiatStats,
      masterInfoObject,
      paymentMethod,
      paymentType,
      poolInfoRef,
      selectedContact?.isLNURL,
      selectedContact?.receiveAddress,
      showToast,
      sparkInformation,
      t,
    ],
  );

  const debouncedEstimateLNURLFee = useDebounce(estimateLNURLFee, 600);

  const paymentValidation = usePaymentValidation({
    paymentInfo: {
      sendAmount: convertedSendAmount,
      type: selectedContact?.isLNURL ? InputTypes.LNURL_PAY : undefined,
      paymentNetwork: selectedContact?.isLNURL ? 'lightning' : 'spark',
      isLNURLPayment: selectedContact?.isLNURL,
      data: {
        expectedReceive: resolvedEndReceiveType === 'BTC' ? 'sats' : 'tokens',
        expectedToken: resolvedEndReceiveType === 'BTC' ? null : USDB_TOKEN_ID,
      },
      decodedInput: {
        tpye: selectedContact?.isLNURL ? InputTypes.BOLT11 : 'spark',
        data: { amountMsat: convertedSendAmount * 1000 },
      },
      swapPaymentQuote: Object.keys(swapQuote).length
        ? swapQuote
        : {
            amountIn:
              paymentMethod === 'BTC'
                ? convertedSendAmount
                : dollarsToMicros(
                    normalizeDisplayCurrency(displayCurrency) === 'USD'
                      ? amountValue
                      : satsToDollars(
                          convertedSendAmount,
                          poolInfoRef.currentPriceAInB,
                        ).toFixed(2),
                  ),
          },
    },
    convertedSendAmount,
    paymentFee: lnFeeEstimate ?? 0,
    determinePaymentMethod: paymentMethod,
    selectedPaymentMethod: paymentMethod,
    bitcoinBalance,
    dollarBalanceSat,
    dollarBalanceToken,
    min_usd_swap_amount,
    swapLimits,
    minLNURLSatAmount,
    maxLNURLSatAmount,
    isUsingLRC20: false,
    canEditAmount: true,
    t,
    masterInfoObject,
    fiatStats,
    inputDenomination: primaryDisplay.denomination,
    primaryDisplay,
    conversionFiatStats,
    sparkInformation,
    poolInfoRef,
  });

  useEffect(() => {
    lnurlParsedRef.current = null;
    appliedLocalCurrencyRef.current = null;
    setLnFeeEstimate(null);
    setLnurlPayData(null);
  }, [selectedContact?.uuid]);

  useEffect(() => {
    if (!selectedContact?.isLNURL || paymentType !== 'send') return;
    setLnFeeEstimate(null);
    setSwapQuote({});
    if (convertedSendAmount > 0) {
      const id = customUUID();
      quoteId.current = id;
      setIsLoading(true);
      debouncedEstimateLNURLFee(convertedSendAmount, id);
    }
  }, [
    convertedSendAmount,
    debouncedEstimateLNURLFee,
    paymentType,
    selectedContact?.isLNURL,
  ]);

  const canProceed =
    paymentType === 'request'
      ? convertedSendAmount > 0
      : paymentValidation.canProceed;
  const lnurlBoundsReady = !selectedContact?.isLNURL || Boolean(lnurlPayData);
  const canReview =
    canProceed &&
    lnurlBoundsReady &&
    (!requiresContactDoc || Boolean(contactReceiveOption || prefetchedDoc));

  const handleDisplayCurrencySelect = useCallback(
    async code => {
      const response = await selectCurrency(code);
      return response;
    },
    [selectCurrency],
  );

  const setSelectedPaymentMethod = useCallback(nextMethod => {
    userChangedPaymentMethodRef.current = true;
    setPaymentMethod(nextMethod);
  }, []);

  const getValidationErrorResult = useCallback(() => {
    if (!canProceed) {
      return {
        didWork: false,
        errorMessage: paymentValidation.getErrorMessage(
          paymentValidation.primaryError,
        ),
      };
    }
    if (!isConnectedToTheInternet) {
      return { didWork: false, errorMessage: t('errormessages.nointernet') };
    }
    if (selectedContact?.isLNURL && !lnurlPayData) {
      return {
        didWork: false,
        errorMessage: t('errormessages.lnurlLimitsLoading'),
      };
    }
    if (requiresContactDoc && !contactReceiveOption && !prefetchedDoc) {
      return {
        didWork: false,
        errorMessage: t('errormessages.contactNotLoaded'),
      };
    }
    return { didWork: true };
  }, [
    canProceed,
    isConnectedToTheInternet,
    contactReceiveOption,
    lnurlPayData,
    paymentValidation,
    prefetchedDoc,
    requiresContactDoc,
    selectedContact?.isLNURL,
    t,
  ]);

  const buildBasePaymentObjects = useCallback(async () => {
    const sendingAmountMsat = convertedSendAmount * 1000;
    const isLNURL = selectedContact.isLNURL;
    const contactName = isLNURL
      ? selectedContact.name || selectedContact.receiveAddress.split('@')[0]
      : selectedContact.name || selectedContact.uniqueName;

    const myProfileMessage = descriptionValue
      ? descriptionValue
      : t('contacts.sendAndRequestPage.profileMessage', {
          name: contactName,
        });
    const payingContactMessage = descriptionValue
      ? descriptionValue
      : {
          usingTranslation: true,
          type: 'paid',
          name:
            globalContactsInformation.myProfile.name ||
            globalContactsInformation.myProfile.uniqueName,
        };

    const currentTime = getServerTime();
    const UUID = customUUID();
    const sendObject = {};

    if (globalContactsInformation.myProfile.uniqueName) {
      sendObject.senderProfileSnapshot = {
        uniqueName: globalContactsInformation.myProfile.uniqueName,
      };
    }

    const {
      receiveAddress,
      retrivedContact,
      didWork,
      error,
      formattedPayingContactMessage,
    } = await getReceiveAddressAndContactForContactsPayment({
      sendingAmountSat: convertedSendAmount,
      selectedContact,
      myProfileMessage,
      payingContactMessage,
      onlyGetContact: paymentType !== 'send',
      prefetchedDoc,
    });

    if (!didWork) {
      return {
        didWork: false,
        errorMessage: error,
        useTranslationString: true,
      };
    }

    sendObject.amountMsat = sendingAmountMsat;
    sendObject.uuid = UUID;
    sendObject.wasSeen = null;
    sendObject.didSend = null;
    sendObject.isRedeemed = null;

    return {
      didWork: true,
      contactName,
      currentTime,
      formattedPayingContactMessage,
      myProfileMessage,
      receiveAddress,
      retrivedContact,
      sendObject,
    };
  }, [
    convertedSendAmount,
    descriptionValue,
    getServerTime,
    globalContactsInformation,
    paymentType,
    prefetchedDoc,
    selectedContact,
    t,
  ]);

  const buildSendHandoff = useCallback(async () => {
    const validationResult = getValidationErrorResult();
    if (!validationResult.didWork) return validationResult;

    try {
      setIsLoading(true);
      const base = await buildBasePaymentObjects();
      if (!base.didWork) return base;

      const { sendObject } = base;
      sendObject.description = descriptionValue;
      sendObject.isRequest = false;
      sendObject.paymentDenomination = resolvedEndReceiveType;
      sendObject.amountDollars =
        resolvedEndReceiveType === 'USD'
          ? paymentMethod === 'USD' && typedUsdAmount != null
            ? typedUsdAmount.toFixed(2)
            : satsToDollars(
                convertedSendAmount,
                poolInfoRefSnapshotRef.current.currentPriceAInB,
              ).toFixed(2)
          : null;

      const snapshot = buildAmountSnapshot(amountValue);

      return {
        didWork: true,
        params: {
          btcAdress: base.receiveAddress,
          comingFromAccept: true,
          paymentDisplayCurrency: displayCurrency,
          paymentDisplayFiatStats: conversionFiatStats,
          enteredPaymentInfo: {
            fromContacts: true,
            amount: convertedSendAmount,
            displayAmount: snapshot.displayAmount,
            displayDenomination: snapshot.displayDenomination,
            displayCurrency: snapshot.displayCurrency,
            description: base.myProfileMessage,
            endReceiveType: resolvedEndReceiveType,
            lnFeeEstimate: selectedContact?.isLNURL ? lnFeeEstimate : null,
            swapQuote: Object.keys(swapQuote).length ? swapQuote : null,
            lnInvoiceData: selectedContact?.isLNURL ? lnInvoiceData : null,
          },
          contactInfo: {
            imageData,
            name: base.contactName,
            isLNURLPayment: selectedContact?.isLNURL,
            payingContactMessage: base.formattedPayingContactMessage,
            uniqueName: base.retrivedContact?.contacts?.myProfile?.uniqueName,
            uuid: selectedContact.uuid,
          },
          preSelectedPaymentMethod: paymentMethod,
          selectedPaymentMethod: paymentMethod,
          fromPage: 'contacts',
          // sentAmountSat: the sats actually sent. For a phone contact it can
          // differ by a sat from this page's amount once the provider rate is
          // re-quoted at mint time; for a dollars → sats swap cut to the
          // dollar balance it is lower (#1068). Dollar sends keep amountDollars.
          publishMessageFunc: (txid, sentAmountSat) =>
            publishMessage({
              toPubKey: selectedContact.uuid,
              fromPubKey: globalContactsInformation.myProfile.uuid,
              data: {
                ...sendObject,
                ...((selectedContact?.isLNURL ||
                  resolvedEndReceiveType !== 'USD') &&
                sentAmountSat
                  ? { amountMsat: sentAmountSat * 1000 }
                  : {}),
                txid,
                name:
                  globalContactsInformation.myProfile.name ||
                  globalContactsInformation.myProfile.uniqueName,
              },
              globalContactsInformation,
              selectedContact,
              isLNURLPayment: selectedContact?.isLNURL,
              privateKey: contactsPrivateKey,
              retrivedContact: base.retrivedContact,
              currentTime: base.currentTime,
              masterInfoObject,
            }),
        },
      };
    } catch (err) {
      console.log(err, 'publishing message error');
      return {
        didWork: false,
        errorMessage: selectedContact.isLNURL
          ? t('errormessages.contactInvoiceGenerationError')
          : t('errormessages.invoiceRetrivalError'),
      };
    } finally {
      setIsLoading(false);
    }
    // buildAmountSnapshot is intentionally omitted from deps: it is recreated every
    // render (not memoized). Its inputs are already listed below (amountValue +
    // displayCurrency + conversionFiatStats), so the snapshot cannot go stale.
  }, [
    amountValue,
    buildBasePaymentObjects,
    contactsPrivateKey,
    conversionFiatStats,
    convertedSendAmount,
    descriptionValue,
    displayCurrency,
    getValidationErrorResult,
    globalContactsInformation,
    imageData,
    lnFeeEstimate,
    lnInvoiceData,
    masterInfoObject,
    paymentMethod,
    resolvedEndReceiveType,
    selectedContact,
    swapQuote,
    t,
  ]);

  const submitRequest = useCallback(async () => {
    const validationResult = getValidationErrorResult();
    if (!validationResult.didWork) return validationResult;

    try {
      setIsLoading(true);
      const base = await buildBasePaymentObjects();
      if (!base.didWork) return base;

      const { sendObject } = base;
      sendObject.amountDollars =
        paymentMethod === 'USD'
          ? typedUsdAmount != null
            ? typedUsdAmount.toFixed(2)
            : satsToDollars(
                convertedSendAmount,
                poolInfoRefSnapshotRef.current.currentPriceAInB,
              ).toFixed(2)
          : null;
      sendObject.description = descriptionValue;
      sendObject.isRequest = true;
      sendObject.paymentDenomination = paymentMethod;
      // What was asked for, so the payer pays exactly this whatever bitcoin
      // costs by then. Older apps ignore it and pay amountMsat.
      if (primaryDisplay.denomination === 'fiat' && Number(amountValue) > 0) {
        sendObject.requestedFiat = {
          amount: String(Number(amountValue)),
          currency: primaryDisplay.forceCurrency,
        };
      }

      // The post may have landed with only its reply lost. Contacts keep one
      // row per uuid, so trying the same request again must not change it.
      const { uuid, ...rest } = sendObject;
      const details = JSON.stringify(rest);
      if (unsentRequestRef.current?.details === details) {
        sendObject.uuid = unsentRequestRef.current.uuid;
      }
      unsentRequestRef.current = { details, uuid: sendObject.uuid };

      const didSend = await publishMessage({
        toPubKey: selectedContact.uuid,
        fromPubKey: globalContactsInformation.myProfile.uuid,
        data: sendObject,
        globalContactsInformation,
        selectedContact,
        isLNURLPayment: selectedContact?.isLNURL,
        privateKey: contactsPrivateKey,
        retrivedContact: base.retrivedContact,
        currentTime: base.currentTime,
        masterInfoObject,
      });
      if (!didSend) {
        return {
          didWork: false,
          errorMessage: t('errormessages.requestError'),
        };
      }

      unsentRequestRef.current = null;
      return { didWork: true };
    } catch (err) {
      console.log(err, 'publishing message error');
      return {
        didWork: false,
        errorMessage: selectedContact.isLNURL
          ? t('errormessages.contactInvoiceGenerationError')
          : t('errormessages.invoiceRetrivalError'),
      };
    } finally {
      setIsLoading(false);
    }
  }, [
    amountValue,
    primaryDisplay,
    buildBasePaymentObjects,
    contactsPrivateKey,
    convertedSendAmount,
    descriptionValue,
    getValidationErrorResult,
    globalContactsInformation,
    masterInfoObject,
    paymentMethod,
    selectedContact,
    t,
  ]);

  return {
    amountValue,
    setAmountValue,
    descriptionValue,
    setDescriptionValue,
    displayCurrency,
    isLoadingRate,
    isResolvingDisplayCurrency,
    isAutoResolvingCurrency,
    handleDisplayCurrencySelect,
    paymentMethod,
    setSelectedPaymentMethod,
    resolvedEndReceiveType,
    prefetchedDoc,
    lnFeeEstimate,
    swapQuote,
    lnInvoiceData,
    isLoading,
    quoteId,
    lnurlParsedRef,
    paymentValidation,
    canProceed,
    canReview,
    getValidationErrorResult,
    primaryDisplay,
    conversionFiatStats,
    convertedSendAmount,
    convertSatsToDisplay,
    buildSendHandoff,
    submitRequest,
    balances: {
      bitcoinBalance,
      dollarBalanceSat,
      dollarBalanceToken,
      sparkBalance: sparkInformation.balance,
    },
    masterInfoObject,
    fiatStats,
  };
}
