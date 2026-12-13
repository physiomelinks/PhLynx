/**
 * The library and parameter-set changes an instance save makes, each as a recordEdit `library` entry that undo and
 * redo replay (see useInstanceSave): the module or units it creates or replaces, the configs it spreads, the plot,
 * instance and shared sets, and the parameter defaults.
 */

import { getNodeSelections, replaceNodeSelections, setNodePlotVariables } from '../simulation/plotSelections'
import { isSoleOwnConfig } from '../configOwnership'
import { FLOW_IDS, GHOST_NODE_TYPE } from '../../utils/constants'
import { isSame } from '../../utils/misc'
import { planSharedSetUpdate } from '../../utils/parameters/apply'
import {
  changedSetEntries,
  hasNewValues,
  hasSetEntries,
  isOwnInstanceSet,
  isSharedSet,
  otherSetUsers,
} from '../../utils/parameters/instanceSet'
import { detachReactivity } from '../../utils/reactivity'
import { isEmpty } from '../../utils/variables'

/**
 * What a change reads, as useInstanceSave gives it.
 *
 * @typedef {Object} ChangeContext
 * @property {string} flowId - The diagram the save is in.
 * @property {Object} libraryStore
 * @property {Object} simulationSettingsStore
 * @property {Object} defaultParameters - The default parameters store.
 * @property {import('vue').Ref<Array<Object>>} nodes - The diagram's nodes.
 * @property {(id: string) => Object|undefined} findNode
 * @property {(id: string, data: Object) => void} updateNodeData
 * @property {(save: Object) => boolean} isNewModuleSave - Whether a save writes math no module uses yet.
 */

/**
 * Combines the library states an edit changes into one recordEdit `library` option.
 *
 * @param {Array<Object|null>} libraries - Each `{ isAt(side), restore(side) }`, or null when unchanged.
 * @returns {Object|null}
 */
export function combineLibraries(libraries) {
  const changed = libraries.filter(Boolean)
  if (!changed.length) return null
  return {
    isAt: (side) => changed.every((library) => library.isAt(side)),
    restore: (side) => changed.forEach((library) => library.restore(side)),
  }
}

/**
 * Gets the module a save may create, as a recordEdit `library` entry. Undo removes the module
 * unless a node still uses it, and redo puts it back.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload.
 * @returns {{created: Function, library: Object}|null} Null when the save makes no module.
 *   Pass `created` the ref applySave returns.
 */
export function prepareModuleChange(context, save) {
  const { libraryStore, isNewModuleSave } = context
  if (!isNewModuleSave(save)) return null
  // A module already on this math, though in no collection, was not the save's to remove.
  const existingRefs = new Set(
    [...libraryStore.availableModules.values()].filter((m) => m.mathRef === save.mathRef).map((m) => m.moduleRef),
  )
  let moduleRef = null
  const added = addedModuleUndo(
    context,
    () => moduleRef,
    () =>
      libraryStore.availableModules.has(moduleRef) &&
      !!libraryStore.availableCollections.get(save.mathRef)?.has(moduleRef),
  )

  return {
    created: (ref) => {
      if (!ref || existingRefs.has(ref)) return
      moduleRef = ref
      added.capture()
    },
    library: added.library,
  }
}

/**
 * Gets the units file a save replaces or removes, as a recordEdit `library` entry.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload.
 * @returns {{captureAfter: Function, library: Object}|null} Null when the save writes no units. Call
 *   `captureAfter` once the save is applied.
 */
export function prepareUnitsChange(context, { units }) {
  const { libraryStore } = context
  if (!units) return null
  const { componentFile } = units
  const current = () => libraryStore.availableUnits.find((file) => file.componentFile === componentFile)?.model ?? null
  const states = { before: current(), after: null }
  return {
    captureAfter: () => (states.after = current()),
    library: {
      isAt: (side) => current() === states[side],
      restore: (side) => {
        if (states[side] === null) libraryStore.removeUnitsFile(componentFile)
        else libraryStore.addUnitsFile({ componentFile, model: states[side] })
      },
    },
  }
}

/**
 * Gets the module change a save's `config` makes, as a recordEdit `library` entry. Undo puts an updated module
 * back, and removes a new one unless a node still uses it.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload.
 * @returns {{changed: Function, library: Object}|null} Null when the save leaves the modules as they are.
 *   Call `changed` after applySave.
 */
export function prepareConfigChange(context, { id, config }) {
  const { findNode } = context
  if (!config) return null
  const isNew = config.action === 'new'
  const changes = [
    prepareModuleUpdate(context, findNode(id)?.data.moduleRef),
    isNew && prepareModuleAdd(context, config.moduleRef),
  ].filter(Boolean)
  if (!changes.length) return null
  return {
    changed: () => changes.forEach((change) => change.changed()),
    library: combineLibraries(changes.map((change) => change.library)),
  }
}

/**
 * Gets a change to a stored module, for prepareConfigChange.
 *
 * @param {string} moduleRef
 * @returns {{changed: Function, library: Object}|null} Null when there is no such module.
 */
function prepareModuleUpdate(context, moduleRef) {
  const { libraryStore } = context
  const current = () => detachReactivity(libraryStore.availableModules.get(moduleRef) ?? null)
  const states = { before: current(), after: null }
  if (!states.before) return null
  return {
    changed: () => (states.after = current()),
    library: {
      isAt: (side) => isSame(current(), states[side]),
      restore: (side) => libraryStore.replaceModule(detachReactivity(states[side])),
    },
  }
}

/**
 * Gets a module a save adds, for prepareConfigChange. Undo removes it unless a node still uses it.
 *
 * @param {string} moduleRef
 * @returns {{changed: Function, library: Object}}
 */
function prepareModuleAdd(context, moduleRef) {
  const { libraryStore } = context
  const added = addedModuleUndo(
    context,
    () => moduleRef,
    () => libraryStore.availableModules.has(moduleRef),
  )
  return { changed: added.capture, library: added.library }
}

/**
 * A module a save added, as a recordEdit `library` entry: undo removes it unless a node still uses it, and redo
 * puts it back as it was captured.
 *
 * @param {() => string|null} moduleRefOf - The module; while null there is nothing to undo.
 * @param {() => boolean} isStored - Whether the library holds the module as the save left it.
 * @returns {{capture: Function, library: Object}} Call `capture` once the save has added the module.
 */
function addedModuleUndo(context, moduleRefOf, isStored) {
  const { libraryStore, nodes } = context
  let module = null
  const isUsed = () => nodes.value.some((node) => node.data?.moduleRef === moduleRefOf())
  return {
    capture: () => (module = detachReactivity(libraryStore.availableModules.get(moduleRefOf()))),
    library: {
      isAt: (side) => !moduleRefOf() || (side === 'after' ? isStored() : !isStored() || isUsed()),
      restore: (side) => {
        if (!moduleRefOf()) return
        // As captured: the math's values it lacks are its instance's set's, not its own.
        if (side === 'after') libraryStore.addModule(detachReactivity(module), { takeMathValues: false })
        else if (!isUsed()) libraryStore.removeModule(moduleRefOf())
      },
    },
  }
}

/**
 * Gets the plot config change a save makes, as a recordEdit `library` entry. Only the saved node's
 * selections are compared and restored, so changes to other nodes' plots don't block the undo.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload.
 * @returns {{apply: Function, library: Object}|null} Null when the save leaves the plot config as it is.
 */
export function preparePlotChange(context, { id, name, variables, plotVariables }) {
  const { simulationSettingsStore } = context
  if (!plotVariables) return null
  const plotBefore = JSON.parse(JSON.stringify(simulationSettingsStore.plotConfig ?? {}))
  const plotAfter = setNodePlotVariables(plotBefore, { id, data: { name, variables } }, plotVariables)
  if (plotAfter === plotBefore) return null

  const states = { before: getNodeSelections(plotBefore, id), after: getNodeSelections(plotAfter, id) }
  const current = () => getNodeSelections(simulationSettingsStore.plotConfig, id)
  return {
    apply: () => simulationSettingsStore.setPlotConfig(plotAfter),
    library: {
      isAt: (side) => isSame(current(), states[side]),
      restore: (side) =>
        simulationSettingsStore.setPlotConfig(
          replaceNodeSelections(simulationSettingsStore.plotConfig, id, states[side]),
        ),
    },
  }
}

/**
 * Gets the write-back of a save's values to the parameter set its node made (dropped with Parameters "None"), as a
 * recordEdit `library` entry, while no other node is tagged with it. Imported sets, sets other nodes made, and the
 * node's own set once others use it (see prepareSharedSetChange) are never written here.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload.
 * @returns {{apply: Function, library: Object}|null} Null when the node uses no set it made alone.
 */
export function prepareInstanceSetChange(context, { id, mathRef, variables, parameterisation }) {
  const { defaultParameters, nodes, findNode } = context
  const paramRef = parameterisation ?? findNode(id)?.data.parameterisation
  const set = paramRef ? defaultParameters.getSet(mathRef, paramRef) : null
  if (!isOwnInstanceSet(set, id)) return null
  if (otherSetUsers(nodes.value, { nodeId: id, mathRef, paramRef }).length) return null
  const states = { before: set, after: null }
  const current = () => defaultParameters.getSet(mathRef, paramRef)
  return {
    apply: () => {
      defaultParameters.updateInstanceSet(mathRef, paramRef, id, variables)
      states.after = current()
    },
    library: {
      isAt: (side) => current() === states[side],
      restore: (side) => defaultParameters.restoreSet(mathRef, paramRef, states[side]),
    },
  }
}

/**
 * Gets what a save does to a set its node shares with others (an imported set, another node's, or its own once
 * another node uses it), as the editor asked: `update` writes the changed values into the set and gives them to the
 * other nodes tagged with it; `new` makes the node a set of its own from its values, as dropping it with Parameters
 * "None" does, and tags it with it.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload; `parameterSet.action` is what was chosen.
 * @returns {{nodeIds: string[], apply: Function, library: Object}|null} Null when the save changes no shared set.
 *   `nodeIds` are the other nodes the step changes.
 */
export function prepareSharedSetChange(context, save) {
  const { defaultParameters, nodes, findNode, updateNodeData } = context
  const { id, mathRef, variables, parameterSet } = save
  const node = findNode(id)
  const paramRef = save.parameterisation ?? node?.data.parameterisation
  const set = parameterSet && paramRef ? defaultParameters.getSet(mathRef, paramRef) : null
  const users = set ? otherSetUsers(nodes.value, { nodeId: id, mathRef, paramRef }) : []
  if (!node || !isSharedSet(set, id, users)) return null
  const current = (ref) => defaultParameters.getSet(mathRef, ref)

  if (parameterSet.action === 'update') {
    const entries = changedSetEntries(set, node.data.variables, variables)
    if (!hasSetEntries(entries)) return null
    const target = { nodeId: id, mathRef, paramRef }
    const states = { before: set, after: null }
    return {
      nodeIds: otherSetUsers(nodes.value, target).map((other) => other.id),
      apply: () => {
        defaultParameters.updateSetEntries(mathRef, paramRef, entries)
        // The node's own set holds all its values, as a save while no other node used it writes them.
        defaultParameters.updateInstanceSet(mathRef, paramRef, id, variables)
        states.after = current(paramRef)
        planSharedSetUpdate(nodes.value, target, entries).variablesById.forEach((rows, nodeId) =>
          updateNodeData(nodeId, { variables: rows }),
        )
      },
      library: {
        isAt: (side) => current(paramRef) === states[side],
        restore: (side) => defaultParameters.restoreSet(mathRef, paramRef, states[side]),
      },
    }
  }

  if (parameterSet.action !== 'new') return null
  const states = { ref: null, before: null, after: null }
  return {
    nodeIds: [],
    apply: () => {
      states.after = defaultParameters.addInstanceSet(mathRef, id, save.name, findNode(id).data.variables)
      states.ref = states.after.ref
      updateNodeData(id, { parameterisation: states.ref })
    },
    library: {
      isAt: (side) => current(states.ref) === states[side],
      restore: (side) => defaultParameters.restoreSet(mathRef, states.ref, states[side]),
    },
  }
}

/**
 * Gets a save's silent parameter-set bookkeeping, as a recordEdit `library` entry. A node with no set (none tagged,
 * and no set loaded for its config's default) that the save gives values makes a set of its own from them, as
 * dropping it with Parameters "None" does, and is tagged with it. A config the node owns alone, with no default,
 * then takes the node's own set as its default. Call `apply` once the save has moved the node to its final module.
 *
 * @param {ChangeContext} context
 * @param {Object} save - The instance editor's `confirm` payload, or `{id}` for a ports edit.
 * @returns {{apply: Function, library: Object}|null} Null when the save can neither make a set nor give a default.
 */
export function prepareParameterDefaults(context, save) {
  const { flowId, libraryStore, defaultParameters, nodes, findNode, updateNodeData } = context
  const { id, variables } = save
  const node = findNode(id)
  if (!node || flowId !== FLOW_IDS.MAIN || node.type === GHOST_NODE_TYPE) return null
  const tag = save.parameterisation ?? node.data.parameterisation
  // The editor shows a global constant's shared value, which the node's row leaves blank.
  const rowsBefore = (node.data.variables ?? []).map((row) =>
    row.type === 'global_constant' && isEmpty(row.value)
      ? { ...row, value: libraryStore.getGlobalConstant(row.name)?.value }
      : row,
  )
  const makesSet = !tag && !!variables && hasNewValues(rowsBefore, variables)
  // Only a node with a set of its own, or about to have one, gives its config a default.
  const hasOwnSet = isOwnInstanceSet(tag && defaultParameters.getSet(save.mathRef ?? node.data.mathRef, tag), id)
  if (!makesSet && !hasOwnSet && save.parameterSet?.action !== 'new') return null
  const states = { mathRef: null, ref: null, before: null, after: null, moduleRef: null, defaultRef: null }
  const currentSet = () => defaultParameters.getSet(states.mathRef, states.ref)
  const currentModule = () => libraryStore.availableModules.get(states.moduleRef)
  // Only the default is this step's: the config's other changes, and a config the save added, are its config entry's.
  const defaultAt = (side) => (side === 'after' ? states.defaultRef : undefined)
  const setDefault = (module, defaultRef) => {
    const { defaultParameterisation, ...rest } = detachReactivity(module)
    libraryStore.replaceModule(defaultRef ? { ...rest, defaultParameterisation: defaultRef } : rest)
  }

  return {
    apply: () => {
      const data = findNode(id).data
      const module = libraryStore.availableModules.get(data.moduleRef)
      const hasDefaultSet =
        !!module?.defaultParameterisation && !!defaultParameters.getSet(data.mathRef, module.defaultParameterisation)
      if (makesSet && !hasDefaultSet) {
        states.after = defaultParameters.addInstanceSet(data.mathRef, id, data.name, data.variables)
        Object.assign(states, { mathRef: data.mathRef, ref: states.after.ref })
        updateNodeData(id, { parameterisation: states.ref })
      }
      const own = findNode(id).data.parameterisation
      const otherCount = nodes.value.filter(
        (other) => other.id !== id && other.data?.moduleRef === data.moduleRef,
      ).length
      if (!module || module.defaultParameterisation || !isSoleOwnConfig(module, id, otherCount)) return
      if (!isOwnInstanceSet(defaultParameters.getSet(data.mathRef, own), id)) return
      Object.assign(states, { moduleRef: data.moduleRef, defaultRef: own })
      setDefault(module, own)
    },
    library: {
      isAt: (side) =>
        (!states.ref || currentSet() === states[side]) &&
        (!states.moduleRef || !currentModule() || currentModule().defaultParameterisation === defaultAt(side)),
      restore: (side) => {
        if (states.ref) defaultParameters.restoreSet(states.mathRef, states.ref, states[side])
        if (states.moduleRef && currentModule()) setDefault(currentModule(), defaultAt(side))
      },
    },
  }
}
