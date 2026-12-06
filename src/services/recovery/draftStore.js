/**
 * Keeps recovery drafts in IndexedDB, one record per tab: { id, savedAt, name, nodeCount, data }, keyed by id, the
 * tab's id. IndexedDB rather than localStorage, whose few megabytes a workspace can fill, and whose writes block.
 */
import { createKeyValueStore } from '../../utils/keyValueStore'

const DB_NAME = 'phlynx-recovery'
const STORE_NAME = 'drafts'

/**
 * @param {IDBFactory} [factory=globalThis.indexedDB]
 * @returns {{
 *   get: (id: string) => Promise<Object|null>,
 *   put: (draft: Object) => Promise<void>,
 *   delete: (id: string) => Promise<void>,
 *   list: () => Promise<Object[]>,
 * }}
 */
export function createDraftStore(factory = globalThis.indexedDB) {
  const store = createKeyValueStore(DB_NAME, STORE_NAME, {
    keyPath: 'id',
    factory,
    unavailable: 'This browser cannot keep recovery drafts.',
  })
  return { get: store.get, put: (draft) => store.put(draft), delete: store.delete, list: store.list }
}
