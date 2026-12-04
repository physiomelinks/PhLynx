import { useBioPiecesStore } from '../stores/bioPiecesStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { useInspectionModuleStore } from '../stores/inspectionModuleStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useNodeThemeStore } from '../stores/nodeThemeStore'
import { useOmexStore } from '../stores/omexStore'
import { useProtocolStore } from '../stores/protocolStore'
import { useSessionMetadataStore } from '../stores/sessionMetadataStore'
import { useSimulationResultsStore } from '../stores/simulationResultsStore'
import { useSimulationSettingsStore } from '../stores/simulationSettingsStore'
import { useSkinLibraryStore } from '../stores/skinLibraryStore'
import { useViewModeStore } from '../stores/viewModeStore'
import { useWorkspaceAppearanceStore } from '../stores/workspaceAppearanceStore'
import { cancelSimulation, forgetSimulationSession } from './useSimulation'
import { resetSliderReruns } from './useSliderReruns'

/**
 * The stores that make up a workspace beside its flow, in one list, so that clearing the workspace, undoing a clear,
 * saving and loading all go over the same stores. Each entry has some of:
 *
 * - `capture()` and `restore(state)`: what an undone clear puts back. An entry without them stays as the clear left it.
 * - `reset({ keepParameters })`: what a clear does.
 * - `source` and `store`: the store `buildWorkspaceFile` writes under that name.
 * - `fileKey` and `load(saved)`: the block of a workspace file the store is loaded from.
 *
 * The stores read none of each other's state when they are reset, restored or loaded, so the list's order only
 * keeps a running simulation stopped before its results are cleared, and the library loaded before the parameter
 * sets that link to its modules.
 *
 * @returns {{
 *   capture: () => Array,
 *   restore: (captured: Array) => void,
 *   reset: (options?: { keepParameters?: boolean }) => void,
 *   fileSources: () => Object,
 *   load: (file: Object) => { piecesDropped: string[] },
 * }}
 */
export function useWorkspaceStores() {
  const library = useLibraryStore()
  const simulation = useSimulationSettingsStore()
  const simulationResults = useSimulationResultsStore()
  const protocol = useProtocolStore()
  const inspectionModules = useInspectionModuleStore()
  const omex = useOmexStore()
  const parameters = useDefaultParametersStore()
  const bioPieces = useBioPiecesStore()
  const bioSkins = useSkinLibraryStore()
  const nodeTheme = useNodeThemeStore()
  const sessionMetadata = useSessionMetadataStore()
  const viewMode = useViewModeStore()
  const appearance = useWorkspaceAppearanceStore()

  /** The usual store, whose state functions are getState, loadState and resetState. */
  const plain = (store) => ({
    capture: () => store.getState(),
    restore: (state) => store.loadState(state),
    reset: () => store.resetState(),
  })

  const entries = [
    {
      // A clear empties only the workspace's constants: the modules and math stay in the library. Undo puts the
      // constants back without overwriting any set since.
      capture: () => Array.from(library.globalVariables.entries()),
      restore: (constants) => {
        for (const [name, data] of constants) {
          library.assignGlobalConstant(name, data.value, data.units, data.data_reference)
        }
      },
      reset: () => library.resetGlobalConstants(),
      source: 'library',
      store: library,
      fileKey: 'store',
      load: (saved) => library.loadState(saved),
    },
    { ...plain(simulation), source: 'simulation', store: simulation, fileKey: 'simulation' },
    {
      // An undone clear restarts no run: starting one again is the user's to do.
      reset: () => {
        cancelSimulation()
        forgetSimulationSession()
        resetSliderReruns()
      },
    },
    // An undone clear puts back no results: they come from the model, so a run of the restored workspace makes them
    // again.
    { reset: () => simulationResults.resetState() },
    {
      // Whether play runs the protocol, and which experiment and inputs are shown. The protocol itself is in the
      // archive's files, which the omex entry puts back.
      capture: () => ({
        isProtocolMode: protocol.isProtocolMode,
        activeExperiment: protocol.activeExperiment,
        isShowingInputs: protocol.isShowingInputs,
      }),
      restore: (state) => {
        protocol.isProtocolMode = state.isProtocolMode
        protocol.activeExperiment = state.activeExperiment
        protocol.isShowingInputs = state.isShowingInputs
      },
      reset: () => protocol.resetState(),
    },
    {
      ...plain(inspectionModules),
      source: 'inspectionModules',
      store: inspectionModules,
      fileKey: 'inspectionModules',
    },
    { ...plain(omex), source: 'omex', store: omex, fileKey: 'workspace' },
    {
      // A load keeps the parameter sets: a workspace load replaces them itself, and a folder import adds its sets
      // before the model it holds clears the canvas.
      ...plain(parameters),
      reset: ({ keepParameters }) => {
        if (!keepParameters) parameters.resetState()
      },
      source: 'parameters',
      store: parameters,
      fileKey: 'parameters',
    },
    {
      // The pictures the images are drawn with, which a snapshot of the pieces leaves out.
      capture: () => ({ snapshot: bioPieces.snapshot(), images: bioPieces.images }),
      restore: ({ snapshot, images }) => {
        bioPieces.restoreSnapshot(snapshot)
        bioPieces.images = Object.freeze({ ...bioPieces.images, ...images })
      },
      reset: () => bioPieces.resetState(),
      source: 'bioPieces',
      store: bioPieces,
      fileKey: 'bioPieces',
      load: (saved) => ({ piecesDropped: bioPieces.loadState(saved) }),
    },
    {
      capture: () => bioSkins.snapshot(),
      restore: (snapshot) => bioSkins.restoreSnapshot(snapshot),
      reset: () => bioSkins.resetState(),
      source: 'bioSkins',
      store: bioSkins,
      fileKey: 'bioSkins',
    },
    {
      capture: () => nodeTheme.snapshot(),
      restore: (snapshot) => nodeTheme.restoreSnapshot(snapshot),
      reset: () => nodeTheme.resetState(),
      source: 'nodeTheme',
      store: nodeTheme,
      fileKey: 'nodeTheme',
    },
    // The name the workspace was last saved under; not in the file, which is named by it.
    plain(sessionMetadata),
    {
      // Another workspace's species are not this one's to hide, but an undone clear hides this one's again.
      capture: () => [...viewMode.hiddenSpecies],
      restore: (hidden) => {
        viewMode.hiddenSpecies = hidden
      },
      reset: () => {
        viewMode.hiddenSpecies = []
      },
    },
    { ...plain(appearance), source: 'appearance', store: appearance, fileKey: 'appearance' },
  ]

  const loadBlock = (entry, saved) => (entry.load ? entry.load(saved) : entry.store.loadState(saved))

  return {
    capture: () => entries.map((entry) => (entry.capture ? entry.capture() : undefined)),
    restore: (captured) =>
      entries.forEach((entry, index) => {
        if (entry.restore) entry.restore(captured[index])
      }),
    reset: ({ keepParameters = false } = {}) => entries.forEach((entry) => entry.reset?.({ keepParameters })),
    fileSources: () =>
      Object.fromEntries(entries.filter((entry) => entry.source).map((entry) => [entry.source, entry.store])),
    load: (file) => {
      let piecesDropped = []
      for (const entry of entries) {
        if (!entry.fileKey) continue
        const result = loadBlock(entry, file[entry.fileKey])
        if (result?.piecesDropped) piecesDropped = result.piecesDropped
      }
      return { piecesDropped }
    },
  }
}
