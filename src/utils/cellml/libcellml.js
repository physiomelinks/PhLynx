/** Loading libCellML, and the instance the synchronous CellML functions use. */

/** The libCellML instance initLibCellML bound; null until then. Read as a live binding by the modules beside this. */
export let _libcellml = null
let libcellmlLoading = null

/**
 * Binds the libCellML instance the synchronous functions here use.
 *
 * @param {Object} instance - A loaded libCellML module.
 */
export function initLibCellML(instance) {
  _libcellml = instance
  libcellmlLoading = Promise.resolve(instance)
}

/**
 * Loads libCellML on first call and binds it with initLibCellML; later calls share that load, and a failed load is
 * tried again. Resolves at once with an instance already bound (tests bind one directly).
 *
 * @returns {Promise<Object>} The libCellML module.
 */
export function loadLibCellML() {
  libcellmlLoading ??= Promise.all([import('libcellml.js/libcellml.js'), import('libcellml.js/libcellml.wasm?url')])
    .then(([{ default: createLibCellML }, { default: wasmUrl }]) => createLibCellML({ locateFile: () => wasmUrl }))
    .then(
      (instance) => {
        initLibCellML(instance)
        return instance
      },
      (error) => {
        libcellmlLoading = null
        throw error
      },
    )
  return libcellmlLoading
}

/**
 * Drops the bound libCellML instance, so the next loadLibCellML loads a new one: the libCellML worker does this after
 * a crash, which may leave the instance's memory corrupt. The main thread never does, as its synchronous functions
 * need an instance bound.
 */
export function discardLibCellML() {
  _libcellml = null
  libcellmlLoading = null
}

/**
 * The libCellML instance initLibCellML bound.
 *
 * @returns {Object}
 * @throws {Error} When libCellML is not ready yet.
 */
export function getLibCellML() {
  if (!_libcellml) throw new Error("LibCellML is not ready or hasn't been initialized.")
  return _libcellml
}
