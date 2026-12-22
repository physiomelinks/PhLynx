/**
 * Resolves once an element's bounding rect holds still for 3 frames, e.g. after a dialog's opening
 * transition. PrimeVue reports a dialog shown before its layout settles, so measure after this.
 *
 * @param {HTMLElement|null} el - The element to watch; resolves at once if missing.
 * @param {number} [maxTimeout=500] - Resolves after this many ms regardless.
 * @returns {Promise<void>}
 */
export function waitUntilStable(el, maxTimeout = 500) {
  return new Promise((resolve) => {
    if (!el) return resolve()

    let lastRect = ''
    let stableFrames = 0
    let rafId = null
    let timerId = null

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId)
      if (timerId) clearTimeout(timerId)
    }

    const check = () => {
      const rect = el.getBoundingClientRect()
      const currentRect = `${rect.width},${rect.height},${rect.top},${rect.left}`

      if (rect.width > 0 && rect.height > 0 && currentRect === lastRect) {
        stableFrames++
        if (stableFrames >= 3) {
          cleanup()
          return resolve()
        }
      } else {
        stableFrames = 0
        lastRect = currentRect
      }

      rafId = requestAnimationFrame(check)
    }

    timerId = setTimeout(() => {
      cleanup()
      resolve()
    }, maxTimeout)

    rafId = requestAnimationFrame(check)
  })
}

/**
 * Resolves once the browser has painted, so what was just shown is on screen before blocking work: rAF runs before
 * the next paint, and the timeout lands after it.
 *
 * @returns {Promise<void>}
 */
export function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

/**
 * Waits for the next task, after what the current one set off: as vue-flow turning the handles at the far ends of
 * removed edges ghost, which belongs in the same history step.
 *
 * @returns {Promise<void>}
 */
export function nextTask() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Whether the page is in a hidden tab, where the browser runs no animation frames or ResizeObservers.
 *
 * @returns {boolean} False without a page, as in the CUFLynx exchange.
 */
export function isPageHidden() {
  return globalThis.document?.hidden ?? false
}
