import {
  NWC_IDENTITY_PUB_KEY,
  QUICK_PAY_STORAGE_KEY,
  SPEND_AND_REPLACE_STORAGE_KEY,
} from '../../constants';
import { getMultipleItems } from '../localStorage';
import { getLastStatsUpdateUtcMs } from '../timeFormatter';

const keys = [
  'enabledSlidingCamera',
  'satDisplay',
  'enabledEcash',
  'hideUnknownContacts',
  'useTrampoline',
  QUICK_PAY_STORAGE_KEY,
  'crashReportingSettings',
  'didViewNWCMessage',
  'userSelectedLanguage',
  NWC_IDENTITY_PUB_KEY,
  'userBalanceDenomination',
  'didViewSeedPhrase',
  'enabledBTKNTokens',
  'defaultSpendToken',
  'thousandsSeperator',
  'enabledLiquidAutoSwap',
  'pinnedAccounts',
  'monthlyBudget',
  'bitrefillEmail',
  SPEND_AND_REPLACE_STORAGE_KEY,
  'hideSmallPaymentsHomepage',
  'bitcoinOnlyMode',
];

const defaultValues = {
  enabledSlidingCamera: false,
  satDisplay: 'symbol',
  enabledEcash: false,
  hideUnknownContacts: false,
  useTrampoline: true,
  [QUICK_PAY_STORAGE_KEY]: {
    isFastPayEnabled: false,
    fastPayThresholdSats: 5000,
  },
  crashReportingSettings: {
    isCrashReportingEnabled: true,
    lastChangedInSettings: new Date().getTime(),
    lastChangedWithFirebase: new Date().getTime(),
  },
  didViewNWCMessage: false,
  userSelectedLanguage: 'en',
  [NWC_IDENTITY_PUB_KEY]: '',
  userBalanceDenomination: '',
  didViewSeedPhrase: null,
  enabledBTKNTokens: null,
  defaultSpendToken: 'Bitcoin',
  thousandsSeperator: 'space',
  enabledLiquidAutoSwap: true,
  pinnedAccounts: [],
  monthlyBudget: null,
  bitrefillEmail: '',
  [SPEND_AND_REPLACE_STORAGE_KEY]: { isEnabled: false },
  hideSmallPaymentsHomepage: false,
  bitcoinOnlyMode: false,
};

export const fetchLocalStorageItems = async () => {
  const pairs = await getMultipleItems(keys);

  const parsedResults = keys.map((key, index) => {
    try {
      return JSON.parse(pairs[index]?.[1]);
    } catch {
      return defaultValues[key]; // Fallback to default if parsing fails
    }
  });

  return {
    enabledSlidingCamera:
      parsedResults[0] ?? defaultValues.enabledSlidingCamera,
    satDisplay: parsedResults[1] || defaultValues.satDisplay,
    enabledEcash: parsedResults[2] ?? defaultValues.enabledEcash,
    hideUnknownContacts: parsedResults[3] ?? defaultValues.hideUnknownContacts,
    useTrampoline: parsedResults[4] ?? defaultValues.useTrampoline,
    fastPaySettings: parsedResults[5] ?? defaultValues[QUICK_PAY_STORAGE_KEY],
    crashReportingSettings:
      parsedResults[6] ?? defaultValues.crashReportingSettings,
    didViewNWCMessage: parsedResults[7] ?? defaultValues.didViewNWCMessage,
    userSelectedLanguage:
      parsedResults[8] ?? defaultValues.userSelectedLanguage,
    nwc_identity_pub_key:
      parsedResults[9] ?? defaultValues[NWC_IDENTITY_PUB_KEY],
    userBalanceDenomination:
      parsedResults[10] ?? defaultValues.userBalanceDenomination,
    didViewSeedPhrase: parsedResults[11] ?? defaultValues.didViewSeedPhrase,
    enabledBTKNTokens: parsedResults[12] ?? defaultValues.enabledBTKNTokens,
    defaultSpendToken: parsedResults[13] ?? defaultValues.defaultSpendToken,
    thousandsSeperator: parsedResults[14] ?? defaultValues.thousandsSeperator,
    enabledLiquidAutoSwap:
      parsedResults[15] ?? defaultValues.enabledLiquidAutoSwap,
    pinnedAccounts: parsedResults[16] ?? defaultValues.pinnedAccounts,
    monthlyBudget: parsedResults[17] ?? defaultValues.monthlyBudget,
    bitrefillEmail: parsedResults[18] ?? defaultValues.bitrefillEmail,
    spendAndReplace: parsedResults[19] ?? defaultValues.spendAndReplace,
    hideSmallPaymentsHomepage:
      parsedResults[20] ?? defaultValues.hideSmallPaymentsHomepage,
    bitcoinOnlyMode: parsedResults[21] ?? defaultValues.bitcoinOnlyMode,
  };
};

export function shouldLoadExploreData(savedExploreRawData, currentServerTime) {
  let shouldFetchUserCount = false;

  try {
    if (!savedExploreRawData?.lastUpdated) {
      return true;
    }

    // The stats backend job (updateBlitzStatsJob) runs daily at 00:00 UTC.
    // It takes up to ~1h to finish writing, so treat the day's data as
    // available from 01:00 UTC onward to avoid fetching mid-run.
    const STATS_JOB_RUNTIME_BUFFER_MS = 60 * 60 * 1000;
    const todayUpdateBoundaryUtcMs = getLastStatsUpdateUtcMs(currentServerTime);

    // Fetch only when: today's update window has completed (current UTC time
    // is at least the buffer past 00:00 UTC) AND our cache pre-dates that
    // update boundary. Both currentServerTime and lastUpdated are real UTC
    // ms, so this comparison is in the same unit and timezone (UTC).
    if (
      currentServerTime >=
        todayUpdateBoundaryUtcMs + STATS_JOB_RUNTIME_BUFFER_MS &&
      savedExploreRawData.lastUpdated < todayUpdateBoundaryUtcMs
    ) {
      shouldFetchUserCount = true;
    }
  } catch (err) {
    console.log('error in should load explore data', err);
    // Default to fetching on error to be safe
    shouldFetchUserCount = true;
  }

  return shouldFetchUserCount;
}
