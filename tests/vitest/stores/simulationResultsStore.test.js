import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'

import { useOmexStore } from '../../../src/stores/omexStore.js'
import { useProtocolStore } from '../../../src/stores/protocolStore.js'
import { useSimulationResultsStore } from '../../../src/stores/simulationResultsStore.js'
import { useSimulationSettingsStore } from '../../../src/stores/simulationSettingsStore.js'

const PROTOCOL = { pre_times: [0], sim_times: [[1, 1]], params_to_change: { 'a/k': [[1, 2]] } }

/**
 * Gives the workspace's archive an obs_data file.
 *
 * @param {Object} document
 */
function addObsData(document) {
  const payload = new TextEncoder().encode(JSON.stringify(document)).buffer
  useOmexStore().setArchive({ extras: [{ location: 'model_obs_data.json', format: 'application/json', payload }] })
}

// A run of one experiment, whose second sub-experiment's own series starts at its own k.
const PROTOCOL_RESULTS = {
  experiments: [
    {
      voi: { name: 't', unit: 's', values: new Float64Array([0, 1, 2]) },
      variables: new Map([['a/y', { kind: 'algebraic', unit: 'm', values: new Float64Array([1, 1, 2]) }]]),
      preTime: 0,
      subs: [
        { startIndex: 0, endIndex: 1, duration: 1, numberOfSteps: 1 },
        { startIndex: 1, endIndex: 2, duration: 1, numberOfSteps: 1 },
      ],
      subSeries: [{ 'a/y': new Float64Array([1, 1]) }, { 'a/y': new Float64Array([4, 2]) }],
    },
  ],
  issues: [],
  elapsedMs: 1,
  isStopped: false,
}

describe('simulationResultsStore', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it("computes a protocol run's features from the obs_data as it is, and forgets them with the run", () => {
    const peak = { data_item_name: 'peak', operands: ['a/y'], unit: 'm', operation: 'max', subexperiment_idx: 1 }
    addObsData({ protocol_info: PROTOCOL, prediction_items: [peak] })
    const store = useSimulationResultsStore()
    expect(store.features).toEqual([])

    store.finishProtocolRun({ protocolResults: PROTOCOL_RESULTS, inputs: new Map(), featureOperands: new Map([['a/y', 'a/y']]), experiment: 0, mapping: new Map(), signature: 's' })
    expect(store.features.map(({ name, value }) => [name, value])).toEqual([['peak', 4]])

    addObsData({ protocol_info: PROTOCOL, prediction_items: [{ ...peak, operation: 'min' }] })
    expect(store.features[0].value).toBe(2)

    store.finishRun({ results: PROTOCOL_RESULTS.experiments[0], mapping: new Map(), signature: 's' })
    expect(store.features).toEqual([])
  })
})

describe('run mode and sweep', () => {
  const SWEEP = { nodeId: 'a', nodeName: 'a', parameterName: 'k', from: 0, to: 1, points: 3 }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('switches play to one mode at a time', () => {
    const store = useSimulationResultsStore()
    const protocol = useProtocolStore()
    store.setRunMode('protocol')
    expect([protocol.isProtocolMode, store.isSweepMode]).toEqual([true, false])
    store.setRunMode('sweep')
    expect([protocol.isProtocolMode, store.isSweepMode]).toEqual([false, true])
    store.setRunMode('run')
    expect([protocol.isProtocolMode, store.isSweepMode]).toEqual([false, false])
  })

  it('switches play to a sweep set from a slider, and leaves the mode for one set in the Sweep tab', () => {
    const store = useSimulationResultsStore()
    store.setSweep(SWEEP)
    expect(useSimulationSettingsStore().simulationSettings.sweep).toEqual(SWEEP)
    expect(store.isSweepMode).toBe(false)
    store.setSweep(SWEEP, { isRunNext: true })
    expect(store.isSweepMode).toBe(true)
    expect(store.isSweeping).toBe(true)
  })

  it('leaves sweep mode once the sweep is removed, with no toolbar to see it', async () => {
    const store = useSimulationResultsStore()
    store.setSweep(SWEEP, { isRunNext: true })
    await nextTick()
    const settings = useSimulationSettingsStore()
    settings.setSimulationSettings({ ...settings.simulationSettings, sweep: null })
    await nextTick()
    expect(store.isSweepMode).toBe(false)
    expect(store.isSweeping).toBe(false)
  })

  it('removes the sweep with clearSweep', async () => {
    const store = useSimulationResultsStore()
    store.setSweep(SWEEP, { isRunNext: true })
    store.clearSweep()
    await nextTick()
    expect(useSimulationSettingsStore().simulationSettings.sweep).toBeNull()
    expect(store.isSweepMode).toBe(false)
  })
})

describe('series slots', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows new slots for the swatches, but keeps those shown while they are the same', () => {
    const store = useSimulationResultsStore()
    store.setSeriesSlots(new Map([['a/x', 0]]))
    const shown = store.shownSeriesSlots
    expect([...shown]).toEqual([['a/x', 0]])
    store.setSeriesSlots(new Map([['a/x', 0]]))
    expect(store.shownSeriesSlots).toBe(shown)
    store.setSeriesSlots(new Map([['a/x', 1]]))
    expect(store.shownSeriesSlots.get('a/x')).toBe(1)
    expect(store.getSeriesSlots().get('a/x')).toBe(1)
  })
})
