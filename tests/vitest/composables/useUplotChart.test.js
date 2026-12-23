import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

// uPlot draws on a canvas, which happy-dom lacks: a stand-in keeps what it's given.
const charts = []
vi.mock('uplot', () => {
  class FakePlot {
    constructor(options, data, target) {
      Object.assign(this, { options, data, target, width: options.width, height: options.height, destroyed: false })
      this.setSize = vi.fn(({ width, height }) => Object.assign(this, { width, height }))
      charts.push(this)
    }
    destroy() {
      this.destroyed = true
    }
  }
  return { default: FakePlot }
})

// The observers made, each with the callback it calls on a resize and the elements it watches.
const observers = []
globalThis.ResizeObserver = class {
  constructor(callback) {
    Object.assign(this, { callback, observed: [], disconnected: false })
    observers.push(this)
  }
  observe(element) {
    this.observed.push(element)
  }
  disconnect() {
    this.disconnected = true
  }
}

const { useUplotChart } = await import('../../../src/composables/useUplotChart.js')

let wrapper
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  charts.length = 0
  observers.length = 0
})

/**
 * Mounts a component that keeps a chart of the given height in a div, drawing it by `create`.
 *
 * @param {Object} [options]
 * @param {import('vue').Ref<number>} [options.height]
 * @param {import('vue').Ref<boolean>} [options.hasElement] - Whether the chart's div is rendered.
 */
function mountChart({ height = ref(200), hasElement = ref(true) } = {}) {
  let chart
  const draw = vi.fn(() =>
    chart.create(
      (width) => ({ width, height: height.value }),
      () => [[0, 1]],
    ),
  )
  const Host = defineComponent({
    setup() {
      const chartEl = ref(null)
      chart = useUplotChart(chartEl, { draw, height: () => height.value })
      return () => (hasElement.value ? h('div', { ref: chartEl }) : h('p'))
    },
  })
  wrapper = mount(Host, { attachTo: document.body })
  return { chart, draw, height, hasElement }
}

describe('useUplotChart', () => {
  it('draws the chart as the component mounts, at its element’s width or 300 pixels', () => {
    const { chart, draw } = mountChart()
    expect(draw).toHaveBeenCalledTimes(1)
    expect(charts).toHaveLength(1)
    expect(chart.plot).toBe(charts[0])
    // happy-dom lays nothing out, so the element has no width.
    expect(charts[0].options.width).toBe(300)
    expect(charts[0].target).toBe(wrapper.element)
    expect(observers[0].observed).toEqual([wrapper.element])
  })

  it('replaces the chart on each create, destroying the one before', () => {
    const { chart } = mountChart()
    const first = chart.plot
    const second = chart.create(
      () => ({ width: 10 }),
      () => [],
    )
    expect(first.destroyed).toBe(true)
    expect(chart.plot).toBe(second)
    expect(charts).toHaveLength(2)
  })

  it('creates nothing without the element, forgetting the chart it had', async () => {
    const { chart, hasElement } = mountChart()
    const first = chart.plot
    hasElement.value = false
    await wrapper.vm.$nextTick()
    expect(
      chart.create(
        () => ({}),
        () => [],
      ),
    ).toBeNull()
    expect(first.destroyed).toBe(true)
    expect(chart.plot).toBeNull()
  })

  it('resizes the chart as its element’s width or the drawing’s height changes, and not otherwise', () => {
    const { chart, height } = mountChart()
    const resize = (width) => observers[0].callback([{ contentRect: { width } }])
    resize(300.6)
    expect(chart.plot.setSize).not.toHaveBeenCalled()
    resize(0)
    expect(chart.plot.setSize).not.toHaveBeenCalled()
    resize(420.9)
    expect(chart.plot.setSize).toHaveBeenLastCalledWith({ width: 420, height: 200 })
    height.value = 260
    resize(420)
    expect(chart.plot.setSize).toHaveBeenLastCalledWith({ width: 420, height: 260 })
    expect(chart.plot.setSize).toHaveBeenCalledTimes(2)
  })

  it('watches a new element when asked', async () => {
    const { chart, hasElement } = mountChart()
    hasElement.value = false
    await wrapper.vm.$nextTick()
    chart.observe()
    expect(observers[0].observed).toHaveLength(1)
    hasElement.value = true
    await wrapper.vm.$nextTick()
    chart.observe()
    expect(observers[0].observed).toEqual([expect.anything(), wrapper.element])
  })

  it('stops watching and destroys the chart as the component unmounts', () => {
    const { chart } = mountChart()
    const plot = chart.plot
    wrapper.unmount()
    wrapper = null
    expect(observers[0].disconnected).toBe(true)
    expect(plot.destroyed).toBe(true)
    expect(chart.plot).toBeNull()
  })
})
