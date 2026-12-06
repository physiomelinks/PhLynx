/**
 * A key-value store in IndexedDB, opened on first use and kept open. Each request runs in its own transaction and
 * settles once that transaction completes.
 *
 * @param {string} dbName - The database, at version 1.
 * @param {string} storeName - Its one object store, made when the database is.
 * @param {Object} [options]
 * @param {string} [options.keyPath] - Where values hold their key; without it, each value is put under a key given.
 * @param {IDBFactory} [options.factory=globalThis.indexedDB]
 * @param {string} [options.unavailable] - The error when there is no IndexedDB.
 * @returns {{
 *   get: (key: any) => Promise<any>,
 *   put: (value: any, key?: any) => Promise<void>,
 *   delete: (key: any) => Promise<void>,
 *   list: () => Promise<Array>,
 * }} `get` gives null for a missing key.
 */
export function createKeyValueStore(
  dbName,
  storeName,
  { keyPath, factory = globalThis.indexedDB, unavailable = 'This browser has no IndexedDB.' } = {},
) {
  let opening = null

  function open() {
    if (!factory) return Promise.reject(new Error(unavailable))
    opening ??= new Promise((resolve, reject) => {
      const request = factory.open(dbName, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, keyPath ? { keyPath } : undefined)
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => {
        opening = null
        reject(request.error)
      }
    })
    return opening
  }

  async function run(mode, makeRequest) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode)
      const request = makeRequest(transaction.objectStore(storeName))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  return {
    get: async (key) => (await run('readonly', (store) => store.get(key))) ?? null,
    put: async (value, key) => {
      await run('readwrite', (store) => (key === undefined ? store.put(value) : store.put(value, key)))
    },
    delete: async (key) => {
      await run('readwrite', (store) => store.delete(key))
    },
    list: async () => (await run('readonly', (store) => store.getAll())) ?? [],
  }
}
