/**
 * Test double for @react-native-community/netinfo.
 *
 * Needed because the shared lib/ tree is symlinked from CLIENTS: bare
 * imports inside shared files resolve to CLIENTS/node_modules while test
 * files resolve to COACH/node_modules — two physical copies, so jest.mock()
 * by specifier only intercepts one of them and the real native-backed module
 * crashes the worker. Mapping the specifier to this file (see
 * jest.config.cjs moduleNameMapper) gives every importer the same double.
 */
export default {
  fetch: jest.fn(() => Promise.resolve({ isConnected: true })),
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
};
