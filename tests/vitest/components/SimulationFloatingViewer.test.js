import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mountWithPrime } from '../helpers/mounting.js'
import { stubRowLayout } from '../helpers/rowLayout.js'

const run = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../../src/composables/useSimulation', async () => {
  const { fakeSimulation } = await import('../helpers/simulationMocks.js')
  return { useSimulation: () => fakeSimulation({ run }) }
})
vi.mock('../../../src/services/simulation/libopencorLoader', () => import('../helpers/simulationMocks.js'))

const SimulationFloatingViewer = (await import('../../../src/components/simulation/SimulationFloatingViewer.vue')).default
const { useFloatingViewer } = await import('../../../src/composables/useFloatingViewer.js')
const { useVueFlow } = await import('@vue-flow/core')
const { useSimulationResultsStore } = await import('../../../src/stores/simulationResultsStore.js')
const { useViewModeStore } = await import('../../../src/stores/viewModeStore.js')
const { FLOW_IDS } = await import('../../../src/utils/constants.js')

/**
 * Mounts the viewer, shown, over the canvas or not.
 *
 * @param {boolean} isCanvasShown
 * @returns {import('@vue/test-utils').VueWrapper}
 */
function mountViewer(isCanvasShown) {
  return mountWithPrime(SimulationFloatingViewer, {
    props: { isCanvasShown },
    attachTo: document.body,
    global: {
      directives: { tooltip: {}, hint: {} },
      stubs: { SimulationPlot: true, FeaturePlot: true, SliderList: true, VariablePathPicker: true },
    },
  })
}

/**
 * Finds the viewer's window, which the Dialog renders in the document's body.
 *
 * @returns {HTMLElement|null}
 */
const findViewer = () => document.querySelector('.simulation-floating-viewer')

describe('SimulationFloatingViewer', () => {
  const { state } = useFloatingViewer()

  beforeEach(() => {
    setActivePinia(createPinia())
    state.visible = true
  })
  afterEach(() => {
    state.visible = false
    document.body.innerHTML = ''
  })

  it('hides while the canvas is away, keeping its window, and shows again on return', async () => {
    const wrapper = mountViewer(true)
    await wrapper.vm.$nextTick()
    const viewer = findViewer()
    expect(viewer).not.toBeNull()
    expect(viewer.classList.contains('simulation-floating-viewer--parked')).toBe(false)
    viewer.style.left = '120px'

    await wrapper.setProps({ isCanvasShown: false })
    expect(findViewer()).toBe(viewer)
    expect(viewer.classList.contains('simulation-floating-viewer--parked')).toBe(true)
    expect(state.visible).toBe(true)

    await wrapper.setProps({ isCanvasShown: true })
    expect(findViewer()).toBe(viewer)
    expect(viewer.classList.contains('simulation-floating-viewer--parked')).toBe(false)
    expect(viewer.style.left).toBe('120px')
    wrapper.unmount()
  })
})

describe('SimulationFloatingViewer play', () => {
  const { state } = useFloatingViewer()
  const { setNodes } = useVueFlow(FLOW_IDS.MAIN)
  const playButton = () => document.querySelector('.viewer-head button[aria-label^="Simulate"]')

  beforeEach(() => {
    setActivePinia(createPinia())
    run.mockClear()
    state.visible = true
    setNodes([
      { id: 'a', position: { x: 0, y: 0 }, data: {} },
      { id: 'b', position: { x: 0, y: 0 }, data: {} },
      { id: 'c', position: { x: 0, y: 0 }, data: {} },
    ])
  })
  afterEach(() => {
    state.visible = false
    setNodes([])
    document.body.innerHTML = ''
  })

  it('plays the focused species in Bio view, as the Simulation tab and the auto-run do', async () => {
    useSimulationResultsStore().scopeMode = 'selection'
    const viewMode = useViewModeStore()
    viewMode.mode = 'bio'
    viewMode.focusedSpecies = { nodeId: 'a', species: 'CHEBI:29101', scope: ['b', 'a'] }
    const wrapper = mountViewer(true)
    await flushPromises()

    expect(playButton().disabled).toBe(false)
    expect(playButton().getAttribute('aria-label')).toBe('Simulate the selection (2)')
    playButton().click()
    expect(run).toHaveBeenCalledWith(['a', 'b'])
    wrapper.unmount()
  })

  it('cannot play with no instances on the canvas', async () => {
    setNodes([])
    const wrapper = mountViewer(true)
    await flushPromises()

    expect(playButton().disabled).toBe(true)
    wrapper.unmount()
  })
})

describe('SimulationFloatingViewer selection plot', () => {
  const { state } = useFloatingViewer()
  const { setNodes } = useVueFlow(FLOW_IDS.MAIN)
  const plotNames = (wrapper) => wrapper.vm.$.setupState.pickerOptions.map((option) => option.name)
  const emptyText = () => document.querySelector('.viewer-empty p')?.textContent

  beforeEach(() => {
    setActivePinia(createPinia())
    state.visible = true
    useViewModeStore().mode = 'bio'
    setNodes([{ id: 'a', position: { x: 0, y: 0 }, selected: true, data: { name: 'Pump' } }])
  })
  afterEach(() => {
    state.visible = false
    setNodes([])
    document.body.innerHTML = ''
  })

  it('follows the physiological view’s selection, as the sidebar does, while auto-update is on', async () => {
    const wrapper = mountViewer(true)
    const setup = wrapper.vm.$.setupState
    setup.isAutoUpdating = false
    await flushPromises()
    expect(plotNames(wrapper)).not.toContain('Selection')

    setup.isAutoUpdating = true
    await flushPromises()
    expect(plotNames(wrapper)[0]).toBe('Selection')
    expect(setup.plotId).toBe('__selection__')
    expect(setup.isEditablePlot).toBe(false)
    expect(emptyText()).toContain('Pump has no annotated flows')

    setup.isAutoUpdating = false
    await flushPromises()
    expect(plotNames(wrapper)).not.toContain('Selection')
    wrapper.unmount()
  })
})

describe('SimulationFloatingViewer header overflow menu', () => {
  const { state } = useFloatingViewer()
  // How the header fits is useOverflowMenu's; this is which controls go, and in what order. Each is 30px wide.
  let layout
  beforeEach(() => {
    setActivePinia(createPinia())
    state.visible = true
    layout = stubRowLayout('viewer-head')
  })
  afterEach(() => {
    vi.restoreAllMocks()
    state.visible = false
    document.body.innerHTML = ''
  })

  const menuLabels = (wrapper) => wrapper.vm.$.setupState.moreItems.map((item) => item.label)
  const moreButton = () => document.querySelector('button[aria-label="More viewer actions"]')

  it('moves as few buttons as fit into the menu, the least used first, keeping play and the switch', async () => {
    // Shown, the grip, the picker, the pencil, the spacer, the switch, play, auto-update, sliders, track and back to the
    // tab: ten, or 300px. Four hidden, and the more button shown, makes seven, or 210px; three hidden would make 240px.
    layout.width = 210
    const wrapper = mountViewer(true)
    await flushPromises()

    expect(menuLabels(wrapper)).toEqual([
      expect.stringMatching(/^Turn auto-update (on|off)$/),
      'Show the sliders',
      expect.stringMatching(/^Track this run/),
      'Back to the Simulation tab',
    ])
    expect(moreButton()).not.toBeNull()
    const head = document.querySelector('.viewer-head')
    expect(head.querySelector('.viewer-scope')).not.toBeNull()
    expect(head.querySelector('button[aria-label="Simulate the whole model"]').style.display).not.toBe('none')

    wrapper.vm.$.setupState.moreItems[1].command()
    expect(wrapper.vm.$.setupState.showSliders).toBe(true)
    wrapper.vm.$.setupState.moreItems[3].command()
    expect(state.visible).toBe(false)
    wrapper.unmount()
  })
})
