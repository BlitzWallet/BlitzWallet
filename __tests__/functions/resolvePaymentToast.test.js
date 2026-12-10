import { resolvePaymentToast } from '../../app/screens/toast/resolvePaymentToast';
import { USDB_TOKEN_ID } from '../../app/constants';

const contacts = [
  { uuid: 'u1', name: 'Alice', uniqueName: 'alice', receiveAddress: 'a@x' },
  { uuid: 'u2', uniqueName: 'bobby', receiveAddress: 'b@x' },
];
const tokens = { tok1: { tokenMetadata: { tokenTicker: 'TKN' } } };
const ctx = { contacts, tokens };

describe('resolvePaymentToast', () => {
  it('contact from local list', () => {
    expect(resolvePaymentToast({ sendingUUID: 'u1' }, ctx)).toMatchObject({
      iconKind: 'contact',
      label: 'Alice',
      contact: { uuid: 'u1', receiveAddress: 'a@x' },
    });
    expect(resolvePaymentToast({ sendingUUID: 'u2' }, ctx).label).toBe('bobby');
  });

  it('remote contact when not in list', () => {
    const remote = { uuid: 'u9', name: 'Zed', receiveAddress: 'z@x' };
    expect(
      resolvePaymentToast(
        { sendingUUID: 'u9', remoteContactPayment: remote },
        ctx,
      ),
    ).toMatchObject({
      iconKind: 'contact',
      label: 'Zed',
      contact: { uuid: 'u9' },
    });
  });

  it('local wins over remote', () => {
    const res = resolvePaymentToast(
      {
        sendingUUID: 'u1',
        remoteContactPayment: { uuid: 'u1', name: 'Other' },
      },
      ctx,
    );
    expect(res.label).toBe('Alice');
  });

  it('SAR → bitcoin + sendAndReplace key', () => {
    expect(resolvePaymentToast({ isSARPayment: true }, ctx)).toMatchObject({
      iconKind: 'bitcoin',
      labelKey: 'screens.inAccount.sendAndReplace.toastMessageTitle',
    });
  });

  it('USDB → dollar', () => {
    expect(
      resolvePaymentToast(
        { LRC20Token: USDB_TOKEN_ID, isLRC20Payment: true },
        ctx,
      ),
    ).toMatchObject({
      iconKind: 'dollar',
      labelKey: 'constants.dollars_upper',
    });
  });

  it('other token → token + ticker', () => {
    expect(
      resolvePaymentToast({ LRC20Token: 'tok1', isLRC20Payment: true }, ctx),
    ).toMatchObject({ iconKind: 'token', label: 'TKN', token: tokens.tok1 });
  });

  it('plain → bitcoin', () => {
    expect(resolvePaymentToast({ amount: 5 }, ctx)).toMatchObject({
      iconKind: 'bitcoin',
      labelKey: 'constants.bitcoin_upper',
    });
  });

  it('sendingUUID with no match and no remote → bitcoin', () => {
    expect(resolvePaymentToast({ sendingUUID: 'nope' }, ctx).iconKind).toBe(
      'bitcoin',
    );
  });
});
