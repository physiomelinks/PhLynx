import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useWorkspaceStores } from '../../../src/composables/useWorkspaceStores.js'
import { useDefaultParametersStore } from '../../../src/stores/defaultParametersStore.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { useProtocolStore } from '../../../src/stores/protocolStore.js'
import { useSessionMetadataStore } from '../../../src/stores/sessionMetadataStore.js'
import { useSimulationSettingsStore } from '../../../src/stores/simulationSettingsStore.js'
import { useViewModeStore } from '../../../src/stores/viewModeStore.js'
import { DEFAULT_PROJECT_NAME } from '../../../src/utils/constants.js'

const SET = {
  ref: 'NKA',
  source: { file: 'NKA_parameters.json', importedAt: 'now' },
  globals: new Map(),
  values: new Map([['K', { value: '1', units: 'mM', data_reference: '', extra: {} }]]),
}

describe('useWorkspaceStores', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('gives buildWorkspaceFile each store it writes, by the name it takes', () => {
    expect(Object.keys(useWorkspaceStores().fileSources()).sort()).toEqual(
      [
        'appearance',
        'bioPieces',
        'bioSkins',
        'inspectionModules',
        'library',
        'nodeTheme',
        'omex',
        'parameters',
        'simulation',
      ].sort(),
    )
  })

  it('puts back what it captured after a reset', () => {
    const stores = useWorkspaceStores()
    useLibraryStore().assignGlobalConstant('gNa', 1, 'nS', 'ref')
    useSessionMetadataStore().setLastSaveName('mine')
    useSimulationSettingsStore().setSimulationSettings({ endingPoint: 42 })
    useDefaultParametersStore().addSet(SET, { mathRef: 'NKA.cellml:NKA' })

    const captured = stores.capture()
    stores.reset()
    expect(useLibraryStore().globalVariables.size).toBe(0)
    expect(useSessionMetadataStore().lastSaveName).toBe(DEFAULT_PROJECT_NAME)
    expect(useDefaultParametersStore().getState().sets).toEqual([])

    stores.restore(captured)
    expect(useLibraryStore().getGlobalConstant('gNa')).toEqual({ value: 1, units: 'nS', data_reference: 'ref' })
    expect(useSessionMetadataStore().lastSaveName).toBe('mine')
    expect(useSimulationSettingsStore().getState().simulationSettings.endingPoint).toBe(42)
    expect(useDefaultParametersStore().getState().sets).toHaveLength(1)
  })

  it('keeps the parameter sets on a reset that asks to', () => {
    useDefaultParametersStore().addSet(SET, { mathRef: 'NKA.cellml:NKA' })
    useWorkspaceStores().reset({ keepParameters: true })
    expect(useDefaultParametersStore().getState().sets).toHaveLength(1)
  })

  it('puts back the protocol choices and hidden species', () => {
    const stores = useWorkspaceStores()
    const protocol = useProtocolStore()
    protocol.isProtocolMode = true
    protocol.setActiveExperiment(2)
    protocol.isShowingInputs = true
    useViewModeStore().hiddenSpecies = ['Na+']

    const captured = stores.capture()
    stores.reset()
    expect(protocol.isProtocolMode).toBe(false)
    expect(useViewModeStore().hiddenSpecies).toEqual([])

    stores.restore(captured)
    expect([protocol.isProtocolMode, protocol.activeExperiment, protocol.isShowingInputs]).toEqual([true, 2, true])
    expect(useViewModeStore().hiddenSpecies).toEqual(['Na+'])
  })


  it('loads each block of a workspace file and says which pieces were dropped', () => {
    const { piecesDropped } = useWorkspaceStores().load({
      store: { availableCollections: [['parts.cellml', ['modA']]] },
      simulation: { simulationSettings: { endingPoint: 7 } },
      bioPieces: { pieces: 'not pieces' },
    })
    expect(useLibraryStore().getState().availableCollections).toEqual([['parts.cellml', ['modA']]])
    expect(useSimulationSettingsStore().getState().simulationSettings.endingPoint).toBe(7)
    expect(piecesDropped.length).toBeGreaterThan(0)
  })
})

describe('sessionMetadataStore.loadState', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('reads a missing state as the default name', () => {
    const store = useSessionMetadataStore()
    store.setLastSaveName('mine')
    store.loadState(null)
    expect(store.lastSaveName).toBe(DEFAULT_PROJECT_NAME)
  })
})
