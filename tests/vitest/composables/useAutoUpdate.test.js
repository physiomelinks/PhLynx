import { defineComponent, reactive, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const isStale = ref(false)
vi.mock('../../../src/composables/useSimulation', () => ({ useSimulation: () => ({ isStale }) }))
const store = reactive({ status: 'done', results: {} })
vi.mock('../../../src/stores/simulationResultsStore', () => ({ useSimulationResultsStore: () => store }))

const { AUTO_UPDATE_SETTLE_MS, useAutoUpdate } = await import('../../../src/composables/useAutoUpdate.js')

const play = vi.fn()
const canPlay = ref(true)
const isShown = ref(true)
let autoUpdate

const Host = defineComponent({
  setup() {
    autoUpdate = useAutoUpdate({ isActive: () => isShown.value, canPlay, play })
    return () => null
  },
})

describe('useAutoUpdate', () => {
  let wrapper
  beforeEach(() => {
    vi.useFakeTimers()
    play.mockClear()
    isStale.value = false
    canPlay.value = true
    isShown.value = true
    Object.assign(store, { status: 'done', results: {} })
    wrapper = mount(Host)
    autoUpdate.isAutoUpdating.value = true
  })
  afterEach(() => {
    wrapper.unmount()
    vi.useRealTimers()
  })

  /** Marks the results stale, and lets the edits pause. */
  async function editModel() {
    isStale.value = true
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS)
  }

  it('reruns stale results once the edits pause', async () => {
    isStale.value = true
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS - 1)
    expect(play).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('waits for play while off, and remembers being switched', async () => {
    autoUpdate.isAutoUpdating.value = false
    await editModel()
    expect(play).not.toHaveBeenCalled()
    expect(localStorage.getItem('phlynx.autoUpdate')).toBe('false')
  })

  it('waits while the view is hidden, and reruns when it shows again', async () => {
    isShown.value = false
    await editModel()
    expect(play).not.toHaveBeenCalled()
    isShown.value = true
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('reruns once a run going finishes, when the model changed meanwhile', async () => {
    store.status = 'running'
    await editModel()
    expect(play).not.toHaveBeenCalled()
    store.status = 'done'
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('leaves no results, play blocked, or a sweep of a model with ODEs for play', async () => {
    store.results = null
    await editModel()
    canPlay.value = false
    store.results = {}
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS)
    canPlay.value = true
    store.results = { isSweep: true, isSteadyState: false }
    await wrapper.vm.$nextTick()
    vi.advanceTimersByTime(AUTO_UPDATE_SETTLE_MS)
    expect(play).not.toHaveBeenCalled()
  })
})
