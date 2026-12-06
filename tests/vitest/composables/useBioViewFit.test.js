import { defineComponent, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { useBioViewFit } from '../../../src/composables/useBioViewFit.js'

const node = (id, x = 0) => ({ id, position: { x, y: 0 }, width: 100, height: 50, data: { name: id } })

/** Mounts a component that fits a view of one node, a, as BioFlow does, with a view remembered if given. */
function mountFit({ remembered = null } = {}) {
  const nodes = ref([node('a')])
  const bioNodes = ref([node('a')])
  const laidOutNodes = ref([node('a')])
  const viewport = ref({ x: 1, y: 2, zoom: 0.5 })
  let moveStart
  const flow = {
    viewport,
    fitView: vi.fn(),
    setViewport: vi.fn(),
    onMoveStart: (handler) => (moveStart = handler),
  }
  const viewMode = { bioViewport: remembered }
  const history = { isReplaying: false }
  let fit
  const Host = defineComponent({
    setup() {
      fit = useBioViewFit({
        nodes,
        bioNodes,
        laidOutNodes,
        flow,
        viewMode,
        history,
        fitViewParams: () => ({ padding: 0.2 }),
      })
      return () => null
    },
  })
  const wrapper = mount(Host)
  return { ...fit, nodes, bioNodes, laidOutNodes, flow, viewMode, history, wrapper, moveStart: (e) => moveStart(e) }
}

/** Moves the laid-out node, changing the layout's extent, and waits for the refit. */
async function settle(laidOutNodes, x) {
  laidOutNodes.value = [node('a', x)]
  await nextTick()
  await nextTick()
}

describe('useBioViewFit', () => {
  it('fits the view once there is something to show, and again as the layout settles', async () => {
    const { onNodesInitialized, onPaneReady, flow, laidOutNodes, wrapper } = mountFit()
    onPaneReady()
    onNodesInitialized()
    expect(flow.fitView).toHaveBeenCalledOnce()
    expect(flow.fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 })
    await settle(laidOutNodes, 40)
    expect(flow.fitView).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('leaves an empty view to be fitted once something is in it', () => {
    const { onPaneReady, bioNodes, flow, wrapper } = mountFit()
    bioNodes.value = []
    onPaneReady()
    expect(flow.fitView).not.toHaveBeenCalled()
    bioNodes.value = [node('a')]
    onPaneReady()
    expect(flow.fitView).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('stops fitting once the user pans or zooms, or a drag chooses the view, but not for a programmatic move', async () => {
    const { onPaneReady, flow, laidOutNodes, moveStart, wrapper } = mountFit()
    onPaneReady()
    moveStart({ event: null })
    await settle(laidOutNodes, 40)
    expect(flow.fitView).toHaveBeenCalledTimes(2)
    moveStart({ event: {} })
    await settle(laidOutNodes, 80)
    expect(flow.fitView).toHaveBeenCalledTimes(2)
    wrapper.unmount()

    const other = mountFit()
    other.onPaneReady()
    other.chooseView()
    await settle(other.laidOutNodes, 40)
    expect(other.flow.fitView).toHaveBeenCalledOnce()
    other.wrapper.unmount()
  })

  it('never refits for an undo or redo', async () => {
    const { onPaneReady, flow, laidOutNodes, history, wrapper } = mountFit()
    onPaneReady()
    history.isReplaying = true
    await settle(laidOutNodes, 40)
    expect(flow.fitView).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('neither sets nor fits a view kept where it is', async () => {
    const { onPaneReady, keepView, flow, laidOutNodes, wrapper } = mountFit()
    keepView()
    onPaneReady()
    await settle(laidOutNodes, 40)
    expect(flow.fitView).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('remembers the view as it was left, and puts it back over the same instances, fitting no more', async () => {
    const first = mountFit()
    first.onPaneReady()
    first.wrapper.unmount()
    expect(first.viewMode.bioViewport).toEqual({ x: 1, y: 2, zoom: 0.5, key: 'a=a' })

    const again = mountFit({ remembered: first.viewMode.bioViewport })
    again.onPaneReady()
    expect(again.flow.setViewport).toHaveBeenCalledWith(first.viewMode.bioViewport)
    expect(again.flow.fitView).not.toHaveBeenCalled()
    await settle(again.laidOutNodes, 40)
    expect(again.flow.fitView).not.toHaveBeenCalled()
    again.wrapper.unmount()

    const elsewhere = mountFit({ remembered: { x: 0, y: 0, zoom: 1, key: 'b=b' } })
    elsewhere.onPaneReady()
    expect(elsewhere.flow.setViewport).not.toHaveBeenCalled()
    expect(elsewhere.flow.fitView).toHaveBeenCalledOnce()
    elsewhere.wrapper.unmount()
  })

  it('forgets an empty view, and fits again once the workspace behind it is replaced', async () => {
    const { onPaneReady, bioNodes, flow, viewMode, wrapper, moveStart } = mountFit()
    onPaneReady()
    moveStart({ event: {} })
    bioNodes.value = []
    bioNodes.value = [node('a')]
    onPaneReady()
    expect(flow.fitView).toHaveBeenCalledTimes(2)
    bioNodes.value = []
    wrapper.unmount()
    expect(viewMode.bioViewport).toBeNull()
  })
})
