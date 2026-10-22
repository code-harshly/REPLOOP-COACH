/**
 * Test double for @react-native-async-storage/async-storage.
 *
 * Needed for the same reason as netinfoMock.ts: shared files reached through
 * symlinked directories (e.g. src/features/auth -> CLIENTS) resolve bare
 * imports to CLIENTS/node_modules while test files resolve to
 * COACH/node_modules — two physical copies, so jest.mock() by specifier in
 * jest.setup.cjs only intercepts one of them and the real native-backed
 * module crashes the worker ("NativeModule: AsyncStorage is null").
 * Mapping the specifier to this file gives every importer the same double.
 *
 * The backing map is shared with jest.setup.cjs via globalThis under the
 * same key, so the afterEach clear there keeps suites isolated.
 */

declare global {
  var __reploopAsyncStorageStore: Map<string, string> | undefined;
}

const store: Map<string, string> = (globalThis.__reploopAsyncStorageStore ??= new Map());

export default {
  getItem: jest.fn((k: string): Promise<string | null> => Promise.resolve(store.has(k) ? store.get(k)! : null)),
  setItem: jest.fn((k: string, v: string): Promise<void> => {
    store.set(k, v);
    return Promise.resolve();
  }),
  removeItem: jest.fn((k: string): Promise<void> => {
    store.delete(k);
    return Promise.resolve();
  }),
  clear: jest.fn((): Promise<void> => {
    store.clear();
    return Promise.resolve();
  }),
  getAllKeys: jest.fn((): Promise<string[]> => Promise.resolve(Array.from(store.keys()))),
};
