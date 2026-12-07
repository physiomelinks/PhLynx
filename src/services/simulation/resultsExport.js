/**
 * Turns the plotted results into a CSV of every plotted series.
 */

/**
 * Gets the columns of the plotted results: the variable of integration, then each plotted series once,
 * in chart order, even when it is on more than one chart, with each chart's tracked runs after its live run.
 * A steady state has no variable of integration.
 *
 * @param {{label: string, unit: string, values: Float64Array, isSteadyState?: boolean}} xAxis
 * @param {Array<{unit: string, x?: Object|null, series: Array<{key: string, label: string, values: Float64Array}>}>} charts
 * @returns {Array<{key: string, label: string, unit: string, values: Float64Array}>}
 */
export function collectResultColumns(xAxis, charts) {
  const columns = xAxis.isSteadyState ? [] : [{ key: '__voi__', label: xAxis.label, unit: xAxis.unit, values: xAxis.values }]
  const seen = new Set()
  for (const chart of charts) {
    // A plot against another variable of the run, as a phase plot is, has that variable as a column too.
    if (chart.x && !seen.has(chart.x.key)) {
      seen.add(chart.x.key)
      columns.push({ key: chart.x.key, label: chart.x.label, unit: chart.x.unit, values: chart.x.values })
    }
    // The live run's series, then each tracked run's, though the charts draw the tracked runs' first.
    for (const series of [...chart.series].sort((a, b) => (a.run?.number ?? 0) - (b.run?.number ?? 0))) {
      if (seen.has(series.key)) continue
      seen.add(series.key)
      columns.push({ key: series.key, label: series.label, unit: chart.unit, values: series.values })
    }
  }
  return columns
}

/**
 * Quotes a CSV field when it holds a comma, a quote or a line break.
 *
 * @param {string} field
 * @returns {string}
 */
const csvField = (field) => (/[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field)

/**
 * Names a column with its unit, as the CSV header and the table show it.
 *
 * @param {{label: string, unit: string}} column
 * @returns {string}
 */
export const columnHeader = ({ label, unit }) => (unit ? `${label} (${unit})` : label)

/**
 * Writes the columns as CSV: a header of names and units, then one row per output point, with every value
 * at full precision. A tracked run with other output points than the live run's has no value at theirs, so
 * leaves its cell empty.
 *
 * @param {Array<{label: string, unit: string, values: ArrayLike<number|null>}>} columns
 * @returns {string}
 */
export function buildResultsCsv(columns) {
  const pointCount = columns.length ? Math.min(...columns.map((column) => column.values.length)) : 0
  const lines = [columns.map((column) => csvField(columnHeader(column))).join(',')]
  // A gap, where one experiment shown with others has no point, is an empty field.
  for (let i = 0; i < pointCount; i++) lines.push(columns.map((column) => (column.values[i] == null ? '' : String(column.values[i]))).join(','))
  return `${lines.join('\r\n')}\r\n`
}
