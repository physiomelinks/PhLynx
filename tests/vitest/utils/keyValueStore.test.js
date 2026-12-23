import { describe, expect, it } from 'vitest'

import { createKeyValueStore } from '../../../src/utils/keyValueStore.js'

/** Just enough of IndexedDB for one object store: requests and transactions settle on a later task. */
function fakeIndexedDb() {
  const databases = new Map()
  let opens = 0
  const later = (fn) => setTimeout(fn)

  const factory = {
    open(name) {
      opens++
      const request = {}
      later(() => {
        let db = databases.get(name)
        const isNew = !db
        if (isNew) {
          const stores = new Map()
          db = {
            stores,
            objectStoreNames: { contains: (store) => stores.has(store) },
            createObjectStore: (store, options) => stores.set(store, { keyPath: options?.keyPath, rows: new Map() }),
            transaction(storeName) {
              const transaction = {}
              const store = stores.get(storeName)
              const requestOf = (run) => {
                const request = {}
                later(() => {
                  request.result = run()
                  later(() => transaction.oncomplete?.())
                })
                return request
              }
              transaction.objectStore = () => ({
                get: (key) => requestOf(() => store.rows.get(key)),
                getAll: () => requestOf(() => [...store.rows.values()]),
                put: (value, key) => requestOf(() => store.rows.set(store.keyPath ? value[store.keyPath] : key, value)),
                delete: (key) => requestOf(() => store.rows.delete(key)),
              })
              return transaction
            },
          }
          databases.set(name, db)
        }
        request.result = db
        if (isNew) request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
  }
  return { factory, databases, opens: () => opens }
}

describe('createKeyValueStore', () => {
  it('keeps values under the keys given, opening the database once', async () => {
    const idb = fakeIndexedDb()
    const store = createKeyValueStore('db', 'things', { factory: idb.factory })

    expect(await store.get('a')).toBeNull()
    await store.put({ n: 1 }, 'a')
    expect(await store.get('a')).toEqual({ n: 1 })
    await store.delete('a')
    expect(await store.get('a')).toBeNull()
    expect(idb.opens()).toBe(1)
    expect(idb.databases.get('db').stores.has('things')).toBe(true)
  })

  it('keys values by their key path, and lists them', async () => {
    const store = createKeyValueStore('db', 'drafts', { keyPath: 'id', factory: fakeIndexedDb().factory })

    await store.put({ id: 't1', name: 'one' })
    await store.put({ id: 't2', name: 'two' })

    expect(await store.get('t2')).toEqual({ id: 't2', name: 'two' })
    expect((await store.list()).map((draft) => draft.id)).toEqual(['t1', 't2'])
  })

  it('rejects with its message where there is no IndexedDB', async () => {
    const store = createKeyValueStore('db', 'things', { factory: null, unavailable: 'No drafts here.' })
    await expect(store.get('a')).rejects.toThrow('No drafts here.')
  })
})
