import { afterEach, describe, expect, it, vi } from 'vitest'

import { useChartZoom } from '../../../src/composables/useChartZoom.js'
import { getChartZoom, setChartZoom } from '../../../src/services/simulation/chartZoom.js'

const KEY = 'test-chart'

afterEach(() => setChartZoom(KEY, null))

/**
 * A chart of times 0 to 10 scaled from `min` to `max`, as useUplotChart holds it.
 *
 * @param {number} [min]
 * @param {number} [max]
 */
function fakeChart(min = 0, max = 10) {
  const plot = { data: [[0, 5, 10]], scales: { x: { min, max } }, setScale: vi.fn() }
  return { plot }
}

describe('useChartZoom', () => {
  it('keeps the range the viewer zooms into by the chart’s name, and forgets it as they zoom out', () => {
    const chart = fakeChart(2, 4)
    const { recordZoom } = useChartZoom(chart, { zoomKey: KEY, x: {} })
    recordZoom(chart.plot, 'x')
    expect(getChartZoom(KEY)).toEqual({ min: 2, max: 4 })
    chart.plot.scales.x = { min: 0, max: 10 }
    recordZoom(chart.plot, 'x')
    expect(getChartZoom(KEY)).toBeNull()
  })

  it('ignores other scales, a phase plot, and the scale changes of its own updates', () => {
    const chart = fakeChart(2, 4)
    const { recordZoom, keepingZoom } = useChartZoom(chart, { zoomKey: KEY, x: {} })
    recordZoom(chart.plot, 'y')
    expect(getChartZoom(KEY)).toBeNull()
    keepingZoom(() => recordZoom(chart.plot, 'x'))
    expect(getChartZoom(KEY)).toBeNull()
    useChartZoom(chart, { zoomKey: KEY, x: { isPhase: true } }).recordZoom(chart.plot, 'x')
    expect(getChartZoom(KEY)).toBeNull()
  })

  it('sets the kept zoom again after an update, from a chart of the same name built before', () => {
    setChartZoom(KEY, { min: 1, max: 3 })
    const chart = fakeChart()
    const update = vi.fn()
    useChartZoom(chart, { zoomKey: KEY, x: {} }).keepingZoom(update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(chart.plot.setScale).toHaveBeenCalledWith('x', { min: 1, max: 3 })
  })

  it('forgets a zoom the new values no longer reach', () => {
    setChartZoom(KEY, { min: 20, max: 30 })
    const chart = fakeChart()
    useChartZoom(chart, { zoomKey: KEY, x: {} }).keepingZoom(() => {})
    expect(chart.plot.setScale).not.toHaveBeenCalled()
    expect(getChartZoom(KEY)).toBeNull()
  })

  it('sets no zoom without a chart, or on a phase plot', () => {
    setChartZoom(KEY, { min: 1, max: 3 })
    expect(() => useChartZoom({ plot: null }, { zoomKey: KEY, x: {} }).keepingZoom(() => {})).not.toThrow()
    const chart = fakeChart()
    useChartZoom(chart, { zoomKey: KEY, x: { isPhase: true } }).keepingZoom(() => {})
    expect(chart.plot.setScale).not.toHaveBeenCalled()
  })

  it('passes a press, its release and a double-click on to the charts it moves with, unless shift was held', () => {
    const { noteZoomAlone, passesOn } = useChartZoom(fakeChart(), { zoomKey: null, x: {} })
    noteZoomAlone({ shiftKey: true })
    expect(['mousedown', 'mouseup', 'dblclick', 'mousemove'].map(passesOn)).toEqual([false, false, false, true])
    noteZoomAlone({ shiftKey: false })
    expect(['mousedown', 'mouseup', 'dblclick'].map(passesOn)).toEqual([true, true, true])
  })
})
