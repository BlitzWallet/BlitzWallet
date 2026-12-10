import {
  normalizeToast,
  holdFor,
  toastReducer,
} from '../../context-store/toastManager';

const initial = { current: null, pending: [] };
const show = (state, spec, id) =>
  toastReducer(state, { type: 'SHOW', toast: normalizeToast(spec, id) });

describe('normalizeToast', () => {
  it('normalizes legacy types', () => {
    expect(normalizeToast({ type: 'confirmTx', amount: 5 }, 1).kind).toBe(
      'payment',
    );
    expect(normalizeToast({ type: 'clipboard', title: 'x' }, 1).kind).toBe(
      'clipboard',
    );
    expect(normalizeToast({ type: 'error', title: 'x' }, 1).kind).toBe('error');
    expect(normalizeToast({ type: 'handleSwap' }, 1).kind).toBe('success');
    expect(normalizeToast({ title: 'x' }, 1).kind).toBe('success');
    const bare = normalizeToast('Failed to generate PDF', 2);
    expect(bare).toMatchObject({
      id: 2,
      kind: 'success',
      title: 'Failed to generate PDF',
    });
    expect(
      normalizeToast({ type: 'clipboard', duration: 2000, position: 'top' }, 3),
    ).not.toHaveProperty('duration');
  });
});

describe('holdFor', () => {
  it('holds', () => {
    expect(holdFor({ kind: 'payment' })).toBe(4000);
    expect(holdFor({ kind: 'clipboard' })).toBe(2000);
    expect(holdFor({ kind: 'success' })).toBe(3000);
    expect(holdFor({ kind: 'error' }, 1)).toBe(4000);
    expect(holdFor({ kind: 'error' }, 2)).toBe(5000);
    expect(holdFor({ kind: 'error' }, 5)).toBe(6000);
  });
});

describe('toastReducer', () => {
  it('show with nothing current sets current', () => {
    const s = show(initial, { type: 'clipboard', title: 'a' }, 1);
    expect(s.current.id).toBe(1);
    expect(s.pending).toEqual([]);
  });

  it('non-payment replaces non-payment', () => {
    let s = show(initial, { type: 'clipboard', title: 'a' }, 1);
    s = show(s, { type: 'error', title: 'b' }, 2);
    expect(s.current.kind).toBe('error');
    expect(s.pending).toEqual([]);
  });

  it('payment replaces payment', () => {
    let s = show(initial, { type: 'confirmTx', amount: 1 }, 1);
    s = show(s, { type: 'confirmTx', amount: 2 }, 2);
    expect(s.current.id).toBe(2);
    expect(s.pending).toEqual([]);
  });

  it('non-payment waits behind payment', () => {
    let s = show(initial, { type: 'confirmTx', amount: 1 }, 1);
    s = show(s, { type: 'clipboard', title: 'copy' }, 2);
    expect(s.current.kind).toBe('payment');
    expect(s.pending.map(t => t.id)).toEqual([2]);
  });

  it('drops duplicate pending', () => {
    let s = show(initial, { type: 'confirmTx', amount: 1 }, 1);
    s = show(s, { type: 'clipboard', title: 'copy' }, 2);
    s = show(s, { type: 'clipboard', title: 'copy' }, 3);
    s = show(s, { type: 'clipboard', title: 'copy' }, 4);
    expect(s.pending).toHaveLength(1);
  });

  it('payment replaces a non-payment and keeps pending order', () => {
    let s = show(initial, { type: 'confirmTx', amount: 1 }, 1);
    s = show(s, { type: 'clipboard', title: 'copy' }, 2);
    s = show(s, { type: 'error', title: 'err' }, 3);
    s = toastReducer(s, { type: 'REMOVE', id: 1 });
    expect(s.current.id).toBe(2);
    s = show(s, { type: 'confirmTx', amount: 9 }, 4);
    expect(s.current.id).toBe(4);
    expect(s.pending.map(t => t.id)).toEqual([3]);
  });

  it('remove promotes first pending', () => {
    let s = show(initial, { type: 'confirmTx', amount: 1 }, 1);
    s = show(s, { type: 'clipboard', title: 'a' }, 2);
    s = show(s, { type: 'error', title: 'b' }, 3);
    expect(toastReducer(s, { type: 'REMOVE', id: 999 })).toBe(s);
    s = toastReducer(s, { type: 'REMOVE', id: 1 });
    expect(s.current.id).toBe(2);
    expect(s.pending.map(t => t.id)).toEqual([3]);
  });

  it('hide marks exiting', () => {
    let s = show(initial, { type: 'clipboard', title: 'a' }, 1);
    expect(toastReducer(s, { type: 'HIDE', id: 999 })).toBe(s);
    s = toastReducer(s, { type: 'HIDE', id: 1 });
    expect(s.current.exiting).toBe(true);
  });

  it('a toast replacing an exiting current replaces it outright', () => {
    let s = show(initial, { type: 'clipboard', title: 'a' }, 1);
    s = toastReducer(s, { type: 'HIDE', id: 1 });
    s = show(s, { type: 'error', title: 'b' }, 2);
    expect(s.current.id).toBe(2);
    expect(s.current.exiting).toBeUndefined();
  });
});
