/**
 * Turns a simulation chart's series and reference lines into the data `@opencor/plot` draws: one trace per line, each
 * with its own x values, so phase plots, stepped protocol inputs, tracked runs and reference lines are all just traces.
 */

import { MOLAR_FLOW_PROPERTIES, OPB } from '../annotations/iris.js'
import { displayLabel } from '../annotations/labels.js'
import { showsUnit } from './chartStyle'
import { SERIES_COLOURS } from './seriesSlots'
import { RUN_DASHES, fadeColour } from './trackedRuns'

/** The line type that stands for each of RUN_DASHES, as `@opencor/plot` has only SED-ML's dash patterns. */
const RUN_LINE_TYPES = ['dash', 'dot', 'dashDot', 'dash', 'dashDotDot']

// Short forms of time units, for the x-axis's title.
const SHORT_UNITS = { second: 's', millisecond: 'ms', microsecond: 'µs', minute: 'min', hour: 'h', day: 'd' }

/**
 * Titles an x-axis: its variable, and its unit in its usual short form, if it has one worth showing.
 *
 * @param {{label: string, unit?: string}} x
 * @returns {string}
 */
export const xAxisTitle = (x) => (showsUnit(x.unit) ? `${x.label} (${SHORT_UNITS[x.unit] ?? x.unit})` : x.label)

/** Reference lines come after the lines in the legend. */
const REFERENCE_LEGEND_RANK = 2000

/**
 * Gets the line type that stands for a tracked run's dash.
 *
 * @param {number[]} dash - One of RUN_DASHES.
 * @returns {string} A `PlotLineType`.
 */
export function runLineType(dash) {
  const index = RUN_DASHES.findIndex((pattern) => pattern.join() === dash?.join())
  return RUN_LINE_TYPES[index] ?? 'dash'
}

/**
 * Copies values into a Float64Array, a missing value (`null` or `undefined`) a gap.
 *
 * @param {ArrayLike<number|null>} values
 * @returns {Float64Array}
 */
export const toFloat64 = (values) => Float64Array.from(values ?? [], (value) => (value == null ? NaN : value))

/**
 * Holds each value from its point to the next, so a stepped line rises (or falls) at the point it changes, as
 * uPlot's stepped paths (align -1) drew it.
 *
 * @param {Float64Array} x
 * @param {Float64Array} y
 * @returns {{x: Float64Array, y: Float64Array}}
 */
export function stepValues(x, y) {
  if (x.length < 2) return { x, y }
  const steppedX = new Float64Array(2 * x.length - 1)
  const steppedY = new Float64Array(2 * x.length - 1)
  steppedX[0] = x[0]
  steppedY[0] = y[0]
  for (let i = 1; i < x.length; i++) {
    steppedX[2 * i - 1] = x[i]
    steppedY[2 * i - 1] = y[i - 1]
    steppedX[2 * i] = x[i]
    steppedY[2 * i] = y[i]
  }
  return { x: steppedX, y: steppedY }
}

/**
 * Drops the points where either value is a gap. Runs with different output points share an x-axis on which each has
 * gaps at the others' points, and their lines carry on across them, as uPlot's `spanGaps` did.
 *
 * @param {Float64Array} x
 * @param {Float64Array} y
 * @returns {{x: Float64Array, y: Float64Array}}
 */
export function spanGaps(x, y) {
  let count = 0
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) count++
  if (count === x.length) return { x, y }
  const keptX = new Float64Array(count)
  const keptY = new Float64Array(count)
  let j = 0
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue
    keptX[j] = x[i]
    keptY[j++] = y[i]
  }
  return { x: keptX, y: keptY }
}

// A label's instance, before its variable: `source/` in `source/x [#1]`.
const INSTANCE_PREFIX = /^[^/\s]+\//

// The properties an annotated variable's unit already tells apart: a concentration's from a flow's.
const UNIT_TOLD_PROPERTIES = [OPB.concentration, MOLAR_FLOW_PROPERTIES].flatMap((property) =>
  property instanceof Set ? [...property] : [property]
)

/**
 * Escapes text for a regular expression.
 *
 * @param {string} text
 * @returns {string}
 */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Finds an annotated variable's label, as the bio view names it ('NKA · Na⁺ molar flow rate (cytoplasm)'): its
 * instance, and the property its unit tells.
 *
 * @param {string} label
 * @returns {{instance: string, property: string|null}|null} Null for a label of another kind.
 */
function readAnnotatedLabel(label) {
  const properties = Object.values(OPB).map(displayLabel)
  const match = label.match(new RegExp(`^([^·/]+) · .*?(${properties.map(escape).join('|')})`))
  if (!match) return null
  const told = UNIT_TOLD_PROPERTIES.map(displayLabel)
  return { instance: match[1], property: told.includes(match[2]) ? match[2] : null }
}

/**
 * Gives a label's names, shortest first: without its instance and the property its unit tells, without either,
 * then as it is.
 *
 * @param {string} label
 * @returns {string[]}
 */
function namesOf(label) {
  const annotated = readAnnotatedLabel(label)
  if (!annotated) return [label.replace(INSTANCE_PREFIX, ''), label]
  const withoutInstance = label.slice(annotated.instance.length + 3)
  // Only with something before it, as a species: a property on its own is all the label says.
  const dropProperty = (text) =>
    annotated.property ? text.replace(new RegExp(`(\\S) ${escape(annotated.property)}`), '$1') : text
  return [dropProperty(withoutInstance), dropProperty(label), withoutInstance, label]
}

/**
 * Names each line in the legend and hover as briefly as tells it apart from the others, to keep the legend narrow:
 * by its variable alone, or for an annotated variable ('NKA · Na⁺ molar flow rate (cytoplasm)') by its species and
 * place ('Na⁺ (cytoplasm)'), the unit telling a concentration from a flow. A line that would share its name with
 * another keeps more of its label.
 *
 * @param {Array<{label: string}>} series
 * @returns {Map<Object, string>} Each series' name.
 */
export function shortNames(series) {
  const names = series.map((item) => namesOf(item.label))
  const depth = Math.max(0, ...names.map((list) => list.length))
  const counts = Array.from({ length: depth }, (_, level) => {
    const count = new Map()
    for (const list of names) {
      const name = list[Math.min(level, list.length - 1)]
      count.set(name, (count.get(name) ?? 0) + 1)
    }
    return count
  })
  return new Map(
    series.map((item, index) => {
      const list = names[index]
      const level = list.findIndex((name, at) => counts[at].get(name) === 1)
      return [item, level === -1 ? item.label : list[level]]
    })
  )
}

/**
 * Builds a series' trace: against the run's x-axis, or on a phase plot its own x values; stepped if it's a protocol's
 * input; faded and dashed if it's a tracked run's.
 *
 * @param {Object} series - A SimulationPlot series.
 * @param {Object} x - The chart's x-axis.
 * @param {Object<number, string>} colours - The theme's series colours, by slot.
 * @param {string} name - Its name in the legend and hover.
 * @returns {Object} A `PlotTrace`.
 */
function seriesTrace(series, x, colours, name) {
  let values = { x: toFloat64(x.isPhase ? series.xValues ?? x.values : x.values), y: toFloat64(series.values) }
  // A phase plot's gaps break its line; a time course's lines carry on across the others' points.
  if (!x.isPhase) values = spanGaps(values.x, values.y)
  if (series.isStepped && !x.isPhase) values = stepValues(values.x, values.y)
  const colour = colours[series.slot]
  return {
    name,
    traceId: series.key,
    xValue: x.label,
    yValue: series.variableLabel ?? series.label,
    ...values,
    line: series.run
      ? { type: runLineType(series.run.dash), thickness: 1.5, color: fadeColour(colour) }
      : { color: colour },
    // A line has no markers, however few its points, as a sweep or a short run has.
    marker: { type: 'none' },
    ...(series.run && { runLabel: series.run.name || `#${series.run.number}` }),
  }
}

/**
 * Builds a reference line's trace: a recorded series as points, or a value across its window, a measurement dashed and
 * the run's solid. A line up the chart has no trace, as its ends would be the y-axis's.
 *
 * @param {Object} item - A SimulationPlot reference.
 * @param {Object} x - The chart's x-axis.
 * @param {Object<number, string>} colours
 * @returns {Object|null} A `PlotTrace`, or null.
 */
function referenceTrace(item, x, colours) {
  const colour = colours[item.slot]
  const common = { name: item.label, traceId: item.key, xValue: x.label, yValue: item.label, legendRank: REFERENCE_LEGEND_RANK }
  if (item.points) {
    return {
      ...common,
      x: toFloat64(item.points.map((point) => point.x)),
      y: toFloat64(item.points.map((point) => point.y)),
      line: { type: 'none', color: colour },
      marker: { type: 'circle', size: 6 },
    }
  }
  if (item.orientation === 'vertical') return null
  const from = item.from ?? x.values[0]
  const to = item.to ?? x.values.at(-1)
  if (from == null || to == null) return null
  return {
    ...common,
    x: Float64Array.of(from, to),
    y: Float64Array.of(item.value, item.value),
    line: { type: item.role === 'obs' ? 'dash' : 'solid', thickness: 1.5, color: colour },
    marker: { type: 'none' },
  }
}

/**
 * Builds the data `@opencor/plot` draws for a simulation chart.
 *
 * @param {Object} options
 * @param {Object} options.x - The chart's x-axis, as SimulationPlot's `x` prop.
 * @param {Array<Object>} options.series - The series to draw, as SimulationPlot's `series` prop, less those hidden.
 * @param {Array<Object>} [options.references] - The reference lines to draw, less those hidden.
 * @param {string} [options.xTitle] - The x-axis's title.
 * @param {boolean} [options.isDark] - Whether to use the dark theme's colours.
 * @returns {{traces: Array<Object>, xAxis: {title?: string}}} A `PlotData`.
 */
export function toPlotData({ x, series, references = [], xTitle, isDark = false }) {
  const colours = SERIES_COLOURS[isDark ? 'dark' : 'light']
  // The tracked runs' lines first, so the live run's draw over them.
  const ordered = [...series].sort((a, b) => (b.run ? 1 : 0) - (a.run ? 1 : 0))
  const names = shortNames(series)
  return {
    xAxis: xTitle ? { title: xTitle } : {},
    traces: [
      ...ordered.map((item) => seriesTrace(item, x, colours, names.get(item))),
      ...references.map((item) => referenceTrace(item, x, colours)).filter(Boolean),
    ],
  }
}
