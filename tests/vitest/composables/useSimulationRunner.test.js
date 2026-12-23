import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const nodes = ref([])
const selected = ref([])
vi.mock('@vue-flow/core', async (importOriginal) => {
  const { computed } = await import('vue')
  return {
    ...(await importOriginal()),
    useVueFlow: () => ({ nodes, getSelectedNodes: computed(() => selected.value.map((id) => ({ id }))) }),
  }
})
const run = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../../src/composables/useSimulation', async () => {
  const { fakeSimulation } = await import('../helpers/simulationMocks.js')
  return { useSimulation: () => fakeSimulation({ run }) }
})
const libopencor = vi.hoisted(() => ({ status: 'ready' }))
vi.mock('../../../src/services/simulation/libopencorLoader', async () => {
  const { reactive } = await import('vue')
  const state = reactive(libopencor)
  return { libopencor: state, isSimulatorDown: () => state.status === 'unavailable' || state.status === 'error' }
})

const { useSimulationRunner } = await import('../../../src/composables/useSimulationRunner.js')
const { libopencor: simulator } = await import('../../../src/services/simulation/libopencorLoader')
const { registerWorkspaceSaver } = await import('../../../src/composables/useUnsavedChanges.js')

/**
 * Runs the composable in a component.
 *
 * @param {Object} [options]
 * @returns {Object} What it returned.
 */
function setUpRunner(options) {
  let runner
  mount(
    defineComponent({
      setup() {
        runner = useSimulationRunner(options)
        return () => null
      },
    })
  )
  return runner
}

describe('useSimulationRunner', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    Object.assign(simulator, { status: 'ready', reason: null, needsReload: false })
    run.mockClear()
    nodes.value = [{ id: 'b' }, { id: 'a' }]
    selected.value = []
  })

  it('says why play can’t run the selection until there is one, then runs it sorted', () => {
    const runner = setUpRunner()
    runner.store.scopeMode = 'selection'
    expect(runner.blockedReason.value).toBe('Select instances on the canvas')
    selected.value = ['b', 'a']
    expect(runner.canPlay.value).toBe(true)
    runner.play()
    expect(run).toHaveBeenCalledWith(['a', 'b'])
  })

  it('runs a clicked species token’s compartment and its proteins in the physiological view, not in an editor', async () => {
    const { useViewModeStore } = await import('../../../src/stores/viewModeStore.js')
    const viewMode = useViewModeStore()
    viewMode.focusedSpecies = { nodeId: 'a', species: 'CHEBI:29101', scope: ['a', 'b'] }
    const runner = setUpRunner()
    runner.store.scopeMode = 'selection'
    expect(runner.selectedNodeIds.value).toEqual([])
    viewMode.mode = 'bio'
    expect(runner.selectedNodeIds.value).toEqual(['a', 'b'])
    expect(setUpRunner({ instanceId: 'b' }).selectedNodeIds.value).toEqual([])
  })

  it('runs the whole model at once when switched to it', () => {
    const runner = setUpRunner()
    runner.store.scopeMode = 'selection'
    runner.scopeMode.value = 'model'
    expect(run).toHaveBeenCalledWith(null)
  })

  it('runs only the whole model where there is no canvas to select from, the sidebar’s choice left as it is', () => {
    const runner = setUpRunner({ isWholeModelOnly: true })
    runner.store.scopeMode = 'selection'
    expect(runner.scopeMode.value).toBe('model')
    expect(runner.blockedReason.value).toBeNull()
    runner.scopeMode.value = 'selection'
    expect(run).not.toHaveBeenCalled()
    expect(runner.store.scopeMode).toBe('selection')
    runner.play()
    expect(run).toHaveBeenCalledWith(null)
  })

  it('says a selection’s results, from the sidebar, are another run where only the whole model runs', () => {
    const runner = setUpRunner({ isWholeModelOnly: true })
    runner.store.results = { voi: { values: [0], unit: 's' } }
    runner.store.scopeNodeIds = ['a']
    expect(runner.isOutdated.value).toBe(true)
    expect(runner.statusLine.value.text).toBe('These results are from another run · press play to update')
    runner.store.scopeNodeIds = null
    expect(runner.isOutdated.value).toBe(false)
  })

  it('counts warnings in the results’ status, but not notes, which only pass along', () => {
    const runner = setUpRunner()
    runner.store.status = 'done'
    runner.store.results = { voi: { values: [0], unit: 's' } }
    runner.store.report = { errors: [], warnings: [], notes: ['"a.u" uses its own value.'] }
    expect(runner.statusLine.value).toMatchObject({ severity: 'info', icon: null, details: [], notes: ['"a.u" uses its own value.'] })
    expect(runner.statusLine.value.text).not.toMatch(/warning/)

    runner.store.report = { errors: [], warnings: ['"a.w" is set to 0.'], notes: ['"a.u" uses its own value.'] }
    expect(runner.statusLine.value).toMatchObject({ severity: 'warn', icon: 'pi-exclamation-triangle', notes: ['"a.u" uses its own value.'] })
    expect(runner.statusLine.value.text).toMatch(/1 warning\.$/)
    expect(runner.statusLine.value.details).toEqual([{ title: 'Warnings', lines: ['"a.w" is set to 0.'] }])
  })

  it('says where a settling run started and where its plots start, in the run’s time unit', async () => {
    const runner = setUpRunner()
    const { useSimulationSettingsStore } = await import('../../../src/stores/simulationSettingsStore.js')
    const settings = useSimulationSettingsStore()
    settings.setSimulationSettings({ ...settings.simulationSettings, initialPoint: -10, startingPoint: 0 })
    runner.store.status = 'done'
    runner.store.results = { voi: { values: [0], unit: 'ms' } }
    expect(runner.statusLine.value.text).toContain(' from -10 ms, plotted from 0 ms')
  })

  it('says the simulator is loading while a run waits for it, then that it runs', () => {
    const runner = setUpRunner({ instanceId: 'b' })
    simulator.status = 'loading'
    runner.store.startRun(null)
    expect(runner.statusLine.value.text).toBe('Loading the simulator…')
    simulator.status = 'ready'
    expect(runner.statusLine.value.text).toBe('Running…')
  })

  it('runs the whole model from an instance editor, or its instance on its own when switched to it', () => {
    const runner = setUpRunner({ instanceId: 'b' })
    expect(runner.blockedReason.value).toBeNull()
    expect(runner.statusLine.value.text).toBe('Press play to simulate the whole model or this instance.')
    runner.play()
    expect(run).toHaveBeenCalledWith(null)

    runner.scopeMode.value = 'selection'
    expect(run).toHaveBeenLastCalledWith(['b'])
  })

  it('says what play runs, as the switch says, before it runs', () => {
    const editor = setUpRunner({ instanceId: 'b' })
    expect(editor.playScopeNodeIds.value).toBeNull()
    editor.scopeMode.value = 'selection'
    expect(editor.playScopeNodeIds.value).toEqual(['b'])

    const sidebar = setUpRunner()
    expect(sidebar.playScopeNodeIds.value).toBeNull()
    sidebar.store.scopeMode = 'selection'
    selected.value = ['b', 'a']
    expect(sidebar.playScopeNodeIds.value).toEqual(['a', 'b'])
  })

  it('suggests running the instance alone when the instance editor’s whole-model run fails', () => {
    const hint = 'Turn off Whole model to simulate this instance alone.'
    const editor = setUpRunner({ instanceId: 'b' })
    editor.store.scopeNodeIds = null
    editor.store.status = 'error'
    editor.store.error = { message: 'The solver needed more than 500 steps.' }
    expect(editor.statusLine.value).toMatchObject({ severity: 'error', hint })
    editor.store.status = 'blocked'
    editor.store.report = { errors: ['"a.x" needs a value.'], warnings: [], notes: [] }
    expect(editor.statusLine.value.hint).toBe(hint)

    // Not once the instance runs alone, nor for a run that didn't fail, nor in the sidebar.
    editor.store.scopeNodeIds = ['b']
    expect(editor.statusLine.value.hint).toBeNull()
    editor.store.scopeNodeIds = null
    editor.store.status = 'done'
    editor.store.results = { voi: { values: [0], unit: 's' } }
    expect(editor.statusLine.value.hint ?? null).toBeNull()
    const sidebar = setUpRunner()
    sidebar.store.status = 'error'
    sidebar.store.error = { message: 'The solver needed more than 500 steps.' }
    expect(sidebar.statusLine.value.hint).toBeNull()
  })

  it('doesn’t suggest running the instance alone when it is the whole model, or the switch is already off', () => {
    const editor = setUpRunner({ instanceId: 'b' })
    editor.store.scopeNodeIds = null
    editor.store.status = 'error'
    editor.store.error = { message: 'The solver needed more than 500 steps.' }
    nodes.value = [{ id: 'b' }]
    expect(editor.statusLine.value.hint).toBeNull()

    // A whole-model failure still shown after the switch is turned off.
    nodes.value = [{ id: 'b' }, { id: 'a' }]
    editor.scopeMode.value = 'selection'
    editor.store.status = 'error'
    editor.store.scopeNodeIds = null
    expect(editor.statusLine.value.hint).toBeNull()
  })

  it('offers to save the workspace before the reload that sets the simulator up', () => {
    Object.assign(simulator, { status: 'unavailable', reason: 'Not ready', needsReload: true })
    const save = vi.fn()
    const unregister = registerWorkspaceSaver({ save, hasContent: () => true })
    const runner = setUpRunner()
    expect(runner.statusLine.value.actions.map((action) => action.label)).toEqual(['Save workspace', 'Reload'])
    runner.statusLine.value.actions[0].run()
    expect(save).toHaveBeenCalled()
    unregister()
    expect(runner.statusLine.value.actions.map((action) => action.label)).toEqual(['Reload'])
  })
})
