jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({
  baseId: id => (typeof id === 'string' ? id.split(':')[0] : id),
}));

import { USDB_TOKEN_ID } from '../../../app/constants';
import {
  filterDisplayableTransactions,
  isDisplayableRow,
} from '../../../app/functions/spark/filterTransactions';

const ACC = 'test-account-id';
const tokens = {
  [USDB_TOKEN_ID]: { tokenMetadata: { decimals: 6, tokenTicker: 'USDB' } },
};

const row = (sparkID, details = {}) => ({
  sparkID,
  paymentStatus: 'completed',
  paymentType: 'spark',
  accountId: ACC,
  details: JSON.stringify({
    time: 1_000,
    amount: 5_000,
    direction: 'INCOMING',
    ...details,
  }),
});

const base = { enabledLRC20: false, tokens, includeFailed: true };

describe('isDisplayableRow', () => {
  it('suppresses a token row when its base id is suppressed', () => {
    const tx = row('abc:1');
    const actionIndex = {
      suppressedIds: new Set(['abc']),
      leadKinds: new Map(),
    };

    expect(
      isDisplayableRow({
        ...base,
        tx,
        details: JSON.parse(tx.details),
        actionIndex,
      }),
    ).toBe(false);
  });

  it('shows a leg whose lead is missing (orphan) instead of dropping it', () => {
    const tx = row('leg1', { direction: 'OUTGOING' });
    const actionIndex = { suppressedIds: new Set(), leadKinds: new Map() };

    expect(
      isDisplayableRow({
        ...base,
        tx,
        details: JSON.parse(tx.details),
        actionIndex,
      }),
    ).toBe(true);
  });

  it('shows a leg when the loader could not read the index', () => {
    const tx = row('leg1', { direction: 'OUTGOING' });

    expect(
      isDisplayableRow({
        ...base,
        tx,
        details: JSON.parse(tx.details),
        actionIndex: undefined,
      }),
    ).toBe(true);
  });

  it('honours includeFailed: the full list shows failed rows, the homepage does not', () => {
    const tx = { ...row('failed1'), paymentStatus: 'failed' };
    const details = JSON.parse(tx.details);
    const actionIndex = { suppressedIds: new Set(), leadKinds: new Map() };

    expect(
      isDisplayableRow({
        ...base,
        tx,
        details,
        actionIndex,
        includeFailed: false,
      }),
    ).toBe(false);
    expect(
      isDisplayableRow({
        ...base,
        tx,
        details,
        actionIndex,
        includeFailed: true,
      }),
    ).toBe(true);
  });
});

describe('filterDisplayableTransactions parity with isDisplayableRow', () => {
  const actionIndex = {
    suppressedIds: new Set(['swapOut', 'ln1', 'pool1']),
    leadKinds: new Map([
      ['swapIn', 'swap'],
      ['usd1', 'autoConvert'],
    ]),
  };

  const rows = [
    row('swapIn', { showSwapLabel: true, direction: 'INCOMING' }),
    row('swapOut', { showSwapLabel: true, direction: 'OUTGOING' }),
    row('usd1', {
      direction: 'INCOMING',
      isLRC20Payment: true,
      LRC20Token: USDB_TOKEN_ID,
    }),
    row('ln1', { direction: 'INCOMING' }),
    row('pool1', { direction: 'OUTGOING' }),
    row('plain1', { direction: 'INCOMING' }),
  ];

  it('the homepage filter and the shared rule show the same ids', () => {
    const homepage = filterDisplayableTransactions({
      transactions: rows,
      enabledLRC20: false,
      tokens,
      actionIndex,
    }).map(tx => tx.sparkID);

    const viaRule = rows
      .filter(tx =>
        isDisplayableRow({
          ...base,
          tx,
          details: JSON.parse(tx.details),
          actionIndex,
        }),
      )
      .map(tx => tx.sparkID);

    expect(homepage).toEqual(['swapIn', 'usd1', 'plain1']);
    expect(viaRule).toEqual(homepage);
  });

  it('passes actionKind to toRow as its 4th argument', () => {
    const result = filterDisplayableTransactions({
      transactions: rows,
      enabledLRC20: false,
      tokens,
      actionIndex,
      toRow: (tx, details, showSwapConversion, actionKind) => ({
        id: tx.sparkID,
        actionKind,
      }),
    });

    expect(result).toEqual([
      { id: 'swapIn', actionKind: 'swap' },
      { id: 'usd1', actionKind: 'autoConvert' },
      { id: 'plain1', actionKind: null },
    ]);
  });
});
