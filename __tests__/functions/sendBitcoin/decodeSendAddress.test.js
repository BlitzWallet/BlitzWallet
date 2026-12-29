// Routing tests for decodeSendAddress: which inputs resolve to a Blitz contact
// (paid over Spark) and which reach parseInput untouched.
import { bech32 } from 'bech32';

const mockParseInput = jest.fn();
jest.mock('bitcoin-address-parser', () => ({
  parseInput: (...args) => mockParseInput(...args),
  InputTypes: {
    BITCOIN_ADDRESS: 'bitcoinAddress',
    BOLT11: 'bolt11',
    LNURL_AUTH: 'lnUrlAuth',
    LNURL_PAY: 'lnUrlPay',
    LNURL_WITHDRAWL: 'lnUrlWithdraw',
  },
}));

const mockGetSingleContact = jest.fn();
jest.mock('../../../db', () => ({
  getSingleContact: (...args) => mockGetSingleContact(...args),
  getPayLinkDoc: jest.fn(),
  addDataToCollection: jest.fn(),
}));

jest.mock('../../../app/constants', () => ({
  BTC_USD_SUFFIX_REGEX: /(?:-d60fbd|-e40605)$/,
  BTC_SUFFIX_REGEX: /-e40605$/,
}));

jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/payments',
  () => ({ getLNAddressForLiquidPayment: jest.fn() }),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processBitcoinAddress',
  () => jest.fn(),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processBolt11Invoice',
  () => jest.fn(async () => ({ kind: 'bolt11' })),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processLNUrlAuth',
  () => jest.fn(),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processLNUrlPay',
  () => jest.fn(async () => ({ kind: 'lnurlPay' })),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processLNUrlWithdrawl',
  () => jest.fn(),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/processSparkAddress',
  () => jest.fn(async () => ({ kind: 'spark' })),
);
jest.mock(
  '../../../app/components/admin/homeComponents/sendBitcoin/functions/buildSparkInvoiceDecode',
  () => jest.fn(() => ({})),
);
jest.mock('../../../app/functions/spark/decodeInvoices', () => ({
  decodeSparkInvoice: jest.fn(async () => ({})),
}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  deriveSparkAddress: jest.fn(() => ({ address: 'spark1subaccount' })),
}));
jest.mock('../../../app/functions/cachedImage', () => ({
  getCachedProfileImage: jest.fn(async () => null),
}));
jest.mock('../../../app/functions/spark', () => ({
  receiveSparkLightningPayment: jest.fn(),
}));
jest.mock('../../../app/functions/branta/index', () => ({
  handleBrantaVerification: jest.fn(async () => null),
}));
jest.mock('../../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('expo-image', () => ({
  Image: { prefetch: jest.fn(async () => true) },
}));

const decodeSendAddress =
  require('../../../app/components/admin/homeComponents/sendBitcoin/functions/decodeSendAdress').default;

const toLNURL = url =>
  bech32
    .encode('lnurl', bech32.toWords(Buffer.from(url, 'utf8')), 2000)
    .toUpperCase();

const OLIVER_LNURL =
  'LNURL1DP68GURN8GHJ7CNVD9685AMPD3KX2ARPWPCZUCM0D5HJUAM9D3KZ66MWDAMKUTMVDE6HYMRS9AHKC6TKV4EQ8UWZ59';

const oliverContact = (profile = {}) => [
  {
    contacts: {
      myProfile: {
        uuid: 'uuid-oliver',
        name: 'Oliver',
        uniqueName: 'oliver',
        sparkAddress: 'spark1oliver',
        ...profile,
      },
    },
  },
];

async function run(btcAdress, extra) {
  const goBackFunction = jest.fn();
  const setPaymentInfo = jest.fn();
  await decodeSendAddress({
    btcAdress,
    goBackFunction,
    setPaymentInfo,
    navigate: { navigate: jest.fn(), replace: jest.fn(), popTo: jest.fn() },
    setLoadingMessage: jest.fn(),
    enteredPaymentInfo: {},
    t: key => key,
    globalContactsInformation: { myProfile: { uniqueName: 'me' } },
    ...extra,
  });
  return { goBackFunction, setPaymentInfo };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParseInput.mockResolvedValue({ type: 'lnUrlPay', data: {} });
  mockGetSingleContact.mockResolvedValue(oliverContact());
});

describe('Blitz LNURLs resolve to the Blitz contact (Spark)', () => {
  it.each([
    ['the reported lightning: LNURL', `lightning:${OLIVER_LNURL}`],
    ['uppercase LIGHTNING: prefix', `LIGHTNING:${OLIVER_LNURL}`],
    ['bare LNURL', OLIVER_LNURL],
    ['lowercase LNURL', OLIVER_LNURL.toLowerCase()],
    ['surrounding whitespace', `  lightning:${OLIVER_LNURL}\n`],
    [
      '/p/ path from encodeLNURL',
      toLNURL('https://blitzwalletapp.com/p/oliver'),
    ],
    [
      'blitz-wallet.com domain',
      toLNURL('https://blitz-wallet.com/.well-known/lnurlp/oliver'),
    ],
    [
      'blitzwallet.app domain',
      toLNURL('https://blitzwallet.app/.well-known/lnurlp/oliver'),
    ],
  ])('%s', async (_, input) => {
    const { goBackFunction, setPaymentInfo } = await run(input);

    expect(mockGetSingleContact).toHaveBeenCalledWith('oliver', undefined);
    expect(mockParseInput).not.toHaveBeenCalled();
    expect(goBackFunction).not.toHaveBeenCalled();
    expect(setPaymentInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'spark',
        blitzContactInfo: expect.objectContaining({ uniqueName: 'oliver' }),
      }),
    );
  });

  it('pasted LNURL and pasted address produce the same payment info', async () => {
    const fromLnurl = await run(`lightning:${OLIVER_LNURL}`);
    const fromAddress = await run('oliver@blitzwalletapp.com');
    expect(fromLnurl.setPaymentInfo.mock.calls[0][0]).toEqual(
      fromAddress.setPaymentInfo.mock.calls[0][0],
    );
  });

  it('sub-account LNURL resolves via the parent contact', async () => {
    mockGetSingleContact.mockResolvedValue([
      {
        ...oliverContact()[0],
        accountsLnurl: { abc123: { identityPubKey: '02'.padEnd(66, 'a') } },
      },
    ]);
    const { setPaymentInfo } = await run(
      toLNURL('https://blitzwalletapp.com/.well-known/lnurlp/oliver-abc123'),
    );
    expect(mockGetSingleContact).toHaveBeenCalledWith('oliver', {
      lnurlId: 'abc123',
    });
    expect(setPaymentInfo).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'spark' }),
    );
  });

  it('unknown Blitz user returns blitzUserNotFound', async () => {
    mockGetSingleContact.mockResolvedValue([undefined]);
    const { goBackFunction, setPaymentInfo } = await run(
      `lightning:${OLIVER_LNURL}`,
    );
    expect(goBackFunction).toHaveBeenCalledWith(
      'wallet.sendPages.handlingAddressErrors.blitzUserNotFound',
    );
    expect(setPaymentInfo).not.toHaveBeenCalled();
  });

  it('legacy contact without a Spark address falls back to the lightning address', async () => {
    mockGetSingleContact.mockResolvedValue(
      oliverContact({ sparkAddress: undefined }),
    );
    const { setPaymentInfo } = await run(`lightning:${OLIVER_LNURL}`);
    expect(mockParseInput).toHaveBeenCalledWith('oliver@blitzwalletapp.com');
    expect(setPaymentInfo).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'lnurlPay' }),
    );
    expect(setPaymentInfo.mock.calls[0][0].blitzContactInfo).toBeUndefined();
  });
});

describe('everything else reaches parseInput unchanged', () => {
  it.each([
    [
      'non-Blitz LNURL',
      `lightning:${toLNURL(
        'https://walletofsatoshi.com/.well-known/lnurlp/bob',
      )}`,
    ],
    [
      'Blitz subdomain (POS) LNURL',
      toLNURL('https://pay.blitzwalletapp.com/.well-known/lnurlp/store'),
    ],
    [
      'http (not https) Blitz LNURL',
      toLNURL('http://blitzwalletapp.com/.well-known/lnurlp/oliver'),
    ],
    [
      'lookalike domain LNURL',
      toLNURL('https://blitzwalletapp.com.evil.io/.well-known/lnurlp/oliver'),
    ],
    ['invalid bech32 LNURL', 'lightning:LNURL1NOTREALLYVALID'],
    ['lightning: BOLT11 invoice', 'lightning:lnbc10u1pjexample'],
    ['non-Blitz lightning address', 'bob@walletofsatoshi.com'],
    ['on-chain address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
  ])('%s', async (_, input) => {
    await run(input);
    expect(mockGetSingleContact).not.toHaveBeenCalled();
    expect(mockParseInput).toHaveBeenCalledWith(input);
  });
});

describe('existing Blitz paths still work', () => {
  it.each([
    ['plain Blitz address', 'oliver@blitzwalletapp.com'],
    ['@ contact tag', '@oliver'],
  ])('%s', async (_, input) => {
    const { setPaymentInfo } = await run(input);
    expect(mockGetSingleContact).toHaveBeenCalledWith('oliver', undefined);
    expect(mockParseInput).not.toHaveBeenCalled();
    expect(setPaymentInfo).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'spark' }),
    );
  });

  it('Kenyan phone number still resolves to the phone provider', async () => {
    await run('+254717252303');
    expect(mockGetSingleContact).not.toHaveBeenCalled();
    expect(mockParseInput).toHaveBeenCalledWith(
      expect.stringMatching(/^254717252303@/),
    );
  });
});

// Branta `verify()` statuses beyond `match`. `tampered` and `incomplete` must
// reach the review screen so it can warn the user; `unknown` is deliberately not
// flagged, because the SDK also returns it for any input without Branta rails
// and we verify every bolt11 invoice.
describe('Branta verification status', () => {
  const verifyUrl = 'https://guardrail.branta.pro/v2/verify/example';
  const {
    handleBrantaVerification,
  } = require('../../../app/functions/branta/index');

  const statusOf = setPaymentInfo =>
    setPaymentInfo.mock.calls[0][0].brantaVerificationStatus ?? null;

  beforeEach(() => {
    mockParseInput.mockResolvedValue({
      type: 'bolt11',
      data: { address: 'lnbc2500n1pjexample' },
    });
  });

  it('flags a tampered bolt11', async () => {
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'tampered',
      verifyUrl,
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');

    expect(statusOf(setPaymentInfo)).toBe('tampered');
  });

  it('flags an incomplete bolt11', async () => {
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'incomplete',
      verifyUrl,
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');

    expect(statusOf(setPaymentInfo)).toBe('incomplete');
  });

  it('does not flag unknown, the SDK status for non-Branta inputs', async () => {
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'unknown',
      verifyUrl,
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');

    expect(statusOf(setPaymentInfo)).toBe(null);
  });

  it('keeps a matched verification verified', async () => {
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'match',
      verifyUrl,
      payments: [{ platform: 'Acme' }],
      matchedDestinations: [{ value: 'LNBC2500N1PJEXAMPLE' }],
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');
    const info = setPaymentInfo.mock.calls[0][0];

    expect(info.brantaVerificationStatus).toBeUndefined();
    expect(info.isUsingBranta).toBe(true);
    expect(info.brantaMerchantName).toBe('Acme');
  });

  it('names the brand, not the shared-key platform', async () => {
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'match',
      verifyUrl,
      payments: [
        {
          platform: 'Processor',
          platformLogoUrl: 'https://guardrail.branta.pro/processor.png',
          brand: {
            name: 'Acme',
            logoUrl: 'https://guardrail.branta.pro/acme.png',
          },
        },
      ],
      matchedDestinations: [{ value: 'lnbc2500n1pjexample' }],
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');
    const info = setPaymentInfo.mock.calls[0][0];

    expect(info.brantaMerchantName).toBe('Acme');
    expect(info.brantaMerchantLogo).toBe(
      'https://guardrail.branta.pro/acme.png',
    );
  });

  it('flags a match that did not bind the payee as tampered', async () => {
    // Same check guards on-chain BIP-21 `address=` overrides; bolt11 keeps the
    // test on the already-stubbed path.
    mockParseInput.mockResolvedValueOnce({
      type: 'bolt11',
      data: { address: 'lnbc1attacker' },
    });
    handleBrantaVerification.mockResolvedValueOnce({
      status: 'match',
      verifyUrl,
      payments: [{ platform: 'Acme' }],
      matchedDestinations: [{ value: 'lnbc2500n1pjexample' }],
    });

    const { setPaymentInfo } = await run('lnbc2500n1pjexample');
    const info = setPaymentInfo.mock.calls[0][0];

    expect(info.brantaVerificationStatus).toBe('tampered');
    expect(info.isUsingBranta).toBeUndefined();
  });

  // Entering an amount decodes the same request again (SEND-F40).
  it.each([
    ['fails', null],
    ['is incomplete', { status: 'incomplete' }],
    [
      'matches',
      {
        status: 'match',
        payments: [{ platform: 'Acme' }],
        matchedDestinations: [{ value: 'lnbc2500n1pjexample' }],
      },
    ],
  ])('stays tampered when a second check %s', async (_, second) => {
    handleBrantaVerification.mockResolvedValueOnce(second);

    const { setPaymentInfo } = await run('lnbc2500n1pjexample', {
      paymentInfo: { brantaVerificationStatus: 'tampered' },
    });

    expect(statusOf(setPaymentInfo)).toBe('tampered');
    expect(setPaymentInfo.mock.calls[0][0].isUsingBranta).toBeUndefined();
  });

  it('does not hold the send for a slow lookup: flags it incomplete', async () => {
    jest.useFakeTimers();
    try {
      handleBrantaVerification.mockImplementationOnce(
        () => new Promise(() => {}),
      );

      const pending = run('lnbc2500n1pjexample');
      await jest.advanceTimersByTimeAsync(5000);
      const { setPaymentInfo } = await pending;

      expect(statusOf(setPaymentInfo)).toBe('incomplete');
    } finally {
      jest.useRealTimers();
    }
  });
});

// SendReview treats paymentInfo.markPaylinkPaid as "this payment is a paylink".
describe('markPaylinkPaid is set by paylinks and nothing else', () => {
  const { getPayLinkDoc, addDataToCollection } = require('../../../db');
  const {
    receiveSparkLightningPayment,
  } = require('../../../app/functions/spark');
  const bolt11 = { type: 'bolt11', data: { address: 'lnbc1paylink' } };

  it('a paylink sets it, and it marks that link', async () => {
    getPayLinkDoc.mockResolvedValue({
      didWork: true,
      data: { amount: 1200, identityPubKey: '02ab', isPaid: false },
    });
    receiveSparkLightningPayment.mockResolvedValue({
      didWork: true,
      response: { invoice: { encodedInvoice: 'lnbc1paylink' } },
    });
    mockParseInput.mockResolvedValue(bolt11);
    const { setPaymentInfo } = await run('paylink://P6XnPFrhd');

    await setPaymentInfo.mock.calls[0][0].markPaylinkPaid();
    expect(addDataToCollection).toHaveBeenCalledWith(
      { datePaid: expect.any(Number), isPaid: true },
      'blitzPaylinks',
      'P6XnPFrhd',
    );
  });

  it.each([
    ['bolt11', 'lnbc1paylink', bolt11],
    ['LNURL', 'bob@walletofsatoshi.com', { type: 'lnUrlPay', data: {} }],
    ['Spark', 'spark1example', null],
    ['Blitz contact', '@oliver', null],
  ])('%s does not set it', async (_, input, parsed) => {
    if (parsed) mockParseInput.mockResolvedValue(parsed);
    const { setPaymentInfo } = await run(input);
    expect(setPaymentInfo).toHaveBeenCalledTimes(1);
    expect(setPaymentInfo.mock.calls[0][0]).not.toHaveProperty(
      'markPaylinkPaid',
    );
  });
});
