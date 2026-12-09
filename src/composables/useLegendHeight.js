import { onBeforeUnmount, ref, watch } from 'vue'

/**
 * Measures the height of an `@opencor/plot` legend above or below its plot. That legend takes its room from the
 * plotting area, so a plot can give it back by growing as much. A legend at the side, or none, measures 0.
 *
 * @param {import('vue').Ref<{$el: HTMLElement}|null>} plotRef - The plot component.
 * @returns {{legendHeight: import('vue').Ref<number>}}
 */
export function useLegendHeight(plotRef) {
  const legendHeight = ref(0)
  let resizeObserver = null
  let mutationObserver = null
  let legend = null

  const measure = () => {
    const isHorizontal = legend?.isConnected && legend.classList.contains('legend-horizontal')
    legendHeight.value = isHorizontal ? legend.offsetHeight : 0
  }
  // The legend comes and goes, and moves, as the plot shows, hides, or moves it.
  const track = (root) => {
    const current = root.querySelector('.legend')
    if (current !== legend) {
      if (legend) resizeObserver.unobserve(legend)
      legend = current
      if (legend) resizeObserver.observe(legend)
    }
    measure()
  }
  const stop = () => {
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()
    resizeObserver = mutationObserver = legend = null
  }

  watch(
    () => plotRef.value?.$el,
    (root) => {
      stop()
      legendHeight.value = 0
      if (!(root instanceof HTMLElement) || typeof ResizeObserver === 'undefined') return
      resizeObserver = new ResizeObserver(measure)
      mutationObserver = new MutationObserver(() => track(root))
      mutationObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      track(root)
    },
    { flush: 'post' }
  )
  onBeforeUnmount(stop)

  return { legendHeight }
}
