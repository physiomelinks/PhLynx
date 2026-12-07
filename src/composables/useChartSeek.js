import { onBeforeUnmount } from 'vue'

/**
 * Lets the viewer move the cursor on the variable of integration by dragging across a chart with alt held, in place
 * of the zoom a drag makes. Only a chart against it that marks the cursor does this, not a phase plot.
 *
 * @param {{readonly plot: Object|null}} chart - The chart, as useUplotChart keeps it.
 * @param {{marker: Object|null, x: {isPhase?: boolean}}} props - The cursor's mark, and the chart's x-axis.
 * @param {(value: number) => void} onSeek - Given each value of the variable of integration the pointer moves to.
 * @returns {{startSeek: (event: MouseEvent) => void}} A press listener for the chart, caught on the way down.
 */
export function useChartSeek(chart, props, onSeek) {
  /**
   * Moves the cursor to where the pointer is over the chart.
   *
   * @param {MouseEvent} event
   */
  function seekTo(event) {
    if (!chart.plot) return
    onSeek(chart.plot.posToVal(event.clientX - chart.plot.over.getBoundingClientRect().left, 'x'))
  }

  /** Stops following the pointer, as the button is let go. */
  function endSeek() {
    window.removeEventListener('mousemove', seekTo)
    window.removeEventListener('mouseup', endSeek)
  }

  /**
   * Starts moving the cursor with the pointer, on a press with alt held, in place of the zoom a drag makes.
   *
   * @param {MouseEvent} event
   */
  function startSeek(event) {
    if (!event.altKey || !props.marker || props.x.isPhase) return
    event.stopPropagation()
    event.preventDefault()
    seekTo(event)
    window.addEventListener('mousemove', seekTo)
    window.addEventListener('mouseup', endSeek)
  }

  onBeforeUnmount(endSeek)

  return { startSeek }
}
