/* eslint-env jest */
// blitzProxyFetch retries only requests that are safe to repeat, and only on
// transient failures (network error, per-attempt timeout, 408, 5xx).

jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  getAuth: () => ({ currentUser: { uid: 'u' } }),
  getIdToken: async () => 'tok',
}));

const { blitzProxyFetch } = require('../../app/functions/blitzProxyFetch');

const res = status => ({ ok: status < 300, status });

beforeEach(() => {
  global.fetch = jest.fn();
  jest.spyOn(Math, 'random').mockReturnValue(0); // no backoff wait in tests
});
afterEach(() => jest.restoreAllMocks());

it('retries a GET after a network error and returns the success', async () => {
  fetch
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(res(200));
  expect((await blitzProxyFetch('/x')).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
  expect(fetch.mock.calls[0][1].retry).toBeUndefined();
});

it('retries 408/5xx up to 3 attempts, then returns the last response', async () => {
  for (const status of [408, 500, 503, 530]) {
    fetch.mockReset().mockResolvedValue(res(status));
    expect((await blitzProxyFetch('/x')).status).toBe(status);
    expect(fetch).toHaveBeenCalledTimes(3);
  }
});

it('does not retry other 4xx (incl. 429 from our own limiter)', async () => {
  for (const status of [400, 401, 404, 429]) {
    fetch.mockReset().mockResolvedValue(res(status));
    expect((await blitzProxyFetch('/x')).status).toBe(status);
    expect(fetch).toHaveBeenCalledTimes(1);
  }
});

it('never retries a POST unless the caller opts in', async () => {
  fetch.mockRejectedValue(new TypeError('Network request failed'));
  await expect(blitzProxyFetch('/x', { method: 'POST' })).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);

  fetch.mockReset().mockRejectedValueOnce(new TypeError('x'));
  fetch.mockResolvedValueOnce(res(200));
  const r = await blitzProxyFetch('/x', { method: 'POST', retry: true });
  expect(r.status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('stops retrying once the caller aborts', async () => {
  const controller = new AbortController();
  fetch.mockImplementation(async () => {
    controller.abort();
    throw new Error('Aborted');
  });
  await expect(
    blitzProxyFetch('/x', { signal: controller.signal }),
  ).rejects.toThrow('Aborted');
  expect(fetch).toHaveBeenCalledTimes(1);
});

afterEach(() => jest.useRealTimers());

it('times out a hung attempt and retries on a fresh request', async () => {
  jest.useFakeTimers();
  fetch
    .mockImplementationOnce(
      (_url, { signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('Aborted'))),
        ),
    )
    .mockResolvedValueOnce(res(200));
  const p = blitzProxyFetch('/x');
  await jest.advanceTimersByTimeAsync(15000); // attempt timeout fires
  await jest.advanceTimersByTimeAsync(1); // zero-length backoff sleep
  expect((await p).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
});
