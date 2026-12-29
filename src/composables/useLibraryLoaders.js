/**
 * Loading library files into the workspace: CellML (its math and units), parameters, module configurations, and a
 * flow snapshot, which replaces the diagram.
 */

import { buildInstance } from '../services/import/buildWorkflow'
import { processCellMLDataInBackground } from '../services/libcellml/cellmlImport'
import { isOwnConfigRef } from '../services/configOwnership'
import { getSnapshotMathSource } from '../services/flowSnapshotMath'
import { moduleOfInstance } from '../services/instanceModule'
import { separateNodeParameters } from '../services/workspaceMigrator'
import { useBioPiecesStore } from '../stores/bioPiecesStore'
import { useNodeThemeStore } from '../stores/nodeThemeStore'
import { useSkinLibraryStore } from '../stores/skinLibraryStore'
import { parseModuleRef } from '../utils/config'
import { NUM_GHOST_HANDLES_LEFT_RIGHT, NUM_GHOST_HANDLES_TOP_BOT } from '../utils/constants'
import { buildGhostHandles, normaliseHandleSlots } from '../utils/handles'
import { moduleRefOf, namespaceLabel, namespaceOfFileKey } from '../utils/namespaces'
import { notify } from '../utils/notify'
import { buildParametersReport } from '../utils/parameters/apply'
import {
  applyParameterValues,
  applyParametersToNodes,
  loadGlobalParameters,
  skippedParametersMessage,
} from '../utils/parameters/applyValues'
import { detachReactivity } from '../utils/reactivity'
import { stripExtension } from '../utils/save'
import { listWithMore, plural } from '../utils/text'

/** Most rebuilt modules a message names. */
const MAX_NAMED_MODULES = 3

/**
 * Whether a module's config has keys a rebuilt module's export lacks, such as its citations and licence.
 *
 * @param {Object} module
 * @returns {boolean}
 */
const hasConfigMetadata = ({ configExtras = {} }) => Object.keys(configExtras).some((key) => key !== 'module_format')

/**
 * Names rebuilt modules, each with the namespace its config must be imported into to replace it. A module and its
 * study's copy, which one import replaces, are named once.
 *
 * @param {Object[]} modules
 * @returns {string[]}
 */
const rebuiltNames = (modules) => [
  ...new Set(
    modules.map(({ moduleRef, mathRef }) => {
      const { moduleType, moduleSubtype } = parseModuleRef(moduleRef)
      return `${moduleType}:${moduleSubtype} in "${namespaceLabel(namespaceOfFileKey(mathRef))}"`
    }),
  ),
]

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
      const rows = Array.from(content)
      // A loaded value never changes a row's type; a computed row's value isn't applied.
      const { variablesById, updated: totalLocal, skipped } = applyParametersToNodes(nodes.value, rows)
      for (const node of nodes.value) {
        if (variablesById.has(node.id)) node.data.variables = variablesById.get(node.id)
      }

      const globals = loadGlobalParameters(nodes.value, rows, libraryStore)
      skipped.push(...globals.skipped)

      const totalUpdated = totalLocal + globals.updated

      // Told even when a batch load quiets its other messages, as these values are dropped.
      if (skipped.length) {
        const report = skipped.some((row) => row.unitMismatch) ? notify.error : notify.warning
        report({ title: 'Some Parameters Not Applied', message: skippedParametersMessage(skipped) })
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
      // Those on instances, as "Modules Rebuilt" names: not a study's own copy in its namespace.
      const usedRefs = new Set(nodes.value.map((node) => node.data?.moduleRef))
      const stillRebuilt = rebuiltNames(
        libraryStore
          .rebuiltInOtherNamespaces(content, namespace ?? namespaceOfFileKey(filename))
          .filter(({ moduleRef }) => usedRefs.has(moduleRef)),
      )
      // Told even when a batch load quiets its other messages, as only another import replaces them.
      if (stillRebuilt.length) {
        notify.warning({
          title: 'Rebuilt Modules Not Replaced',
          message: `${filename} has the config of ${plural(stillRebuilt.length, 'rebuilt module')} in another namespace: ${listWithMore(stillRebuilt, MAX_NAMED_MODULES)}. Import the file again into the namespace named here to replace ${stillRebuilt.length > 1 ? 'them' : 'it'}.`,
        })
      }
      if (shouldNotify && added > 0) {
        notify.success({
          title: 'Configurations Loaded',
          message: `Loaded ${added} configurations from ${filename}.`,
        })
      } else if (shouldNotify && !stillRebuilt.length) {
        notify.info({
          title: 'Configurations Not Loaded',
          message: `No new configurations were added from ${filename}.`,
        })
      }
      return { ok: added > 0, count: added }
    } catch (err) {
      if (shouldNotify) {
        notify.error({
          title: 'Loading Configuration Error',
          message: `Failed to load configurations from ${filename}: ${err.message}`,
        })
      }
      return { ok: false, count: 0 }
    }
  }

  /**
   * Draws a loaded snapshot as it was saved: its physiology pieces, skins and node colour theme, each where the
   * snapshot carries it (see buildViewState). After the workspace is cleared, which resets them.
   *
   * @param {Object} flowSnapshot
   * @returns {string[]} Why the snapshot's pieces were dropped; empty when they were kept, or there were none.
   */
  function loadViewState(flowSnapshot) {
    if (flowSnapshot.bioSkins) useSkinLibraryStore().loadState(flowSnapshot.bioSkins)
    if (flowSnapshot.nodeTheme) useNodeThemeStore().loadState(flowSnapshot.nodeTheme)
    return flowSnapshot.bioPieces ? useBioPiecesStore().loadState(flowSnapshot.bioPieces) : []
  }

  /**
   * Adds the module an instance is on when the library lacks it, on the instance's math: from its study's library, which
   * holds it in the study's namespace, else built from the instance. A study's also replaces one built earlier. One the
   * snapshot lists as rebuilt is marked so again, and so is the study's copy, unless the study's config has the
   * metadata a rebuilt one lacks.
   *
   * @param {Object} node - The snapshot node.
   * @param {string} [studyNamespace]
   * @param {string[]} [rebuiltRefs] - The modules rebuilt before the snapshot was saved.
   * @returns {string|undefined} The module's ref, if it was built, now or before.
   */
  function restoreModule({ id, data }, studyNamespace, rebuiltRefs = []) {
    const { moduleRef, mathRef } = data
    const stored = libraryStore.availableModules.get(moduleRef)
    if (!moduleRef || !libraryStore.availableMath.has(mathRef)) return undefined
    const { moduleType, moduleSubtype } = parseModuleRef(moduleRef)
    const studyModule =
      studyNamespace && libraryStore.availableModules.get(moduleRefOf(moduleType, moduleSubtype, studyNamespace))
    const isRebuiltBefore = studyModule && rebuiltRefs.includes(moduleRef) && !hasConfigMetadata(studyModule)
    if (stored && !stored.isRebuilt && !(isRebuiltBefore && stored === studyModule)) return undefined
    if (isRebuiltBefore) {
      const isMarked = stored?.isRebuilt
      studyModule.isRebuilt = true
      if (!stored) libraryStore.addModule({ ...detachReactivity(studyModule), moduleRef, mathRef })
      return isMarked ? undefined : moduleRef
    }
    if (studyModule) libraryStore.replaceModule({ ...detachReactivity(studyModule), moduleRef, mathRef })
    else if (!stored) libraryStore.addModule(moduleOfInstance(id, data))
    return studyModule || stored ? undefined : moduleRef
  }

  /**
   * Replaces the workspace with a flow snapshot. The library's math is used over the snapshot's where they differ,
   * except in the namespace of the study the snapshot came with, whose math the workspace may have edited.
   *
   * @param {string} fileName
   * @param {Object} flowSnapshot
   * @param {Object<string, Object[]>} [parameterData] - Parameter rows by instance name.
   * @param {Object} [options]
   * @param {boolean} [options.notify=true] - Whether to say it loaded.
   * @param {string} [options.studyNamespace] - The namespace of the study in the snapshot's archive.
   * @returns {Promise<{nodeNameToIdMap: Map<string, string>, globalValues: Map}|undefined>} Undefined for an invalid
   *   snapshot.
   */
  async function loadFlowSnapshot(
    fileName,
    flowSnapshot,
    parameterData = {},
    { notify: shouldNotify = true, studyNamespace } = {},
  ) {
    if (!flowSnapshot || !flowSnapshot.nodeData || !flowSnapshot.edges) {
      notify.error({
        title: 'Invalid Flow Snapshot',
        message: 'The provided flow snapshot is missing required nodes or edges data.',
      })
      return
    }

    const snapshotMathLibrary =
      flowSnapshot.mathLibrary && typeof flowSnapshot.mathLibrary === 'object' ? flowSnapshot.mathLibrary : {}
    // The sidecars of the nodes' math, as the workspace had them.
    const snapshotAnnotations =
      flowSnapshot.annotations && typeof flowSnapshot.annotations === 'object' ? flowSnapshot.annotations : {}
    for (const [mathRef, text] of Object.entries(snapshotAnnotations)) libraryStore.setModuleAnnotations(mathRef, text)

    let nodeNameToIdMap = new Map()
    const globalValues = new Map()
    const skippedParameters = []
    const rebuiltModules = []
    // An instance's own config, warned about when first rebuilt: there may be no original to import.
    const isOwnRebuiltBefore = (moduleRef) =>
      flowSnapshot.rebuiltModules?.includes(moduleRef) &&
      flowSnapshot.nodeData.some(({ data }) => isOwnConfigRef(moduleRef, data.name))
    const piecesDropped = []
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
      const isStudyMath = !!studyNamespace && namespaceOfFileKey(node.data.mathRef) === studyNamespace
      const isEdited = isStudyMath && !!nodeMathFromSnapshot && nodeMath !== nodeMathFromSnapshot
      if (nodeMath && !isEdited) {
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
      const rebuilt = restoreModule(node, studyNamespace, flowSnapshot.rebuiltModules)
      if (rebuilt && !isOwnRebuiltBefore(rebuilt)) rebuiltModules.push(rebuilt)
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
        // What buildInstance doesn't know about, such as its placement, colour category and size.
        instance.data = { ...node.data, ...instance.data }
        if (node.style) instance.style = node.style
        return instance
      })

      addNodes(newNodes)
      addEdges(flowSnapshot.edges)
      piecesDropped.push(...loadViewState(flowSnapshot))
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
    if (rebuiltModules.length) {
      const names = rebuiltNames(rebuiltModules.map((moduleRef) => libraryStore.availableModules.get(moduleRef)))
      notify.warning({
        title: 'Modules Rebuilt',
        message: `The library and this file lack the original config of ${plural(names.length, 'module')}, rebuilt from the instances: ${listWithMore(names, MAX_NAMED_MODULES)}. Citations, licence and default parameter set are missing. Import the module config into the namespace named here to restore them.`,
      })
    }
    if (piecesDropped.length) {
      notify.warning({
        title: 'Physiology pieces not loaded',
        message: `The snapshot's physiology pieces are not valid, so none were loaded. ${piecesDropped[0]}`,
      })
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
