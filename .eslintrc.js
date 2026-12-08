module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    'react/react-in-jsx-scope': 'off',
    'react-native/no-inline-styles': 'off',
    'dot-notation': 'off',
    curly: 'off',
    'react-hooks/exhaustive-deps': 'off',
    'no-undef': 2,
    'no-unused-vars': 0,
    'no-unreachable': 'off',
    quotes: 'off',
    // Show amounts through app/functions/displayAmount, never the engine.
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['**/displayCorrectDenomination'],
            message: 'Use formatSats/formatUsd/formatFiat/formatToken/formatTyped from app/functions/displayAmount.',
          },
        ],
      },
    ],
  },
  globals: {
    BigInt: 'readonly',
    Buffer: 'readonly',
    btoa: 'readonly', // both are native to Hermes now
    atob: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    structuredClone: 'readonly',
    globalThis: 'readonly', // ES2020 global (es6 env doesn't provide it)
    crypto: 'readonly', // Web Crypto API (web shims + web-only modules)
    indexedDB: 'readonly', // web shims + legacy web migration
    DOMException: 'readonly', // web shims (IndexedDB transaction errors)
    XMLSerializer: 'readonly', // web-only DOM raster path
  },
  overrides: [
    {
      // The API itself, the dev matrix that checks it, tests, and the swap
      // rate (6dp) / preset "$5" grid that intentionally bypass it.
      files: [
        'app/functions/displayAmount.js',
        'app/screens/dev/**/*.js',
        '__tests__/**/*.js',
        'app/components/admin/homeComponents/swaps/swapFlowHalfModal.js',
        'app/components/admin/homeComponents/pools/presetAmountGrid.js',
      ],
      rules: { 'no-restricted-imports': 'off' },
    },
    {
      files: ['public/**/*.js'],
      env: { serviceworker: true, node: false },
      globals: { process: 'off' },
    },
  ],
};
