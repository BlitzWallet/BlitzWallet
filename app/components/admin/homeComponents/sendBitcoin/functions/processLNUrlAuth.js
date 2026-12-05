import { crashlyticsLogReport } from '../../../../../functions/crashlyticsLogs';

// Lightning Addresses are for paying, not logging in. A login reply there lets
// any address owner point the wallet at another service's login.
const LIGHTNING_ADDRESS = /^[^@\s/:]+@[^@\s/]+$/;

export default async function processLNUrlAuth(input, context) {
  const { navigate, t } = context;

  crashlyticsLogReport('Handling LNURL auth');

  let isValidCallback = false;
  try {
    isValidCallback = !!new URL(input.data.callback).hostname;
  } catch {}

  if (
    LIGHTNING_ADDRESS.test(input.data.address || '') ||
    !isValidCallback ||
    !/^[0-9a-fA-F]{64}$/.test(input.data.k1 || '')
  ) {
    throw new Error(
      t('wallet.sendPages.handlingAddressErrors.lnurlFailedAuthMessage'),
    );
  }

  // Nothing is signed here: the user confirms the service first.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      navigate.replace('LNURLAuthConfirm', {
        k1: input.data.k1,
        callback: input.data.callback,
      });
    });
  });
}
