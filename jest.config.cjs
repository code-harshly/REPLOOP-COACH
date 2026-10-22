/**
 * Jest setup for REPLOOP.
 *
 * The suite deliberately targets pure logic and the local store's merge
 * rules — the parts where a silent regression would corrupt an athlete's
 * training or nutrition history. Nothing here renders React Native.
 */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.cjs'],
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  // lucide-react-native's "react-native"/"import" conditions resolve to .mjs,
  // which Jest does not transform. Its CJS build is the same code.
  moduleNameMapper: {
    '^lucide-react-native$': '<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js',
    // Single test double for NetInfo (see src/test/netinfoMock.ts): the
    // shared lib/ tree is symlinked from CLIENTS, so bare imports inside
    // shared files resolve to a different physical copy than test files do
    // and jest.mock() by specifier only intercepts one of them.
    '^@react-native-community/netinfo$': '<rootDir>/src/test/netinfoMock.ts',
    // Same dual-copy problem as NetInfo (see netinfoMock.ts): the shared
    // auth/storage files resolve AsyncStorage to CLIENTS/node_modules while
    // tests resolve to COACH/node_modules. Route every importer to one double
    // (backed by the same globalThis store jest.setup.cjs clears).
    '^@react-native-async-storage/async-storage$': '<rootDir>/src/test/asyncStorageMock.ts',
  },
  // These are node-side modules with no RN runtime; let them resolve normally.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|lucide-react-native|react-native-reanimated|react-native-gesture-handler))',
  ],
  collectCoverageFrom: ['src/lib/**/*.ts', 'src/db/**/*.ts', '!src/**/*.test.ts'],
};
