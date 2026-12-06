import { computed, reactive } from 'vue'
import { describe, expect, it } from 'vitest'

import { useChartReadout } from '../../../src/composables/useChartReadout.js'

/**
 * Sets up the readout of a chart with the given props, as SimulationPlot does, with the series whose keys are given
 * hidden.
 *
 * @param {Object} given
 * @param {string[]} [hidden]
 */
function setUp(given, hidden = []) {
  const props = reactive(given)
  const readoutOrder = computed(() => [...props.series].sort((a, b) => (a.run?.number ?? 0) - (b.run?.number ?? 0)))
  const hasRuns = computed(() => props.series.some((item) => item.run))
  const readout = useChartReadout(props, {
    readoutOrder,
    hasRuns,
    hiddenKeysOf: (series) => [series.liveKey ?? series.key, `run:${series.run?.number ?? 0}`],
    isLineHidden: (series) => hidden.includes(series.key),
    colourOf: (item) => `colour${item.slot}`,
  })
  return { props, ...readout }
}

/**
 * A uPlot stand-in with its cursor where given, its drawing 30 pixels in and wide enough for the readout on the right,
 * placing values 1:1.
 *
 * @param {Object} cursor
 * @param {Array} data
 */
const fakePlot = (cursor, data) => ({
  cursor,
  data,
  over: { offsetLeft: 30, offsetTop: 4 },
  root: { clientWidth: 1000 },
  valToPos: (value) => value,
})

const TIME = { label: 'time', unit: 'second', values: [0, 1, 2] }

describe('useChartReadout', () => {
  it('reads out each line’s value at the cursor, with the time and its unit, beside the cursor', () => {
    const series = [
      { key: 'y', label: 'b/y', slot: 1, values: [4, 5, 6], run: null },
      { key: 'x', label: 'a/x', slot: 0, values: [1, 2, 3], run: null },
    ]
    const { readout, updateReadout } = setUp({ x: TIME, series })
    updateReadout(fakePlot({ idx: 1, left: 10 }, [TIME.values]))
    expect(readout.value).toEqual({
      left: 52,
      top: 10,
      time: '1 s',
      rows: [
        { key: 'y', hiddenBy: ['y', 'run:0'], label: 'b/y', run: null, colour: 'colour1', dash: null, value: '5' },
        { key: 'x', hiddenBy: ['x', 'run:0'], label: 'a/x', run: null, colour: 'colour0', dash: null, value: '2' },
      ],
    })
    updateReadout(fakePlot({ idx: null, left: -10 }, [TIME.values]))
    expect(readout.value).toBeNull()
  })

  it('names the sub-experiment a time falls in, the later at a boundary, and each run apart from its variable', () => {
    const x = {
      ...TIME,
      segments: [
        { from: 0, to: 1, number: 1 },
        { from: 1, to: 2, number: 2 },
      ],
    }
    const series = [
      {
        key: 'v#3',
        liveKey: 'v',
        label: 'V',
        variableLabel: 'V',
        slot: 0,
        values: [1, 1, 1],
        run: { number: 3, name: '', dash: [2, 2] },
      },
      { key: 'v', label: 'V', variableLabel: 'V', slot: 0, values: [2, 2, 2], run: null },
    ]
    const { readout, updateReadout, xUnit } = setUp({ x, series })
    updateReadout(fakePlot({ idx: 1, left: 0 }, [TIME.values]))
    expect(readout.value.time).toBe('1 s · sub 2')
    expect(readout.value.rows.map(({ label, run, dash }) => [label, run, dash])).toEqual([
      [null, 'Live', null],
      [null, '#3', [2, 2]],
    ])
    expect(xUnit()).toBe('s')
  })

  it('reads out a phase plot’s points nearest the cursor, with when in the run the nearest is, leaving hidden lines out', () => {
    const x = {
      label: 'a/x',
      unit: 'mM',
      isPhase: true,
      values: [0, 10, 20],
      run: { label: 'env/time', unit: 'second', values: [0, 1, 2] },
    }
    const series = [
      { key: 'y', label: 'a/y', slot: 0, values: [0, 10, 20], run: null },
      { key: 'z', label: 'a/z', slot: 1, values: [5, 5, 5], xValues: [0, 30, 60], run: null },
      { key: 'w', label: 'a/w', slot: 2, values: [1, 1, 1], run: null },
    ]
    const { readout, updateReadout, xValuesOf } = setUp({ x, series }, ['w'])
    expect(xValuesOf(series[1])).toEqual([0, 30, 60])
    expect(xValuesOf(series[0])).toEqual([0, 10, 20])
    updateReadout(fakePlot({ left: 11, top: 9, idxs: [null, 1, 0, 1] }, []))
    expect(readout.value.time).toBe('x 10 mM · time 1 s')
    expect(readout.value.rows.map(({ key, value }) => [key, value])).toEqual([
      ['y', '10'],
      ['z', '5'],
    ])
    updateReadout(fakePlot({ left: 11, top: 9, idxs: [null, null, null, 1] }, []))
    expect(readout.value).toBeNull()
  })

  it('finds a phase plot series’ point nearest the cursor, within reach', () => {
    const { nearestPhasePoint } = setUp({ x: { isPhase: true, values: [] }, series: [] })
    const plot = fakePlot({ left: 11, top: 9 }, [
      null,
      [
        [0, 10, 20],
        [0, 10, 20],
      ],
    ])
    expect(nearestPhasePoint(plot, 1)).toBe(1)
    expect(nearestPhasePoint(plot, 0)).toBeNull()
    expect(nearestPhasePoint(fakePlot({ left: 500, top: 500 }, plot.data), 1)).toBeNull()
  })
})
