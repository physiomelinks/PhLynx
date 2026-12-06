import { watch } from 'vue'
import uPlot from 'uplot'

/**
 * Draws what a simulation chart shows besides its lines: a protocol's sub-experiments shaded, the cursor's window
 * dimmed, behind the lines; and the reference lines and the cursor's mark over them. Redraws the chart as the cursor
 * moves.
 *
 * @param {{readonly plot: Object|null}} chart - The chart, as useUplotChart keeps it.
 * @param {{references: Array<Object>, marker: Object|null, x: {segments?: Array<Object>}}} props - The chart's
 *   reference lines, the cursor's mark, and its x-axis's sub-experiments.
 * @param {Object} options
 * @param {(item: Object) => boolean} options.isHidden - Tells whether a reference line is hidden.
 * @param {(item: Object) => string} options.colourOf - Gets a reference line's colour.
 * @param {import('vue').ComputedRef<Object>} options.chrome - The chart's colours for the theme.
 * @returns {{drawReferences: Function, rangeY: Function, drawSegments: Function, drawWindow: Function,
 *   drawMarker: Function}} uPlot hooks: draw the segments and window on drawClear, the references and marker on draw;
 *   `rangeY` is the y scale's range.
 */
export function useChartOverlays(chart, props, { isHidden, colourOf, chrome }) {
  /**
   * Draws the reference lines shown, in values: a measurement dashed, the run's solid, across its window or up the chart;
   * a recorded series as points.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function drawReferences(chart) {
    const shown = props.references.filter((item) => !isHidden(item))
    if (!shown.length) return
    const { ctx, bbox } = chart
    const ratio = uPlot.pxRatio
    ctx.save()
    ctx.beginPath()
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height)
    ctx.clip()
    ctx.lineWidth = 1.5 * ratio
    for (const item of shown) {
      if (item.points) {
        ctx.fillStyle = colourOf(item)
        for (const { x, y } of item.points) {
          ctx.beginPath()
          ctx.arc(chart.valToPos(x, 'x', true), chart.valToPos(y, 'y', true), 3 * ratio, 0, 2 * Math.PI)
          ctx.fill()
        }
        continue
      }
      ctx.strokeStyle = colourOf(item)
      ctx.setLineDash(item.role === 'obs' ? [6 * ratio, 4 * ratio] : [])
      ctx.beginPath()
      if (item.orientation === 'vertical') {
        const x = chart.valToPos(item.value, 'x', true)
        ctx.moveTo(x, bbox.top)
        ctx.lineTo(x, bbox.top + bbox.height)
      } else {
        const y = chart.valToPos(item.value, 'y', true)
        ctx.moveTo(chart.valToPos(item.from, 'x', true), y)
        ctx.lineTo(chart.valToPos(item.to, 'x', true), y)
      }
      ctx.stroke()
    }
    ctx.restore()
  }

  /**
   * Pads the values' range as uPlot does, taking in the reference lines shown across the chart.
   *
   * @param {Object} _ - The chart.
   * @param {number|null} min
   * @param {number|null} max
   * @returns {number[]}
   */
  function rangeY(_, min, max) {
    let low = min ?? Infinity
    let high = max ?? -Infinity
    for (const item of props.references) {
      if (isHidden(item)) continue
      for (const { y } of item.points ?? []) {
        low = Math.min(low, y)
        high = Math.max(high, y)
      }
      if (item.orientation === 'vertical' || !Number.isFinite(item.value)) continue
      low = Math.min(low, item.value)
      high = Math.max(high, item.value)
    }
    return low <= high ? uPlot.rangeNum(low, high, 0.1, true) : [0, 1]
  }

  /**
   * Shades every other sub-experiment of a protocol's run behind the lines, so where each starts shows.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function drawSegments(chart) {
    const segments = props.x.segments ?? []
    if (segments.length < 2) return
    const { ctx, bbox } = chart
    ctx.save()
    ctx.beginPath()
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height)
    ctx.clip()
    ctx.fillStyle = chrome.value.band
    segments.forEach(({ from, to }, index) => {
      if (index % 2 === 0) return
      const left = chart.valToPos(from, 'x', true)
      const right = chart.valToPos(to, 'x', true)
      ctx.fillRect(left, bbox.top, right - left, bbox.height)
    })
    ctx.restore()
  }

  /**
   * Dims what lies outside the cursor's window, behind the lines.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function drawWindow(chart) {
    const { from, to } = props.marker ?? {}
    if (from == null || to == null) return
    const { ctx, bbox } = chart
    const right = bbox.left + bbox.width
    const start = Math.min(right, Math.max(bbox.left, chart.valToPos(from, 'x', true)))
    const end = Math.min(right, Math.max(bbox.left, chart.valToPos(to, 'x', true)))
    ctx.save()
    ctx.fillStyle = chrome.value.band
    // Twice over, to tell it from a protocol's bands.
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillRect(bbox.left, bbox.top, start - bbox.left, bbox.height)
      ctx.fillRect(end, bbox.top, right - end, bbox.height)
    }
    ctx.restore()
  }

  /**
   * Draws a line up the chart where the cursor is, over the lines.
   *
   * @param {Object} chart - The uPlot chart.
   */
  function drawMarker(chart) {
    const value = props.marker?.value
    if (value == null) return
    const { ctx, bbox } = chart
    const x = chart.valToPos(value, 'x', true)
    if (x < bbox.left || x > bbox.left + bbox.width) return
    ctx.save()
    ctx.strokeStyle = chrome.value.text
    ctx.lineWidth = 1.5 * uPlot.pxRatio
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(x, bbox.top)
    ctx.lineTo(x, bbox.top + bbox.height)
    ctx.stroke()
    ctx.restore()
  }

  // The cursor's mark moves without the values changing.
  watch(
    () => [props.marker?.value, props.marker?.from, props.marker?.to],
    () => chart.plot?.redraw(false, false),
  )

  return { drawReferences, rangeY, drawSegments, drawWindow, drawMarker }
}
