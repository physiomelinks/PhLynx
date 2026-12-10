import { describe, expect, it } from 'vitest'

import { runLineType, shortNames, spanGaps, stepValues, toFloat64, toPlotData, xAxisTitle } from '../../../../src/services/simulation/plotData'
import { SERIES_COLOURS } from '../../../../src/services/simulation/seriesSlots'
import { RUN_DASHES, fadeColour } from '../../../../src/services/simulation/trackedRuns'

const x = { label: 't', unit: 'second', values: [0, 1, 2] }
const line = (overrides = {}) => ({ key: 'a', label: 'a', slot: 0, values: [1, 2, 3], run: null, ...overrides })

describe('toFloat64', () => {
  it('turns missing values into gaps', () => {
    expect([...toFloat64([1, null, undefined, 4])]).toEqual([1, NaN, NaN, 4])
  })
})

describe('stepValues', () => {
  it('holds each value until the next point', () => {
    const stepped = stepValues(Float64Array.of(0, 1, 2), Float64Array.of(5, 6, 7))
    expect([...stepped.x]).toEqual([0, 1, 1, 2, 2])
    expect([...stepped.y]).toEqual([5, 5, 6, 6, 7])
  })
})

describe('spanGaps', () => {
  it('drops points with a gap in either value', () => {
    const kept = spanGaps(Float64Array.of(0, 1, NaN, 3), Float64Array.of(1, NaN, 3, 4))
    expect([...kept.x]).toEqual([0, 3])
    expect([...kept.y]).toEqual([1, 4])
  })
})

describe('runLineType', () => {
  it('gives each run dash a line type', () => {
    expect(RUN_DASHES.map(runLineType)).toEqual(['dash', 'dot', 'dashDot', 'dash', 'dashDotDot'])
  })
})

describe('toPlotData', () => {
  it('plots a series against the run, coloured by its slot, without markers', () => {
    const [trace] = toPlotData({ x, series: [line()] }).traces
    expect([...trace.x]).toEqual([0, 1, 2])
    expect([...trace.y]).toEqual([1, 2, 3])
    expect(trace).toMatchObject({ name: 'a', traceId: 'a', line: { color: SERIES_COLOURS.light[0] }, marker: { type: 'none' } })
  })

  it('uses the dark theme colours', () => {
    const [trace] = toPlotData({ x, series: [line()], isDark: true }).traces
    expect(trace.line.color).toBe(SERIES_COLOURS.dark[0])
  })

  it('carries a line on across the gaps another run leaves', () => {
    const [trace] = toPlotData({ x, series: [line({ values: [1, null, 3] })] }).traces
    expect([...trace.x]).toEqual([0, 2])
  })

  it('steps a protocol input', () => {
    const [trace] = toPlotData({ x, series: [line({ isStepped: true })] }).traces
    expect([...trace.y]).toEqual([1, 1, 2, 2, 3])
  })

  it('plots a phase series against its own x values, keeping its gaps', () => {
    const phase = { ...x, isPhase: true }
    const [trace] = toPlotData({ x: phase, series: [line({ xValues: [5, null, 7] })] }).traces
    expect([...trace.x]).toEqual([5, NaN, 7])
  })

  it('fades and dashes a tracked run, drawn under the live run', () => {
    const tracked = line({ key: 'b', run: { number: 2, name: null, dash: RUN_DASHES[1] } })
    const [first, second] = toPlotData({ x, series: [line(), tracked] }).traces
    expect(first.traceId).toBe('b')
    expect(first).toMatchObject({ line: { type: 'dot', thickness: 1.5, color: fadeColour(SERIES_COLOURS.light[0]) }, runLabel: '#2' })
    expect(second.traceId).toBe('a')
  })

  it('draws reference lines as traces after the series', () => {
    const references = [
      { key: 'obs', label: 'obs', role: 'obs', slot: 1, orientation: 'horizontal', from: 0, to: 2, value: 4 },
      { key: 'calc', label: 'calc', role: 'calc', slot: 1, orientation: 'horizontal', from: null, to: null, value: 3 },
      { key: 'up', label: 'up', role: 'obs', slot: 1, orientation: 'vertical', value: 1 },
      { key: 'rec', label: 'rec', slot: 2, orientation: 'points', points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] },
    ]
    const traces = toPlotData({ x, series: [line()], references }).traces
    expect(traces.map((trace) => trace.traceId)).toEqual(['a', 'obs', 'calc', 'rec'])
    expect(traces[1]).toMatchObject({ line: { type: 'dash' }, marker: { type: 'none' } })
    expect([...traces[1].y]).toEqual([4, 4])
    expect([...traces[2].x]).toEqual([0, 2])
    expect(traces[2].line.type).toBe('solid')
    expect(traces[3]).toMatchObject({ line: { type: 'none' }, marker: { type: 'circle' } })
  })

  it('titles the x-axis', () => {
    expect(toPlotData({ x, series: [], xTitle: 't (s)' }).xAxis).toEqual({ title: 't (s)' })
  })
})

describe('xAxisTitle', () => {
  it('names the variable with its short unit', () => {
    expect(xAxisTitle({ label: 't', unit: 'second' })).toBe('t (s)')
    expect(xAxisTitle({ label: 'V', unit: 'mV' })).toBe('V (mV)')
    expect(xAxisTitle({ label: 'n', unit: 'dimensionless' })).toBe('n')
  })
})

describe('shortNames', () => {
  it('names lines by their variable, a tracked run’s with its run', () => {
    const series = [{ label: 'source/x' }, { label: 'relay/y' }, { label: 'source/x [#1]' }]
    expect([...shortNames(series).values()]).toEqual(['x', 'y', 'x [#1]'])
  })

  it('keeps the instance when two lines would share a name', () => {
    const series = [{ label: 'soma/V' }, { label: 'axon/V' }]
    expect([...shortNames(series).values()]).toEqual(['soma/V', 'axon/V'])
  })

  it('keeps the instance only on the lines that would share a name', () => {
    const series = [{ label: 'soma/V' }, { label: 'axon/V' }, { label: 'soma/m' }]
    expect([...shortNames(series).values()]).toEqual(['soma/V', 'axon/V', 'm'])
  })

  it('names an annotated variable by its species and place, its unit telling a concentration from a flow', () => {
    const series = [{ label: 'NKA · Na⁺ molar flow rate (cytoplasm)' }, { label: 'cell · K⁺ concentration (cytoplasm)' }]
    expect([...shortNames(series).values()]).toEqual(['Na⁺ (cytoplasm)', 'K⁺ (cytoplasm)'])
  })

  it('keeps an annotated variable’s instance, then its property, to tell lines apart', () => {
    const series = [
      { label: 'NKA · Na⁺ molar flow rate' },
      { label: 'SGLT1 · Na⁺ molar flow rate' },
      { label: 'cell · Na⁺ concentration (cytoplasm)' },
      { label: 'cell · Na⁺ amount (cytoplasm)' },
    ]
    expect([...shortNames(series).values()]).toEqual(['NKA · Na⁺', 'SGLT1 · Na⁺', 'Na⁺ (cytoplasm)', 'Na⁺ amount (cytoplasm)'])
  })

  it('leaves a property with nothing before it, and a tracked run’s suffix', () => {
    const series = [{ label: 'membrane · electrical potential' }, { label: 'cell · Glc concentration (lumen) [#1]' }]
    expect([...shortNames(series).values()]).toEqual(['electrical potential', 'Glc (lumen) [#1]'])
  })

  it('leaves a name without an instance as it is', () => {
    expect([...shortNames([{ label: 'g_M = 2 uS' }]).values()]).toEqual(['g_M = 2 uS'])
  })
})
