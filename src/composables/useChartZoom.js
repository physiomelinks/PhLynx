import { getChartZoom, setChartZoom } from '../services/simulation/chartZoom'

// The events a chart passes to the charts it moves with, which zoom (or unzoom) them too.
const ZOOM_EVENTS = new Set(['mousedown', 'mouseup', 'dblclick'])

/**
 * Keeps a simulation chart's zoom: the x range the viewer dragged across, kept by the chart's name across new values
 * and redraws, and whether the viewer is zooming it alone (with shift held) rather than with the charts it moves with.
 * A phase plot keeps no zoom.
 *
 * @param {{readonly plot: Object|null}} chart - The chart, as useUplotChart keeps it.
 * @param {{zoomKey: string|null, x: {isPhase?: boolean}}} props - The chart's name, and its x-axis.
 * @returns {{noteZoomAlone: (event: MouseEvent) => boolean, passesOn: (type: string) => boolean,
 *   recordZoom: (chart: Object, key: string) => void, keepingZoom: (update: () => void) => void}}
 *   `noteZoomAlone` listens to presses and double-clicks on the way down; `passesOn` filters the events the chart
 *   passes on; `recordZoom` is the chart's setScale hook; `keepingZoom` runs an update of the chart's values, or of
 *   the chart, and sets the zoom again after it.
 */
export function useChartZoom(chart, props) {
  // Whether the viewer is zooming this chart alone: dragging across it, or double-clicking it, with shift held.
  let isZoomingAlone = false

  /**
   * Notes whether a press or double-click zooms the chart alone, before the chart acts on it.
   *
   * @param {MouseEvent} event
   */
  const noteZoomAlone = (event) => (isZoomingAlone = event.shiftKey)

  /**
   * Tells whether the chart passes an event on to the charts it moves with: not one zooming it alone.
   *
   * @param {string} type
   * @returns {boolean}
   */
  const passesOn = (type) => !(isZoomingAlone && ZOOM_EVENTS.has(type))

  // The x range zoomed into, kept across new values and redraws; null when showing the whole run.
  let zoom = getChartZoom(props.zoomKey)
  let isUpdatingData = false

  /**
   * Sets the zoom again after new values, unless they no longer reach it, as after a change of time course.
   */
  function restoreZoom() {
    if (props.x.isPhase) return
    const times = chart.plot?.data?.[0]
    if (!zoom || !times?.length) return
    if (zoom.max <= times[0] || zoom.min >= times[times.length - 1]) {
      zoom = null
      setChartZoom(props.zoomKey, null)
      return
    }
    chart.plot.setScale('x', zoom)
  }

  /**
   * Notes a zoom the viewer made (dragging across the chart) or undid (double-clicking it).
   *
   * @param {Object} chart - The uPlot chart.
   * @param {string} key - The scale that changed.
   */
  function recordZoom(chart, key) {
    if (key !== 'x' || isUpdatingData || props.x.isPhase) return
    const { min, max } = chart.scales.x
    const times = chart.data[0]
    if (min == null || max == null || !times?.length) return
    zoom = min > times[0] || max < times[times.length - 1] ? { min, max } : null
    setChartZoom(props.zoomKey, zoom)
  }

  /**
   * Runs an update of the chart's values, or of the chart, then sets the zoom again; the scale changes it makes
   * aren't the viewer's zoom.
   *
   * @param {() => void} update
   */
  function keepingZoom(update) {
    isUpdatingData = true
    update()
    restoreZoom()
    isUpdatingData = false
  }

  return { noteZoomAlone, passesOn, recordZoom, keepingZoom }
}
