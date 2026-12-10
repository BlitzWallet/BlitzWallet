import {
  awaitContactTag,
  shouldWaitForContactTag,
} from '../../app/functions/toast/awaitContactTag';

import { getSparkTransactionBySparkId } from '../../app/functions/spark/transactions';

jest.mock('../../app/functions/spark/transactions', () => ({
  getSparkTransactionBySparkId: jest.fn(),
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
  it('no wait for a labeled spend-and-replace incoming', () => {
    expect(
      shouldWaitForContactTag({
        ...base,
        details: { direction: 'INCOMING', isSARIncoming: true },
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
    expect(readTx).toHaveBeenCalledWith('id1', undefined);
  });
  it('default reader looks up by sparkID + account and parses details', async () => {
    getSparkTransactionBySparkId.mockResolvedValue({
      sparkID: 'hash',
      details: JSON.stringify({ sendingUUID: 'abc' }),
    });
    const res = await awaitContactTag('hash', {
      accountId: 'acct',
      sleep: async () => {},
    });
    expect(getSparkTransactionBySparkId).toHaveBeenCalledWith('hash', 'acct');
    expect(res).toEqual({ sendingUUID: 'abc' });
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
