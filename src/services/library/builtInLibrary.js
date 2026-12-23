/** The modules, units and module configs bundled with the app, added to the library as it starts. */

import { nextTick } from 'vue'

import { notify } from '../../utils/notify'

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
 * Adds the bundled modules, units and configs to the library. Never waits on the network, and
 * never displaces a units file already loaded under the same name, such as a workspace's own units.cellml.
 *
 * @param {Object} options
 * @param {(content: string, name: string, options: Object) => Promise<{ok: boolean}>} options.loadCellMLData - Loads
 *   a CellML file into the library (see useLibraryLoaders in WorkspaceView).
 * @param {Object} options.libraryStore - Takes the module configs.
 * @returns {Promise<void>}
 */
export async function registerBuiltInLibrary({ loadCellMLData, libraryStore }) {
  const promises = []
  for (const [path, content] of Object.entries(cellmlModules)) {
    promises.push(loadCellMLData(content.default, path.split('/').pop(), { notify: false }))
  }

  for (const [path, content] of Object.entries(cellmlUnits)) {
    promises.push(loadCellMLData(content.default, path.split('/').pop(), { notify: false, replaceUnits: false }))
  }

  const results = await Promise.all(promises)
  const successCount = results.filter((result) => result?.ok).length
  const failCount = results.length - successCount

  if (successCount > 0) {
    notify.success({
      title: 'Resource Loading',
      message: `Successfully loaded ${successCount} file${successCount > 1 ? 's' : ''}.`,
    })
  }

  if (failCount > 0) {
    if (successCount > 0) await nextTick()
    notify.warning({
      title: 'Resource Loading',
      message: `${failCount} file${failCount > 1 ? 's' : ''} failed to load.`,
    })
  }

  for (const [path, content] of Object.entries(moduleConfigs)) {
    libraryStore.addConfigFile(path.split('/').pop(), content.default)
  }
}
