/** PhLynx's own modules, units and module configs, bundled with the app and added to the library as it starts. */

const cellmlModules = import.meta.glob('../../assets/modules/*.cellml', {
  query: 'raw',
  eager: true,
})

const cellmlUnits = import.meta.glob('../../assets/units/*.cellml', {
  query: 'raw',
  eager: true,
})

const moduleConfigs = import.meta.glob('../../assets/module_configs/*.json', {
  eager: true,
})

/**
 * Adds PhLynx's own library: the new-module template, the ghost module and the base units, which every module's
 * units build on. Never waits on the network, and never displaces a units file already loaded under the same name,
 * such as a workspace's own units.cellml. Logs, without a toast, any file that fails to load.
 *
 * @param {Object} options
 * @param {(content: string, name: string, options: Object) => Promise<{ok: boolean}>} options.loadCellMLData - Loads
 *   a CellML file into the library (see useLibraryLoaders in WorkspaceView).
 * @param {Object} options.libraryStore - Takes the module configs.
 * @returns {Promise<void>}
 */
export async function registerBuiltInLibrary({ loadCellMLData, libraryStore }) {
  const files = [...Object.entries(cellmlModules), ...Object.entries(cellmlUnits)]
  const results = await Promise.all(
    files.map(([path, content]) =>
      loadCellMLData(content.default, path.split('/').pop(), { notify: false, replaceUnits: false })
    )
  )
  const failed = files.filter((_, index) => !results[index]?.ok).map(([path]) => path.split('/').pop())
  if (failed.length) console.error('Built-in library files failed to load:', failed)

  for (const [path, content] of Object.entries(moduleConfigs)) {
    libraryStore.addConfigFile(path.split('/').pop(), content.default)
  }
}
