// The review pill must not treat an `incomplete` Branta scan as a verified
// counterparty. SDK 4.0.1 introduced `incomplete` for a lookup that did not
// finish; the Send docs say to tell the user but not block the send.
const mockTokens = {
  surface: '#000',
  disc: '#111',
  accent: '#0f0',
  warn: '#f80',
  muted: '#888',
  ink: '#fff',
};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));

jest.mock('../../../../../context-store/theme', () => ({
  useTheme: () => ({ tokens: mockTokens }),
  useGlobalThemeContext: () => ({
    tokens: mockTokens,
    theme: false,
    darkModeType: false,
  }),
}));

jest.mock(
  '../../../../../app/functions/CustomElements/redesign/ListRow',
  () => ({
    RowShell: () => null,
    __esModule: true,
    default: () => null,
  }),
);

jest.mock(
  '../../../../../app/components/admin/homeComponents/sendBitcoin/components/recipientCard',
  () => ({
    RecipientAvatar: () => null,
    paymentAssetLabel: () => 'Bitcoin payment',
    resolveAssetAvatar: () => ({ kind: 'asset' }),
    resolveRecipientDisplay: ({ brantaName }) =>
      brantaName ? { kind: 'branta', displayName: brantaName } : undefined,
  }),
);

jest.mock(
  '../../../../../app/components/admin/homeComponents/sendBitcoin/functions/formatSparkPaymentAddress',
  () => ({
    __esModule: true,
    default: () => ({ address: 'bc1qexample', paymentType: 'bitcoin' }),
  }),
);

import { recipientView } from '../../../../../app/components/admin/homeComponents/sendBitcoin/components/recipientRow';

const t = key => key;

describe('recipientView Branta state', () => {
  it('flags an incomplete verification without claiming the merchant', () => {
    const view = recipientView({
      paymentInfo: { brantaVerificationStatus: 'incomplete' },
      t,
    });

    expect(view.brantaStatus).toBe('incomplete');
    expect(view.isBranta).toBe(false);
    expect(view.hasTo).toBe(false);
  });

  it('flags a tampered verification without claiming the merchant', () => {
    const view = recipientView({
      paymentInfo: { brantaVerificationStatus: 'tampered' },
      t,
    });

    expect(view.brantaStatus).toBe('tampered');
    expect(view.isBranta).toBe(false);
    expect(view.hasTo).toBe(false);
  });

  it('does not flag a plain payment', () => {
    const view = recipientView({ paymentInfo: {}, t });

    expect(view.brantaStatus).toBe(null);
    expect(view.isBranta).toBe(false);
  });

  it('keeps a matched verification as verified, not incomplete', () => {
    const view = recipientView({
      paymentInfo: {
        isUsingBranta: true,
        brantaMerchantName: 'Acme',
        brantaMerchantLogo: 'https://guardrail.branta.pro/logo.png',
      },
      t,
    });

    expect(view.isBranta).toBe(true);
    expect(view.brantaStatus).toBe(null);
  });
});
