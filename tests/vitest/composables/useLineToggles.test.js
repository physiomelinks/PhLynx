import { computed, reactive } from 'vue'
import { describe, expect, it } from 'vitest'

import { useLineToggles } from '../../../src/composables/useLineToggles.js'

const X = { label: 'time', unit: 'second', values: [0, 1] }

/**
 * Sets up the toggles of a chart with the given props, as SimulationPlot does.
 *
 * @param {Object} given - Props beside the defaults.
 */
function setUp(given) {
  const props = reactive({ titleParts: null, x: X, ...given })
  const readoutOrder = computed(() => [...props.series].sort((a, b) => (a.run?.number ?? 0) - (b.run?.number ?? 0)))
  return { props, toggles: useLineToggles(props, { readoutOrder }) }
}

const TWO_LINES = [
  { key: 'a/x', label: 'a/x', slot: 0, run: null },
  { key: 'b/y', label: 'b/y', slot: 1, run: null },
]
const TITLE_PARTS = [{ name: 'x' }, { name: 'y' }]

describe('useLineToggles', () => {
  it('puts the toggles in the title when it names each line', () => {
    const { toggles } = setUp({ series: TWO_LINES, titleParts: TITLE_PARTS })
    expect(toggles.titleNamesLines.value).toBe(true)
    expect(toggles.titleToggles.value).toEqual(TWO_LINES)
  })

  it('offers no toggles when the title names the plot, the plot’s legend hiding lines', () => {
    const { toggles } = setUp({ series: TWO_LINES })
    expect(toggles.titleToggles.value).toEqual([])
    expect(toggles.runKey.value).toEqual([])
  })

  it('hides a line clicked and shows it again', () => {
    const { toggles } = setUp({ series: TWO_LINES, titleParts: TITLE_PARTS })
    toggles.toggleSeries(TWO_LINES[1])
    expect(toggles.isHidden(TWO_LINES[1])).toBe(true)
    expect(toggles.isLineHidden(TWO_LINES[1])).toBe(true)
    expect(toggles.toggleHint(TWO_LINES[1])).toBe('Show b/y')
    toggles.toggleSeries(TWO_LINES[1])
    expect(toggles.toggleHint(TWO_LINES[1])).toBe('Hide b/y')
  })

  it('with tracked runs, toggles a variable’s lines together and each run’s lines from the Runs key', () => {
    const run = { number: 2, name: 'Fast', dash: [4, 4] }
    const series = [
      { key: 'x#2', liveKey: 'x', label: 'x', slot: 0, run },
      { key: 'x', label: 'x', slot: 0, run: null },
      { key: 'y', label: 'y', slot: 1, run: null },
    ]
    const { toggles } = setUp({ series, titleParts: [{ key: 'x', name: 'x' }, { key: 'y', name: 'y' }] })
    expect(toggles.hasRuns.value).toBe(true)
    expect(toggles.runKey.value.map((item) => [item.key, item.label])).toEqual([
      ['run:0', 'Live'],
      ['run:2', 'Fast'],
    ])
    expect(toggles.titleToggles.value.map((item) => item.key)).toEqual(['x', 'y'])
    toggles.toggleSeries(toggles.titleToggles.value[0])
    expect(series.map(toggles.isLineHidden)).toEqual([true, true, false])
    toggles.toggleSeries(toggles.runKey.value[0])
    expect(toggles.hiddenKeysOf(series[0])).toEqual(['x', 'run:2'])
    expect(series.map(toggles.isLineHidden)).toEqual([true, true, true])
  })

  it('forgets hidden lines no name on the chart can show again, keeping them while the chart has none', () => {
    const { props, toggles } = setUp({ series: TWO_LINES, titleParts: TITLE_PARTS })
    toggles.toggleSeries(TWO_LINES[1])
    props.series = []
    toggles.pruneHidden()
    expect([...toggles.hiddenKeys.value]).toEqual(['b/y'])
    props.series = [TWO_LINES[0], { key: 'c/z', label: 'c/z', slot: 2, run: null }]
    toggles.pruneHidden()
    expect([...toggles.hiddenKeys.value]).toEqual([])
  })
})
