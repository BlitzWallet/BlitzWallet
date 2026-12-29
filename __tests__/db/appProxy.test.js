/* eslint-env jest */
jest.mock('../../app/functions/blitzProxyFetch', () => ({
  __esModule: true,
  blitzProxyFetch: jest.fn(),
}));

const { blitzProxyFetch } = require('../../app/functions/blitzProxyFetch');
const {
  getPublicUsers,
  getPublicUser,
  searchUsers,
  canUsePOSName,
  isValidNip5Name,
  postContactMessages,
} = require('../../db/appProxy');

const hex = n => n.toString(16).padStart(64, '0');
const ok = body => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => blitzProxyFetch.mockReset());

test('45 ids → 3 batch requests of <=20', async () => {
  const ids = Array.from({ length: 45 }, (_, i) => hex(i + 1));
  blitzProxyFetch.mockImplementation(async (_p, opts) => {
    const { ids: chunk } = JSON.parse(opts.body);
    return ok({
      users: Object.fromEntries(chunk.map(id => [id, { uuid: id }])),
    });
  });
  const out = await getPublicUsers(ids);
  expect(blitzProxyFetch).toHaveBeenCalledTimes(3);
  expect(
    blitzProxyFetch.mock.calls.map(c => JSON.parse(c[1].body).ids.length),
  ).toEqual([20, 20, 5]);
  expect(Object.keys(out)).toHaveLength(45);
  expect(out[hex(1)]).toEqual({ uuid: hex(1) });
});

test('invalid ids are never sent and map to null; duplicates deduped', async () => {
  blitzProxyFetch.mockResolvedValue(ok({ users: { [hex(1)]: { uuid: 'x' } } }));
  const out = await getPublicUsers([hex(1), hex(1), 'bad', 'ABC'.repeat(22)]);
  expect(JSON.parse(blitzProxyFetch.mock.calls[0][1].body).ids).toEqual([
    hex(1),
  ]);
  expect(out.bad).toBeNull();
  expect(out[hex(1)]).toEqual({ uuid: 'x' });
});

test('only-invalid ids make no request', async () => {
  expect(await getPublicUsers(['nope'])).toEqual({ nope: null });
  expect(blitzProxyFetch).not.toHaveBeenCalled();
});

test('chunk failure → nulls for that chunk only', async () => {
  const ids = Array.from({ length: 25 }, (_, i) => hex(i + 1));
  let n = 0;
  blitzProxyFetch.mockImplementation(async (_p, opts) => {
    if (n++ === 0) throw new Error('boom');
    const { ids: chunk } = JSON.parse(opts.body);
    return ok({
      users: Object.fromEntries(chunk.map(id => [id, { uuid: id }])),
    });
  });
  const out = await getPublicUsers(ids);
  expect(out[hex(1)]).toBeNull();
  expect(out[hex(25)]).toEqual({ uuid: hex(25) });
});

test('getPublicUser returns null on non-ok', async () => {
  blitzProxyFetch.mockResolvedValue({ ok: false, status: 500 });
  expect(await getPublicUser(hex(1))).toBeNull();
});

test('searchUsers: empty term no request; 1 char allowed; maps myProfile; failures throw', async () => {
  expect(await searchUsers(' @ ')).toEqual([]);
  expect(blitzProxyFetch).not.toHaveBeenCalled();
  blitzProxyFetch.mockResolvedValueOnce(ok({ users: [] }));
  expect(await searchUsers('@a ')).toEqual([]);
  expect(blitzProxyFetch.mock.calls[0][0]).toBe('/app/users/search?q=a');
  blitzProxyFetch.mockClear();
  blitzProxyFetch.mockResolvedValue(
    ok({ users: [{ contacts: { myProfile: { uuid: 'u' } } }] }),
  );
  expect(await searchUsers('@bob')).toEqual([{ uuid: 'u' }]);
  expect(blitzProxyFetch.mock.calls[0][0]).toBe('/app/users/search?q=bob');
  // 400: a term no username can match.
  blitzProxyFetch.mockResolvedValue({ ok: false, status: 400 });
  expect(await searchUsers('bob')).toEqual([]);
  // Not "nobody by that name": the caller has to be able to tell.
  blitzProxyFetch.mockResolvedValue({ ok: false, status: 500 });
  await expect(searchUsers('bob')).rejects.toThrow();
  blitzProxyFetch.mockRejectedValue(new Error('x'));
  await expect(searchUsers('bob')).rejects.toThrow('x');
});

test('searchUsers: after a 429 it asks nothing for a minute', async () => {
  // The proxy blocks the wallet for an hour after 20 refused requests.
  const now = jest.spyOn(Date, 'now').mockReturnValue(1e12);
  const limited = { code: 'RATE_LIMITED' };
  blitzProxyFetch.mockResolvedValue({ ok: false, status: 429 });
  await expect(searchUsers('bob')).rejects.toMatchObject(limited);
  blitzProxyFetch.mockResolvedValue(ok({ users: [] }));
  now.mockReturnValue(1e12 + 59000);
  await expect(searchUsers('bob')).rejects.toMatchObject(limited);
  expect(blitzProxyFetch).toHaveBeenCalledTimes(1);
  now.mockReturnValue(1e12 + 60000);
  expect(await searchUsers('bob')).toEqual([]);
  now.mockRestore();
});

test('availability: kinds, true, and false on error', async () => {
  blitzProxyFetch.mockResolvedValue(ok({ available: true }));
  expect(await canUsePOSName('blitzWalletUsers', 'Shop')).toBe(true);
  expect(blitzProxyFetch.mock.calls[0][0]).toBe(
    '/app/names/available?kind=pos&name=shop',
  );
  expect(await isValidNip5Name('Bob')).toBe(true);
  expect(blitzProxyFetch.mock.calls[1][0]).toContain('kind=nip5');
  blitzProxyFetch.mockRejectedValue(new Error('x'));
  expect(await isValidNip5Name('bob')).toBe(false);
});

test('postContactMessages body shape', async () => {
  blitzProxyFetch.mockResolvedValue(ok({ status: 'SUCCESS' }));
  const r = await postContactMessages([
    {
      fromPubKey: 'a',
      toPubKey: 'b',
      message: 'enc',
      isGiftCard: false,
      notification: {
        type: 'payment',
        amountSat: 5,
        amountDollars: null,
        option: undefined,
      },
    },
  ]);
  expect(r).toBe(true);
  const [path, opts] = blitzProxyFetch.mock.calls[0];
  expect(path).toBe('/app/messages');
  expect(opts.method).toBe('POST');
  const body = JSON.parse(opts.body);
  expect(body.messages[0].notification).toEqual({
    type: 'payment',
    amountSat: 5,
  });
  expect(Object.keys(body.messages[0]).sort()).toEqual(
    ['fromPubKey', 'isGiftCard', 'message', 'notification', 'toPubKey'].sort(),
  );
});

test('postContactMessages false on non-ok / throw', async () => {
  blitzProxyFetch.mockResolvedValue({ ok: false, status: 404 });
  expect(await postContactMessages([{ fromPubKey: 'a' }])).toBe(false);
  blitzProxyFetch.mockRejectedValue(new Error('x'));
  expect(await postContactMessages([{ fromPubKey: 'a' }])).toBe(false);
});
