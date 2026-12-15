// Packages that ship untranspiled ES modules and must be run through babel-jest.
// The react-native preset only whitelists react-native/@react-native(-community);
// add any other ESM dependency that a test imports (directly or transitively) here.
const esModules = [
  '(jest-)?react-native',
  '@react-native(-community)?',
  '@react-navigation',
  // RN Skia 2.14's jest mock (lib/module/mock) is ESM-only.
  '@shopify/react-native-skia',
  '@react-native-firebase',
  '@noble',
  'uuid',
  // All Expo packages ship untranspiled ESM/TS and touch native modules;
  // suites that reach them through the app import graph either transform
  // them here or stub them with a local jest.mock (see jest.setup.js).
  'expo(-.*)?',
  'bitcoin-address-parser',
  'bip21',
  'query-string',
  'decode-uri-component',
  'split-on-first',
  'filter-obj',
  'base58-js',
].join('|');

module.exports = {
  preset: '@react-native/jest-preset',
  // Ignore git worktrees so their duplicate test files / modules are not
  // collected (prevents haste naming collisions and phantom failures).
  modulePathIgnorePatterns: ['<rootDir>/.worktrees/'],
  testPathIgnorePatterns: [
    '/node_modules/',
    '<rootDir>/.worktrees/',
    // Local, gitignored security-audit scratch suites (not part of the repo).
    '<rootDir>/security_reviews/',
    '<rootDir>/__tests__/firestore-rules/',
    '<rootDir>/__tests__/functions/unilateralExit/fixtures/',
  ],
  transformIgnorePatterns: [`node_modules/(?!(${esModules})/)`],
  // Global mocks shared by every test (e.g. Firebase native modules).
  // lucideIcons.js uses Metro's require.context, which jest has no equivalent
  // for; the mock resolves the same icon files through a plain require.
  moduleNameMapper: {
    '^\\./lucideIcons$': '<rootDir>/__mocks__/lucideIcons.js',
    // base58-js exposes only an `import` condition, which Jest's CommonJS
    // resolver cannot follow, so point it at the file directly.
    '^base58-js$': '<rootDir>/node_modules/base58-js/index.js',
  },
  setupFiles: ['<rootDir>/jest.setup.js'],
};
