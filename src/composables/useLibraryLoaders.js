/**
 * Loading library files into the workspace: CellML (its math and units), parameters, module configurations, and a
 * flow snapshot, which replaces the diagram.
 */

import { withAnnotationData } from '../services/annotations/nodeData'
import { buildInstance } from '../services/import/buildWorkflow'
import { processCellMLDataInBackground } from '../services/libcellml/cellmlImport'
import { getSnapshotMathSource } from '../services/flowSnapshotMath'
import { separateNodeParameters } from '../services/workspaceMigrator'
import { NUM_GHOST_HANDLES_LEFT_RIGHT, NUM_GHOST_HANDLES_TOP_BOT } from '../utils/constants'
import { buildGhostHandles, normaliseHandleSlots } from '../utils/handles'
import { notify } from '../utils/notify'
import { buildParametersReport } from '../utils/parameters/apply'
import { applyParameterValues, applyParametersToNodes, skippedParametersMessage } from '../utils/parameters/applyValues'
import { stripExtension } from '../utils/save'
import { plural } from '../utils/text'

/**
 * The library loaders.
 *
 * @param {Object} options
 * @param {Object} options.stores - `libraryStore`, `historyStore`, `sessionMetadataStore` and
 *   `defaultParametersStore`.
 * @param {Object} options.diagram - The workspace diagram: `nodes` (a ref), `addNodes`, `addEdges`, and
 *   `clearWorkspace`.
 * @param {Object} options.parameters - From useParametersImport: `retryCsvAsModule`, `importParameterFile` and
 *   `applyLinkedSets`.
 * @param {Function} options.trackEvent - From useGA4.
 * @returns {{loadCellMLData: Function, loadParametersData: Function, notifyParametersReport: Function,
 *   loadParameterRows: Function, loadConfigData: Function, loadFlowSnapshot: Function}}
 */
export function useLibraryLoaders({ stores, diagram, parameters, trackEvent }) {
  const { libraryStore, historyStore, sessionMetadataStore, defaultParametersStore } = stores
  const { nodes, addNodes, addEdges, clearWorkspace } = diagram
  const { retryCsvAsModule, importParameterFile, applyLinkedSets } = parameters

  const loadCellMLData = async (
    content,
    filename,
    { notify: shouldNotify = true, trackEvents = true, replaceUnits = true } = {},
  ) => {
    const result = await processCellMLDataInBackground(content)

    if (result.type === 'success') {
      const componentCount = result.components?.length ?? 0
      const unitsCount = result.units.count

      // Register math with the store
      if (componentCount > 0) {
        libraryStore.addMathFile(filename, result.components)
      }

      // Register units with the store
      if (unitsCount > 0) {
        libraryStore.addUnitsFile(
          {
            componentFile: filename,
            model: result.units.model,
          },
          { replace: replaceUnits },
        )
      }

      if (trackEvents) {
        trackEvent('cellml_load_action', {
          category: 'CellML',
          action: 'load_cellml_file',
          label: `Modules: ${componentCount}, Units: ${unitsCount}`,
          file_type: 'cellml',
        })
      }

      if (shouldNotify) {
        if (componentCount > 0 && unitsCount > 0) {
          notify.success({
            title: 'CellML File Loaded',
            message: `Loaded ${plural(componentCount, 'component')} and ${plural(unitsCount, 'unit')} from ${filename}.`,
          })
        } else if (componentCount > 0) {
          notify.success({
            title: 'CellML Components Loaded',
            message: `Loaded ${plural(componentCount, 'component')} from ${filename}.`,
          })
        } else if (unitsCount > 0) {
          notify.success({
            title: 'CellML Units Loaded',
            message: `Loaded ${plural(unitsCount, 'unit')} from ${filename}.`,
          })
        } else {
          notify.info({
            title: 'CellML File Loaded',
            message: `${filename} contained no components or unit definitions.`,
          })
        }
      }

      return { ok: true, componentCount: componentCount, unitsCount: unitsCount }
    } else {
      if (trackEvents) {
        trackEvent('cellml_load_action', {
          category: 'CellML',
          action: 'load_cellml_file',
          label: `Error: encountered ${result.issues.length} error(s)`,
          file_type: 'cellml',
        })
      }
      if (shouldNotify) {
        notify.error({
          title: 'CellML Load Error',
          message: `${plural(result.issues.length, 'issue')} found in ${filename}.`,
        })
      }
      console.error('CellML import issues:', result.issues)
      return { ok: false, componentCount: 0, unitsCount: 0 }
    }
  }

  /**
   * Loads a parsed parameters file: a parameterisation into the default sets, a model file by instance, and a
   * `<variable>_<instance>` CSV (or its rows) onto the nodes it names.
   *
   * @returns {Promise<{fileName: string, ok: boolean, count: number}>} With the stored sets and warnings for the report.
   */
  const loadParametersData = async (content, filename, options = {}) => {
    const file = retryCsvAsModule(content)
    if (file.rows) return { fileName: filename, ...(await loadParameterRows(file.rows, filename, options)) }

    const { notify: shouldNotify = true, record = true, namespace } = options
    let result
    try {
      result = await importParameterFile(file, filename, { record, namespace })
    } catch (error) {
      result = { fileName: filename, ok: false, count: 0, error: error.message }
    }
    if (shouldNotify) await notifyParametersReport([result])
    return result
  }

  /**
   * Shows one report for loaded parameter files, with the sets linked as configs arrived, once those are offered to the
   * instances named after them.
   *
   * @param {Array<Object>} results - From loadParametersData.
   */
  async function notifyParametersReport(results) {
    const links = defaultParametersStore.takeRecentLinks()
    const applied = links.length ? await applyLinkedSets(links) : null
    const report = buildParametersReport(results, links, applied)
    if (report) notify(report)
  }

  const loadParameterRows = async (content, filename, { notify: shouldNotify = true, trackEvents = true } = {}) => {
    try {
      const variableCatalogue = new Set(nodes.value.flatMap((node) => node.data.variables.map((v) => v.name.trim())))

      // A loaded value never changes a row's type; a computed row's value isn't applied.
      const { variablesById, updated: totalLocal, skipped } = applyParametersToNodes(nodes.value, Array.from(content))
      for (const node of nodes.value) {
        if (variablesById.has(node.id)) node.data.variables = variablesById.get(node.id)
      }

      const globalConstants = Array.from(content)
        .filter((entry) => variableCatalogue.has(entry.variable_name.trimEnd()))
        .map((entry) => ({
          ...entry,
          name: entry.variable_name.trimEnd(),
        }))

      globalConstants.forEach((p) => {
        libraryStore.assignGlobalConstant(p.name, p.value, p.units, p.data_reference)
      })

      const totalGlobal = globalConstants.length

      const totalUpdated = totalLocal + totalGlobal

      // Told even when a batch load quiets its other messages, as these values are dropped.
      if (skipped.length) {
        notify.warning({ title: 'Some Parameters Not Applied', message: skippedParametersMessage(skipped) })
      }

      if (shouldNotify && totalUpdated > 0) {
        if (trackEvents) {
          trackEvent('parameters_load_action', {
            category: 'Parameters',
            action: 'load_parameters',
            label: `Parameters: ${totalUpdated}`,
            file_type: 'csv',
          })
        }
        notify.success({
          title: 'Parameters Loaded',
          message: `Loaded ${totalUpdated} parameters from ${filename}.`,
        })
      } else if (shouldNotify && totalUpdated === 0) {
        notify.info({
          title: 'Parameters Not Loaded',
          message: `No new parameters were added from ${filename}.`,
        })
      }
      return { ok: totalUpdated > 0, count: totalUpdated }
    } catch (err) {
      if (shouldNotify) {
        if (trackEvents) {
          trackEvent('parameters_load_action', {
            category: 'Parameters',
            action: 'load_parameters',
            label: `Error: ${err.message}`,
            file_type: 'csv',
          })
        }
        notify.error({
          title: 'Loading Parameters Error',
          message: `Failed to load parameters from ${filename}.`,
        })
      }
      return { ok: false, count: 0 }
    }
  }

  const loadConfigData = async (
    content,
    filename,
    { notify: shouldNotify = true, replace = false, namespace } = {},
  ) => {
    try {
      const added = libraryStore.addConfigFile(filename, content, {
        replace,
        ...(namespace !== undefined && { namespace }),
      })
      if (shouldNotify && added > 0) {
        notify.success({
          title: 'Configurations Loaded',
          message: `Loaded ${added} configurations from ${filename}.`,
        })
      } else if (shouldNotify && added === 0) {
        notify.info({
          title: 'Configurations Not Loaded',
          message: `No new configurations were added from ${filename}.`,
        })
      }
      return { ok: added > 0, count: added }
    } catch {
      if (shouldNotify) {
        notify.error({
          title: 'Loading Configuration Error',
          message: `Failed to load configurations from ${filename}.`,
        })
      }
      return { ok: false, count: 0 }
    }
  }

  async function loadFlowSnapshot(fileName, flowSnapshot, parameterData = {}, { notify: shouldNotify = true } = {}) {
    if (!flowSnapshot || !flowSnapshot.nodeData || !flowSnapshot.edges) {
      notify.error({
        title: 'Invalid Flow Snapshot',
        message: 'The provided flow snapshot is missing required nodes or edges data.',
      })
      return
    }

    const snapshotMathLibrary =
      flowSnapshot.mathLibrary && typeof flowSnapshot.mathLibrary === 'object' ? flowSnapshot.mathLibrary : {}

    let nodeNameToIdMap = new Map()
    const globalValues = new Map()
    const skippedParameters = []
    // Convert nodeData to nodes format expected by the workspace.
    const snapshotNodes = flowSnapshot.nodeData.map((snapshotNode) => {
      let node = snapshotNode
      // Update variables with parameter data if available.
      if (parameterData[node.data.name]) {
        const paramVars = parameterData[node.data.name]
        const result = applyParameterValues(node.data.variables, (name) =>
          paramVars.find((p) => p.name.trimEnd() === name),
        )
        node.data.variables = result.variables
        skippedParameters.push(...result.skipped.map((name) => ({ nodeName: node.data.name, name })))
      }
      // Resolve math from the snapshot math library. Older snapshots keep values in the math, which
      // move into the node's rows here.
      let nodeMathFromSnapshot =
        node.data?.mathHash in snapshotMathLibrary ? snapshotMathLibrary[node.data.mathHash] : undefined
      if (nodeMathFromSnapshot) {
        const separated = separateNodeParameters([node], [[node.data.mathRef, nodeMathFromSnapshot]])
        node = separated.nodes[0]
        nodeMathFromSnapshot = separated.mathEntries[0][1]
        for (const [name, entry] of separated.globalValues) if (!globalValues.has(name)) globalValues.set(name, entry)
      }

      // Check node math is the same as the math in the library store
      const nodeMath = libraryStore.availableMath.get(node.data.mathRef)
      if (nodeMath) {
        if (nodeMathFromSnapshot && nodeMath !== nodeMathFromSnapshot) {
          notify.warning({
            title: 'Math Mismatch',
            message: `The math for node "${node.data.name}" does not match the math in the library store. The library version will be used.`,
          })
        }
        // Remove imported math payloads from runtime node data once the store value is authoritative.
        delete node.data.mathHash
      } else {
        // Put math from the snapshot into the library store.
        if (nodeMathFromSnapshot) {
          libraryStore.setMathSource(node.data.mathRef, getSnapshotMathSource(flowSnapshot, node.data.mathHash))
          libraryStore.addMath(node.data.mathRef, nodeMathFromSnapshot)
        }
        delete node.data.mathHash
      }
      return node
    })

    // Clear the current workspace before loading the new snapshot without creating
    // an extra history step for the reset itself; the imported graph is then added
    // as one batched history action.
    await clearWorkspace({ recordHistory: false })

    historyStore.startBatch()
    try {
      const newNodes = snapshotNodes.map((node) => {
        nodeNameToIdMap.set(node.data.name, node.id)
        const allHandles = normaliseHandleSlots([
          ...node.data.handles,
          ...buildGhostHandles(NUM_GHOST_HANDLES_TOP_BOT, NUM_GHOST_HANDLES_LEFT_RIGHT, node.data.handles),
        ])

        const instance = buildInstance(node.id, node.data.name, node.type, node.data, allHandles, node.position)
        // Its placement and reservoir state, which buildInstance doesn't know about.
        withAnnotationData(instance.data, node.data)
        return instance
      })

      addNodes(newNodes)
      addEdges(flowSnapshot.edges)
      const currentLastSaveName = sessionMetadataStore.lastSaveName
      sessionMetadataStore.setLastSaveName(stripExtension(fileName))
      historyStore.addCommand({
        type: 'update-name',
        undo: () => {
          sessionMetadataStore.setLastSaveName(currentLastSaveName)
        },
        redo: () => {
          sessionMetadataStore.setLastSaveName(stripExtension(fileName))
        },
      })
    } finally {
      historyStore.endBatch()
    }

    if (shouldNotify) {
      notify.success({
        title: 'Flow Snapshot Loaded',
        message: 'The flow snapshot has been successfully loaded into the workspace.',
      })
    }
    if (skippedParameters.length) {
      notify.warning({ title: 'Some Parameters Not Applied', message: skippedParametersMessage(skippedParameters) })
    }

    // globalValues: global constant values taken out of older math, for the caller to seed.
    return { nodeNameToIdMap, globalValues }
  }

  return {
    loadCellMLData,
    loadParametersData,
    notifyParametersReport,
    loadParameterRows,
    loadConfigData,
    loadFlowSnapshot,
  }
}
