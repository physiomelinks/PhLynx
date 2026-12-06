import { computed, ref } from 'vue'

import { formatValue, placeReadout, showsUnit } from '../services/simulation/chartStyle'
import { findNearestPoint } from '../services/simulation/nearestPoint'

// Short forms of time units, for the last tick and the readout.
const SHORT_UNITS = { second: 's', millisecond: 'ms', microsecond: 'µs', minute: 'min', hour: 'h', day: 'd' }

/**
 * Shortens a unit's name when it has a usual short form.
 *
 * @param {string} unit
 * @returns {string}
 */
const shortUnit = (unit) => SHORT_UNITS[unit] ?? unit

/**
 * Keeps a simulation chart's readout: the values under the cursor, beside it, as uPlot's setCursor hook moves it. On
 * a phase plot, each series' point nearest the cursor.
 *
 * @param {Object} props - The chart's props: its series and x-axis.
 * @param {Object} options
 * @param {import('vue').ComputedRef<Array<Object>>} options.readoutOrder - The series, the live run's first.
 * @param {import('vue').ComputedRef<boolean>} options.hasRuns - Whether any line is a tracked run's.
 * @param {(series: Object) => string[]} options.hiddenKeysOf - Gets the keys that hide a series' line.
 * @param {(series: Object) => boolean} options.isLineHidden - Tells whether a series' line is hidden.
 * @param {(item: Object) => string} options.colourOf - Gets a series' colour.
 * @returns {{readout: import('vue').Ref<Object|null>, updateReadout: Function, nearestPhasePoint: Function,
 *   xUnit: () => string, xValuesOf: Function}} `readout` is `{ left, top, time, rows }` or null; `updateReadout` is
 *   the setCursor hook, `nearestPhasePoint` a phase plot's cursor dataIdx; `xUnit` and `xValuesOf` are for the axis and
 *   a phase plot's data.
 */
export function useChartReadout(props, { readoutOrder, hasRuns, hiddenKeysOf, isLineHidden, colourOf }) {
  const readout = ref(null)

  /**
   * Gets the x-axis unit to show on its last tick and in the readout: none for a dimensionless one.
   *
   * @returns {string}
   */
  const xUnit = () => (showsUnit(props.x.unit) ? shortUnit(props.x.unit) : '')

  // How many variables the lines show, however many runs or experiments they are from.
  const variableCount = computed(() => new Set(props.series.map((item) => item.variableLabel ?? item.label)).size)

  /**
   * Names a line in the readout: its variable, when the chart has several, and its run, apart from the
   * variable so a long name cut short still says which run it is. Without tracked runs, lines of one variable
   * (every experiment of a protocol at once) go by their own names.
   *
   * @param {{label: string, variableLabel?: string, run: {number: number, name?: string|null}|null}} item
   * @returns {{label: string|null, run: string|null}}
   */
  function readoutNames(item) {
    const run = hasRuns.value ? (item.run ? item.run.name || `#${item.run.number}` : 'Live') : null
    // One of every experiment of a protocol shown at once, named for its experiment.
    if (item.experiment != null) return { label: item.label, run }
    if (variableCount.value > 1) return { label: item.variableLabel ?? item.label, run }
    return { label: !hasRuns.value && props.series.length > 1 ? item.label : null, run }
  }

  /**
   * Shows the values under the cursor beside it, flipping to its left near the chart's right edge, or hides
   * them as the cursor leaves.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function updateReadout(chart) {
    if (props.x.isPhase) {
      updatePhaseReadout(chart)
      return
    }
    const { idx, left } = chart.cursor
    if (idx == null || left == null || left < 0) {
      readout.value = null
      return
    }
    readout.value = {
      ...placeReadout(chart, left),
      time: `${formatValue(chart.data[0][idx])}${xUnit() ? ` ${xUnit()}` : ''}${findSegmentLabel(chart.data[0][idx])}`,
      rows: readoutOrder.value.map((item) => ({
        key: item.key,
        hiddenBy: hiddenKeysOf(item),
        ...readoutNames(item),
        colour: colourOf(item),
        dash: item.run?.dash ?? null,
        value: formatValue(item.values[idx]),
      })),
    }
  }

  /**
   * Names the sub-experiment a time falls in, for the readout; the later one at a boundary.
   *
   * @param {number} time
   * @returns {string} ` · sub n`, or nothing outside a protocol.
   */
  function findSegmentLabel(time) {
    const segment = (props.x.segments ?? []).findLast(({ from, to }) => time >= from && time <= to)
    return segment ? ` · sub ${segment.number}` : ''
  }

  /**
   * Gets a phase plot series' x values: a tracked run's own, or the live run's.
   *
   * @param {{xValues?: ArrayLike<number>}} item
   * @returns {ArrayLike<number>}
   */
  const xValuesOf = (item) => item.xValues ?? props.x.values

  // How near the cursor, in pixels, a phase plot's point must be to be read out.
  const PHASE_HOVER_RADIUS_PX = 40

  /**
   * Finds a phase plot series' point nearest the cursor, for uPlot to mark and the readout to show.
   *
   * @param {Object} chart - The uPlot chart.
   * @param {number} seriesIndex
   * @returns {number|null}
   */
  function nearestPhasePoint(chart, seriesIndex) {
    const { left, top } = chart.cursor
    if (seriesIndex === 0 || left == null || left < 0) return null
    const [xs, ys] = chart.data[seriesIndex]
    const toLeft = (value) => chart.valToPos(value, 'x')
    const toTop = (value) => chart.valToPos(value, 'y')
    return findNearestPoint(xs, ys, toLeft, toTop, left, top, PHASE_HOVER_RADIUS_PX)
  }

  /**
   * Shows a phase plot's points nearest the cursor: the nearest one's x and when in the run it is, then each
   * series' value at its own nearest point.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function updatePhaseReadout(chart) {
    const { left, top, idxs } = chart.cursor
    const found = props.series
      .map((item, i) => ({ item, idx: idxs?.[i + 1] }))
      .filter(({ item, idx }) => idx != null && !isLineHidden(item))
      .map((point) => {
        const pointLeft = chart.valToPos(xValuesOf(point.item)[point.idx], 'x')
        const pointTop = chart.valToPos(point.item.values[point.idx], 'y')
        return { ...point, distance: Math.hypot(pointLeft - left, pointTop - top) }
      })
    if (!found.length) {
      readout.value = null
      return
    }
    const nearest = found.reduce((best, point) => (point.distance < best.distance ? point : best))
    const unitOf = (unit) => (showsUnit(unit) ? ` ${shortUnit(unit)}` : '')
    const name = (label) => label?.split('/').pop() ?? ''
    const run = props.x.run
    const runValues = nearest.item.runValues ?? run?.values
    const when = runValues?.length
      ? ` · ${name(run?.label)} ${formatValue(runValues[nearest.idx])}${unitOf(run?.unit)}`
      : ''
    readout.value = {
      ...placeReadout(chart, left),
      time: `${name(props.x.label)} ${formatValue(xValuesOf(nearest.item)[nearest.idx])}${xUnit() ? ` ${xUnit()}` : ''}${when}`,
      rows: found
        .sort((a, b) => (a.item.run?.number ?? 0) - (b.item.run?.number ?? 0))
        .map(({ item, idx }) => ({
          key: item.key,
          hiddenBy: hiddenKeysOf(item),
          ...readoutNames(item),
          colour: colourOf(item),
          dash: item.run?.dash ?? null,
          value: formatValue(item.values[idx]),
        })),
    }
  }

  return { readout, updateReadout, nearestPhasePoint, xUnit, xValuesOf }
}
