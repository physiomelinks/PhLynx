/**
 * Exporting a view of the workspace as an image, in the format chosen in Settings, with nothing selected.
 */

import { computed, nextTick } from 'vue'

import { useScreenshot } from './useScreenshot'
import { notify } from '../utils/notify'

/**
 * Image export.
 *
 * @param {Object} options
 * @param {import('vue').Ref<Array<Object>>} options.getSelectedNodes - The diagram's selected nodes.
 * @param {import('vue').Ref<Array<Object>>} options.getSelectedEdges - Its selected edges.
 * @param {Object} options.appSettings - The app's settings: `imageExportFormat`, `imageExportWarnings`.
 * @param {import('vue').Ref<HTMLElement|null>} options.vueFlowRef - The diagram's root.
 * @param {import('vue').Ref<Object>} options.viewport - The diagram's viewport.
 * @returns {{imageExportTitle: import('vue').ComputedRef<string>, doImageExport: Function, exportImageOf: Function}}
 */
export function useImageExport({ getSelectedNodes, getSelectedEdges, appSettings, vueFlowRef, viewport }) {
  const { capture, error: captureError } = useScreenshot()

  /**
   * Runs a capture with nothing selected, so selection outlines, resize grips and highlighted edges
   * stay out of the image, then puts the selection back.
   */
  async function withoutSelection(captureFn) {
    const selectedNodes = getSelectedNodes.value.slice()
    const selectedEdges = getSelectedEdges.value.slice()
    selectedNodes.forEach((n) => (n.selected = false))
    selectedEdges.forEach((e) => (e.selected = false))
    await nextTick()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    try {
      return await captureFn()
    } finally {
      selectedNodes.forEach((n) => (n.selected = true))
      selectedEdges.forEach((e) => (e.selected = true))
    }
  }

  const imageExportTitle = computed(
    () => `Export image (${appSettings.imageExportFormat.toUpperCase()}); format and warnings are in Settings`,
  )

  /**
   * Exports the canvas in the format chosen in Settings. Edit buttons are always hidden, warning badges
   * unless Settings asks for them; hiding (rather than removing) keeps the rest of each card in place.
   */
  function doImageExport() {
    return exportImageOf({ root: vueFlowRef.value, viewport: viewport.value })
  }

  /**
   * Exports one view's canvas. The physiological view's selection follows the diagram's, so
   * withoutSelection clears both.
   *
   * @param {{root: HTMLElement, viewport: Object}} view
   */
  async function exportImageOf({ root, viewport: shownViewport }) {
    const format = appSettings.imageExportFormat
    const includeWarnings = appSettings.imageExportWarnings
    return withoutSelection(async () => {
      root.classList.add('image-export')
      root.classList.toggle('image-export--no-warnings', !includeWarnings)

      try {
        await capture(root, { format: format, viewport: shownViewport, includeWarnings, shouldDownload: true })
        if (captureError.value) {
          notify.error({
            title: 'Screenshot error',
            message: 'Something went wrong while taking the screenshot.\n - ' + captureError.value.message,
          })
        }
      } finally {
        root.classList.remove('image-export', 'image-export--no-warnings')
      }
    }).catch((err) => notify.error({ title: 'Image export failed', message: err?.message ?? String(err) }))
  }

  return { imageExportTitle, doImageExport, exportImageOf }
}
