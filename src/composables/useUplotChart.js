import { onBeforeUnmount, onMounted } from 'vue'
import uPlot from 'uplot'

/**
 * Keeps a uPlot chart in an element for a component: drawn as it mounts, resized with the element, and destroyed as
 * it unmounts. The component draws the chart afresh with `create` whenever what it shows changes, doing there what
 * its own chart needs besides.
 *
 * @param {import('vue').Ref<HTMLElement|null>} chartEl - The element the chart is drawn in.
 * @param {Object} options
 * @param {() => void} options.draw - Draws the chart afresh, by `create`; called as the component mounts.
 * @param {() => number} options.height - The drawing's height, in pixels, as its element resizes.
 * @returns {{readonly plot: Object|null, create: (buildOptions: (width: number) => Object, buildData: () => Array) =>
 *   Object|null, observe: () => void}} `plot` is the chart drawn, or null; `create` replaces it with one built for the
 *   element's width, and returns it, or null without the element; `observe` watches the element for resizes again,
 *   as a new element needs.
 */
export function useUplotChart(chartEl, { draw, height }) {
  let plot = null
  let resizeObserver = null

  const chart = {
    get plot() {
      return plot
    },
    create(buildOptions, buildData) {
      plot?.destroy()
      plot = null
      if (!chartEl.value) return null
      plot = new uPlot(buildOptions(chartEl.value.clientWidth || 300), buildData(), chartEl.value)
      return plot
    },
    observe() {
      if (chartEl.value) resizeObserver?.observe(chartEl.value)
    },
  }

  onMounted(() => {
    draw()
    resizeObserver = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const drawingHeight = height()
      if (plot && width > 0 && (width !== plot.width || drawingHeight !== plot.height)) {
        plot.setSize({ width, height: drawingHeight })
      }
    })
    chart.observe()
  })

  onBeforeUnmount(() => {
    resizeObserver?.disconnect()
    plot?.destroy()
    plot = null
  })

  return chart
}
