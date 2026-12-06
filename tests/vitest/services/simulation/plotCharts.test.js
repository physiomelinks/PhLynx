import { describe, expect, it, vi } from 'vitest'

import { buildPlotCharts, collectSeriesOf } from '../../../../src/services/simulation/plotCharts'
import { INSPECTION_PLOT, PROTOCOL_INPUTS_PLOT } from '../../../../src/services/simulation/plotSelections'

const values = (...numbers) => Float64Array.from(numbers)

/** A run with one inspection output, `p`, and one value the protocol set, `a/k`. */
const run = (isProtocolRun = false) => ({
  results: {
    voi: { name: 'time', unit: 'second', values: values(0, 1) },
    variables: new Map([
      ['probe/p', { unit: 'mmHg', values: values(3, 4) }],
      ['driver/k', { unit: 'per_second', values: values(5, 6) }],
    ]),
  },
  mapping: new Map(),
  inspectionOutputs: [{ id: 'out1', name: 'p', units: 'mmHg', reportedName: 'probe/p' }],
  isProtocolRun,
})

const seriesOptions = (overrides = {}) => ({
  nodes: [],
  selections: [],
  plotInspectionModules: true,
  showsInputs: () => true,
  protocolInputs: new Map([['a/k', { name: 'driver/k', isStepped: true }]]),
  ...overrides,
})

describe('collectSeriesOf', () => {
  it('plots the inspection outputs only when asked, and a protocol’s inputs only for a protocol run', () => {
    expect(collectSeriesOf(run(), seriesOptions()).map((series) => series.key)).toEqual(['inspection::out1'])
    expect(collectSeriesOf(run(), seriesOptions({ plotInspectionModules: false }))).toEqual([])

    const showsInputs = vi.fn(() => true)
    const series = collectSeriesOf(run(true), seriesOptions({ showsInputs }))
    expect(series.map(({ key, plot, component, isStepped }) => ({ key, plot, component, isStepped }))).toEqual([
      { key: 'protocol::a/k', plot: PROTOCOL_INPUTS_PLOT.id, component: 'a', isStepped: true },
      { key: 'inspection::out1', plot: INSPECTION_PLOT.id, component: null, isStepped: undefined },
    ])
    collectSeriesOf(run(), seriesOptions({ showsInputs }))
    expect(showsInputs).toHaveBeenCalledTimes(1)
  })
})

describe('buildPlotCharts', () => {
  const build = (overrides = {}) =>
    buildPlotCharts({
      live: run(),
      plotConfig: null,
      xAxis: { label: 'time', unit: 'second', isSteadyState: false },
      overlay: null,
      liveVoi: values(0, 1),
      align: (_, series) => series,
      shownRuns: [],
      isLiveRunVisible: true,
      previousSlots: new Map(),
      seriesOptions: seriesOptions(),
      ...overrides,
    })

  it('makes a chart per plot and unit, giving each series a colour to keep', () => {
    const { charts, slots } = build()
    expect(charts).toHaveLength(1)
    expect(charts[0]).toMatchObject({ plotId: INSPECTION_PLOT.id, plotLabel: INSPECTION_PLOT.name, unit: 'mmHg', title: 'p', x: null, note: null })
    expect(charts[0].series.map(({ key, values, run }) => ({ key, values: [...values], run }))).toEqual([
      { key: 'inspection::out1', values: [3, 4], run: null },
    ])
    expect(slots.get('inspection::out1')).toBe(charts[0].series[0].slot)
  })

  it('keeps a series’ colour from before, and leaves the live run’s lines out while it is hidden', () => {
    const { charts } = build({ previousSlots: new Map([['inspection::out1', 4]]), isLiveRunVisible: false })
    expect(charts[0].series).toEqual([])
    expect(charts[0].titleParts[0].slot).toBe(4)
  })

  it('draws a tracked run’s line under the live run’s, on the shared axis', () => {
    const tracked = { ...run(), id: 't1', number: 1, name: null, voiValues: values(0, 2) }
    const align = (voi, series) => (voi === tracked.voiValues ? values(9, 9) : series)
    const { charts } = build({ shownRuns: [tracked], align })
    expect(charts[0].series.map(({ key, liveKey, values }) => ({ key, liveKey, values: [...values] }))).toEqual([
      { key: 't1::inspection::out1', liveKey: 'inspection::out1', values: [9, 9] },
      { key: 'inspection::out1', liveKey: undefined, values: [3, 4] },
    ])
  })
})
