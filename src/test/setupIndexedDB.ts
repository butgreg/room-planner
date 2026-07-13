// Vitest runs with `environment: 'node'`, which has no IndexedDB implementation. This polyfills
// the global `indexedDB`/`IDBKeyRange` with an in-memory fake so `persistence/db.ts` (via `idb`)
// works unmodified in tests, exercising the real `openDB`/transaction code paths rather than a
// mocked wrapper.
import 'fake-indexeddb/auto';
