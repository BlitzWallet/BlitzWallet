import {
  awaitContactTag,
  shouldWaitForContactTag,
} from '../../app/functions/toast/awaitContactTag';

jest.mock('../../app/functions/spark/transactions', () => ({
  getSingleSparkTransaction: jest.fn(),
}));

const base = {
  paymentType: 'spark',
  details: { direction: 'INCOMING' },
  contactCount: 2,
};

describe('shouldWaitForContactTag', () => {
  it('waits for unmatched incoming spark with contacts', () => {
    expect(shouldWaitForContactTag(base)).toBe(true);
  });
  it('no wait for lightning', () => {
    expect(shouldWaitForContactTag({ ...base, paymentType: 'lightning' })).toBe(
      false,
    );
  });
  it('no wait for bitcoin (deposit)', () => {
    expect(shouldWaitForContactTag({ ...base, paymentType: 'bitcoin' })).toBe(
      false,
    );
  });
  it('no wait when sendingUUID set', () => {
    expect(
      shouldWaitForContactTag({
        ...base,
        details: { direction: 'INCOMING', sendingUUID: 'u' },
      }),
    ).toBe(false);
  });
  it('no wait when remoteContactPayment set', () => {
    expect(
      shouldWaitForContactTag({
        ...base,
        details: { direction: 'INCOMING', remoteContactPayment: {} },
      }),
    ).toBe(false);
  });
  it('no wait when contactCount 0', () => {
    expect(shouldWaitForContactTag({ ...base, contactCount: 0 })).toBe(false);
  });
});

describe('awaitContactTag', () => {
  it('returns merged details', async () => {
    const sleep = jest.fn(() => Promise.resolve());
    const readTx = jest.fn(async () => ({ details: { sendingUUID: 'abc' } }));
    expect(await awaitContactTag('id1', { readTx, sleep })).toEqual({
      sendingUUID: 'abc',
    });
    expect(sleep).toHaveBeenCalledWith(1500);
    expect(readTx).toHaveBeenCalledWith('id1');
  });
  it('returns null when tx missing', async () => {
    const res = await awaitContactTag('id1', {
      readTx: async () => null,
      sleep: async () => {},
    });
    expect(res).toBeNull();
  });
  it('wait does not depend on host state', async () => {
    const opts = {
      readTx: async id => ({ details: { sendingUUID: id } }),
      sleep: async () => {},
    };
    const [a, b] = await Promise.all([
      awaitContactTag('a', opts),
      awaitContactTag('b', opts),
    ]);
    expect(a.sendingUUID).toBe('a');
    expect(b.sendingUUID).toBe('b');
  });
});
