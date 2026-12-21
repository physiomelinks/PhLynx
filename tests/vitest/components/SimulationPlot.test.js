import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { getChartZoom, setChartZoom } from '../../../src/services/simulation/chartZoom'

// The plot draws on a canvas, which happy-dom lacks: a stand-in keeps the props it's given.
const setRanges = vi.fn()
vi.mock('@opencor/plot', () => ({
  default: defineComponent({
    name: 'OpenCORPlot',
    props: ['data', 'theme', 'showLegend', 'legendPosition', 'xAxisAlign', 'xAxisSync', 'contextMenuItems'],
    emits: ['rangesUpdated', 'update:legendPosition'],
    setup(_, { expose }) {
      expose({ setRanges })
      return () => h('div', { class: 'fake-plot' })
    },
  }),
}))

const { default: SimulationPlot } = await import('../../../src/components/simulation/SimulationPlot.vue')

let wrapper
afterEach(() => {
  wrapper?.unmount()
  setRanges.mockClear()
})

const X = { label: 'time', unit: 'second', values: [0, 1, 2, 3] }
const SERIES = [{ key: 'v', label: 'V', slot: 0, values: [1, 3, 2, 4] }]

/**
 * Mounts a chart.
 *
 * @param {Object} props - Props beside a chart of V against time.
 * @returns {import('@vue/test-utils').VueWrapper}
 */
const mountPlot = (props = {}) =>
  mount(SimulationPlot, { props: { title: 'V', unit: 'mV', x: X, series: SERIES, ...props }, attachTo: document.body })

const plot = () => wrapper.findComponent({ name: 'OpenCORPlot' })
const traceIds = () => plot().props('data').traces.map((trace) => trace.traceId)


beforeEach(() => setActivePinia(createPinia()))
describe('SimulationPlot', () => {
  it('plots its series and reference lines, titling the x-axis', () => {
    const references = [
      { key: 'peak#obs', label: 'V (obs max)', role: 'obs', slot: 1, orientation: 'horizontal', from: 2, to: 3, value: 9 },
      { key: 'when#obs', label: 'V (obs time)', role: 'obs', slot: 2, orientation: 'vertical', value: 1.5 },
    ]
    wrapper = mountPlot({ references })
    expect(traceIds()).toEqual(['v', 'peak#obs'])
    expect(plot().props('data').xAxis).toEqual({ title: 'time (s)' })
    expect(wrapper.find('.plot-unit').text()).toBe('mV')
    expect(plot().props('theme')).toBe('light')
    expect(plot().props('showLegend')).toBe(true)
    expect(wrapper.find('.plot-area').attributes('aria-label')).toBe('Chart of V, in mV, against time from 0 to 3 second')
  })

  it('shows no legend for a single line, which the title names', () => {
    wrapper = mountPlot()
    expect(plot().props('showLegend')).toBe(false)
  })

  it('puts the legend where asked, and keeps it where the user moves it', async () => {
    wrapper = mountPlot()
    expect(plot().props('legendPosition')).toBe('right')
    await wrapper.setProps({ legendPosition: 'bottom' })
    expect(plot().props('legendPosition')).toBe('bottom')
    plot().vm.$emit('update:legendPosition', 'top')
    await wrapper.vm.$nextTick()
    expect(plot().props('legendPosition')).toBe('top')
  })

  it('sizes the drawing to its height, or to its container when filling', async () => {
    wrapper = mountPlot({ height: 300 })
    expect(wrapper.find('.plot-area').attributes('style')).toContain('height: 300px')
    await wrapper.setProps({ fill: true })
    expect(wrapper.find('.plot-area').attributes('style')).toBeUndefined()
  })

  it('plots every run’s lines, named by their variables, the tracked runs’ under the live run’s', () => {
    const live = [
      { key: 'a::x', label: 'a/x', slot: 0, values: [1, 2, 3, 4], run: null },
      { key: 'a::y', label: 'a/y', slot: 1, values: [4, 3, 2, 1], run: null },
    ]
    const tracked = live.map((item) => ({ ...item, key: `run_1::${item.key}`, label: `${item.label} [#1]`, run: { number: 1, name: null, dash: [8, 4] } }))
    wrapper = mountPlot({ series: [...live, ...tracked] })
    expect(plot().props('data').traces.map((trace) => trace.name)).toEqual(['x [#1]', 'y [#1]', 'x', 'y'])
    expect(plot().props('showLegend')).toBe(true)
  })

  it('says what a sweep of a model with ODEs read from each run, after its parameter', () => {
    wrapper = mountPlot({ title: 'cell/I', unit: 'nA', x: { label: 'clamp/V', unit: 'mV', values: [-80, 0], isSweep: true, readout: 'min' } })
    expect(wrapper.find('.plot-title-against').text()).toBe('vs clamp/V (min of each run)')
  })

  it('lists a steady state’s values, as there is no time to plot them against', () => {
    wrapper = mountPlot({
      title: 'lever/y, lever/z',
      titleParts: [
        { component: 'lever', name: 'y', slot: 0 },
        { component: 'lever', name: 'z', slot: 1 },
      ],
      unit: 'metre',
      x: { label: '', unit: '', values: new Float64Array(), isSteadyState: true },
      series: [
        { key: 'lever::y', label: 'lever/y', slot: 0, values: new Float64Array([6]) },
        { key: 'lever::z', label: 'lever/z', slot: 1, values: new Float64Array([0.123456789]) },
      ],
    })
    expect(wrapper.find('.plot-unit').text()).toBe('m')
    const rows = wrapper.findAll('.plot-values li').map((row) => [row.find('.plot-values-label').text(), row.find('.plot-values-value').text()])
    expect(rows).toEqual([
      ['lever/y', '6'],
      ['lever/z', '0.12346'],
    ])
    expect(plot().exists()).toBe(false)
  })
})

describe('SimulationPlot: linked charts', () => {
  it('lines up and links charts with the same sync key, but not a phase plot', () => {
    wrapper = mountPlot({ syncKey: 'panel' })
    const other = mountPlot({ syncKey: 'panel' })
    const group = plot().props('xAxisAlign')
    expect(typeof group).toBe('symbol')
    expect(plot().props('xAxisSync')).toBe(group)
    expect(other.findComponent({ name: 'OpenCORPlot' }).props('xAxisAlign')).toBe(group)
    other.unmount()

    const phase = mountPlot({ syncKey: 'panel', x: { ...X, isPhase: true } })
    expect(phase.findComponent({ name: 'OpenCORPlot' }).props('xAxisAlign')).toBeUndefined()
    phase.unmount()
  })

  it('unlinks a chart from the X axis’s context submenu', async () => {
    wrapper = mountPlot({ syncKey: 'panel' })
    const items = plot().props('contextMenuItems')([{ id: 'xAxis', items: [{ id: 'grid' }, { id: 'syncHoverTooltip' }] }])
    const linked = items[0].items[1]
    expect(linked).toMatchObject({ label: 'Linked', checked: true })
    linked.command()
    await wrapper.vm.$nextTick()
    expect(plot().props('xAxisSync')).toBeUndefined()
    expect(plot().props('xAxisAlign')).toBeDefined()
  })

  it('adds nothing to the context menu of a chart on its own', () => {
    wrapper = mountPlot()
    const items = [{ id: 'xAxis', items: [{ id: 'grid' }] }]
    expect(plot().props('contextMenuItems')(items)[0].items).toHaveLength(1)
  })
})

describe('SimulationPlot: zoom', () => {
  it('keeps the x zoom by the chart’s name, and gives it back to a new chart', async () => {
    setChartZoom('chart', null)
    wrapper = mountPlot({ zoomKey: 'chart' })
    await wrapper.vm.$nextTick()
    plot().vm.$emit('rangesUpdated', { x: [1, 2], y: [0, 5], zoomed: { x: true, y: false } })
    expect(getChartZoom('chart')).toEqual({ min: 1, max: 2 })
    wrapper.unmount()

    wrapper = mountPlot({ zoomKey: 'chart' })
    await wrapper.vm.$nextTick()
    expect(setRanges).toHaveBeenCalledWith({ x: [1, 2] })

    plot().vm.$emit('rangesUpdated', { x: [0, 3], y: [0, 5], zoomed: { x: false, y: false } })
    expect(getChartZoom('chart')).toBeNull()
  })

  it('forgets a zoom the values no longer reach', async () => {
    setChartZoom('chart', { min: 10, max: 20 })
    wrapper = mountPlot({ zoomKey: 'chart' })
    await wrapper.vm.$nextTick()
    expect(setRanges).not.toHaveBeenCalled()
    expect(getChartZoom('chart')).toBeNull()
  })
})
