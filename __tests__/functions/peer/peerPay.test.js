import fetchBackend from '../../../db/handleBackend';
import {
  createBuyOrder,
  getBuyOrder,
  validCheckoutUrl,
} from '../../../app/functions/peer/peerPay';

jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../../app/functions/peer/baseClient', () => ({
  baseError: (code, message) =>
    Object.assign(new Error(message || code), { code }),
}));
jest.mock('../../../app/functions/peer/constants', () => ({
  BASE_CHAIN_ID: 8453,
  PEER_PAY_ENABLED: true,
}));

const ADDRESS = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const URL_OK = 'https://pay.peer.xyz/?order=ord_1&token=t';
const auth = { contactsPrivateKey: 'k', publicKey: 'p' };
const create = () =>
  createBuyOrder({
    operationId: 'operation-0001',
    amount: '50000000',
    currency: 'USD',
    platform: 'venmo',
    destinationAddress: ADDRESS,
    auth,
  });

beforeEach(() => fetchBackend.mockReset());

test('validCheckoutUrl accepts the order as a query param or path segment', () => {
  expect(validCheckoutUrl(URL_OK, 'ord_1')).toBe(URL_OK);
  expect(
    validCheckoutUrl('https://pay.peer.xyz/o/ord_1', 'ord_1'),
  ).toBeTruthy();
});

test.each([
  'http://pay.peer.xyz/?order=ord_1',
  'https://evil.com/?order=ord_1',
  'https://pay.peer.xyz.evil.com/?order=ord_1',
  'https://u:p@pay.peer.xyz/?order=ord_1',
  'https://pay.peer.xyz:8443/?order=ord_1',
  'https://pay.peer.xyz/?order=ord_2',
  undefined,
])('validCheckoutUrl refuses %s', url => {
  expect(validCheckoutUrl(url, 'ord_1')).toBeNull();
});

test('createBuyOrder returns a verified order', async () => {
  fetchBackend.mockResolvedValue({
    orderId: 'ord_1',
    checkoutUrl: URL_OK,
    destinationAddress: ADDRESS.toLowerCase(),
  });
  await expect(create()).resolves.toEqual({
    orderId: 'ord_1',
    checkoutUrl: URL_OK,
  });
  expect(fetchBackend).toHaveBeenCalledWith(
    'createPeerPayOrder',
    expect.objectContaining({ destinationChainId: 8453 }),
    'k',
    'p',
  );
});

test.each([
  [{ error: { code: 'amount_too_small' } }, 'AMOUNT_TOO_SMALL'],
  [{ error: { code: 'unavailable' } }, 'PEER_PAY_UNAVAILABLE'],
  [false, 'PEER_PAY_UNAVAILABLE'],
  [
    { orderId: 'ord_1', checkoutUrl: URL_OK, destinationAddress: '0xbad' },
    'PEER_PAY_UNAVAILABLE',
  ],
])('createBuyOrder refuses %j', async (reply, code) => {
  fetchBackend.mockResolvedValue(reply);
  await expect(create()).rejects.toMatchObject({ code });
});

test('getBuyOrder passes state through and throws on errors', async () => {
  const state = { status: 'FULFILLED', settledAmount: '1' };
  fetchBackend.mockResolvedValue(state);
  await expect(getBuyOrder({ operationId: 'o', auth })).resolves.toBe(state);
  fetchBackend.mockResolvedValue({ error: { code: 'not_found' } });
  await expect(getBuyOrder({ operationId: 'o', auth })).rejects.toMatchObject({
    code: 'PEER_PAY_UNAVAILABLE',
  });
});
