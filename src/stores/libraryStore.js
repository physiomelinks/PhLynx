import { defineStore } from 'pinia'
import { parseLayout } from 'cellml-text-editor'
import { ref, computed, markRaw, shallowReactive, watch } from 'vue'
import { normaliseConfig, buildModule, parseModuleRef, uniqueModuleRef } from '../utils/config'
import {
  baseNameOf,
  mathRefOf,
  moduleRefOf,
  resolveComponentFile,
  namespaceOfFileKey,
  namespaceOfModuleRef,
  splitMathRef,
} from '../utils/namespaces'
import { areModelsEquivalentInBackground } from '../services/libcellml/modelQueries'
import { PROTECTED_MATH_REFS, GHOST_MATH_REF, NEW_MODULE_REF } from '../utils/constants'
import { cyrb53 } from '../utils/misc'
import { analyzeMathXml } from '../services/math/analyzeMath'
import { analyzeBatchInBackground, analyzeInBackground } from '../services/math/mathWorkerClient'
import { NO_FINDINGS } from '../services/math/checkMath'
import { checkMathInBackground } from '../services/math/mathCheckClient'
import { separateParameters } from '../services/math/separateParameters'
import { detachReactivity } from '../utils/reactivity'
import { notify } from '../utils/notify'
import { fillBlankValues } from '../services/math/reconcileRows'
import { DEFAULT_MODULE_FORMAT, checkMathSource } from '../services/moduleFormats'
import { createAnnotations } from './library/annotations'
import { createGlobalConstants } from './library/globalConstants'
import { createUnits } from './library/units'

function mergeIntoStore(newModules, target) {
  const moduleMap = new Map(target.map((mod) => [mod.componentFile, mod]))

  if (newModules) {
    for (const newModule of newModules) {
      if (newModule && newModule.componentFile) {
        // Safety check
        moduleMap.set(newModule.componentFile, newModule)
      }
    }
  }

  target.length = 0
  target.push(...moduleMap.values())
}

/**
 * Labels a grouping for the library: its stem, spaced, and the format of a grouping not of CellML, e.g.
 * `User Modules (CellDL)` for `User_Modules.celldl`.
 *
 * @param {string} fileName - A grouping.
 * @returns {string}
 */
function formatDisplayLabel(fileName) {
  if (!fileName) return ''
  const label = fileName.replace(/\.(cellml|celldl)$/i, '').replace(/_/g, ' ')
  return /\.celldl$/i.test(fileName) ? `${label} (CellDL)` : label
}

function mergeIn(sourceMap, targetMap) {
  for (const [key, value] of sourceMap) {
    targetMap.set(key, value)
  }
}

// 'library' is the store's ID
export const useLibraryStore = defineStore('library', () => {
  // --- STATE ---
  const availableCollections = ref(new Map())
  const availableModules = ref(new Map())
  const availableMath = ref(new Map())
  const mathHashIndex = ref(new Map())
  const mathRefHash = ref(new Map())
  const {
    availableUnits,
    addUnitsFile,
    removeUnitsFile,
    addGeneratedUnits,
    availableUnitNames,
    unitDefinitions,
    unitExpansions,
    builtInUnitExpansions,
    generatedBaseUnits,
  } = createUnits()
  const {
    globalConstants,
    globalVariables,
    resetGlobalConstants,
    assignGlobalConstant,
    getGlobalConstant,
    removeGlobalConstant,
    cleanupUnusedGlobalConstants,
  } = createGlobalConstants()

  // mathRef -> Map of the values that came with that math when it was added. They only seed new
  // instances: an existing instance's rows never read them, so math and parameters stay separate.
  const mathDefaults = ref(new Map()) // TODO - somehow separate this from the library store, since values are separate from the math.
  
  // mathRef -> TextLayout: the comments, blank lines and typed statements the math XML can't hold.
  const mathLayouts = ref(new Map())

  // mathRef -> MathSource: the document a math's CellML is generated from. A math with none is CellML.
  const mathSources = ref(new Map())

  // mathRef -> { names: string[], kind: boolean }: the annotation suggestions the user cleared, not made again.
  const declinedSuggestions = ref(new Map())

  // mathRef -> MathAnalysis. Non-reactive, since analyses are large and only read imperatively.
  const availableMathAnalysis = markRaw(new Map())
  // mathRef -> what checkModel finds in it; checked when asked for, and dropped when the math or units change.
  const mathChecks = shallowReactive(new Map())

  const {
    moduleAnnotations,
    getModuleAnnotations,
    setModuleAnnotations,
    getParsedModuleAnnotations,
    ensureModuleAnnotations,
    resetAnnotations,
  } = createAnnotations(availableMath)

  // The maps keyed by mathRef that hold nothing other state depends on, so removeMath simply deletes a math's entry
  // from each and resetState empties them. The stored math, its hashes and analysis go only with stored math, and the
  // sidecar caches through setModuleAnnotations, so those are handled where they are. A function, as
  // pendingAnalysis is made further down.
  const plainMathMaps = () => [
    mathDefaults.value,
    mathLayouts.value,
    mathSources.value,
    declinedSuggestions.value,
    pendingAnalysis,
    mathChecks,
  ]

  // --- ACTIONS ---
  function resetState() {
    resetGlobalConstants()
    availableMath.value.clear()
    mathHashIndex.value.clear()
    mathRefHash.value.clear()
    availableCollections.value.clear()
    availableModules.value.clear()
    availableUnits.value = []
    plainMathMaps().forEach((map) => map.clear())
    availableMathAnalysis.clear()
    resetAnnotations()
    // A check still running for the old library is dropped when it lands, so the same math loaded again is checked anew.
    pendingMathChecks.clear()
  }

  function createMathHash(math) {
    const value = typeof math === 'string' ? math : JSON.stringify(math ?? '')
    return `math_${cyrb53(value).toString(36)}`
  }

  function removeMathHashEntry(mathRef, hash) {
    if (!hash || !mathHashIndex.value.has(hash)) return

    const refs = mathHashIndex.value.get(hash)
    refs.delete(mathRef)
    if (refs.size === 0) {
      mathHashIndex.value.delete(hash)
    }
  }

  function addMathHashEntry(mathRef, math) {
    if (typeof math !== 'string') return

    const previousHash = mathRefHash.value.get(mathRef)
    if (previousHash) {
      removeMathHashEntry(mathRef, previousHash)
    }

    const hash = createMathHash(math)
    if (!mathHashIndex.value.has(hash)) {
      mathHashIndex.value.set(hash, new Set())
    }
    mathHashIndex.value.get(hash).add(mathRef)
    mathRefHash.value.set(mathRef, hash)
  }

  function getMathRefsByHash(hash) {
    const refs = mathHashIndex.value.get(hash)
    return refs ? Array.from(refs) : []
  }

  function findMathRefByMath(math) {
    if (typeof math !== 'string') return null

    const hash = createMathHash(math)
    const candidateRefs = getMathRefsByHash(hash)
    return candidateRefs.find((mathRef) => availableMath.value.get(mathRef) === math) ?? null
  }

  function getMathHashByRef(mathRef) {
    return mathRefHash.value.get(mathRef) ?? null
  }

  // --- SETTERS ---

  /**
   * Adds the modules of a config file, in a namespace: qualified by it, on the math of that namespace. An entry
   * circulatory_autogen would refuse is left out, and one warning names each refused entry and why.
   *
   * @param {string} filename - The config file's key.
   * @param {Object[]} configs
   * @param {Object} [options]
   * @param {string|null} [options.namespace] - The namespace to load into; by default the file key's.
   * @param {boolean} [options.replace] - Replace modules already under the same refs, as when the user
   *   chose to overwrite a namespace's clashes; otherwise the loaded ones stay.
   * @param {boolean} [options.replaceRebuilt] - Also replace the rebuilt modules an entry is the real config of under
   *   a ref in another namespace. Not for a study's own configs, which may be rebuilt ones themselves.
   * @returns {number} How many entries were added or replaced a module.
   */
  function addConfigFile(
    filename,
    configs,
    { namespace = namespaceOfFileKey(filename), replace = false, replaceRebuilt = true } = {},
  ) {
    let totalAdded = 0

    if (!configs || !Array.isArray(configs)) {
      return totalAdded
    }

    const refused = []
    configs.forEach((config) => {
      if (!config.component_file || typeof config.component_file !== 'string') {
        return
      }

      let module
      try {
        module = configModule(config, namespace)
      } catch (err) {
        refused.push(err.message)
        return
      }
      fillModuleValues(module)
      const rebuiltRefs = replaceRebuilt ? rebuiltElsewhere(module) : []
      rebuiltRefs.forEach((moduleRef) => replaceModule({ ...detachReactivity(module), moduleRef }))
      const stored = availableModules.value.get(module.moduleRef)
      let isAdded = true
      if (stored && (replace || stored.isRebuilt)) replaceModule(module)
      else isAdded = addModule(module)
      if (isAdded || rebuiltRefs.length) totalAdded++
    })
    if (refused.length) {
      notify.warning({
        title: 'Module Configs Not Loaded',
        message: `${refused.length} of ${filename}'s entries weren't loaded. ${refused.join(' ')}`,
      })
    }
    return totalAdded
  }

  /**
   * The rebuilt modules a module is the original of under another ref: of its type and subtype, on its math. A module
   * without a namespace can be on math that only a study's namespace holds, where its config is then loaded.
   *
   * @param {Object} module
   * @returns {string[]} Their refs.
   */
  function rebuiltElsewhere({ moduleRef, mathRef }) {
    const { moduleType, moduleSubtype } = parseModuleRef(moduleRef)
    return [...availableModules.value.values()]
      .filter((other) => other.isRebuilt && other.mathRef === mathRef && other.moduleRef !== moduleRef)
      .map((other) => other.moduleRef)
      .filter((ref) => {
        const parsed = parseModuleRef(ref)
        return parsed.moduleType === moduleType && parsed.moduleSubtype === moduleSubtype
      })
  }

  /**
   * The rebuilt modules that configs would replace if loaded into another namespace, that of the module's math.
   *
   * @param {Object[]} configs
   * @param {string|null} loadedInto - The namespace the configs were loaded into.
   * @returns {Object[]}
   */
  function rebuiltInOtherNamespaces(configs, loadedInto) {
    if (!Array.isArray(configs)) return []
    return [...availableModules.value.values()].filter(({ isRebuilt, moduleRef, mathRef }) => {
      const namespace = namespaceOfFileKey(mathRef)
      if (!isRebuilt || namespace === (loadedInto || null)) return false
      const { moduleType, moduleSubtype } = parseModuleRef(moduleRef)
      return configs.some(
        (config) =>
          config.module_type === moduleType &&
          config.module_subtype === moduleSubtype &&
          typeof config.component_file === 'string' &&
          mathRefOf(resolveComponentFile(namespace, config.component_file), config.component_type) === mathRef,
      )
    })
  }

  /** Keys of every CellML file with math or units in the library. */
  function loadedFileKeys() {
    const keys = new Set(availableUnits.value.map((file) => file.componentFile))
    for (const mathRef of availableMath.value.keys()) {
      const file = splitMathRef(mathRef)?.file
      if (file) keys.add(file)
    }
    return keys
  }

  /**
   * The module a config gives in a namespace, on the file its `component_file` names there.
   *
   * @param {Object} config
   * @param {string|null} namespace
   * @returns {Object}
   */
  function configModule(config, namespace) {
    const componentFile = resolveComponentFile(namespace || null, config.component_file)
    return normaliseConfig({ ...config, component_file: componentFile }, { namespace: namespace || null })
  }

  /**
   * Every namespace with files or modules in the library; none is not one.
   *
   * @returns {Set<string>}
   */
  function loadedNamespaces() {
    const namespaces = new Set()
    for (const key of loadedFileKeys()) {
      const namespace = namespaceOfFileKey(key)
      if (namespace) namespaces.add(namespace)
    }
    for (const moduleRef of availableModules.value.keys()) {
      const namespace = namespaceOfModuleRef(moduleRef)
      if (namespace) namespaces.add(namespace)
    }
    return namespaces
  }

  /**
   * The namespaces ('' for none) holding any of the named files: where a config naming them, or a
   * file of parameters for their modules, fits.
   *
   * @param {Iterable<string>} fileNames - Bare file names, such as a config's `component_file`s.
   * @returns {Set<string>}
   */
  function namespacesWithFiles(fileNames) {
    const names = new Set([...fileNames].filter(Boolean).map(baseNameOf))
    const namespaces = new Set()
    for (const key of loadedFileKeys()) {
      if (names.has(baseNameOf(key))) namespaces.add(namespaceOfFileKey(key) ?? '')
    }
    return namespaces
  }

  /**
   * Finds what incoming files would change in the library: math, units or configs under keys the
   * library already has, with different content. Nothing is changed. Each clash carries both
   * versions, for whatever shows the user the difference.
   *
   * @param {Object} incoming
   * @param {Array<{ key: string, components: Array<{ name: string, math: string }> }>} [incoming.mathFiles]
   * @param {Array<{ key: string, model: string }>} [incoming.unitsFiles]
   * @param {Array<{ key: string, configs: Object[], namespace?: string|null }>} [incoming.configFiles] - namespace
   *   is where the configs load, by default their key's.
   * @returns {Promise<Array<{ kind: 'math'|'units'|'module', key: string, existing: any, incoming: any }>>} Models are
   *   compared in the libCellML worker.
   */
  async function findClashes({ mathFiles = [], unitsFiles = [], configFiles = [] } = {}) {
    const mathClashes = mathFiles.flatMap(({ key, components }) =>
      (components ?? []).map(async (component) => {
        const mathRef = `${key}:${component.name}`
        const stored = availableMath.value.get(mathRef)
        if (stored === undefined) return null
        const { math, values } = separateParameters(component.math)
        const sameDefaults = sameValues(getMathDefaults(mathRef), values)
        if (sameDefaults && (await areModelsEquivalentInBackground(stored, math))) return null
        return {
          kind: 'math',
          key: mathRef,
          existing: { math: stored, defaults: getMathDefaults(mathRef) },
          incoming: { math, defaults: values },
        }
      })
    )
    const unitsClashes = unitsFiles.map(async ({ key, model }) => {
      const stored = availableUnits.value.find((file) => file.componentFile === key)
      if (!stored || !model || (await areModelsEquivalentInBackground(stored.model, model))) return null
      return { kind: 'units', key, existing: stored.model, incoming: model }
    })
    const clashes = (await Promise.all([...mathClashes, ...unitsClashes])).filter(Boolean)

    for (const { key, configs, namespace = namespaceOfFileKey(key) } of configFiles) {
      for (const config of configs ?? []) {
        if (!config?.component_file) continue
        const module = configModule(config, namespace)
        const moduleRef = module.moduleRef
        const stored = availableModules.value.get(moduleRef)
        if (!stored || stored.isRebuilt) continue
        if (!sameModuleConfig(stored, module)) clashes.push({ kind: 'module', key: moduleRef, existing: stored, incoming: module })
      }
    }

    return clashes
  }

  function sameValues(a, b) {
    if (a.size !== b.size) return false
    for (const [name, value] of a) if (b.get(name) !== value) return false
    return true
  }

  /** Whether two modules made from configs say the same: the same math, ports, variables and parameterisation. */
  function sameModuleConfig(a, b) {
    const comparable = ({ mathRef, ports, variables, defaultParameterisation }) =>
      JSON.stringify(detachReactivity({ mathRef, ports, variables, defaultParameterisation: defaultParameterisation ?? null }))
    return comparable(a) === comparable(b)
  }

  /**
   * Adds a module unless its ref is taken, and lists it under its math unless the ref is another
   * math's.
   *
   * @param {Object} module
   * @returns {boolean} Whether the module was stored.
   */
  function addModule(module) {
    // Recomputed every time, since a module put back by undo may carry a stale flag.
    markStub(module)

    const existing = availableModules.value.get(module.moduleRef)
    if (!existing) {
      fillModuleValues(module)
      availableModules.value.set(module.moduleRef, module)
    }

    // SMELL - still only really using cellml file origin, but now extensible if we include other metadata
    if (!existing || existing.mathRef === module.mathRef) updateCollections(module.mathRef, module.moduleRef)
    return !existing
  }

  function ensureSet(key) {
    if (!availableCollections.value.has(key)) {
      availableCollections.value.set(key, new Set())
    }
    return availableCollections.value.get(key)
  }

  function updateCollections(tag, moduleRef) {
    ensureSet(tag).add(moduleRef)
  }

  const pendingAnalysis = new Map() // mathRef -> math added since the last background batch
  let isAnalysisFlushScheduled = false

  /**
   * Caches an analysis if its math is still the current math for `mathRef`.
   */
  function cacheAnalysisIfCurrent(mathRef, math, analysis) {
    if (analysis && availableMath.value.get(mathRef) === math) availableMathAnalysis.set(mathRef, analysis)
    return analysis
  }

  function reportAnalysisError(mathRef, err) {
    console.error(`Failed to analyze CellML math for "${mathRef}":`, err)
    return null
  }

  /** Sends the pending math to the worker as one batch and caches results that are still current. */
  function flushPendingAnalysis() {
    isAnalysisFlushScheduled = false
    if (pendingAnalysis.size === 0) return

    const items = Array.from(pendingAnalysis, ([key, xml]) => ({ key, xml }))
    pendingAnalysis.clear()

    analyzeBatchInBackground(items)
      .then((results) => results.forEach(({ key, analysis }, index) => cacheAnalysisIfCurrent(key, items[index].xml, analysis)))
      .catch((err) => console.error('Background math analysis failed', err))
  }

  /**
   * Drops a math's cached analysis and schedules a background re-analysis.
   *
   * @param {string} mathRef
   * @param {string} math - The new math XML.
   */
  function scheduleMathAnalysis(mathRef, math) {
    availableMathAnalysis.delete(mathRef)
    mathChecks.delete(mathRef)
    pendingAnalysis.set(mathRef, math)
    if (!isAnalysisFlushScheduled) {
      isAnalysisFlushScheduled = true
      queueMicrotask(flushPendingAnalysis)
    }
  }

  /**
   * Gets a math's analysis, computing and caching it now if the background pass hasn't finished.
   */
  function getMathAnalysis(mathRef) {
    const cached = availableMathAnalysis.get(mathRef)
    if (cached) return cached

    const math = availableMath.value.get(mathRef)
    if (!math) return null
    try {
      return cacheAnalysisIfCurrent(mathRef, math, analyzeMathXml(math))
    } catch (err) {
      return reportAnalysisError(mathRef, err)
    }
  }

  /**
   * Gets a math's analysis like getMathAnalysis, but analyzes a cache miss in the worker.
   */
  async function ensureMathAnalysis(mathRef) {
    const cached = availableMathAnalysis.get(mathRef)
    if (cached) return cached

    const math = availableMath.value.get(mathRef)
    if (!math) return null
    return analyzeInBackground(math)
      .then((analysis) => cacheAnalysisIfCurrent(mathRef, math, analysis))
      .catch((err) => reportAnalysisError(mathRef, err))
  }

  function addMathFile(filename, components) {
    components.forEach((component) => {
      const mathRef = `${filename}:${component.name}`
      // Only modules waiting for this math take its values: one that had it keeps a value cleared since.
      const waiting = [...(availableCollections.value.get(mathRef) ?? [])]
        .map((moduleRef) => availableModules.value.get(moduleRef))
        .filter((module) => module?.isStub)
      addMath(mathRef, component.math, true, component.layout)
      createModuleForMath(mathRef)
      waiting.forEach(fillModuleValues)
    })
  }

  /**
   * Gives a module's blank parameter values the values found in its math, so the module holds them as its own. Run
   * as modules and math come into the library: an instance takes only its module's values, and a value left blank is
   * reported missing. A saved workspace's modules already hold them (see workspaceMigrator, 1.4.0).
   *
   * @param {Object} module
   */
  function fillModuleValues(module) {
    if (module.variables) module.variables = fillBlankValues(module.variables, getMathDefaults(module.mathRef))
  }

  /**
   * Keeps math without its values, recording them as the math's defaults. Values already recorded
   * stay unless the new math gives the same variable another.
   *
   * @param {string} mathRef
   * @param {string} rawMath
   * @returns {string} The math as stored.
   */
  function storeSeparatedMath(mathRef, rawMath) {
    const { math, values } = separateParameters(rawMath)
    if (values.size) mathDefaults.value.set(mathRef, new Map([...getMathDefaults(mathRef), ...values]))
    availableMath.value.set(mathRef, math)
    return math
  }

  /**
   * Gets the values that came with a math, by variable name. Use them only to seed a new instance.
   *
   * @param {string} mathRef
   * @returns {Map<string, string>}
   */
  function getMathDefaults(mathRef) {
    return mathDefaults.value.get(mathRef) ?? new Map()
  }

  /**
   * Replaces the values that came with a math, e.g. to keep a module's defaults when its source regenerates it.
   *
   * @param {string} mathRef
   * @param {Map<string, string>} defaults
   */
  function setMathDefaults(mathRef, defaults) {
    if (defaults.size) mathDefaults.value.set(mathRef, new Map(defaults))
    else mathDefaults.value.delete(mathRef)
  }

  /**
   * Gets the text layout saved with a math.
   *
   * @param {string} mathRef
   * @returns {import('cellml-text-editor').TextLayout | null}
   */
  function getMathLayout(mathRef) {
    return mathLayouts.value.get(mathRef) ?? null
  }

  /**
   * Saves a math's text layout, or removes it when the layout is null.
   *
   * @param {string} mathRef
   * @param {import('cellml-text-editor').TextLayout | null} layout
   */
  function setMathLayout(mathRef, layout) {
    if (layout) mathLayouts.value.set(mathRef, layout)
    else mathLayouts.value.delete(mathRef)
  }

  /**
   * Gets the annotation suggestions the user cleared for a math.
   *
   * @param {string} mathRef
   * @returns {{ names: Set<string>, kind: boolean }} The variables, and whether the module kind, not to suggest.
   */
  function getDeclinedSuggestions(mathRef) {
    const declined = declinedSuggestions.value.get(mathRef)
    return { names: new Set(declined?.names ?? []), kind: !!declined?.kind }
  }

  /**
   * Adds to the annotation suggestions the user cleared for a math.
   *
   * @param {string} mathRef
   * @param {Iterable<string>} names - The variables cleared.
   * @param {boolean} [kind] - Whether the module kind was cleared too.
   */
  function declineSuggestions(mathRef, names, kind = false) {
    const declined = getDeclinedSuggestions(mathRef)
    const next = { names: [...new Set([...declined.names, ...names])].sort(), kind: declined.kind || kind }
    if (next.names.length || next.kind) declinedSuggestions.value.set(mathRef, next)
  }

  /**
   * Forgets the annotation suggestions the user cleared for a math, so they are suggested again.
   *
   * @param {string} mathRef
   */
  function forgetDeclinedSuggestions(mathRef) {
    declinedSuggestions.value.delete(mathRef)
  }

  /**
   * Gets the source a math's CellML is generated from.
   *
   * @param {string} mathRef
   * @returns {{ format: string, document: string|null, documentUri: string } | null} Null for CellML math.
   */
  function getMathSource(mathRef) {
    return mathSources.value.get(mathRef) ?? null
  }

  /**
   * Saves the source a math's CellML is generated from, or removes it when the source is null.
   *
   * @param {string} mathRef
   * @param {ReturnType<typeof getMathSource>} source
   */
  function setMathSource(mathRef, source) {
    if (source) mathSources.value.set(mathRef, source)
    else mathSources.value.delete(mathRef)
  }

  /**
   * Gets the id of the format a math is authored in (see services/moduleFormats).
   *
   * @param {string} mathRef
   * @returns {string}
   */
  function getMathFormat(mathRef) {
    return mathSources.value.get(mathRef)?.format ?? DEFAULT_MODULE_FORMAT
  }

  /**
   * Adds math, keeping its layout when given one. Without a layout, any saved layout stays: the
   * text generator rewrites only the statements whose math no longer matches it.
   *
   * @param {string} mathRef
   * @param {string} rawMath
   * @param {boolean} [isOverwrite=true]
   * @param {import('cellml-text-editor').TextLayout | null} [layout]
   */
  function addMath(mathRef, rawMath, isOverwrite = true, layout = null) {
    if (!availableMath.value.has(mathRef) || isOverwrite) {
      const math = storeSeparatedMath(mathRef, rawMath)
      if (layout) setMathLayout(mathRef, layout)
      addMathHashEntry(mathRef, math)
      updateStubStatus(mathRef)
      scheduleMathAnalysis(mathRef, math)
    }
  }

  /**
   * Removes math with its defaults, layout, source and analysis, marking its modules as stubs.
   *
   * @param {string} mathRef
   */
  function removeMath(mathRef) {
    if (PROTECTED_MATH_REFS.has(mathRef)) return

    plainMathMaps().forEach((map) => map.delete(mathRef))
    setModuleAnnotations(mathRef, null)
    if (!availableMath.value.has(mathRef)) return

    removeMathHashEntry(mathRef, mathRefHash.value.get(mathRef))
    availableMath.value.delete(mathRef)
    mathRefHash.value.delete(mathRef)
    availableMathAnalysis.delete(mathRef)
    updateStubStatus(mathRef)
  }

  /**
   * Gets a copy of everything stored for a math, for restoreMathEntry.
   *
   * @param {string} mathRef
   * @returns {{ math: string, defaults: Map<string, string>, layout: Object|null, source: Object|null,
   *   annotations: string|null } | null} Null if there is no such math.
   */
  function getMathEntry(mathRef) {
    const math = availableMath.value.get(mathRef)
    if (math === undefined) return null
    const layout = getMathLayout(mathRef)
    const source = getMathSource(mathRef)
    return {
      math,
      defaults: new Map(getMathDefaults(mathRef)),
      layout: layout && detachReactivity(layout),
      source: source && detachReactivity(source),
      annotations: getModuleAnnotations(mathRef),
    }
  }

  /**
   * Puts a math back as getMathEntry found it, replacing its defaults, layout, source and sidecar, or removes it
   * when the entry is null. An entry without an annotations field keeps the sidecar.
   *
   * @param {string} mathRef
   * @param {ReturnType<typeof getMathEntry>} entry
   */
  function restoreMathEntry(mathRef, entry) {
    if (!entry) return removeMath(mathRef)

    availableMath.value.set(mathRef, entry.math)
    if (entry.defaults.size) mathDefaults.value.set(mathRef, new Map(entry.defaults))
    else mathDefaults.value.delete(mathRef)
    setMathLayout(mathRef, entry.layout && detachReactivity(entry.layout))
    setMathSource(mathRef, entry.source && detachReactivity(entry.source))
    if ('annotations' in entry) setModuleAnnotations(mathRef, entry.annotations)
    addMathHashEntry(mathRef, entry.math)
    updateStubStatus(mathRef)
    scheduleMathAnalysis(mathRef, entry.math)
  }

  /**
   * Gets the ref createModuleForMath would give a module for math.
   *
   * @param {string} mathRef
   * @returns {string}
   */
  function defaultModuleRef(mathRef) {
    const { file: componentFile, component: componentName } = splitMathRef(mathRef) ?? {}
    const wanted = moduleRefOf(componentName, 'default', namespaceOfFileKey(componentFile))
    return uniqueModuleRef(wanted, mathRef, (ref) => availableModules.value.get(ref))
  }

  /**
   * Adds a module for math, named `<component>:default` unless a module on other math has that ref.
   *
   * @param {string} mathRef
   * @param {Object} [options]
   * @param {Array} [options.ports] - The module's ports, else none.
   * @param {Array} [options.variables] - The module's rows, else the math's variables.
   * @param {Object} [options.source] - What made the module, such as the instance it is its own config of (see
   *   configOwnership).
   * @returns {string|null} The module's ref, or null for protected math.
   */
  function createModuleForMath(mathRef, { ports, variables, source } = {}) {
    if (PROTECTED_MATH_REFS.has(mathRef)) return null

    const moduleRef = defaultModuleRef(mathRef)
    const module = variables
      ? { moduleRef, mathRef, ports: [], variables }
      : buildModule(moduleRef, mathRef, availableMath.value.get(mathRef), getMathDefaults(mathRef))
    if (ports) module.ports = ports
    if (source) module.source = source
    addModule(module)
    return moduleRef
  }

  // Move one moduleRef from one mathRef's Set to another
  function moveModule(moduleRef, fromMathRef, toMathRef) {
    if (!availableCollections.value.get(fromMathRef)?.has(moduleRef)) return

    leaveCollection(moduleRef, fromMathRef)
    ensureSet(toMathRef).add(moduleRef)
  }

  /**
   * Takes a module out of a math's collection, dropping the collection once it is empty.
   *
   * @param {string} moduleRef
   * @param {string} mathRef
   */
  function leaveCollection(moduleRef, mathRef) {
    const set = availableCollections.value.get(mathRef)
    if (!set) return
    set.delete(moduleRef)
    if (set.size === 0) availableCollections.value.delete(mathRef)
  }

  /**
   * Replaces a stored module in place, moving it to its math's collection if that changed. A rebuilt module that is
   * replaced, by its own config or an edit, is no longer marked as rebuilt (see moduleOfInstance).
   *
   * @param {Object} replacement
   */
  function replaceModule({ isRebuilt: _isRebuilt, ...module }) {
    const existing = availableModules.value.get(module.moduleRef)
    if (!existing) return addModule(module)
    if (existing.mathRef !== module.mathRef) moveModule(module.moduleRef, existing.mathRef, module.mathRef)
    markStub(module)
    availableModules.value.set(module.moduleRef, module)
  }

  /**
   * Removes a module and its place in its math's collection. Stubs, whose math is missing, go too.
   *
   * @param {string} moduleRef
   */
  function removeModule(moduleRef) {
    if (!availableModules.value.has(moduleRef)) return

    leaveCollection(moduleRef, availableModules.value.get(moduleRef).mathRef)

    availableModules.value.delete(moduleRef)
  }

  /**
   * Flags a module as a stub while its math is missing. The ghost module's math is never stored, so it is never one.
   *
   * @param {Object} module
   * @param {string} [mathRef=module.mathRef] - The math it is listed under.
   */
  function markStub(module, mathRef = module.mathRef) {
    if (!availableMath.value.has(mathRef) && mathRef !== GHOST_MATH_REF) module.isStub = true
    else delete module.isStub
  }

  function updateStubStatus(mathRef) {
    if (!availableCollections.value.has(mathRef)) return

    availableCollections.value.get(mathRef)?.forEach((moduleRef) => {
      const module = availableModules.value.get(moduleRef)
      if (module) markStub(module, mathRef)
    })
  }

  function loadState(state) {
    resetState()

    if (state.availableCollections) {
      const collections = Array.isArray(state.availableCollections)
        ? state.availableCollections
        : Object.entries(state.availableCollections)

      collections.forEach(([mathRef, modules]) => {
        const iterableModules = Array.isArray(modules) ? modules : []
        availableCollections.value.set(mathRef, new Set(iterableModules))
      })
    }

    if (state.mathDefaults) {
      for (const [mathRef, values] of state.mathDefaults) mathDefaults.value.set(mathRef, new Map(values))
    }

    if (state.availableMath) {
      for (const [mathRef, rawMath] of state.availableMath) {
        const math = storeSeparatedMath(mathRef, rawMath)
        addMathHashEntry(mathRef, math)
        scheduleMathAnalysis(mathRef, math)
      }
    }

    if (state.mathLayouts) {
      // A layout only formats the math text, so one that fails validation is skipped.
      for (const [mathRef, layout] of state.mathLayouts) {
        const checked = parseLayout(JSON.stringify(layout))
        if (checked) mathLayouts.value.set(mathRef, checked)
      }
    }

    if (Array.isArray(state.moduleAnnotations)) {
      // Only [mathRef, text] entries are kept: anything else can't be a sidecar.
      for (const entry of state.moduleAnnotations) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') {
          setModuleAnnotations(entry[0], entry[1])
        }
      }
    }

    if (Array.isArray(state.declinedSuggestions)) {
      // Only [mathRef, { names, kind }] entries are kept.
      for (const entry of state.declinedSuggestions) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
        const names = Array.isArray(entry[1]?.names) ? entry[1].names.filter((name) => typeof name === 'string') : []
        declineSuggestions(entry[0], names, entry[1]?.kind === true)
      }
    }

    if (state.mathSources) {
      // A malformed source is skipped, leaving its math as plain CellML.
      for (const [mathRef, source] of state.mathSources) {
        const checked = checkMathSource(source)
        if (checked) mathSources.value.set(mathRef, checked)
      }
    }

    if (state.availableModules) {
      mergeIn(new Map(state.availableModules), availableModules.value)
    }

    if (state.availableUnits) {
      mergeIntoStore(state.availableUnits, availableUnits.value)
    }

    if (state.globalConstants) {
      mergeIn(new Map(state.globalConstants), globalConstants.value)
    }
  }

  // ---- GETTERS ----

  function getState() {
    return {
      availableCollections: Array.from(availableCollections.value.entries()).map(([key, set]) => [
        key,
        Array.from(set),
      ]),
      availableMath: Array.from(availableMath.value.entries()),
      availableModules: Array.from(availableModules.value.entries()),
      availableUnits: [...availableUnits.value],
      globalConstants: Array.from(globalConstants.value.entries()),
      mathDefaults: Array.from(mathDefaults.value.entries(), ([mathRef, values]) => [mathRef, Array.from(values)]),
      mathLayouts: Array.from(mathLayouts.value.entries()),
      mathSources: Array.from(mathSources.value.entries()),
      // Until the format version that records sidecars, a library without any saves as before.
      ...(moduleAnnotations.value.size ? { moduleAnnotations: Array.from(moduleAnnotations.value.entries()) } : {}),
      ...(declinedSuggestions.value.size ? { declinedSuggestions: Array.from(declinedSuggestions.value.entries()) } : {}),
    }
  }

  // The library as LibraryArea lists it, three levels deep:
  //   componentFile (file of origin)
  //     -> componentName (one card per type)
  //          -> Modules (the moduleSubtype siblings, switched via the card's internal selector)
  const libraryGroups = computed(() => {
    const byFile = new Map() // componentFile -> Map(componentName -> Modules[])

    for (const [mathRef, moduleRefs] of availableCollections.value) {
      const parts = splitMathRef(mathRef)
      if (!parts) continue
      const { file: componentFile, component: componentName } = parts

      let byComponent = byFile.get(componentFile)
      if (!byComponent) {
        byComponent = new Map()
        byFile.set(componentFile, byComponent)
      }

      for (const moduleRef of moduleRefs) {
        const module = availableModules.value.get(moduleRef)
        if (!module) continue

        const { moduleSubtype } = parseModuleRef(moduleRef)

        let modules = byComponent.get(componentName)
        if (!modules) {
          modules = []
          byComponent.set(componentName, modules)
        }
        modules.push({ ...module, moduleSubtype })
      }
    }

    const result = []
    for (const [componentFile, byComponent] of byFile) {
      const cards = []
      for (const [componentName, modules] of byComponent) {
        cards.push({
          cardKey: `${componentFile}::${componentName}`,
          componentName,
          label: componentName,
          modules
        })
      }
      cards.sort((a, b) => a.label.localeCompare(b.label))

      // Labelled by file name, with the namespace beside it, so same-named files of different namespaces sit together.
      result.push({
        componentFile,
        label: formatDisplayLabel(baseNameOf(componentFile)),
        namespace: namespaceOfFileKey(componentFile),
        cards
      })
    }
    result.sort(
      (a, b) =>
        a.label.localeCompare(b.label) ||
        (a.namespace ?? '').localeCompare(b.namespace ?? '') ||
        a.componentFile.localeCompare(b.componentFile)
    )

    return result
  })
  /** The library's new, empty module, which "New Module Here" and the Bio view's Module tile add; null until loaded. */
  const newInstanceModule = computed(() => availableModules.value.get(NEW_MODULE_REF) ?? null)

  const pendingMathChecks = new Set()

  // A units file added, edited or removed can change whether any math is valid or balances.
  watch(unitDefinitions, () => mathChecks.clear())

  /**
   * Gets what checkModel finds in a math: whether it's valid CellML on its own, and which equations' units don't
   * balance. The first call for a math checks it in a worker and finds nothing; reactive callers update when the
   * check lands.
   *
   * @param {string} mathRef
   * @returns {{ invalid: string[], imbalances: string[] }} libCellML's descriptions.
   */
  function getMathCheck(mathRef) {
    const found = mathChecks.get(mathRef)
    if (found) return found
    const math = availableMath.value.get(mathRef)
    if (!math || pendingMathChecks.has(mathRef)) return NO_FINDINGS

    pendingMathChecks.add(mathRef)
    const definitions = unitDefinitions.value
    checkMathInBackground(math, definitions)
      .catch((err) => {
        console.error(`Failed to check the math of "${mathRef}":`, err)
        return NO_FINDINGS
      })
      .then((result) => {
        pendingMathChecks.delete(mathRef)
        const isCurrent = availableMath.value.get(mathRef) === math && unitDefinitions.value === definitions
        // Edited while it was checked: nothing reactive changed for the node to ask again, so check the new math.
        if (isCurrent) mathChecks.set(mathRef, result)
        else getMathCheck(mathRef)
      })
    return NO_FINDINGS
  }

  return {
    // State
    availableCollections,
    availableMath,
    availableModules,
    availableUnits,
    moduleAnnotations,

    // Derived State 
    globalVariables,
    libraryGroups,
    newInstanceModule,
    availableUnitNames,
    unitExpansions,
    builtInUnitExpansions,
    unitDefinitions,
    generatedBaseUnits,

    // Actions
    addConfigFile,
    findClashes,
    loadedNamespaces,
    namespacesWithFiles,
    rebuiltInOtherNamespaces,
    addModule,
    addMathFile,
    createModuleForMath,
    defaultModuleRef,
    addMath,
    addUnitsFile,
    removeUnitsFile,
    addGeneratedUnits,
    assignGlobalConstant,
    createMathHash,
    resetGlobalConstants,
    loadState,
    removeModule,
    replaceModule,
    removeGlobalConstant,
    removeMath,
    getMathEntry,
    restoreMathEntry,
    cleanupUnusedGlobalConstants,
    findMathRefByMath,
    getMathHashByRef,
    getMathAnalysis,
    ensureMathAnalysis,
    getMathCheck,
    getMathDefaults,
    setMathDefaults,
    getMathLayout,
    setMathLayout,
    getDeclinedSuggestions,
    declineSuggestions,
    forgetDeclinedSuggestions,
    getMathSource,
    setMathSource,
    getMathFormat,
    getModuleAnnotations,
    setModuleAnnotations,
    ensureModuleAnnotations,
    getParsedModuleAnnotations,

    // Query
    getGlobalConstant,
    getState,
  }
})
