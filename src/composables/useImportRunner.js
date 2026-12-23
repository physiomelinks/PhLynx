/**
 * Running an import from the import dialog: each import mode's files go to the loader for them, and the parameter sets
 * their configs link are reported once the import ends.
 */

import { configNamespace, planNamespaceImport } from '../services/import/namespaceImport'
import { extractOmexArchive, importOmexFile } from '../services/import/omex'
import { IMPORT_KEYS } from '../utils/constants'
import { namespaceOfFileKey } from '../utils/namespaces'
import { notify } from '../utils/notify'
import { plural } from '../utils/text'

/**
 * The import dialog's runner.
 *
 * @param {Object} options
 * @param {import('vue').Ref<{key: string}>} options.importMode - The import mode chosen, from useImportExportSend.
 * @param {Promise<void>} options.libraryReady - Settles once the built-in library has loaded.
 * @param {Object} options.loaders - From useLibraryLoaders: `loadParametersData`, `loadParameterRows`,
 *   `loadConfigData` and `notifyParametersReport`; and `processImportedOmexArchive`, from useOmexImport.
 * @param {Object} options.files - The other loaders: `loadFromInstanceArray`, `loadCellMLFiles` (from useCellmlDrop),
 *   `loadCelldlFiles` (from useCelldlImport) and `importSidecars` (from useSidecarImport).
 * @param {Object} options.parameters - From useParametersImport: `retryCsvAsModule` and `importParameterFiles`; and
 *   `holdLinkReports`, from useLinkedSetsReport.
 * @param {Object} options.namespaces - What places a config in its namespace: `libraryStore`, and the confirm
 *   dialog's `prompt` and `choose`.
 * @param {Function} options.rebuildNodeEdgeIndex - From useNodeEdgeIndex.
 * @returns {{onImportConfirm: Function}}
 */
export function useImportRunner({
  importMode: currentImportMode,
  libraryReady: builtInLibraryReady,
  loaders,
  files,
  parameters,
  namespaces,
  rebuildNodeEdgeIndex,
}) {
  const { loadParametersData, loadParameterRows, loadConfigData, notifyParametersReport, processImportedOmexArchive } =
    loaders
  const { loadFromInstanceArray, loadCellMLFiles, loadCelldlFiles, importSidecars } = files
  const { retryCsvAsModule, importParameterFiles, holdLinkReports } = parameters
  const { libraryStore, prompt, choose } = namespaces

  const notifyMultiFileResults = (
    results,
    { successTitle, partialTitle = 'Partial Import', failTitle = 'Import Failed' },
  ) => {
    const succeeded = results.filter((r) => r.ok)
    const failed = results.length - succeeded.length

    if (succeeded.length > 0 && failed === 0) {
      notify.success({ title: successTitle, message: `Loaded from ${plural(succeeded.length, 'file')}.` })
    } else if (succeeded.length > 0) {
      notify.warning({
        title: partialTitle,
        message: `Loaded from ${plural(succeeded.length, 'file')}. ${plural(failed, 'file')} failed.`,
      })
    } else {
      notify.error({ title: failTitle, message: `Failed to load all ${plural(failed, 'file')}.` })
    }
  }

  /**
   * Runs an import from the import dialog, reporting the parameter sets its configs link once it ends.
   *
   * @param {Map<string, Map<string, Object>>} importPayload - Files by field.
   * @param {(text: string) => void} updateProgress
   * @param {() => void} done - Unlocks and closes the dialog.
   */
  const onImportConfirm = (importPayload, updateProgress, done) =>
    holdLinkReports(() => runImportConfirm(importPayload, updateProgress, done))

  async function runImportConfirm(importPayload, updateProgress, done) {
    // The dialog stays locked until it is told the import has ended, however it ends.
    try {
      await importFromDialog(importPayload, updateProgress)
    } catch (error) {
      notify.error({ title: 'Import Failed', message: error.message })
    } finally {
      done()
    }
  }

  /**
   * Imports the dialog's files, as its import mode says.
   *
   * @param {Map<string, Map<string, Object>>} importPayload - Files by field.
   * @param {(text: string) => void} updateProgress
   */
  async function importFromDialog(importPayload, updateProgress) {
    // The built-in library loads in the libCellML worker: imports land after it, and CellDL converts against its units.
    await builtInLibraryReady
    await importers[currentImportMode.value.key]?.(importPayload, updateProgress)
  }

  /** What the import dialog's files are imported by, for each import mode. */
  const importers = {
    [IMPORT_KEYS.INSTANCE_ARRAY]: importInstanceArray,
    [IMPORT_KEYS.CELLML_FILE]: importCellmlFiles,
    [IMPORT_KEYS.CELLDL_FILE]: importCelldlFiles,
    [IMPORT_KEYS.MODULE_CONFIG]: importModuleConfigs,
    [IMPORT_KEYS.PARAMETER]: importParameterFilesFromDialog,
    [IMPORT_KEYS.TURTLE]: importTurtleFiles,
    [IMPORT_KEYS.OMEX]: importOmexArchive,
  }

  /** Imports an instance array, with the parameter files that go with it. */
  async function importInstanceArray(importPayload, updateProgress) {
    const instanceArrayFiles = importPayload.get(IMPORT_KEYS.INSTANCE_ARRAY)
    const [[instanceArrayKey, instanceData]] = instanceArrayFiles
    const instances = instanceData.payload
    // The namespace the dialog settled for a loose instance array, else its own; its parameter sets go there too.
    const namespace = instanceData.namespace ?? namespaceOfFileKey(instanceArrayKey) ?? undefined
    const parametersFiles = importPayload.get(IMPORT_KEYS.PARAMETER)

    if (!instances || instances.length === 0) {
      notify.warning({
        title: 'Import Aborted',
        message: 'No instance data provided',
      })
      return
    }

    try {
      // Parameterisations go to the default sets before the instances are built from them; values by instance after.
      const parameterResults = []
      const files = [...(parametersFiles ?? [])]
      const isModuleFile = ([, data]) => data?.payload?.kind === 'module'
      for (const [filename, data] of files.filter(isModuleFile)) {
        parameterResults.push(
          await loadParametersData(data.payload, filename, { notify: false, record: false, namespace }),
        )
      }

      await loadFromInstanceArray(
        { instances },
        (current, total, statusMessage) => {
          if (updateProgress) {
            updateProgress(`${statusMessage || 'Loading instance array...'} (${current}/${total})`)
          }
        },
        { preferredNamespace: namespace || null },
      )

      for (const [filename, data] of files.filter((entry) => !isModuleFile(entry))) {
        parameterResults.push(await loadParametersData(data.payload, filename, { notify: false, record: false }))
      }
      rebuildNodeEdgeIndex()
      // With no parameter files, still reports the sets the configs linked.
      await notifyParametersReport(parameterResults)

      notify.success({
        title: 'Import Complete',
        message: 'Workflow built successfully!',
      })
    } catch (error) {
      notify.error({
        title: 'Import Failed',
        message: error.message,
      })
    }
  }

  /** Imports CellML files. */
  async function importCellmlFiles(importPayload) {
    const entries = [...importPayload.get(IMPORT_KEYS.CELLML_FILE)].map(([name, data]) => ({
      name,
      path: data?.path,
      content: data?.payload,
    }))
    await loadCellMLFiles(entries)
  }

  /** Imports CellDL files. */
  async function importCelldlFiles(importPayload) {
    const entries = [...importPayload.get(IMPORT_KEYS.CELLDL_FILE)].map(([name, data]) => ({
      name,
      content: data?.payload,
    }))
    await loadCelldlFiles(entries)
  }

  /** Imports module config files, each into the namespace it belongs in. */
  async function importModuleConfigs(importPayload) {
    const multiFile = importPayload.size > 1
    const configFiles = [...importPayload.get(IMPORT_KEYS.MODULE_CONFIG)]
    const deps = { store: libraryStore, prompt, choose }
    const plan = await planNamespaceImport(
      configFiles.map(([key]) => key),
      {
        ...deps,
        incomingFor: (mapKey) => ({
          configFiles: configFiles
            .filter(([key]) => mapKey(key) !== null)
            .map(([key, data]) => ({ key: mapKey(key), configs: data?.payload })),
        }),
      },
    )
    const results = []
    for (const [key, data] of configFiles) {
      if (plan.isSkipped(key)) continue
      // A loose config goes to the namespace holding its math, asking only when several do.
      const namespace = await configNamespace(key, data?.payload, deps, plan)
      if (namespace === null) continue
      results.push(
        await loadConfigData(data?.payload, plan.mapKey(key), {
          notify: !multiFile,
          replace: plan.isReplaced(key),
          namespace,
        }),
      )
    }
    if (multiFile) {
      notifyMultiFileResults(results, { successTitle: 'Configurations Loaded' })
    }
  }

  /** Imports parameter files. */
  async function importParameterFilesFromDialog(importPayload) {
    // `<variable>_<instance>` CSVs one at a time; the parameterisations together, so the instances they change are
    // confirmed once, as one undo step.
    const files = importPayload.get(IMPORT_KEYS.PARAMETER)
    const results = []
    const sets = []
    for (const [filename, data] of files) {
      const content = data?.payload
      const file = retryCsvAsModule(content)
      if (file.rows) {
        results.push({
          fileName: filename,
          ...(await loadParameterRows(file.rows, filename, { notify: files.size === 1 })),
        })
      } else sets.push({ file, fileName: filename })
    }
    if (sets.length) {
      try {
        results.push(...(await importParameterFiles(sets)))
      } catch (error) {
        results.push(...sets.map(({ fileName }) => ({ fileName, ok: false, count: 0, error: error.message })))
      }
    }
    if (files.size > 1 || sets.length) await notifyParametersReport(results)
  }

  /** Imports annotation (Turtle) files. */
  async function importTurtleFiles(importPayload) {
    const files = [...importPayload.get(IMPORT_KEYS.TURTLE)].map(([name, data]) => ({ name, ...data?.payload }))
    await importSidecars(files)
  }

  /** Imports an OMEX archive. */
  async function importOmexArchive(importPayload, updateProgress) {
    try {
      const archivePayload = await extractOmexArchive(importPayload, updateProgress)
      const result = await importOmexFile(archivePayload.omex, updateProgress)

      const driven = await processImportedOmexArchive(archivePayload.omex, result, archivePayload.name)

      notify.success({
        title: 'OMEX Import Complete',
        message: driven ? `Workflow built successfully! ${driven}` : 'Workflow built successfully!',
      })
    } catch (error) {
      notify.error({
        title: 'OMEX Import Failed',
        message: error.message,
      })
    }
  }

  return { onImportConfirm }
}
