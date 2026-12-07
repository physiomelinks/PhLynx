import { computed, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { useLineToggles } from '../../../src/composables/useLineToggles.js'

const X = { label: 'time', unit: 'second', values: [0, 1] }

/**
 * Sets up the toggles of a chart with the given props, as SimulationPlot does.
 *
 * @param {Object} given - Props beside the defaults.
 */
function setUp(given) {
  const props = reactive({ titleParts: null, references: [], x: X, ...given })
  const chart = { plot: { setSeries: vi.fn() } }
  const refit = vi.fn()
  const readoutOrder = computed(() => [...props.series].sort((a, b) => (a.run?.number ?? 0) - (b.run?.number ?? 0)))
  return { props, chart, refit, toggles: useLineToggles(chart, props, { readoutOrder, refit }) }
}

const TWO_LINES = [
  { key: 'a/x', label: 'a/x', slot: 0, run: null },
  { key: 'b/y', label: 'b/y', slot: 1, run: null },
]

describe('useLineToggles', () => {
  it('puts the toggles in the title when it names each line, and keys nothing', () => {
    const { toggles } = setUp({ series: TWO_LINES, titleParts: [{ name: 'x' }, { name: 'y' }] })
    expect(toggles.titleNamesLines.value).toBe(true)
    expect(toggles.titleToggles.value).toEqual(TWO_LINES)
    expect(toggles.keyed.value).toEqual([])
  })

  it('keys the lines when the title names the plot, and a single line only beside reference lines', () => {
    expect(setUp({ series: TWO_LINES }).toggles.keyed.value).toEqual(TWO_LINES)
    expect(setUp({ series: TWO_LINES.slice(0, 1) }).toggles.keyed.value).toEqual([])
    const reference = { key: 'peak#obs', label: 'peak', role: 'obs', slot: 2, value: 1 }
    expect(setUp({ series: TWO_LINES.slice(0, 1), references: [reference] }).toggles.keyed.value).toEqual([
      TWO_LINES[0],
      reference,
    ])
  })

  it('hides a line clicked and shows it again, on the chart, the zoom left alone', () => {
    const { toggles, chart, refit } = setUp({ series: TWO_LINES })
    toggles.toggleSeries(TWO_LINES[1])
    expect(toggles.isHidden(TWO_LINES[1])).toBe(true)
    expect(toggles.toggleHint(TWO_LINES[1])).toBe('Show b/y')
    expect(chart.plot.setSeries).toHaveBeenLastCalledWith(2, { show: false })
    toggles.toggleSeries(TWO_LINES[1])
    expect(chart.plot.setSeries).toHaveBeenLastCalledWith(2, { show: true })
    expect(toggles.toggleHint(TWO_LINES[1])).toBe('Hide b/y')
    expect(refit).not.toHaveBeenCalled()
  })

  it('refits the values as a reference line is hidden, naming its value', () => {
    const reference = { key: 'peak#obs', label: 'peak', role: 'obs', slot: 2, value: 1.5 }
    const { toggles, chart, refit } = setUp({ series: TWO_LINES, references: [reference] })
    expect(toggles.toggleHint(reference)).toBe('Hide peak: 1.5')
    toggles.toggleSeries(reference)
    expect(refit).toHaveBeenCalledTimes(1)
    expect(chart.plot.setSeries).not.toHaveBeenCalled()
  })

  it('with tracked runs, toggles a variable’s lines together and each run’s lines from the Runs key', () => {
    const run = { number: 2, name: 'Fast', dash: [4, 4] }
    const series = [
      { key: 'x#2', liveKey: 'x', label: 'x', slot: 0, run },
      { key: 'x', label: 'x', slot: 0, run: null },
      { key: 'y', label: 'y', slot: 1, run: null },
    ]
    const { toggles, chart } = setUp({ series })
    expect(toggles.hasRuns.value).toBe(true)
    expect(toggles.runKey.value.map((item) => [item.key, item.label])).toEqual([
      ['run:0', 'Live'],
      ['run:2', 'Fast'],
    ])
    expect(toggles.keyed.value.map((item) => item.key)).toEqual(['x', 'y'])
    toggles.toggleSeries(toggles.keyed.value[0])
    expect(chart.plot.setSeries.mock.calls).toEqual([
      [1, { show: false }],
      [2, { show: false }],
    ])
    toggles.toggleSeries(toggles.runKey.value[0])
    // The live run's y goes too; its x was hidden already.
    expect(chart.plot.setSeries).toHaveBeenLastCalledWith(3, { show: false })
    expect(toggles.hiddenKeysOf(series[0])).toEqual(['x', 'run:2'])
    expect(series.map(toggles.isLineHidden)).toEqual([true, true, true])
  })

  it('forgets hidden lines no name on the chart can show again, keeping them while the chart has none', () => {
    const { props, toggles } = setUp({ series: TWO_LINES })
    toggles.toggleSeries(TWO_LINES[1])
    props.series = []
    toggles.pruneHidden()
    expect([...toggles.hiddenKeys.value]).toEqual(['b/y'])
    props.series = [TWO_LINES[0], { key: 'c/z', label: 'c/z', slot: 2, run: null }]
    toggles.pruneHidden()
    expect([...toggles.hiddenKeys.value]).toEqual([])
  })

  it('hides lines without a chart drawn', () => {
    const { toggles, chart } = setUp({ series: TWO_LINES })
    chart.plot = null
    toggles.toggleSeries(TWO_LINES[0])
    expect(toggles.isHidden(TWO_LINES[0])).toBe(true)
  })
})
