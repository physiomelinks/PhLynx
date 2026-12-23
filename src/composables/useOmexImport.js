/**
 * Building the workspace from an imported OMEX archive: its CellML or flow snapshot, its simulation settings, its
 * module annotations and its parameter sliders, keeping the archive's other files for the next export.
 */

import JSZip from 'jszip'
import { nextTick } from 'vue'

import { drivenSummary } from '../services/annotations/edgeCouplings'
import { readPreservedEntries, registerArchiveUnits } from '../services/import/omex'
import { buildRestoredPorts, restoreOmexAnnotations } from '../services/import/omexAnnotations'
import { readArchiveStudy, registerStudyLibrary } from '../services/import/omexStudy'
import { parseCellMLConnections } from '../services/import/parseCellmlConnections'
import { prepareCellmlImport } from '../services/import/prepareCellml'
import { extractSimDataFromSedml } from '../services/import/sedml'
import { extractSimDataFromSimulationJson } from '../services/import/simulation'
import { loadParametersFromCellMLInBackground } from '../services/libcellml/modelQueries'
import { putSlider, slidableTest } from '../services/simulation/parameterSliders'
import { findParamsForIdExtra, parseParamsForId, resolveParamsForIdRows } from '../services/simulation/paramsForId'
import { DEFAULT_CELLML_FILE_NAME } from '../utils/constants'
import { cyrb53 } from '../utils/misc'
import { cellmlFileNameProblem } from '../utils/namespaces'
import { notify } from '../utils/notify'
import { listWithMore } from '../utils/text'

// A toast doesn't scroll, and a study's long paths wrap over several lines: two notices of three fit the window.
const MAX_LISTED = 3

/**
 * Warns of the archive's files that were left out, if any.
 *
 * @param {string} title
 * @param {string[]} problems - Why each file was left out.
 */
function warnLeftOut(title, problems) {
  if (!problems.length) return
  notify.warning({ title, message: listWithMore(problems, MAX_LISTED, { separator: '\n', more: '\n…and ' }) })
}

/**
 * The OMEX archive import.
 *
 * @param {Object} options
 * @param {Promise<void>} options.libraryReady - Settles once the built-in library has loaded.
 * @param {Object} options.stores - `libraryStore`, `simulationSettingsStore`, `omexStore` and
 *   `defaultParametersStore`.
 * @param {Object} options.loaders - `loadCellMLData`, `loadParametersData` and `loadFlowSnapshot` (from
 *   useLibraryLoaders), `loadFromCellML`, and `loadFromInstanceArray`.
 * @param {Object} options.diagram - The workspace diagram: `nodes` and `edges` (refs), `updateNodeData`, `fitView`,
 *   `fitViewParams` (a ref), `rebuildNodeEdgeIndex`, `recomputeMissingCouplings` and `snapshotFlowState`.
 * @param {Object} options.driving - From useAnnotationDrivenEdges: `prepareDriving` and `driveEdgesNow`.
 * @returns {{processImportedOmexArchive: Function}}
 */
export function useOmexImport({ libraryReady: builtInLibraryReady, stores, loaders, diagram, driving }) {
  const { libraryStore, simulationSettingsStore, omexStore, defaultParametersStore } = stores
  const { loadCellMLData, loadParametersData, loadFlowSnapshot, loadFromCellML, loadFromInstanceArray } = loaders
  const {
    nodes,
    edges,
    updateNodeData,
    fitView,
    fitViewParams,
    rebuildNodeEdgeIndex,
    recomputeMissingCouplings,
    snapshotFlowState,
  } = diagram
  const { prepareDriving, driveEdgesNow } = driving

  /**
   * Builds the workspace from an imported OMEX archive.
   *
   * @returns {Promise<string|null>} From drivenSummary: how many connections now use annotation ports.
   */
  async function processImportedOmexArchive(archivePayload, result, fileName) {
    await builtInLibraryReady
    const archive = await JSZip.loadAsync(archivePayload)
    const manifestFile = archive.file('manifest.xml')
    const manifestXml = manifestFile ? await manifestFile.async('string') : ''

    const preservedExtras = await readPreservedEntries(archive, result)

    const cellmlFile = archive.file(result.files?.cellml)

    // A CellML file is required for PhLynx to function properly, this should be validated before this point.
    // We will not do nothing if the CellML file is missing, but we will notify the user.
    if (!cellmlFile) {
      notify.error({
        title: 'Missing CellML File',
        message: `The CellML file ${result.files?.cellml} is missing from the OMEX archive. PhLynx will not be able to load this OMEX archive.`,
      })
      return
    }

    const cellmlContent = await cellmlFile.async('string')
    // Before the workspace loads, so its units resolve from the archive's own units files.
    const { refused } = await registerArchiveUnits(archive, result.otherCellmls, libraryStore)
    warnLeftOut('Units Files Left Out', refused)
    let nodeNameToIdMap = new Map()
    // A study without a module array is its model alone, built from the CellML below.
    const study = result.files?.study ? await readArchiveStudy(archive, result.files.study, result.files.moduleConfigs) : null
    // A study's modules go to the library in the study's namespace, also under a flow snapshot, whose nodes name them
    // and whose next CUFLynx export needs their configs.
    if (study) {
      const leftOut = await registerStudyLibrary(study, {
        loadCellml: (text, key) => loadCellMLData(text, key, { notify: false, trackEvents: false }),
        libraryStore,
        defaultParameters: defaultParametersStore,
      })
      warnLeftOut('Module Files Left Out', leftOut)
    }
    if (result.files?.flowSnapshot) {
      // Best case scenario: we have a flow snapshot, which is the most complete representation of the workspace state.
      const flowSnapshotFile = archive.file(result.files.flowSnapshot)
      if (flowSnapshotFile) {
        const flowSnapshot = JSON.parse(await flowSnapshotFile.async('string'))

        const parameters = await loadParametersFromCellMLInBackground(cellmlContent)
        const loaded = await loadFlowSnapshot(fileName, flowSnapshot, parameters.parameters, {
          notify: false,
          studyNamespace: study?.namespace,
        })
        nodeNameToIdMap = loaded?.nodeNameToIdMap

        for (const p of parameters.globalParameters) {
          libraryStore.assignGlobalConstant(p.name, p.value, p.units, p.data_reference)
        }
        // After the CellML globals, and without overwriting, so a global the CellML doesn't set keeps
        // its value from older math.
        for (const [name, { value, units, data_reference }] of loaded?.globalValues ?? []) {
          libraryStore.assignGlobalConstant(name, value, units, data_reference)
        }
      }
    } else if (study) {
      // A CUFLynx study: its module array builds the workspace, seeded with each row's parameterisation, and the
      // study's parameters set the values.
      await loadFromInstanceArray({ instances: study.instances }, null, { preferredNamespace: study.namespace })
      if (study.parameters) {
        // The study's globals win over those the parameterisations seeded, without asking.
        for (const [name, { value, units, data_reference }] of study.parameters.globals) {
          libraryStore.assignGlobalConstant(name, value, units, data_reference, true)
        }
        const applied = await loadParametersData({ ...study.parameters, globals: new Map() }, study.parametersName, {
          notify: false,
          record: false,
        })
        study.warnings.push(...(applied.warnings ?? []))
      }
      if (study.warnings.length) notify.warning({ title: 'Study Loaded With Warnings', message: study.warnings.join(' ') })
    } else {
      // Without a flow snapshot or a study's module array, the workspace is built from the CellML file alone. An archive's module configuration
      // could place the modules better, but it is not used yet.
      const refusal = cellmlFileNameProblem(result.files.cellml)
      if (refusal) throw new Error(refusal)
      const importedCellml = await prepareCellmlImport(cellmlContent, result.files.cellml)
      const cellmlPayload = parseCellMLConnections(importedCellml, result.files.cellml)
      await loadCellMLData(importedCellml, result.files.cellml, { notify: false })
      const parameters = await loadParametersFromCellMLInBackground(importedCellml)
      if (!(await loadFromCellML(cellmlPayload, result.files.cellml, parameters))) {
        throw new Error(`${result.files.cellml} has no modules to place.`)
      }
    }

    if (result.files?.simulationJson) {
      const simJsonFile = archive.file(result.files.simulationJson)
      if (simJsonFile) {
        const simData = await extractSimDataFromSimulationJson(await simJsonFile.async('string'), {
          notify: false,
          nodeNameToIdMap,
        })

        if (simData?.plotConfig) {
          simulationSettingsStore.setPlotConfig(simData.plotConfig)
        }

        if (simData?.parameterScanConfig) {
          // Map parameter scan config nodeId and key to use the nodeId from the instance of the node in the workspace.
          const currentParameterScanConfig = simulationSettingsStore.parameterScanConfig
          simulationSettingsStore.setParameterScanConfig({
            ...currentParameterScanConfig,
            ...simData.parameterScanConfig,
          })
        }
      }
    }

    if (result.files?.sedml) {
      const sedmlFile = archive.file(result.files.sedml)
      if (sedmlFile) {
        const simulationSettings = await extractSimDataFromSedml(await sedmlFile.async('string'))
        const currentSimulationSettings = simulationSettingsStore.simulationSettings
        simulationSettingsStore.setSimulationSettings({
          ...currentSimulationSettings,
          ...simulationSettings,
        })
      }
    }

    // The module side-cars go back to the library; a saved workspace's nodes came back with their ports.
    restoreOmexAnnotations(result.annotations, { libraryStore })
    if (!result.files?.flowSnapshot) {
      const restoredPorts = await buildRestoredPorts(nodes.value, result.annotations?.sidecars, libraryStore)
      restoredPorts.forEach((ports, nodeId) => updateNodeData(nodeId, { ports }))
    }

    // Connections between placed nodes with annotated ports couple through them, as on workspace load.
    await prepareDriving()
    const driven = drivenSummary(driveEdgesNow())

    // Rebuild the edge index so the EdgeConnectionDialog subgraph is correct.
    rebuildNodeEdgeIndex()
    recomputeMissingCouplings()

    await nextTick()
    await fitView(fitViewParams.value)

    const paramsForIdExtra = findParamsForIdExtra(preservedExtras)
    if (paramsForIdExtra) {
      const { location, payload } = paramsForIdExtra.entry
      const title = location.split('/').at(-1)
      try {
        const parsed = parseParamsForId(payload, location)
        const isSlidable = slidableTest(nodes.value, edges.value, libraryStore)
        const resolved = resolveParamsForIdRows(parsed.rows, nodes.value, libraryStore.getGlobalConstant, isSlidable)
        const { selections } = resolved
        if (selections.length) {
          let scanConfig = simulationSettingsStore.parameterScanConfig
          for (const selection of selections) scanConfig = putSlider(scanConfig, selection)
          simulationSettingsStore.setParameterScanConfig(scanConfig)
        }
        const warnings = [...parsed.warnings, ...resolved.warnings]
        if (warnings.length) {
          notify.warning({ title, message: `${selections.length} slider(s) imported. ${warnings.join(' ')}` })
        }
      } catch (error) {
        notify.warning({ title, message: error.message })
      }
    }

    omexStore.setHash(cyrb53(snapshotFlowState()))
    omexStore.setArchive({
      archiveName: fileName,
      archiveType: result.fileType,
      cellmlFileName: result.files?.cellml || DEFAULT_CELLML_FILE_NAME,
      manifestXml,
      extras: preservedExtras,
    })
    return driven
  }

  return { processImportedOmexArchive }
}
