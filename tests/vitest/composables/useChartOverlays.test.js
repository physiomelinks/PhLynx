import { computed, nextTick, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('uplot', () => ({ default: { pxRatio: 1, rangeNum: (min, max) => [min, max] } }))

const { useChartOverlays } = await import('../../../src/composables/useChartOverlays.js')

const CHROME = { band: 'band', text: 'text' }

/** A uPlot stand-in that places values 1:1 in a 100 by 50 drawing and records what it's drawn. */
function fakePlot() {
  const calls = []
  const record =
    (name) =>
    (...args) =>
      calls.push([name, ...args])
  const ctx = {
    save() {},
    restore() {},
    clip() {},
    rect() {},
    beginPath() {},
    moveTo: record('move'),
    lineTo: record('line'),
    stroke: record('stroke'),
    setLineDash: record('dash'),
    arc: record('arc'),
    fill: record('fill'),
    fillRect: record('fillRect'),
    set fillStyle(value) {
      calls.push(['fillStyle', value])
    },
    set strokeStyle(value) {
      calls.push(['strokeStyle', value])
    },
  }
  return { ctx, calls, bbox: { left: 0, top: 0, width: 100, height: 50 }, valToPos: (value) => value, redraw: vi.fn() }
}

/**
 * Sets up the overlays of a chart with the given props, hiding the reference lines whose keys are given.
 *
 * @param {Object} given
 * @param {string[]} [hidden]
 */
function setUp(given, hidden = []) {
  const props = reactive({ references: [], marker: null, x: {}, ...given })
  const plot = fakePlot()
  const overlays = useChartOverlays({ plot }, props, {
    isHidden: (item) => hidden.includes(item.key),
    colourOf: (item) => `colour${item.slot}`,
    chrome: computed(() => CHROME),
  })
  return { props, plot, overlays }
}

describe('useChartOverlays', () => {
  it('draws a measurement dashed and the run’s value solid, across a window or up the chart, leaving hidden ones out', () => {
    const references = [
      { key: 'obs', role: 'obs', slot: 1, orientation: 'horizontal', from: 2, to: 3, value: 9 },
      { key: 'calc', role: 'calc', slot: 1, orientation: 'horizontal', from: 2, to: 3, value: 4 },
      { key: 'when', role: 'obs', slot: 2, orientation: 'vertical', value: 1.5 },
    ]
    const { plot, overlays } = setUp({ references }, ['calc'])
    overlays.drawReferences(plot)
    expect(plot.calls).toEqual([
      ['strokeStyle', 'colour1'],
      ['dash', [6, 4]],
      ['move', 2, 9],
      ['line', 3, 9],
      ['stroke'],
      ['strokeStyle', 'colour2'],
      ['dash', [6, 4]],
      ['move', 1.5, 0],
      ['line', 1.5, 50],
      ['stroke'],
    ])
  })

  it('draws a recorded series as points, and fits the values to the reference lines shown', () => {
    const references = [
      { key: 'points', slot: 0, orientation: 'points', points: [{ x: 1, y: -3 }] },
      { key: 'peak', role: 'calc', slot: 1, orientation: 'horizontal', from: 0, to: 1, value: 12 },
      { key: 'hidden', role: 'calc', slot: 1, orientation: 'horizontal', from: 0, to: 1, value: 50 },
    ]
    const { plot, overlays } = setUp({ references }, ['hidden'])
    overlays.drawReferences(plot)
    expect(plot.calls.slice(0, 3)).toEqual([['fillStyle', 'colour0'], ['arc', 1, -3, 3, 0, 2 * Math.PI], ['fill']])
    expect(overlays.rangeY(null, 0, 5)).toEqual([-3, 12])
    expect(setUp({}).overlays.rangeY(null, null, null)).toEqual([0, 1])
  })

  it('shades every other sub-experiment, and only with two or more', () => {
    const segments = [
      { from: 0, to: 1 },
      { from: 1, to: 2.5 },
      { from: 2.5, to: 4 },
    ]
    const { plot, overlays } = setUp({ x: { segments } })
    overlays.drawSegments(plot)
    expect(plot.calls).toEqual([
      ['fillStyle', 'band'],
      ['fillRect', 1, 0, 1.5, 50],
    ])
    const single = setUp({ x: { segments: segments.slice(0, 1) } })
    single.overlays.drawSegments(single.plot)
    expect(single.plot.calls).toEqual([])
  })

  it('dims outside the cursor’s window twice over, and marks the cursor within the drawing', () => {
    const { plot, overlays } = setUp({ marker: { value: 2, from: 1, to: 3 } })
    overlays.drawWindow(plot)
    overlays.drawMarker(plot)
    expect(plot.calls.filter(([name]) => name !== 'dash')).toEqual([
      ['fillStyle', 'band'],
      ['fillRect', 0, 0, 1, 50],
      ['fillRect', 3, 0, 97, 50],
      ['fillRect', 0, 0, 1, 50],
      ['fillRect', 3, 0, 97, 50],
      ['strokeStyle', 'text'],
      ['move', 2, 0],
      ['line', 2, 50],
      ['stroke'],
    ])
    const outside = setUp({ marker: { value: 120, from: null, to: null } })
    outside.overlays.drawWindow(outside.plot)
    outside.overlays.drawMarker(outside.plot)
    expect(outside.plot.calls).toEqual([])
  })

  it('redraws the chart as the cursor or its window moves', async () => {
    const { props, plot } = setUp({ marker: { value: 1, from: null, to: null } })
    props.marker = { value: 2, from: null, to: null }
    await nextTick()
    props.marker.from = 0
    await nextTick()
    expect(plot.redraw.mock.calls).toEqual([
      [false, false],
      [false, false],
    ])
  })
})
