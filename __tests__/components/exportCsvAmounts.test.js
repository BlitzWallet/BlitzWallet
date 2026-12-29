// The CSV export mixes bitcoin rows (sats) and token rows (base units). Ways it
// can misstate money:
//  1. Token base units are written as if they were sats ($12.50 -> 12 500 000).
//  2. Amounts are grouped or localized, so spreadsheets read them as text.
//  3. A token missing from the wallet's list is scaled by a guess, or dropped.
//  4. An issuer-chosen ticker runs as a formula.
const base = '../../app/components/admin/homeComponents/exportTransactions';
jest.mock('../../app/functions/CustomElements', () => ({}));
jest.mock('../../app/hooks/themeColors', () => jest.fn());
jest.mock('../../app/functions/CustomElements/sliderButton', () => () => null);
jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));
jest.mock('../../context-store/sparkContext', () => ({}));
jest.mock('../../app/functions/formatDate', () => () => '2026-01-01');
jest.mock('../../app/functions/writeFileToFilesystem', () => jest.fn());
jest.mock('../../app/functions/spark/transactions', () => ({
  getAllSparkTransactions: jest.fn(),
}));

const write = require('../../app/functions/writeFileToFilesystem');
const {
  getAllSparkTransactions,
} = require('../../app/functions/spark/transactions');
const { USDB_TOKEN_ID } = require('../../app/constants');
const { exportTransactionsCsv } = require(`${base}/exportTracker`);

const token = (LRC20Token, amount, extra) => ({
  isLRC20Payment: true,
  LRC20Token,
  amount,
  fee: 0,
  ...extra,
});

// [fee, amount, currency] of each exported row.
async function exportRows(details, tokens) {
  write.mockClear();
  getAllSparkTransactions.mockResolvedValue(
    details.map(d => ({ paymentType: 'spark', details: JSON.stringify(d) })),
  );
  await exportTransactionsCsv({ accountId: 'a', tokens, t: k => k });
  const [header, ...rows] = write.mock.calls[0][0]
    .split('\n')
    .map(line => line.slice(1, -1).split('","'));
  expect(rows.every(r => r.length === header.length)).toBe(true);
  return rows.map(r => r.slice(3, 6));
}

const usdb = {
  [USDB_TOKEN_ID]: { tokenMetadata: { decimals: 6, tokenTicker: 'USDB' } },
};

test('dollar rows are in dollars, bitcoin rows in plain sats', async () => {
  expect(
    await exportRows(
      [
        token(USDB_TOKEN_ID, 12500000),
        token(USDB_TOKEN_ID, 1234567),
        { amount: 12500000, fee: 1200 },
        // A swap row flips the flag off and blanks the token.
        { amount: 500, isLRC20Payment: false, LRC20Token: '' },
      ],
      usdb,
    ),
  ).toEqual([
    ['0', '12.5', 'USDB'],
    ['0', '1.234567', 'USDB'],
    ['1200', '12500000', 'SAT'],
    ['0', '500', 'SAT'],
  ]);
});

test('dollars still convert when the wallet has no token list', async () => {
  expect(await exportRows([token(USDB_TOKEN_ID, 3000000)], undefined)).toEqual([
    ['0', '3', 'USDB'],
  ]);
});

test('other tokens use their own decimals, unknown ones are not guessed', async () => {
  expect(
    await exportRows(
      [
        token('btknA', 12345),
        token('btknB', 700, { tokenMetadata: { decimals: 1, ticker: 'BBB' } }),
        token('btknC', 900),
        token('btknD', 5),
      ],
      {
        btknA: { tokenMetadata: { decimals: 8, tokenTicker: 'AAA' } },
        btknD: { tokenMetadata: { decimals: 0, tokenTicker: '=1+1' } },
      },
    ),
  ).toEqual([
    ['0', '0.00012345', 'AAA'],
    ['0', '70', 'BBB'],
    ['0', '900', 'btknC (base units)'],
    ['0', '5', "'=1+1"],
  ]);
});

// Failed and pending money must not read like money that moved.
test('each row says whether it went through, as the payment sheet does', async () => {
  const swap = { isFlashnetStablecoin: true, amount: 1 };
  write.mockClear();
  getAllSparkTransactions.mockResolvedValue(
    [
      ['completed', {}],
      ['pending', {}],
      ['failed', {}],
      // Stored as completed, but the swap never finished.
      ['completed', { ...swap, runcount: 21 }],
      ['completed', { ...swap, runcount: 21, orchestraCompleted: true }],
    ].map(([paymentStatus, d]) => ({
      paymentStatus,
      paymentType: 'spark',
      details: JSON.stringify(d),
    })),
  );
  await exportTransactionsCsv({ accountId: 'a', tokens: {}, t: k => k });
  const lastColumn = write.mock.calls[0][0]
    .split('\n')
    .map(line => line.slice(1, -1).split('","').pop());
  expect(lastColumn).toEqual([
    'screens.inAccount.expandedTxPage.status',
    'transactionLabelText.successful',
    'transactionLabelText.pending',
    'transactionLabelText.failed',
    'transactionLabelText.failed',
    'transactionLabelText.successful',
  ]);
});
