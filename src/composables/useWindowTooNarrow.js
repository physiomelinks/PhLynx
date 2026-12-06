/**
 * Whether the window is too narrow for a view that needs some width, and how wide it is meanwhile, for a view that
 * steps aside until it is widened (see ResizeWarningOverlay).
 */

import { onMounted, onUnmounted, ref, watch } from 'vue'

/**
 * Watches the window's width against a least one.
 *
 * @param {number} minWidth - In CSS pixels.
 * @returns {{isScreenTooSmall: import('vue').Ref<boolean>, currentWidth: import('vue').Ref<number>}} currentWidth is
 *   kept up to date only while the window is too narrow.
 */
export function useWindowTooNarrow(minWidth) {
  const RESIZE_MEDIA_QUERY = `(min-width: ${minWidth}px)`
  const isScreenTooSmall = ref(false)
  const currentWidth = ref(window.innerWidth)

  let resizeMql = null
  let widthRafId = null

  function updateCurrentWidth() {
    currentWidth.value = window.innerWidth
    widthRafId = null
  }

  function scheduleWidthUpdate() {
    if (widthRafId !== null) return
    widthRafId = requestAnimationFrame(updateCurrentWidth)
  }

  function handleMediaChange(event) {
    isScreenTooSmall.value = !event.matches
  }

  watch(isScreenTooSmall, (tooSmall) => {
    if (tooSmall) {
      updateCurrentWidth()
      window.addEventListener('resize', scheduleWidthUpdate, { passive: true })
    } else {
      window.removeEventListener('resize', scheduleWidthUpdate)
      if (widthRafId !== null) {
        cancelAnimationFrame(widthRafId)
        widthRafId = null
      }
    }
  })

  onMounted(() => {
    resizeMql = window.matchMedia(RESIZE_MEDIA_QUERY)
    isScreenTooSmall.value = !resizeMql.matches
    resizeMql.addEventListener('change', handleMediaChange)
  })

  onUnmounted(() => {
    resizeMql?.removeEventListener('change', handleMediaChange)
    window.removeEventListener('resize', scheduleWidthUpdate)
    if (widthRafId !== null) cancelAnimationFrame(widthRafId)
  })

  return { isScreenTooSmall, currentWidth }
}
