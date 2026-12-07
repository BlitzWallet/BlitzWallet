/* eslint-env jest */
// fetchBackend: encrypted calls to the proxy's /app/<method> routes (formerly
// Firebase httpsCallable). Transport is blitzProxyFetch (ID-token bearer); the
// contract every caller relies on is "decrypted result, or false".

jest.mock('../../app/functions/blitzProxyFetch', () => ({
  __esModule: true,
  blitzProxyFetch: jest.fn(),
}));
jest.mock('../../app/functions/messaging/encodingAndDecodingMessages', () => ({
  __esModule: true,
  encriptMessage: jest.fn((priv, pub, text) => `enc(${text})`),
  decryptMessage: jest.fn((priv, pub, em) =>
    typeof em === 'string' ? em.replace(/^enc\((.*)\)$/, '$1') : undefined,
  ),
}));

const mockCallable = jest.fn();
jest.mock('@react-native-firebase/functions', () => ({
  __esModule: true,
  getFunctions: jest.fn(() => ({})),
  httpsCallable: jest.fn(() => mockCallable),
}));

const { blitzProxyFetch } = require('../../app/functions/blitzProxyFetch');
const { httpsCallable } = require('@react-native-firebase/functions');
const crypto = require('../../app/functions/messaging/encodingAndDecodingMessages');
const fetchBackend = require('../../db/handleBackend').default;

const okResponse = body => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.BACKEND_PUB_KEY = 'b'.repeat(64);
});

it('POSTs the encrypted envelope to /app/<method> and decrypts the result', async () => {
  blitzProxyFetch.mockResolvedValue(okResponse({ em: 'enc({"value":42})' }));

  const result = await fetchBackend(
    'bitcoinPriceData',
    { currencyCode: 'usd' },
    'priv',
    'a'.repeat(64),
  );

  expect(result).toEqual({ value: 42 });
  expect(blitzProxyFetch).toHaveBeenCalledTimes(1);
  const [path, options] = blitzProxyFetch.mock.calls[0];
  expect(path).toBe('/app/bitcoinPriceData');
  expect(options.method).toBe('POST');
  expect(options.headers['Content-Type']).toBe('application/json');
  expect(JSON.parse(options.body)).toEqual({
    em: 'enc({"currencyCode":"usd"})',
    publicKey: 'a'.repeat(64),
  });
  expect(options.signal).toBeDefined();
  expect(crypto.encriptMessage).toHaveBeenCalledWith(
    'priv',
    process.env.BACKEND_PUB_KEY,
    '{"currencyCode":"usd"}',
  );
});

it('preserves string results (customToken returns the token string)', async () => {
  blitzProxyFetch.mockResolvedValue(okResponse({ em: 'enc("tok-123")' }));
  expect(await fetchBackend('customToken', { userAuth: 'x' }, 'p', 'k')).toBe(
    'tok-123',
  );
});

it('returns false on a non-2xx response (auth, rate limit, server error)', async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    blitzProxyFetch.mockResolvedValueOnce({
      ok: false,
      status,
      json: async () => ({ status: 'ERROR', error: 'x' }),
    });
    expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
  }
});

it('returns false when no user is signed in or the network fails', async () => {
  blitzProxyFetch.mockRejectedValueOnce(new Error('not_authenticated'));
  expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
  blitzProxyFetch.mockRejectedValueOnce(new TypeError('Network request failed'));
  expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
});

it('returns false when the response cannot be decrypted', async () => {
  blitzProxyFetch.mockResolvedValue(okResponse({}));
  expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
});

it('returns false without calling the proxy when encryption fails', async () => {
  crypto.encriptMessage.mockReturnValueOnce(undefined);
  expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
  expect(blitzProxyFetch).not.toHaveBeenCalled();
});

it('times out after 60s, aborts the request and returns false', async () => {
  jest.useFakeTimers();
  try {
    let signal;
    blitzProxyFetch.mockImplementation((_, options) => {
      signal = options.signal;
      return new Promise(() => {}); // never settles
    });
    const pending = fetchBackend('serverTime', '', 'p', 'k');
    await Promise.resolve();
    jest.advanceTimersByTime(60000);
    expect(await pending).toBe(false);
    expect(signal.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

describe('customToken Firebase fallback', () => {
  const status = code => ({
    ok: false,
    status: code,
    json: async () => ({ status: 'ERROR', error: 'x' }),
  });

  it.each([
    ['a 5xx', () => blitzProxyFetch.mockResolvedValue(status(502))],
    [
      'a network error',
      () =>
        blitzProxyFetch.mockRejectedValue(
          new TypeError('Network request failed'),
        ),
    ],
  ])('falls back to the Firebase callable on %s', async (_, setup) => {
    setup();
    mockCallable.mockResolvedValue({ data: 'enc("fb-tok")' });

    expect(
      await fetchBackend('customToken', { userAuth: 'anon' }, 'p', 'k'),
    ).toBe('fb-tok');
    expect(httpsCallable).toHaveBeenCalledWith({}, 'customToken');
    expect(mockCallable).toHaveBeenCalledWith({
      em: 'enc({"userAuth":"anon"})',
      publicKey: 'k',
    });
  });

  it.each([400, 401, 403, 429])(
    'does not route around a %i from the proxy',
    async code => {
      blitzProxyFetch.mockResolvedValue(status(code));
      expect(await fetchBackend('customToken', {}, 'p', 'k')).toBe(false);
      expect(mockCallable).not.toHaveBeenCalled();
    },
  );

  it('does not fall back when no user is signed in', async () => {
    blitzProxyFetch.mockRejectedValue(new Error('not_authenticated'));
    expect(await fetchBackend('customToken', {}, 'p', 'k')).toBe(false);
    expect(mockCallable).not.toHaveBeenCalled();
  });

  it('never falls back for other methods', async () => {
    blitzProxyFetch.mockResolvedValue(status(503));
    expect(await fetchBackend('serverTime', '', 'p', 'k')).toBe(false);
    expect(mockCallable).not.toHaveBeenCalled();
  });

  it('gives up on a hung proxy after 15s, aborts it, and uses Firebase', async () => {
    jest.useFakeTimers();
    try {
      let signal;
      blitzProxyFetch.mockImplementation((_, options) => {
        signal = options.signal;
        return new Promise(() => {});
      });
      mockCallable.mockResolvedValue({ data: 'enc("fb-tok")' });
      const pending = fetchBackend('customToken', {}, 'p', 'k');
      await Promise.resolve();
      jest.advanceTimersByTime(15000);
      expect(await pending).toBe('fb-tok');
      expect(signal.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns false when the fallback fails too', async () => {
    blitzProxyFetch.mockResolvedValue(status(530));
    mockCallable.mockRejectedValue(new Error('unavailable'));
    expect(await fetchBackend('customToken', {}, 'p', 'k')).toBe(false);
  });
});
