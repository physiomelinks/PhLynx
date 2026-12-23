/**
 * Builds and reads the saved workspace file. buildWorkspaceFile is the one definition of what a
 * save writes, so any change to its shape needs a new format version and a migration step in
 * workspaceMigrator.js. An optional field, whose absence loads as before, only needs noting there.
 */
import { PHLYNX_PROJECT_IDENTIFIER, PHLYNX_PROJECT_VERSION } from '../utils/constants'
import { readFileAsText } from '../utils/misc'
import { notify } from '../utils/notify'

/**
 * Builds the workspace file from the flow and the saved stores.
 *
 * @param {Object} sources
 * @param {Object} sources.flow - Vue Flow `toObject()` output.
 * @param {Object} sources.library - libraryStore.
 * @param {Object} sources.simulation - simulationSettingsStore.
 * @param {Object} sources.inspectionModules - inspectionModuleStore.
 * @param {Object} sources.omex - omexStore.
 * @param {Object} sources.parameters - defaultParametersStore.
 * @param {Object} [sources.bioPieces] - bioPiecesStore.
 * @param {Object} [sources.bioSkins] - skinLibraryStore.
 * @param {Object} [sources.nodeTheme] - nodeThemeStore.
 * @param {Object} [sources.appearance] - workspaceAppearanceStore; its block is left out while it is the default.
 * @param {Object[]} [sources.modulePins] - The catalogue modules the instances use, at their commits; left out when
 *   there are none.
 * @returns {Object} The workspace, at PHLYNX_PROJECT_VERSION.
 */
export function buildWorkspaceFile({
  flow,
  library,
  simulation,
  inspectionModules,
  omex,
  parameters,
  bioPieces,
  bioSkins,
  nodeTheme,
  appearance,
  modulePins = [],
}) {
  return {
    id: PHLYNX_PROJECT_IDENTIFIER,
    version: PHLYNX_PROJECT_VERSION,
    flow,
    store: library.getState(),
    simulation: simulation.getState(),
    inspectionModules: inspectionModules.getState(),
    workspace: omex.getState(),
    parameters: parameters.getState(),
    ...buildViewState(flow?.nodes, { bioPieces, bioSkins, nodeTheme }),
    ...(appearance && !appearance.isDefault ? { appearance: appearance.getState() } : {}),
    ...(modulePins.length ? { modulePins } : {}),
  }
}

/**
 * The blocks that draw a workspace as it was: the physiology pieces, the user's own skins, and the node colour theme.
 * A workspace file and a flow snapshot both carry them; each is left out when its store has nothing to keep.
 *
 * @param {Array<Object>} [nodes] - The workspace's nodes.
 * @param {Object} stores
 * @param {Object} [stores.bioPieces] - bioPiecesStore.
 * @param {Object} [stores.bioSkins] - skinLibraryStore.
 * @param {Object} [stores.nodeTheme] - nodeThemeStore.
 * @returns {{bioPieces?: Object, bioSkins?: Object, nodeTheme?: Object}}
 */
export function buildViewState(nodes, { bioPieces, bioSkins, nodeTheme }) {
  // The pieces the physiology view is built from; older builds ignore the key, and nodes bound to the pieces' sites
  // fall back to their role there.
  const piecesState = bioPieces?.getState() ?? null
  // Likewise the user's own skins the nodes and pieces are drawn with: a copy of each, so the workspace looks the same
  // elsewhere.
  const used = [
    ...(nodes ?? []).map((node) => node.data?.bioView?.skin),
    ...(piecesState?.pieces ?? []).map((piece) => piece.skin?.ref),
  ]
  const skinState = bioSkins?.getState(used) ?? null
  // And the node colour theme: its id, with a copy unless it is built in, so categories keep their colours.
  const themeState = nodeTheme?.getState() ?? null
  return {
    ...(piecesState ? { bioPieces: piecesState } : {}),
    ...(skinState ? { bioSkins: skinState } : {}),
    ...(themeState ? { nodeTheme: themeState } : {}),
  }
}

/**
 * Reads a workspace JSON file and hands the parsed workspace to `apply`. Read, parse and apply
 * failures each show an error notification.
 *
 * @param {File} file - The chosen workspace file.
 * @param {(state: Object) => (Promise|void)} apply - Restores the parsed workspace.
 * @returns {Promise<boolean>} Whether the workspace loaded.
 */
export async function loadWorkspaceFile(file, apply) {
  let state
  try {
    state = JSON.parse(await readFileAsText(file))
  } catch (error) {
    notify.error({ title: 'Failed to read workflow', message: error.message })
    return false
  }
  try {
    await apply(state)
  } catch (error) {
    notify.error({ title: 'Failed to load workflow', message: error.message })
    return false
  }
  return true
}
