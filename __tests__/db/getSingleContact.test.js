/* eslint-env jest */
// getSingleContact now resolves usernames via the VPS proxy.

jest.mock('../../app/functions/blitzProxyFetch', () => ({
  __esModule: true,
  blitzProxyFetch: jest.fn(),
}));

const { blitzProxyFetch } = require('../../app/functions/blitzProxyFetch');
const { getSingleContact } = require('../../db/appProxy');

const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

beforeEach(() => blitzProxyFetch.mockReset());

test('200 returns [profile] and lowercases/encodes the name', async () => {
  blitzProxyFetch.mockResolvedValue(res(200, { user: { uuid: 'a' } }));
  expect(await getSingleContact('Al ice')).toEqual([{ uuid: 'a' }]);
  expect(blitzProxyFetch.mock.calls[0][0]).toBe('/app/users/by-name/al%20ice');
});

test('404 returns []', async () => {
  blitzProxyFetch.mockResolvedValue(res(404, { error: 'not_found' }));
  expect(await getSingleContact('nobody')).toEqual([]);
});

test('409 throws DUPLICATE_USERNAME', async () => {
  blitzProxyFetch.mockResolvedValue(res(409, { error: 'ambiguous' }));
  await expect(getSingleContact('bob')).rejects.toMatchObject({
    code: 'DUPLICATE_USERNAME',
  });
});

test('network error returns []', async () => {
  blitzProxyFetch.mockRejectedValue(new Error('net'));
  expect(await getSingleContact('bob')).toEqual([]);
});

test('empty name makes no request', async () => {
  expect(await getSingleContact('')).toEqual([]);
  expect(blitzProxyFetch).not.toHaveBeenCalled();
});

test('lnurlId + subAccount merges accountsLnurl', async () => {
  const subAccount = { identityPubKey: 'pk', receiveCurrency: 'USD' };
  blitzProxyFetch.mockResolvedValue(
    res(200, { user: { uuid: 'a' }, subAccount }),
  );
  const [user] = await getSingleContact('bob', { lnurlId: 'abc' });
  expect(blitzProxyFetch.mock.calls[0][0]).toBe(
    '/app/users/by-name/bob?lnurlId=abc',
  );
  expect(user.accountsLnurl).toEqual({ abc: subAccount });
});

test('lnurlId with null subAccount returns plain profile', async () => {
  blitzProxyFetch.mockResolvedValue(
    res(200, { user: { uuid: 'a' }, subAccount: null }),
  );
  expect(await getSingleContact('bob', { lnurlId: 'abc' })).toEqual([
    { uuid: 'a' },
  ]);
});
