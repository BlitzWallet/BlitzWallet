import formatTokensNumber from '../../app/functions/lrc20/formatTokensBalance';

// The old float path, which is exact while amounts stay under 2^53.
const floatPath = (amount, decimals) => {
  const r = (Number(amount) / 10 ** decimals).toFixed(decimals);
  return decimals > 0 ? r.replace(/\.?0+$/, '') : r;
};

test('matches the float path in the safe range', () => {
  for (const [amount, decimals] of [
    ['12345', 8],
    ['15900000000', 8],
    ['384637', 6],
    ['1', 6],
    ['0', 8],
    ['100000000', 8],
    [12345, 8],
    ['1000', 0],
    [5n, 2],
  ]) {
    expect(formatTokensNumber(amount, decimals)).toBe(
      floatPath(amount, decimals),
    );
  }
});

test('keeps the real digits past 2^53', () => {
  // Float toFixed prints 23756626430.85416412 here.
  expect(formatTokensNumber('2375662643085416400', 8)).toBe(
    '23756626430.854164',
  );
  expect(formatTokensNumber(2375662643085416400n, 8)).toBe(
    '23756626430.854164',
  );
});
